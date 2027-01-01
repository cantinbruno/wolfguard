'use strict';

// Memo <-> Markdown / plain text, in the browser only. A memo's content is limited HTML (headings, paragraphs,
// lists, bold, italic, code, links, tables); everything else is reduced to its text. Nothing here is sent anywhere.
const MEMO_SAFE_LINK = /^(https?:|mailto:)/i;

function memoEscapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---- Markdown -> HTML (headings, lists, code blocks, quotes, bold, italic, inline code, links, rules, paragraphs)
function memoInlineMarkdown(text) {
  let html = memoEscapeHtml(text);
  const codes = [];
  html = html.replace(/`([^`\n]+)`/g, (_m, code) => '\u0000' + (codes.push('<code>' + code + '</code>') - 1) + '\u0000');
  html = html.replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, (_m, a, b) => '<strong>' + (a || b) + '</strong>');
  html = html.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)|(^|[^_\w])_([^_\n]+)_(?!_)/g, (_m, p1, a, p2, b) => (p1 || p2 || '') + '<em>' + (a || b) + '</em>');
  html = html.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label, href) => {
    const clean = href.replace(/&amp;/g, '&');
    return MEMO_SAFE_LINK.test(clean) ? '<a href="' + memoEscapeHtml(clean) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : label;
  });
  return html.replace(/\u0000(\d+)\u0000/g, (_m, index) => codes[Number(index)]);
}

function markdownToHtml(source) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let paragraph = [], list = null, quote = [], code = null;
  const flushParagraph = () => { if (paragraph.length) out.push('<p>' + paragraph.map(memoInlineMarkdown).join('<br>') + '</p>'); paragraph = []; };
  const flushList = () => { if (list) out.push('<' + list.tag + '>' + list.items.map(item => '<li>' + memoInlineMarkdown(item) + '</li>').join('') + '</' + list.tag + '>'); list = null; };
  const flushQuote = () => { if (quote.length) out.push('<blockquote>' + quote.map(memoInlineMarkdown).join('<br>') + '</blockquote>'); quote = []; };
  const flushAll = () => { flushParagraph(); flushList(); flushQuote(); };
  for (const line of lines) {
    if (code) {
      if (/^```/.test(line)) { out.push('<pre><code>' + memoEscapeHtml(code.join('\n')) + '</code></pre>'); code = null; } else code.push(line);
      continue;
    }
    if (/^```/.test(line)) { flushAll(); code = []; continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) { flushAll(); out.push('<h' + heading[1].length + '>' + memoInlineMarkdown(heading[2].trim()) + '</h' + heading[1].length + '>'); continue; }
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) { flushAll(); out.push('<hr>'); continue; }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line), numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      flushParagraph(); flushQuote();
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tag !== tag) { flushList(); list = {tag, items: []}; }
      list.items.push((bullet || numbered)[1]);
      continue;
    }
    const quoted = /^>\s?(.*)$/.exec(line);
    if (quoted) { flushParagraph(); flushList(); quote.push(quoted[1]); continue; }
    if (!line.trim()) { flushAll(); continue; }
    flushList(); flushQuote();
    paragraph.push(line.trim());
  }
  if (code) out.push('<pre><code>' + memoEscapeHtml(code.join('\n')) + '</code></pre>');
  flushAll();
  return out.join('\n');
}

// Title of an imported file: its first heading, else its file name without extension.
function memoTitleFromMarkdown(source, fileName = '') {
  const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m.exec(String(source || ''));
  const base = String(fileName || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return (heading ? heading[1] : base || 'Fiche importée').replace(/[*_`[\]]/g, '').trim().slice(0, 200) || 'Fiche importée';
}

// ---- HTML -> blocks (needs a DOM) -> Markdown / PDF content
function memoInlineText(node) {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType === 3) { text += child.nodeValue.replace(/\s+/g, ' '); continue; }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName.toLowerCase(), inner = memoInlineText(child);
    if (tag === 'br') text += '\n';
    else if (tag === 'strong' || tag === 'b') text += inner.trim() ? '**' + inner.trim() + '**' : inner;
    else if (tag === 'em' || tag === 'i') text += inner.trim() ? '*' + inner.trim() + '*' : inner;
    else if (tag === 'code') text += inner.trim() ? '`' + inner.trim() + '`' : inner;
    else if (tag === 'a') text += MEMO_SAFE_LINK.test(child.getAttribute('href') || '') && inner.trim() ? '[' + inner.trim() + '](' + child.getAttribute('href') + ')' : inner;
    else if (tag === 'img') text += /^https?:/i.test(child.getAttribute('src') || '') ? '![' + (child.getAttribute('alt') || '') + '](' + child.getAttribute('src') + ')' : '[image]';
    else if (['script', 'style', 'template', 'iframe', 'object'].includes(tag)) continue;
    else text += inner;
  }
  return text;
}

