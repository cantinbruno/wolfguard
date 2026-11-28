'use strict';

// Tags of memos: free labels typed in the editor, each shown with a colour (chosen in « Gérer les étiquettes »,
// else a stable colour derived from the name). Pure helpers, no DOM.
const MEMO_TAG_COLORS = ['blue', 'green', 'amber', 'red', 'violet', 'cyan', 'pink', 'slate'];
const MEMO_TAG_LIMIT = 12, MEMO_TAG_LENGTH = 32;

// "réseau, Urgent ,client" -> ['réseau', 'Urgent', 'client'] (trimmed, unique ignoring case, bounded).
function normalizeMemoTags(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[,;\n]/);
  const seen = new Set(), tags = [];
  for (const raw of list) {
    const tag = String(raw).replace(/\s+/g, ' ').trim().slice(0, MEMO_TAG_LENGTH);
    const key = tag.toLocaleLowerCase('fr');
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= MEMO_TAG_LIMIT) break;
  }
  return tags;
}

function memoTagColor(tag, overrides = {}) {
  const chosen = overrides && overrides[tag];
  if (MEMO_TAG_COLORS.includes(chosen)) return chosen;
  let hash = 0;
  for (const character of String(tag).toLocaleLowerCase('fr')) hash = (hash * 31 + character.codePointAt(0)) >>> 0;
  return MEMO_TAG_COLORS[hash % MEMO_TAG_COLORS.length];
}

// Tags in use with their number of memos, most used first.
function collectMemoTags(items) {
  const counts = new Map();
  for (const item of items || []) {
    if (item.deletedAt || item.type === 'vault') continue;
    for (const tag of Array.isArray(item.tags) ? item.tags : []) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr')).map(([tag, count]) => ({tag, count}));
}

// Records to save when a tag is renamed (or merged into an existing one) or removed (`to` empty).
function retagMemos(items, from, to = '') {
  const changed = [];
  const target = normalizeMemoTags([to])[0] || '';
  for (const item of items || []) {
    if (item.deletedAt || !Array.isArray(item.tags) || !item.tags.includes(from)) continue;
    const tags = normalizeMemoTags(item.tags.map(tag => (tag === from ? target : tag)).filter(Boolean));
    changed.push({...item, tags});
  }
  return changed;
}
