import { randomUUID } from 'node:crypto';
import { check, HttpError } from './security.mjs';

export const WEBHOOK_MAX_BODY = 1024 * 1024;
export const WEBHOOK_DAY_MS = 86400000;
export const WEBHOOK_TERMINAL_STATES = new Set(['completed', 'failed', 'interrupted', 'cancelled', 'skipped']);

export async function readRawBody(request, maxBytes = WEBHOOK_MAX_BODY, tooLargeMessage = 'Event too large') {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    check(size <= maxBytes, 413, tooLargeMessage);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function pruneWebhookEvents(state, { maxEvents = 10000, maxPending = 100, maxPendingBytes = 32 * WEBHOOK_MAX_BODY, incomingBytes = 0, now = Date.now() } = {}) {
  state.events = state.events.filter(event => !WEBHOOK_TERMINAL_STATES.has(event.state) || event.finishedAt > now - 30 * WEBHOOK_DAY_MS);
  if (state.events.length >= maxEvents) throw new HttpError(429, 'Webhook history limit reached');
  const pending = state.events.filter(event => !WEBHOOK_TERMINAL_STATES.has(event.state));
  const pendingBytes = pending.reduce((sum, event) => sum + Buffer.byteLength(event.body ?? ''), 0);
  if (pending.length >= maxPending || pendingBytes + incomingBytes > maxPendingBytes) {
    throw new HttpError(429, 'Webhook queue full');
  }
}

// Bounds the lists a Host sends with a claim. A Host holds at most a few running events per store
// (its run limit plus any finish awaiting a retry), and each store queues at most 100 events.
const MAX_CLAIM_LIST = 256;

// Older Hosts send only { worker }: they run one event at a time and expect their held claim back.
function claimList(value, message) {
  if (value === undefined) return new Set();
  check(Array.isArray(value) && value.length <= MAX_CLAIM_LIST
    && value.every(item => typeof item === 'string' && item.length <= 128), 400, message);
  return new Set(value);
}

/**
 * Hands the Host one more event: a running event it did not list as held (its claim response was
 * lost), else the oldest queued event of a Bot with nothing running. `holding` lists the event IDs
 * the Host already runs from this store; `busyAgents` lists the Bots it runs on any channel.
 */
export async function claimWebhookEvent(store, worker, now, resolveClaimed, { agentOf, holding, busyAgents }) {
  check(typeof worker === 'string' && /^[a-f0-9-]{36}$/.test(worker), 400, 'Invalid worker');
  const known = claimList(holding, 'Invalid held events'), busy = claimList(busyAgents, 'Invalid busy Bots');
  const next = state => {
    // Failed HTTP responses can safely fetch the same claim; it is never started twice.
    const lost = state.events.find(event => event.state === 'running' && event.worker === worker && !known.has(event.id));
    if (lost) return { event: lost, held: true };
    // One running event per Bot keeps each Bot serial and in order while other Bots proceed.
    const running = new Set(busy);
    for (const event of state.events) if (event.state === 'running') running.add(agentOf(state, event));
    const event = state.events.find(item => item.state === 'queued' && !running.has(agentOf(state, item)));
    return event ? { event, held: false } : null;
  };
  // Nothing to hand out: answer without rewriting the store the Host keeps polling.
  if (store.value.worker === worker && !next(store.value)) return null;
  return store.mutate(state => {
    if (state.worker !== worker) {
      for (const event of state.events) if (event.state === 'running') {
        event.state = 'interrupted'; event.finishedAt = now(); event.detail = 'Host restarted'; delete event.body;
      }
      state.worker = worker;
    }
    const claim = next(state);
    return claim ? resolveClaimed(state, claim.event, claim.held) : null;
  });
}

export async function finishWebhookEvent(store, { worker, id, runUuid, state: outcome, detail }, now, view = ({ body, ...event }) => event) {
  check(['completed', 'failed', 'skipped'].includes(outcome), 400, 'Invalid event outcome');
  return store.mutate(state => {
    const event = state.events.find(item => item.id === id);
    check(event && event.worker === worker && event.runUuid === runUuid, 409, 'Event owner changed');
    if (WEBHOOK_TERMINAL_STATES.has(event.state)) return view(event);
    check(event.state === 'running', 409, 'Event is not running');
    Object.assign(event, { state: outcome, finishedAt: now(), detail: String(detail ?? '').slice(0, 300) });
    delete event.body;
    return view(event);
  });
}

export function markClaimedRunning(event, worker, now, extra = {}) {
  Object.assign(event, { state: 'running', worker, runUuid: randomUUID(), startedAt: now(), ...extra });
}
