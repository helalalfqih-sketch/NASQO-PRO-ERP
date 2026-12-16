import { normalizeArabicSearch } from '../accounting';
import type { InventoryItemRecord } from '../types';

type IndexedItem = { item: InventoryItemRecord; text: string; name: string };
const indexes = new WeakMap<readonly InventoryItemRecord[], IndexedItem[]>();
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const yieldTask = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const check = (signal?: AbortSignal) => { if (signal?.aborted) throw new DOMException('Search cancelled', 'AbortError'); };
const matchesToken = (text: string, word: string) =>
  text.includes(word) ||
  (word.startsWith('ال') && word.length > 2 && text.includes(word.slice(2))) ||
  (!word.startsWith('ال') && text.includes(`ال${word}`));

/** Local catalog search yields between bounded chunks. Cancellation stops both
 * indexing and searching; no query can post a document or alter inventory. */
export async function searchInvoiceItems(
  inventory: readonly InventoryItemRecord[],
  query: string,
  warehouseId: string,
  hybridLocal: boolean,
  signal?: AbortSignal,
  options?: { activeOnly?: boolean; classification?: string },
): Promise<InventoryItemRecord[]> {
  check(signal);
  const normalized = normalizeArabicSearch(query), words = normalized.split(/\s+/).filter(Boolean);
  const activeOnly = Boolean(options?.activeOnly);
  const classFilter = options?.classification ? normalizeArabicSearch(options.classification) : '';
  if (!words.length) return [];
  let indexed = indexes.get(inventory);
  if (!indexed) {
    indexed = new Array<IndexedItem>(inventory.length);
    for (let offset = 0; offset < inventory.length; offset += 256) {
      await yieldTask(); check(signal);
      const end = Math.min(offset + 256, inventory.length);
      for (let i = offset; i < end; i++) {
        const item = inventory[i];
        indexed[i] = {
          item,
          name: normalizeArabicSearch(item.name),
          text: normalizeArabicSearch(`${item.name} ${item.sku ?? ''} ${item.classification ?? ''} ${item.legacyId ?? ''} ${item.id} ${item.legacySourceItemId ?? ''} ${item.unit} ${item.unit2 ?? ''} ${item.unit3 ?? ''}`),
        };
      }
    }
    indexes.set(inventory, indexed);
  }
  const families = new Map<string, { best: IndexedItem; match: boolean }>();
  const rank = (item: InventoryItemRecord, family: string) => warehouseId && item.warehouseId === warehouseId
    ? item.quantityUnverified ? 1 : 0 : item.id === family ? 2 : 3;
  let lastYield = nowMs();
  for (let offset = 0; offset < indexed.length; offset += 512) {
    if (offset > 0 && nowMs() - lastYield >= 6) {
      await yieldTask(); check(signal); lastYield = nowMs();
    } else {
      check(signal);
    }
    const end = Math.min(offset + 512, indexed.length);
    for (let i = offset; i < end; i++) {
      const candidate = indexed[i];
      const item = candidate.item;
      if (activeOnly && item.isActive === false) continue;
      if (classFilter && normalizeArabicSearch(item.classification ?? '') !== classFilter) continue;
      const family = (hybridLocal || item.catalogSourceItemId || item.legacySourceItemId)
        ? item.catalogSourceItemId || item.legacySourceItemId || item.id
        : item.id;
      const found = families.get(family);
      let match = true;
      for (let w = 0; w < words.length; w++) {
        if (!matchesToken(candidate.text, words[w])) { match = false; break; }
      }
      if (!found) families.set(family, { best: candidate, match });
      else {
        found.match ||= match;
        if (rank(item, family) < rank(found.best.item, family)) found.best = candidate;
      }
    }
  }
  check(signal);
  const exact = (i: InventoryItemRecord) =>
    normalizeArabicSearch(i.sku ?? '') === normalized ||
    normalizeArabicSearch(String(i.legacyId ?? '')) === normalized ||
    normalizeArabicSearch(i.id) === normalized
      ? 0
      : 1;
  const compare = (a: IndexedItem, b: IndexedItem) =>
    exact(a.item) - exact(b.item) || Number(b.name.startsWith(normalized)) - Number(a.name.startsWith(normalized)) ||
    Number(b.item.warehouseId === warehouseId) - Number(a.item.warehouseId === warehouseId);
  const top: IndexedItem[] = [];
  let count = 0;
  for (const family of families.values()) {
    if (++count % 1024 === 0 && nowMs() - lastYield >= 6) {
      await yieldTask(); check(signal); lastYield = nowMs();
    }
    if (!family.match) continue;
    const index = top.findIndex(candidate => compare(family.best, candidate) < 0);
    if (index >= 0) top.splice(index, 0, family.best);
    else if (top.length < 10) top.push(family.best);
    if (top.length > 10) top.pop();
  }
  check(signal);
  return top.map(c => c.item);
}
