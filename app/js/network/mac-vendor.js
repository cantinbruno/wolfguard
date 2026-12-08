'use strict';

// Maker of a network card from the first half of its MAC address (IEEE list, loaded on first use only).
const macVendor = (() => {
  let table = null, loading = null;
  const waiting = new Set();
  function load() {
    loading ||= fetch('data/mac-vendors.json').then(response => response.ok ? response.json() : Promise.reject(new Error('Liste des fabricants indisponible.'))).then(data => {
      table = new Map();
      for (const entry of data.prefixes.split(',')) table.set(entry.slice(0, 6), data.names[parseInt(entry.slice(6), 36)]);
      for (const done of waiting) done();
      waiting.clear();
    }).catch(() => { loading = null; });
    return loading;
  }
  // Returns the maker now if known; otherwise starts loading and calls redraw once the list is there.
  function label(mac, redraw) {
    const hex = String(mac || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
    if (hex.length < 6) return '';
    // Second bit of the first byte: an address chosen by the device itself (phones hide their real one this way).
    if (parseInt(hex[1], 16) & 2) return 'adresse aléatoire (souvent un téléphone)';
    if (table) return table.get(hex.slice(0, 6)) || '';
    if (redraw) waiting.add(redraw);
    load();
    return '';
  }
  return Object.freeze({label, load});
})();
