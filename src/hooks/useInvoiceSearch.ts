import { useEffect, useState } from 'react';
import type { InventoryItemRecord } from '../types';
import { searchInvoiceItems } from '../utils/invoiceSearch';

export function useInvoiceSearch(
  inventory: readonly InventoryItemRecord[],
  query: string,
  warehouse: string,
  native: boolean,
  open: boolean,
  options?: { activeOnly?: boolean; classification?: string },
) {
  const [retry, setRetry] = useState(0);
  const activeOnly = options?.activeOnly ?? false;
  const classification = options?.classification ?? '';
  const key = JSON.stringify([query, warehouse, native, open, activeOnly, classification, retry]);
  const [state, setState] = useState<{ key: string; inventory?: readonly InventoryItemRecord[]; results: InventoryItemRecord[]; error?: string }>({ key: '', results: [] });
  useEffect(() => {
    if (!open || (!query.trim() && !classification.trim())) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchInvoiceItems(inventory, query, warehouse, native, controller.signal, { activeOnly, classification: classification || undefined })
        .then(results => { if (!controller.signal.aborted) setState({ key, inventory, results }); })
        .catch(() => { if (!controller.signal.aborted) setState({ key, inventory, results: [], error: 'تعذر البحث عن الأصناف. أعد المحاولة.' }); });
    }, 45);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [inventory, query, warehouse, native, open, activeOnly, classification, key]);
  const ready = state.key === key && state.inventory === inventory;
  const searching = Boolean(query.trim() || classification.trim());
  return { results: ready ? state.results : [], loading: open && searching && !ready,
    error: ready ? state.error : undefined, retry: () => setRetry(n => n + 1) };
}
