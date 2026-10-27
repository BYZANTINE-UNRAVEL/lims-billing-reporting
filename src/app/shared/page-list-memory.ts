/** In-memory (+ sessionStorage) list pager state so menus remounting restore page/filters. */

export type PageListSnapshot = Record<string, unknown> & {
  page?: number;
  pageSize?: number;
};

const memory: Record<string, PageListSnapshot> = {};
const PREFIX = 'lims.pageList.';

export function savePageListState(key: string, state: PageListSnapshot): void {
  if (!key) return;
  const copy = { ...state };
  memory[key] = copy;
  try {
    sessionStorage.setItem(PREFIX + key, JSON.stringify(copy));
  } catch { /* private mode / quota */ }
}

export function loadPageListState<T extends PageListSnapshot = PageListSnapshot>(key: string): T | null {
  if (!key) return null;
  if (memory[key]) return { ...memory[key] } as T;
  try {
    const raw = sessionStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    memory[key] = parsed;
    return { ...parsed } as T;
  } catch {
    return null;
  }
}

export function clearPageListState(key: string): void {
  if (!key) return;
  delete memory[key];
  try { sessionStorage.removeItem(PREFIX + key); } catch { /* ignore */ }
}

export function clampPage(page: number, totalPages: number): number {
  const max = Math.max(1, Math.floor(totalPages) || 1);
  return Math.max(1, Math.min(max, Math.floor(Number(page) || 1)));
}
