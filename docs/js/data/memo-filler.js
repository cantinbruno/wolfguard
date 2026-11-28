'use strict';

// Finds filler sentences (greetings, closing formulas, assistant-style intros, mail signatures,
// decorative separators) in memos so the owner can remove them after a preview.
// Only short blocks that consist of nothing else are proposed; code and command blocks are never touched.
const FILLER_MAX_CHARS = 160;

const fillerFold = value => String(value || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'").toLocaleLowerCase('fr').replace(/\s+/g, ' ').trim();

const FILLER_PATTERNS = [
  /^(?:bonjour|bonsoir|salut|coucou|hello|hi|hey)(?:\s+(?:a\s+(?:tous|toutes)|tout le monde|[a-z' -]{1,30}))?\s*[,.!:;]*$/,
  /^(?:madame|monsieur|cher|chere|chers|cheres)\b[^.]{0,60}[,.!:;]*$/,
  /^(?:bien\s+)?cordialement[^.]{0,40}[.,!]*$/,
  /^(?:tres\s+)?cordialement[^.]{0,40}[.,!]*$/,
  /^(?:bien\s+a\s+vous|amicalement|sincerement|sincères salutations|sinceres salutations|salutations(?:\s+distinguees)?|respectueusement|a bientot|a plus|bye)[^.]{0,40}[.,!]*$/,
  /^(?:bonne\s+(?:journee|soiree|continuation|fin de journee|semaine|lecture)|belle\s+journee)[^.]{0,40}[.,!]*$/,
  /^(?:merci(?:\s+(?:d'avance|beaucoup|bien|a tous|pour (?:votre|ton) (?:aide|retour|attention|temps|comprehension)))?|en vous remerciant|je vous remercie(?: d'avance)?|je te remercie(?: d'avance)?)[^.]{0,60}[.,!]*$/,
  /^(?:n'hesite[zs]?\s+pas|je reste a (?:votre|ta) disposition|je reste disponible|dans l'attente de (?:votre|ton) (?:retour|reponse)|dans l'espoir|en esperant|j'espere que (?:cela|ca|ce|cette|ces|cet)\b)[^.]{0,120}[.,!]*$/,
  /^(?:n'hesitez pas|n'hesite pas)[^.]{0,120}[.,!]*$/,
  /^(?:bien sur|certainement|absolument|avec plaisir|volontiers|tout a fait|excellente question|bonne question)\s*[!.,:]*$/,
  /^(?:voici|voila)\s+(?:un|une|le|la|les|mon|ma|mes|quelques|ci-dessous|ce que)\b[^.]{0,100}:$/,
  /^(?:en resume|en conclusion|pour conclure|pour resumer)\s*[,:]?\s*$/,
  /^(?:envoye de mon|sent from my|obtenir outlook pour)\b.*$/,
  /^(?:cordialement|best regards|kind regards|regards|thanks|thank you|many thanks)\s*[,.!]*$/,
  /^(?:j'espere que (?:tu vas|vous allez|vous allez|ca va|tout va)[^.]{0,60}|j'espere que ce message vous trouve bien)\s*[.,!]*$/,
  /^(?:n'oubliez pas de|pensez a)\s+(?:vous abonner|liker|partager)\b.*$/,
  /^[-=_*~#.•·\s]{3,}$/
];

function isFillerLine(text) {
  const plain = fillerFold(text);
  if (!plain || plain.length > FILLER_MAX_CHARS) return false;
  return FILLER_PATTERNS.some(pattern => pattern.test(plain));
}

const textOfHtml = html => String(html || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#39;|&apos;/gi, "'").replace(/\s+/g, ' ').trim();

// Returns {content, removed} where `removed` lists the filler text taken out of `content`.
function removeFiller(content) {
  const source = String(content || '');
  const removed = [];
  if (/<(?:pre|code|script|style)\b/i.test(source)) {
    // Keep code areas intact: only blocks outside them are examined.
    const parts = source.split(/(<(pre|code|script|style)\b[^>]*>[\s\S]*?<\/\2\s*>)/gi);
    const kept = [];
    for (let index = 0; index < parts.length; index += 3) {
      const cleaned = removeFiller(parts[index]);
      removed.push(...cleaned.removed);
      kept.push(cleaned.content);
      if (parts[index + 1] !== undefined) kept.push(parts[index + 1]);
    }
    return {content: kept.join(''), removed};
  }
  if (!/<[a-z][^>]*>/i.test(source)) {
    const lines = source.split(/\r?\n/).filter(line => {
      if (isFillerLine(line)) {
        removed.push(line.trim());
        return false;
      }
      return true;
    });
    return {content: collapseBlank(lines.join('\n')), removed};
  }
  // Only innermost blocks are matched, so containers made of several blocks are examined block by block.
  let next = source.replace(/<(p|div|li|h[1-6]|blockquote)\b[^>]*>((?:(?!<\/?(?:p|div|li|h[1-6]|blockquote|ul|ol|table)\b)[\s\S])*?)<\/\1>/gi, (block, tag, inner) => {
    const text = textOfHtml(inner);
    if (isFillerLine(text)) {
      removed.push(text);
      return '';
    }
    if (!/<br\b/i.test(inner)) return block;
    // Several lines in one block, separated by line breaks: each line is examined on its own.
    const kept = inner.split(/<br\s*\/?>/i).filter(line => {
      const lineText = textOfHtml(line);
      if (!lineText || !isFillerLine(lineText)) return true;
      removed.push(lineText);
      return false;
    });
    if (kept.length === inner.split(/<br\s*\/?>/i).length) return block;
    const open = /^<[^>]*>/.exec(block)[0];
    return kept.length ? `${open}${kept.join('<br>')}</${tag}>` : '';
  });
  next = next.replace(/<(ul|ol)\b[^>]*>\s*<\/\1>/gi, '');
  next = next.replace(/(?:<(?:p|div)\b[^>]*>\s*(?:<br\s*\/?>)?\s*<\/(?:p|div)>\s*){2,}/gi, match => match.slice(0, match.search(/<\/(?:p|div)>/i) + 6));
  return {content: next, removed};
}

function collapseBlank(text) {
  return String(text).replace(/\n{3,}/g, '\n\n').replace(/^\s*\n+|\n+\s*$/g, '');
}

function fillerFolderScope(folders, rootId) {
  // The chosen folder and everything below it; fiches kept directly at the root are never part of it.
  const byParent = new Map();
  for (const folder of folders || []) {
    const list = byParent.get(folder.parentId || null) || [];
    list.push(folder.id);
    byParent.set(folder.parentId || null, list);
  }
  const scope = new Set();
  const stack = rootId ? [rootId] : [...(folders || []).map(folder => folder.id)];
  while (stack.length) {
    const id = stack.pop();
    if (scope.has(id)) continue;
    scope.add(id);
    stack.push(...(byParent.get(id) || []));
  }
  return scope;
}

// Proposal for the memos of the chosen folder (all folders when none is chosen), never those at the root.
function buildFillerCleanup(items, folders, rootId = null) {
  const scope = fillerFolderScope(folders, rootId);
  const proposals = [];
  for (const item of items || []) {
    if (item.deletedAt || item.type === 'vault' || !item.folderId || !scope.has(item.folderId) || typeof item.content !== 'string') continue;
    const cleaned = removeFiller(item.content);
    if (cleaned.removed.length && cleaned.content !== item.content) proposals.push({id: item.id, title: item.title || '', removed: cleaned.removed, content: cleaned.content});
  }
  return proposals;
}

function suggestedFillerFolder(folders) {
  return (folders || []).find(folder => /trier/.test(fillerFold(folder.name)))?.id || '';
}
