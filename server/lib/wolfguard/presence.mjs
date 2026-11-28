// Agents contact the server every 15 minutes (a few seconds apart only while they work), so
// "online" means "reached the server recently", and queued work waits for the next contact.
export const AGENT_POLL_MS = 15 * 60 * 1000;
// An agent that has not been heard of for a little more than one polling period is offline.
export const REACHABLE_MS = AGENT_POLL_MS + 60 * 1000;
// Work queued for an agent (scan, remote session, protection command) stays valid long enough to be
// picked up at its next contact, then keeps its own, shorter deadline once started.
export const WAKE_MS = AGENT_POLL_MS + 5 * 60 * 1000;
// Reports older than this are considered stale (one period plus margin).
export const REPORT_FRESH_MS = REACHABLE_MS + 60 * 1000;
