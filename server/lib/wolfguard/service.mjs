// Settings > À propos: last database backup (written by scripts/backup-d1.mjs on the owner's PC) and today's use of
// the free Cloudflare quotas. The quotas come from Cloudflare's analytics with a read-only token (CF_ANALYTICS_TOKEN
// secret, CF_ACCOUNT_ID variable); without them the page explains how to add the token. Cached 5 minutes per isolate.
import { administrator } from './agent-access.mjs';
import { can } from './permissions.mjs';

const LIMITS = { requests: 100000, rowsWritten: 100000, rowsRead: 5000000, databaseBytes: 500 * 1024 * 1024 };
let usageCache = null;
const QUERY = `query($account:String!,$day:Date!){viewer{accounts(filter:{accountTag:$account}){
workersInvocationsAdaptive(limit:1000,filter:{date_geq:$day}){sum{requests}}
d1AnalyticsAdaptiveGroups(limit:1000,filter:{date_geq:$day}){sum{rowsRead rowsWritten}}
d1StorageAdaptiveGroups(limit:1000,filter:{date_geq:$day}){max{databaseSizeBytes}}}}}`;

async function cloudflareUsage(env, now) {
  if (!/^[a-f0-9]{32}$/.test(env.CF_ACCOUNT_ID || '') || !env.CF_ANALYTICS_TOKEN) return { configured: false, limits: LIMITS };
  if (usageCache && now - usageCache.at >= 0 && now - usageCache.at < 300000) return usageCache.value;
  const day = new Date(now).toISOString().slice(0, 10);
  let value;
  try {
    const response = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.CF_ANALYTICS_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: QUERY, variables: { account: env.CF_ACCOUNT_ID, day } }),
      signal: AbortSignal.timeout(8000)
    });
    const data = await response.json();
    const account = data?.data?.viewer?.accounts?.[0];
    if (!response.ok || !account) throw new Error(data?.errors?.[0]?.message || 'Réponse Cloudflare invalide.');
    const sum = (rows, field) => (rows || []).reduce((total, row) => total + (Number(row?.sum?.[field]) || 0), 0);
    value = {
      configured: true,
      day,
      limits: LIMITS,
      requests: sum(account.workersInvocationsAdaptive, 'requests'),
      rowsWritten: sum(account.d1AnalyticsAdaptiveGroups, 'rowsWritten'),
      rowsRead: sum(account.d1AnalyticsAdaptiveGroups, 'rowsRead'),
      databaseBytes: Math.max(0, ...(account.d1StorageAdaptiveGroups || []).map(row => Number(row?.max?.databaseSizeBytes) || 0))
    };
  } catch (error) {
    value = { configured: true, limits: LIMITS, error: String(error.message || error).slice(0, 200) };
  }
  usageCache = { at: now, value };
  return value;
}

// Saving mode: 80 % of the day's requests or written rows. Read from the same 5-minute cache as the gauges;
// without the analytics token it never turns on.
export async function quotaSaving(env, now) {
  const usage = await cloudflareUsage(env, now);
  return !!usage.configured && !usage.error && (usage.requests >= LIMITS.requests * 0.8 || usage.rowsWritten >= LIMITS.rowsWritten * 0.8);
}

// Last summary of the marche measurement, written from the measuring PC (marche/report.py --publish).
export async function handleMarcheAPI(request, env, now, session, { fail, json }) {
  if (request.method !== 'GET') fail(404, 'Adresse inconnue.');
  if (!can(session.user, 'marche.read', now)) fail(403, 'Ton compte ne dispose pas du droit « marche.read ».');
  const row = await env.DB.prepare('SELECT data FROM marche_summary WHERE id=1').first();
  return json({ summary: row ? JSON.parse(row.data) : null });
}
export async function handleServiceAPI(request, env, now, session, { fail, json }) {
  if (request.method !== 'GET') fail(404, 'Adresse inconnue.');
  if (!administrator(session.user, now)) fail(403, 'Réservé aux administrateurs.');
  let backup = null;
  try {
    backup = await env.DB.prepare('SELECT at,ok,bytes,verified,message FROM backup_runs ORDER BY at DESC LIMIT 1').first();
    if (backup) {
      const verified = await env.DB.prepare('SELECT at FROM backup_runs WHERE verified=1 ORDER BY at DESC LIMIT 1').first();
      backup = { ...backup, ok: !!backup.ok, verified: !!backup.verified, verifiedAt: verified?.at || null };
    }
  } catch {
    backup = null;
  }
  return json({ backup, usage: await cloudflareUsage(env, now) });
}
