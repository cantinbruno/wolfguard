// Calls to the services the owner uses: CJ prices, Stripe promotion codes, public status pages, and the phone alert.
// The CJ and Stripe keys come from the owner's browser (Paramètres > Clés API) with each request and are never stored here.
import { seal, open } from './access.mjs';
import { can } from './permissions.mjs';

const CJ = 'https://developers.cjdropshipping.com/api2.0/v1/',
  PHONE = 'private/phone-alert-v1',
  RATE_LIMIT = 1100;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const digestHex = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
async function stored(env, key) {
  try {
    const object = await env.BUCKET.get(key);
    return object?.body ? await open(await new Response(object.body).text(), key, env) : null;
  } catch {
    return null;
  }
}
const store = async (env, key, value) => env.BUCKET.put(key, await seal(value, key, env));

async function cjToken(env, key, now, fetcher) {
  // CJ gives one access token every five minutes at most, valid for fifteen days.
  const place = 'private/cj-token-' + (await digestHex('cj:' + key)).slice(0, 16),
    saved = await stored(env, place);
  if (saved?.until > now) return saved.token;
  const answer = await (await fetcher(CJ + 'authentication/getAccessToken', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ apiKey: key }), signal: AbortSignal.timeout(10000) })).json();
  if (!answer.data?.accessToken) throw new Error('CJ refuse la clé : ' + String(answer.message || 'réponse vide').slice(0, 160));
  await store(env, place, { token: answer.data.accessToken, until: now + 10 * 86400000 });
  return answer.data.accessToken;
}
// A reference may name one variant after a space: « CJJK1126016 Black-EU ».
// Price of one reference delivered in France today. Reads only: no order is ever sent to CJ.
export async function cjQuote(reference, key, env, now = Date.now(), fetcher = fetch, wait = RATE_LIMIT) {
  const [, sku, option = ''] = /^([A-Z0-9-]{6,40})(?: ([\w .,/+-]{1,80}))?$/i.exec(reference) || [];
  if (!sku) throw new Error('Référence CJ invalide.');
  if (!/^[\x21-\x7e]{10,300}$/.test(key)) throw new Error('Clé CJ absente : ajoute-la dans Paramètres > Clés API.');
  const token = await cjToken(env, key, now, fetcher);
  const ask = async (path, body) => {
    await pause(wait);
    const response = await fetcher(CJ + path, { method: body ? 'POST' : 'GET', headers: { 'CJ-Access-Token': token, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000) });
    const answer = await response.json();
    // 1600xxx: key, token or rate refused. Anything else without data means « not found ».
    if (/^1600/.test(String(answer.code))) throw new Error('CJ : ' + String(answer.message || 'accès refusé').slice(0, 160));
    return answer.data;
  };
  const product = (await ask('product/query?productSku=' + encodeURIComponent(sku))) || (await ask('product/query?variantSku=' + encodeURIComponent(sku)));
  if (!product) return { found: false };
  const variants = product.variants || [],
    variant = option ? variants.find(row => String(row.variantKey).toLowerCase() === option.toLowerCase()) : variants.find(row => row.variantSku === sku) || [...variants].sort((a, b) => a.variantSellPrice - b.variantSellPrice)[0];
  if (!variant) return { found: false };
  const [freight, rate] = [await ask('logistic/freightCalculate', { startCountryCode: 'CN', endCountryCode: 'FR', products: [{ quantity: 1, vid: variant.vid }] }), await (await fetcher('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR', { signal: AbortSignal.timeout(8000) })).json()];
  const inventory = await ask('product/stock/queryBySku?sku=' + encodeURIComponent(variant.variantSku)).catch(() => null);
  const carriers = (freight || []).map(row => ({ price: Number(row.totalPostageFee ?? row.logisticPrice), days: String(row.logisticAging || '').slice(0, 20) })).filter(row => row.price >= 0).sort((a, b) => a.price - b.price),
    within = limit => carriers.find(row => Number(row.days.split('-').pop()) <= limit),
    // The cheapest carrier can take 50 days, and a customer may cancel after 30.
    best = within(15) || within(30) || carriers[0],
    euro = Number(rate?.rates?.EUR);
  if (!(euro > 0)) throw new Error('Cours du dollar indisponible.');
  return {
    found: true,
    // Without a carrier to France the product cannot be delivered: no cost is made up.
    cost: best ? Math.round((Number(variant.variantSellPrice) + best.price) * euro * 100) / 100 : null,
    days: best?.days || '',
    stock: Array.isArray(inventory) ? inventory.filter(row => !row.countryCode || row.countryCode === 'CN').reduce((sum, row) => sum + (Number(row.totalInventoryNum ?? row.storageNum) || 0), 0) : null,
    at: now
  };
}

