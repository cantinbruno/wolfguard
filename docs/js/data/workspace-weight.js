'use strict';

// What the shared workspace weighs, by kind of content, computed from the decrypted data in the browser.
// Nothing leaves the page: the server never sees this breakdown. Sizes are in characters of the saved
// JSON, which is within a few percent of the bytes (accented letters count once here, twice on the wire).
const WEIGHT_IMAGE = /data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi;

function weightSize(value) {
  const text = JSON.stringify(value);
  return text ? text.length : 0;
}

function weightImages(value) {
  let total = 0;
  for (const match of String(value || '').matchAll(WEIGHT_IMAGE)) total += match[0].length;
  return total;
}

function workspaceWeight({items = [], folders = [], activity = [], settings = []} = {}, topCount = 10) {
  const categories = {text: 0, images: 0, history: 0, vault: 0, activity: weightSize(activity), folders: weightSize(folders), settings: weightSize(settings)};
  const rows = [];
  for (const item of items) {
    if (item.deletedAt && item.type !== 'vault' && !item.content) continue;
    const total = weightSize(item);
    const history = Array.isArray(item.history) ? weightSize(item.history) : 0;
    const images = item.type === 'vault' ? 0 : weightImages(item.content);
    if (item.type === 'vault') categories.vault += total - history;
    else {
      categories.images += images;
      categories.text += Math.max(0, total - history - images);
    }
    categories.history += history;
    rows.push({id: item.id, title: String(item.title || 'Sans titre'), type: item.type || 'memo', bytes: total, history, images, versions: Array.isArray(item.history) ? item.history.length : 0});
  }
  const total = Object.values(categories).reduce((sum, value) => sum + value, 0);
  rows.sort((a, b) => b.bytes - a.bytes);
  return {
    total,
    items: rows.length,
    categories: [
      {id: 'text', label: 'Texte des fiches', bytes: categories.text},
      {id: 'images', label: 'Images intégrées aux fiches', bytes: categories.images},
      {id: 'history', label: 'Historique des versions', bytes: categories.history, hint: 'Peut être vidé'},
      {id: 'vault', label: 'Coffre-fort (secrets)', bytes: categories.vault},
      {id: 'activity', label: 'Journal d’activité', bytes: categories.activity},
      {id: 'folders', label: 'Dossiers', bytes: categories.folders},
      {id: 'settings', label: 'Réglages', bytes: categories.settings}
    ].sort((a, b) => b.bytes - a.bytes),
    top: rows.slice(0, topCount)
  };
}

function formatWeight(bytes) {
  return bytes >= 1048576
    ? (bytes / 1048576).toLocaleString('fr-FR', {maximumFractionDigits: 1}) + ' Mo'
    : Math.max(1, Math.round(bytes / 1024)).toLocaleString('fr-FR') + ' Ko';
}