function htmlToMemoBlocks(html) {
  const doc = new DOMParser().parseFromString('<body>' + String(html || '') + '</body>', 'text/html');
  const blocks = [];
  const pushText = (type, text, extra = {}) => { const value = text.replace(/[ \t]+\n/g, '\n').replace(/^\s+|\s+$/g, ''); if (value) blocks.push({type, text: value, ...extra}); };
  const walk = (parent, depth = 0) => {
    let loose = '';
    const flush = () => { pushText('p', loose); loose = ''; };
    for (const node of parent.childNodes) {
      if (node.nodeType === 3) { loose += node.nodeValue.replace(/\s+/g, ' '); continue; }
      if (node.nodeType !== 1) continue;
      const tag = node.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) { flush(); pushText('h', memoInlineText(node), {level: Number(tag[1])}); }
      else if (tag === 'details') { flush(); walk(node, depth); }
      else if (tag === 'summary') { flush(); pushText('h', memoInlineText(node), {level: 3}); }
      else if (tag === 'p' || tag === 'div') { flush(); if (node.querySelector('p,div,ul,ol,table,pre,h1,h2,h3,h4,h5,h6,blockquote')) walk(node, depth); else pushText('p', memoInlineText(node)); }
      else if (tag === 'pre') { flush(); const value = node.textContent.replace(/\s+$/g, ''); if (value.trim()) blocks.push({type: 'code', text: value}); }
      else if (tag === 'ul' || tag === 'ol') {
        flush();
        let number = 0;
        for (const item of node.children) {
          if (item.tagName.toLowerCase() !== 'li') continue;
          number++;
          const clone = item.cloneNode(true);
          const nested = [...clone.querySelectorAll(':scope > ul, :scope > ol')];
          nested.forEach(n => n.remove());
          pushText('li', memoInlineText(clone), {ordered: tag === 'ol', number, depth});
          for (const sub of nested) walk({childNodes: [sub]}, depth + 1);
        }
      } else if (tag === 'blockquote') { flush(); pushText('quote', memoInlineText(node)); }
      else if (tag === 'table') {
        flush();
        const rows = [...node.querySelectorAll('tr')].map(row => [...row.children].map(cell => memoInlineText(cell).replace(/\s+/g, ' ').trim()));
        if (rows.length) blocks.push({type: 'table', rows});
      } else if (tag === 'hr') { flush(); blocks.push({type: 'rule'}); }
      else if (tag === 'br') loose += '\n';
      else if (['script', 'style', 'template', 'iframe', 'object'].includes(tag)) continue;
      else loose += memoInlineText({childNodes: [node]});
    }
    flush();
  };
  walk(doc.body);
  return blocks;
}

function memoBlocksToMarkdown(blocks, title = '') {
  const out = title ? ['# ' + title, ''] : [];
  let previous = '';
  for (const block of blocks) {
    // A blank line closes every list.
    if (previous === 'li' && block.type !== 'li') out.push('');
    previous = block.type;
    if (block.type === 'h') out.push('#'.repeat(Math.min(6, block.level + (title ? 1 : 0))) + ' ' + block.text.replace(/\n/g, ' '), '');
    else if (block.type === 'p') out.push(block.text.replace(/\n/g, '  \n'), '');
    else if (block.type === 'li') out.push('  '.repeat(block.depth || 0) + (block.ordered ? block.number + '. ' : '- ') + block.text.replace(/\n/g, ' '));
    else if (block.type === 'quote') out.push(block.text.split('\n').map(line => '> ' + line).join('\n'), '');
    else if (block.type === 'code') out.push('```', block.text, '```', '');
    else if (block.type === 'rule') out.push('---', '');
    else if (block.type === 'table') {
      const width = Math.max(...block.rows.map(row => row.length));
      const line = row => '| ' + Array.from({length: width}, (_, i) => String(row[i] || '').replace(/[\\|]/g, '\\$&')).join(' | ') + ' |';
      out.push(line(block.rows[0]), '| ' + Array.from({length: width}, () => '---').join(' | ') + ' |', ...block.rows.slice(1).map(line), '');
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function memoBlocksToPdf(blocks, title, generated) {
  const plain = text => text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
  const content = [{text: title, fontSize: 20, bold: true, margin: [0, 0, 0, 10]}];
  for (const block of blocks) {
    if (block.type === 'h') content.push({text: plain(block.text), fontSize: [18, 15, 13, 12, 11, 11][block.level - 1] || 12, bold: true, margin: [0, 10, 0, 4], tocItem: block.level <= 2});
    else if (block.type === 'p') content.push({text: plain(block.text), margin: [0, 0, 0, 6]});
    else if (block.type === 'li') content.push({text: (block.ordered ? block.number + '. ' : '• ') + plain(block.text), margin: [12 + (block.depth || 0) * 14, 0, 0, 2]});
    else if (block.type === 'quote') content.push({text: plain(block.text), italics: true, color: '#555', margin: [14, 2, 0, 6]});
    else if (block.type === 'code') content.push({text: block.text, font: 'Roboto', fontSize: 8.5, background: '#eef1f5', margin: [0, 2, 0, 8], preserveLeadingSpaces: true});
    else if (block.type === 'table') content.push({table: {headerRows: 1, body: block.rows.map(row => row.map(cell => ({text: plain(cell), fontSize: 9})))}, layout: 'lightHorizontalLines', margin: [0, 4, 0, 10]});
  }
  // A table of contents only pays off once the note has a few sections.
  if (blocks.filter(block => block.type === 'h' && block.level <= 2).length >= 4) content.splice(1, 0, {toc: {title: {text: 'Sommaire', fontSize: 11, bold: true}, numberStyle: {fontSize: 9}}, margin: [0, 0, 0, 8]});
  return {
    pageSize: 'A4', pageMargins: [48, 56, 48, 48], compress: true,
    info: {title, author: 'WolfGuard', creator: 'WolfGuard'},
    defaultStyle: {font: 'Roboto', fontSize: 10, color: '#152638'},
    footer: (page, total) => ({margin: [48, 12, 48, 0], columns: [{text: generated, fontSize: 7, color: '#5c6c7c'}, {text: page + ' / ' + total, fontSize: 7, color: '#5c6c7c', alignment: 'right'}]}),
    content
  };
}
