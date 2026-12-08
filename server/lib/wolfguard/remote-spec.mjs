// Desktop input is a finite protocol. It never accepts commands, paths or scripts.
export const FILE_TRANSFER_CAPABILITY = 'remote-files-v1';
export const REMOTE_LIVE = ['requested', 'preparing', 'active'];
const named = new Set([
  'Enter',
  'Escape',
  'Tab',
  'Backspace',
  'Delete',
  'Insert',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Control',
  'Alt',
  'Shift',
  'Meta',
  'CapsLock',
  'ContextMenu',
  ...Array.from({ length: 12 }, (_, index) => 'F' + (index + 1))
]);
export function desktopInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Action de contrôle invalide.');
  if (raw.type === 'release') return { type: 'release' };
  // Session settings handled by the agent itself: image quality, and one copy of the poste's clipboard sent back.
  if (raw.type === 'quality') {
    if (!['fast', 'balanced', 'sharp'].includes(raw.level)) throw new Error('Qualité invalide.');
    return { type: 'quality', level: raw.level };
  }
  if (raw.type === 'clipboard') return { type: 'clipboard' };
  // The viewer's WebRTC offer for the direct link, read by the agent itself.
  if (raw.type === 'rtc-offer') {
    const sdp = remoteSdp(raw.sdp);
    if (!sdp) throw new Error('Offre de liaison directe invalide.');
    return { type: 'rtc-offer', sdp };
  }
  if (raw.type === 'text') {
    if (
      typeof raw.text !== 'string' ||
      !raw.text ||
      raw.text.length > 500 ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(raw.text)
    )
      throw new Error('Texte invalide.');
    return { type: 'text', text: raw.text.replace(/\r\n?/g, '\n') };
  }
  if (raw.type === 'key') {
    if (
      typeof raw.down !== 'boolean' ||
      typeof raw.key !== 'string' ||
      !(
        named.has(raw.key) ||
        /^(?:Key[A-Z]|Digit[0-9]|Space|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote)$/.test(
          raw.key
        )
      )
    )
      throw new Error('Touche invalide.');
    return { type: 'key', key: raw.key, down: raw.down };
  }
  if (['move', 'button', 'wheel'].includes(raw.type)) {
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y) || raw.x < 0 || raw.x > 1 || raw.y < 0 || raw.y > 1)
      throw new Error('Position invalide.');
    const event = { type: raw.type, x: raw.x, y: raw.y };
    if (raw.type === 'button') {
      if (![0, 1, 2].includes(raw.button) || typeof raw.down !== 'boolean') throw new Error('Bouton invalide.');
      return { ...event, button: raw.button, down: raw.down };
    }
    if (raw.type === 'wheel') {
      if (!Number.isInteger(raw.delta) || Math.abs(raw.delta) > 5 || !raw.delta)
        throw new Error('Défilement invalide.');
      return { ...event, delta: raw.delta };
    }
    return event;
  }
  throw new Error('Action de contrôle inconnue.');
}
// Text of the poste's clipboard, sent once on request: bounded, no NUL.
export function remoteSdp(value) {
  return typeof value === 'string' && value.startsWith('v=0') && value.length <= 16000 && !value.includes('\u0000') ? value : null;
}
export function remoteClipboard(value) {
  return typeof value === 'string' ? value.replace(/\u0000/g, '').slice(0, 20000) : null;
}
export function desktopFrame(raw) {
  if (
    !raw ||
    !Number.isInteger(raw.width) ||
    !Number.isInteger(raw.height) ||
    raw.width < 1 ||
    raw.height < 1 ||
    raw.width > 8192 ||
    raw.height > 8192 ||
    typeof raw.jpeg !== 'string' ||
    raw.jpeg.length > 640000 ||
    !/^\/9j\/[a-zA-Z0-9+/]*={0,2}$/.test(raw.jpeg)
  )
    throw new Error('Image de bureau invalide.');
  const frame = { width: raw.width, height: raw.height, jpeg: raw.jpeg };
  // Optional: where each screen sits inside the image, so the viewer can show one screen at a time.
  if (Array.isArray(raw.screens) && raw.screens.length > 1 && raw.screens.length <= 8) {
    const screens = raw.screens.map(screen => ({ x: screen?.x, y: screen?.y, w: screen?.w, h: screen?.h }));
    const inside = screens.every(
      s => [s.x, s.y, s.w, s.h].every(Number.isInteger) && s.x >= 0 && s.y >= 0 && s.w > 0 && s.h > 0 && s.x + s.w <= raw.width && s.y + s.h <= raw.height
    );
    if (inside) frame.screens = screens;
  }
  return frame;
}