export function promoInput(data) {
  const code = String(data.code || '').trim().toUpperCase(),
    percent = Number(data.percent),
    uses = Number(data.uses || 0),
    until = data.until ? Date.parse(data.until + 'T23:59:59Z') : 0;
  if (!/^[A-Z0-9]{3,30}$/.test(code)) throw new Error('Code : 3 à 30 lettres ou chiffres.');
  if (!Number.isInteger(percent) || percent < 1 || percent > 90) throw new Error('Remise : un nombre entier de 1 à 90 %.');
  if (!Number.isInteger(uses) || uses < 0 || uses > 100000) throw new Error('Nombre d’utilisations invalide.');
  if (data.until && !(until > Date.now())) throw new Error('La date de fin doit être dans le futur.');
  return { code, percent, uses, until: Math.floor(until / 1000) };
}
async function stripe(key, path, body, fetcher, method = body ? 'POST' : 'GET') {
  if (!/^(?:rk|sk)_(?:live|test)_[A-Za-z0-9]{10,250}$/.test(key)) throw new Error('Clé Stripe absente : ajoute dans Paramètres > Clés API une clé restreinte avec « Coupons » et « Promotion Codes » en écriture.');
  const response = await fetcher('https://api.stripe.com/v1/' + path, { method, headers: { Authorization: 'Bearer ' + key, ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, ...(body ? { body: new URLSearchParams(body).toString() } : {}), signal: AbortSignal.timeout(12000) });
  const answer = await response.json();
  // Stripe repeats part of the key in some errors.
  if (!response.ok) throw new Error('Stripe : ' + String(answer.error?.message || response.status).replace(/(?:rk|sk)_\S+/g, '…').slice(0, 250));
  return answer;
}
export async function promoCodes(action, data, key, fetcher = fetch) {
  if (action === 'create') {
    const input = promoInput(data),
      coupon = await stripe(key, 'coupons', { percent_off: String(input.percent), duration: 'once', name: input.code }, fetcher);
    // The shape of this call changed in 2025: the version is not fixed here, so the older form is tried second.
    const common = { code: input.code, ...(input.uses ? { max_redemptions: String(input.uses) } : {}), ...(input.until ? { expires_at: String(input.until) } : {}) };
    try {
      await stripe(key, 'promotion_codes', { ...common, 'promotion[type]': 'coupon', 'promotion[coupon]': coupon.id }, fetcher);
    } catch (error) {
      // A refused code (already used, for example) must not leave its coupon behind.
      const old = /unknown parameter/i.test(error.message) ? await stripe(key, 'promotion_codes', { ...common, coupon: coupon.id }, fetcher).catch(again => again) : error;
      if (old instanceof Error) {
        await stripe(key, 'coupons/' + coupon.id, null, fetcher, 'DELETE').catch(() => {});
        throw old;
      }
    }
  } else if (action === 'stop') {
    if (!/^promo_[A-Za-z0-9]{5,80}$/.test(data.id || '')) throw new Error('Code promo invalide.');
    await stripe(key, 'promotion_codes/' + data.id, { active: 'false' }, fetcher);
  }
  const list = await stripe(key, 'promotion_codes?limit=50&expand[]=data.promotion.coupon', null, fetcher).catch(error => { if (/expand|unknown/i.test(error.message)) return stripe(key, 'promotion_codes?limit=50', null, fetcher); throw error; });
  return { live: key.includes('_live_'), codes: list.data.map(row => ({ id: row.id, code: row.code, active: row.active, used: row.times_redeemed, max: row.max_redemptions || 0, until: (row.expires_at || 0) * 1000, percent: (row.promotion?.coupon?.percent_off ?? row.coupon?.percent_off) || 0 })) };
}

// Official status pages, read in parallel: a page that fails says nothing about the service.
const STATUS = [
  ['Cloudflare', 'https://www.cloudflarestatus.com', /^(?:workers|d1|dns|api|dashboard|cdn)/i],
  ['GitHub', 'https://www.githubstatus.com', /./],
  ['OVH', 'https://web-cloud.status-ovhcloud.com', /./],
  ['Stripe', 'https://www.stripestatus.com', /./]
];
export async function servicesStatus(fetcher = fetch) {
  return Promise.all(
    STATUS.map(async ([name, url, wanted]) => {
      try {
        const response = await fetcher(url + '/api/v2/summary.json', { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const data = await response.json(),
          touched = (data.components || []).filter(row => !row.group && wanted.test(row.name) && !['operational', 'under_maintenance'].includes(row.status)).map(row => String(row.name).slice(0, 80)).filter((name, index, all) => all.indexOf(name) === index);
        return { name, url, state: touched.length ? 'problem' : 'ok', detail: touched.length ? touched.slice(0, 5).join(', ') : 'Tout marche', incidents: (data.incidents || []).slice(0, 3).map(row => String(row.name).slice(0, 160)) };
      } catch {
        return { name, url, state: 'unknown', detail: 'Page d’état injoignable', incidents: [] };
      }
    })
  );
}

// Phone alert through ntfy.sh, off until the owner turns it on. Only a fixed sentence leaves: no poste, no file, no name.
async function notify(topic, text, fetcher) {
  const response = await fetcher('https://ntfy.sh/' + topic, { method: 'POST', headers: { Title: 'WolfGuard', Priority: 'high' }, body: text, signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(response.status === 429 ? 'ntfy.sh limite les envois pour le moment. Réessaie plus tard.' : 'ntfy.sh n’a pas accepté l’envoi (' + response.status + ').');
}
export async function phoneAlert(env, events, now = Date.now(), fetcher = fetch) {
  const grave = events.filter(event => ['critical', 'high'].includes(event.severity) && ['alert', 'failed'].includes(event.status) && now - event.occurredAt < 3600000);
  if (!grave.length) return false;
  const saved = await stored(env, PHONE);
  if (!saved?.topic) return false;
  const fresh = grave.map(event => event.id).filter(id => !saved.seen.includes(id));
  // One message per quarter of an hour at most; what arrives meanwhile is in WolfGuard.
  if (!fresh.length || now - saved.sentAt < 900000) return false;
  try {
    await notify(saved.topic, 'Alerte grave sur un de tes postes. Ouvre WolfGuard pour la lire.', fetcher);
  } catch {
    return false;
  }
  await store(env, PHONE, { ...saved, sentAt: now, seen: [...fresh, ...saved.seen].slice(0, 100) });
  return true;
}
export async function phoneSettings(action, env, fetcher = fetch) {
  let saved = await stored(env, PHONE);
  if (action === 'enable') {
    saved = { topic: 'wolfguard-' + [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join(''), sentAt: 0, seen: [] };
    await store(env, PHONE, saved);
  } else if (action === 'disable') {
    await store(env, PHONE, {});
    saved = null;
  } else if (action === 'test') {
    if (!saved?.topic) throw new Error('Active d’abord l’alerte.');
    await notify(saved.topic, 'Essai : les alertes de WolfGuard arriveront ici.', fetcher);
  }
  return { topic: saved?.topic || '' };
}

export async function handleOutsideAPI(path, data, env, user, admin, now, fail) {
  const key = String(data.key || '').trim();
  if (path === '/api/outside/cj' || path === '/api/outside/promo') {
    const change = path.endsWith('promo') && ['create', 'stop'].includes(data.action);
    if (!can(user, change || path.endsWith('cj') ? 'ecommerce.edit' : 'ecommerce.read', now)) fail(403, 'Les ventes sont réservées aux comptes autorisés.');
    return path.endsWith('cj') ? cjQuote(String(data.sku || '').trim(), key, env, now) : promoCodes(data.action, data, key);
  }
  if (!admin) fail(403, 'Réservé à l’administrateur.');
  if (path === '/api/outside/status') return { services: await servicesStatus() };
  if (path === '/api/outside/phone') return phoneSettings(data.action, env);
  return null;
}
