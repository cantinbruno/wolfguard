// Runs on the WolfGuard page only: carries the popup's request to the page and its answer back.
// The page alone decides what it may reveal (see app/js/ui/autofill-bridge.js).
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message?.type !== 'wolfguard-autofill') return;
  const id = crypto.randomUUID();
  const finish = answer => { window.removeEventListener('message', done); clearTimeout(timer); reply(answer); };
  const done = event => {
    if (event.source === window && event.data?.type === 'wolfguard-autofill-answer' && event.data.id === id) finish(event.data.answer);
  };
  const timer = setTimeout(() => finish({ error: 'WolfGuard ne répond pas. Recharge son onglet.' }), 8000);
  window.addEventListener('message', done);
  window.postMessage({ type: 'wolfguard-autofill-ask', id, request: message.request }, location.origin);
  return true;
});
