export type PaletteGroup = 'Views' | 'Models' | 'Actions' | 'Commands';

export interface PaletteItem {
  readonly id: string;
  readonly group: PaletteGroup;
  readonly label: string;
  readonly description?: string;
  readonly shortcut?: string;
  readonly onSelect: () => void;
}

const GROUP_ORDER: Record<PaletteGroup, number> = {
  Views: 0,
  Actions: 1,
  Models: 2,
  Commands: 3,
};

function isSubsequence(needle: string, haystack: string): boolean {
  let ni = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
    if (haystack[hi] === needle[ni]) ni++;
  }
  return ni === needle.length;
}

function scoreItem(item: PaletteItem, q: string): number {
  const label = item.label.toLowerCase();
  if (label.startsWith(q)) return 0;
  if (label.includes(q)) return 1;
  const meta = `${item.group} ${item.description ?? ''}`.toLowerCase();
  if (meta.includes(q)) return 2;
  if (isSubsequence(q, `${label} ${meta}`)) return 3;
  return -1;
}

export function filterPaletteItems(items: readonly PaletteItem[], query: string): PaletteItem[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [...items].sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group]);
  }
  return items
    .map((item, idx) => ({ item, idx, score: scoreItem(item, q) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) =>
      a.score !== b.score
        ? a.score - b.score
        : GROUP_ORDER[a.item.group] - GROUP_ORDER[b.item.group] || a.idx - b.idx,
    )
    .map((entry) => entry.item);
}
