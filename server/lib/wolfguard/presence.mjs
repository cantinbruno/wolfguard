// Agents contact the server every 15 minutes (a few seconds apart only while they work), so
// "online" means "reached the server recently", and queued work waits for the next contact.
export const AGENT_POLL_MS = 15 * 60 * 1000;
// The server tells each agent how often to come back. A small fleet is polled often, so the site is nearly live;
// the interval grows with the fleet so that the free D1 and Workers limits (100,000 writes and requests a day)
// are never reached: about 4.5 seconds per agent, between 30 seconds and the historic 15 minutes.
export const MIN_POLL_SECONDS = 30;
export const pollIntervalSeconds = agents =>
  Math.min(AGENT_POLL_MS / 1000, Math.max(MIN_POLL_SECONDS, Math.ceil(Math.max(1, Number(agents) || 1) * 4.5)));
// An agent that has not been heard of for a little more than one polling period is offline.
export const REACHABLE_MS = AGENT_POLL_MS + 60 * 1000;
// Work queued for an agent (scan, remote session, protection command) stays valid long enough to be
// picked up at its next contact, then keeps its own, shorter deadline once started.
export const WAKE_MS = AGENT_POLL_MS + 5 * 60 * 1000;
// Reports older than this are considered stale (one period plus margin).
export const REPORT_FRESH_MS = REACHABLE_MS + 60 * 1000;
