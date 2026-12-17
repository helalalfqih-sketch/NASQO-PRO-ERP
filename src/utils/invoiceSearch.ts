import { normalizeArabicSearch } from '../accounting';
import type { InventoryItemRecord } from '../types';

type IndexedItem = {
  item: InventoryItemRecord;
  name: string;
  sku: string;
  legacyId: string;
  id: string;
  classification: string;
  businessText: string;
  text: string;
};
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
        const name = normalizeArabicSearch(item.name);
        const sku = normalizeArabicSearch(item.sku ?? '');
        const legacyId = normalizeArabicSearch(String(item.legacyId ?? ''));
        const id = normalizeArabicSearch(item.id);
        const classification = normalizeArabicSearch(item.classification ?? '');
        const businessText = normalizeArabicSearch(
          `${item.name} ${item.sku ?? ''} ${item.classification ?? ''} ${item.legacyId ?? ''} ${item.unit} ${item.unit2 ?? ''} ${item.unit3 ?? ''}`,
        );
        indexed[i] = {
          item,
          name,
          sku,
          legacyId,
          id,
          classification,
          businessText,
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
      if (classFilter && candidate.classification !== classFilter) continue;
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
  const numericQuery = /^\d+$/.test(normalized) ? String(Number(normalized)) : '';
  const tierOf = (c: IndexedItem) => {
    if (c.sku === normalized || c.legacyId === normalized || c.id === normalized) return 0;
    if (
      c.name.startsWith(normalized) ||
      (numericQuery &&
        (c.legacyId === numericQuery || (c.sku.length > normalized.length && c.sku.endsWith(normalized))))
    ) {
      return 1;
    }
    if (words.every(w => matchesToken(c.name, w))) return 2;
    if (words.every(w => matchesToken(c.businessText, w))) return 3;
    return 4;
  };
  const top: Array<{ candidate: IndexedItem; tier: number; wh: number }> = [];
  let count = 0;
  for (const family of families.values()) {
    if (++count % 1024 === 0 && nowMs() - lastYield >= 6) {
      await yieldTask(); check(signal); lastYield = nowMs();
    }
    if (!family.match) continue;
    const entry = {
      candidate: family.best,
      tier: tierOf(family.best),
      wh: Number(family.best.item.warehouseId === warehouseId),
    };
    const index = top.findIndex(
      existing => entry.tier < existing.tier || (entry.tier === existing.tier && entry.wh > existing.wh),
    );
    if (index >= 0) top.splice(index, 0, entry);
    else if (top.length < 10) top.push(entry);
    if (top.length > 10) top.pop();
  }
  check(signal);
  return top.map(entry => entry.candidate.item);
}
