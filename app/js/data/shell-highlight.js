'use strict';

// Colours shell commands in memo code blocks: comments, strings, variables, commands and options.
// shortcut: one regex pass, no real parser; nested quotes or here-strings may be coloured loosely.
const shellHighlight = (() => {
  const escape = text => text.replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
  function language(text) {
    if (/\b[A-Z][a-z]+-[A-Z][A-Za-z]+\b|\$env:|\$_\b|\|\s*(Where|Select|ForEach)-Object/.test(text)) return 'powershell';
    if (/%\w+%|^\s*(@?echo off|set \w+=|ipconfig|netsh|reg (add|query)|sc (query|config)|wmic)\b/im.test(text)) return 'cmd';
    if (/^\s*(sudo|apt|yum|dnf|systemctl|grep|cat|ls|chmod|chown|cd|export|curl|ssh|journalctl|ip a)\b|^#!|\$\{?\w+\}?|\|\s*(grep|awk|sed)\b/m.test(text)) return 'bash';
    return '';
  }
  const KEYWORDS = /^(if|then|else|elif|fi|for|foreach|while|do|done|in|function|return|param|try|catch|finally|switch|case|esac|goto|call|exit)$/i;
  const TOKEN = /(#[^\n]*|^\s*rem\b[^\n]*|::[^\n]*)|("(?:[^"\\`]|[\\`].)*"|'[^']*')|(\$\{?[\w:]+\}?|%\w+%)|((?:^|(?<=\s))(?:--?[A-Za-z][\w-]*|\/[A-Za-z?]{1,12}(?=\s|$)))|(\b[A-Z][a-z]+-[A-Z][A-Za-z]+\b)|(\b[a-z]+\b)/gim;
  function highlight(text) {
    const lang = language(text);
    if (!lang) return {lang, html: escape(text)};
    let html = '', last = 0;
    for (const m of text.matchAll(TOKEN)) {
      const [all, comment, string, variable, option, cmdlet, word] = m;
      // In cmd, # is not a comment; in bash, :: is not one.
      const isComment = comment && (lang === 'cmd' ? !comment.startsWith('#') : !comment.startsWith('::') && !/^\s*rem\b/i.test(comment));
      const kind = isComment ? 'comment' : string ? 'string' : variable ? 'variable' : option ? 'option' : cmdlet ? 'command' : word && KEYWORDS.test(word) ? 'keyword' : '';
      if (!kind) continue;
      html += escape(text.slice(last, m.index)) + '<span class="sh-' + kind + '">' + escape(all) + '</span>';
      last = m.index + all.length;
    }
    return {lang, html: html + escape(text.slice(last))};
  }
  return Object.freeze({highlight, LABELS: {powershell: 'PowerShell', bash: 'Bash', cmd: 'Invite de commandes'}});
})();
