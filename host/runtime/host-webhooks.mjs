import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JsonStore } from '../server/storage.mjs';
import { hasWebhookTrigger } from '../server/automation-webhooks.mjs';

/**
 * Webhook runs in flight at once, each for a different Bot. Every run is a full background model
 * turn, so a small bound lets other Bots get past a slow or hung one without flooding the model
 * provider or a small self-hosted machine.
 */
export const WEBHOOK_RUN_CONCURRENCY = 4;

function publicOrigin(configured, fallbackOrigin) {
  if (!configured) return fallbackOrigin;
  try {
    const url = new URL(configured);
    if (['http:', 'https:'].includes(url.protocol)) return url.origin;
  } catch {}
  return fallbackOrigin;
}

/** A claimed event enters the original event-automation runtime, never the user-send API. */
export async function startLocalWebhooks(context, { call, interval = 1500, directory = process.env.ROKBOT_DATA_DIR ?? process.env.GROKBOT_DATA_DIR, turnExecution = context.deps?.['turn-execution'] } = {}) {
  let baseOrigin = 'http://127.0.0.1:8000';
  if (!call) {
    const notificationUrl = process.env.ROKBOT_NOTIFICATION_URL ?? process.env.GROKBOT_NOTIFICATION_URL;
    const tokenFile = process.env.ROKBOT_INTERNAL_HOST_TOKEN_FILE ?? process.env.GROKBOT_INTERNAL_HOST_TOKEN_FILE;
    if (!notificationUrl || !tokenFile) {
      return { suspend() {}, resume() {}, async close() {} };
    }
    const base = new URL(notificationUrl);
    baseOrigin = base.origin;
    const token = (await readFile(tokenFile, 'utf8')).trim();
    call = async (channel, method, body) => {
      const response = await fetch(new URL(`/internal/${channel}/${method}`, base), {
        method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) { await response.body?.cancel(); throw new Error(`Webhook service (${channel}): ${response.status}`); }
      return response.json();
    };
  }
  const mappings = await new JsonStore(join(directory, 'webhook-automations.json'), { version: 1, mappings: {} }).load();
  const worker = randomUUID(), transcript = context.deps.transcript;
  let stopped = false, suspended = false, timer, round = null, claimAgain = false, nextChannel = 0;
  // Claimed events by `${channel}:${id}`, from the claim response until the service accepts the finish.
  const owned = new Map(), pendingFinish = new Map(), lanes = new Map();

  async function ensureAutomation(hook) {
    const stored = mappings.value.mappings[hook.id];
    const definitions = await transcript.getAgentAutomations(hook.agentId);
    const marker = ` · ${hook.id.slice(0, 8)}`, name = hook.name.slice(0, 60) + marker;
    let automation = definitions.find(item => item.id === stored?.id) ?? definitions.find(item => item.name.endsWith(marker) && item.trigger.type === 'webhook');
    if (automation && stored?.revision === hook.revision) return automation;
    const spec = { name, prompt: hook.prompt, trigger: { type: 'webhook' }, isEnabled: hook.enabled };
    const next = automation ? await transcript.updateAgentAutomation(hook.agentId, automation.id, spec)
      : await transcript.createAgentAutomation(hook.agentId, spec, 'user');
    automation = next.find(item => item.id === automation?.id) ?? next.find(item => item.name === name);
    if (!automation) throw new Error('Could not create the webhook routine');
    await mappings.mutate(state => { state.mappings[hook.id] = { id: automation.id, revision: hook.revision }; });
    return automation;
  }

  async function runHookEvent(claimed) {
    const { event, hook } = claimed;
    if (!hook?.enabled) return 'skipped';
    const automation = await ensureAutomation(hook);
    if (!automation.isEnabled) return 'skipped';
    const result = await transcript.runServerAutomationForEvent({
      agentId: hook.agentId, automation, runUuid: event.runUuid,
      event: {
        source: 'webhook', headers: { 'x-rokbot-event-id': event.eventId }, bodyDigest: event.digest,
        body: event.body, context: `${hook.name}${event.type ? `: ${event.type}` : ''}`, timestampMs: event.receivedAt,
      },
    });
    return result === 'ok' ? 'completed' : result === 'error' || result === 'interrupted' ? 'failed' : 'skipped';
  }

  async function runAutomationWebhookEvent(claimed) {
    const { event } = claimed;
    const definitions = await transcript.getAgentAutomations(event.agentId);
    const automation = definitions.find(item => item.id === event.localId);
    if (!automation?.isEnabled || !hasWebhookTrigger(automation.trigger)) return 'skipped';
    const result = await transcript.runServerAutomationForEvent({
      agentId: event.agentId, automation, runUuid: event.runUuid,
      event: {
        source: 'webhook',
        headers: event.headers ?? {},
        bodyDigest: event.digest,
        body: event.body ?? '',
        context: event.context || automation.name,
        timestampMs: event.receivedAt,
      },
    });
    return result === 'ok' ? 'completed' : result === 'error' || result === 'interrupted' ? 'failed' : 'skipped';
  }

  const channels = [
    { name: 'webhooks', run: runHookEvent, agentOf: claimed => claimed.hook?.agentId },
    { name: 'automation-webhooks', run: runAutomationWebhookEvent, agentOf: claimed => claimed.event.agentId },
  ];

  async function runClaimed(channel, claimed, key) {
    const { event } = claimed;
    let outcome = 'skipped', detail = '';
    try {
      outcome = await channel.run(claimed);
    } catch (error) {
      outcome = 'failed';
      detail = String(error?.message ?? error);
    }
    const finish = { channel: channel.name, payload: { worker, id: event.id, runUuid: event.runUuid, state: outcome, detail } };
    try {
      await call(finish.channel, 'finish', finish.payload);
      owned.delete(key);
    } catch (error) {
      // The service keeps the event running for this worker; the next round retries before claiming.
      pendingFinish.set(key, finish);
      context.host.log(`[webhooks] ${error.message}`);
    }
  }

  // One run at a time per Bot, in claim order; different Bots run side by side.
  function admit(lane, task) {
    const run = (lanes.get(lane) ?? Promise.resolve()).then(task)
      .catch(error => context.host.log(`[webhooks] ${error?.message ?? error}`));
    lanes.set(lane, run);
    round?.runs.push(run);
    void run.then(() => {
      if (lanes.get(lane) === run) lanes.delete(lane);
      requestClaims();
    });
  }

  async function claimNext(channel) {
    const mine = [...owned.values()];
    const claimed = await call(channel.name, 'claim', {
      worker,
      holding: mine.filter(item => item.channel === channel.name).map(item => item.id),
      busyAgents: [...new Set(mine.map(item => item.agentId).filter(Boolean))],
    });
    if (!claimed || stopped) return false;
    const { event } = claimed, key = `${channel.name}:${event.id}`;
    // A response lost after claiming remains owned by this worker; execution starts only here.
    // An older service also hands back an event this worker already runs instead of a new one.
    if (owned.has(key)) return false;
    const agentId = channel.agentOf(claimed);
    owned.set(key, { channel: channel.name, id: event.id, agentId });
    admit(agentId ?? key, () => runClaimed(channel, claimed, key));
    return true;
  }

  async function claimEvents() {
    for (const [key, { channel, payload }] of pendingFinish) {
      await call(channel, 'finish', payload);
      pendingFinish.delete(key);
      owned.delete(key);
    }
    const ready = typeof turnExecution?.isRunReady === 'function' ? await turnExecution.isRunReady() : false;
    if (!ready || stopped || suspended) return;
    // Alternate channels so neither starves the other. Claims stay sequential, so each request
    // lists exactly the events this worker already holds.
    for (let idle = 0; idle < channels.length && lanes.size < WEBHOOK_RUN_CONCURRENCY && !stopped && !suspended;) {
      const channel = channels[nextChannel];
      nextChannel = (nextChannel + 1) % channels.length;
      idle = await claimNext(channel) ? 0 : idle + 1;
    }
  }

  function requestClaims() {
    if (stopped || suspended) return;
    if (round) { claimAgain = true; return; }
    const current = { runs: [] };
    round = current;
    current.claiming = (async () => {
      try {
        do {
          claimAgain = false;
          await claimEvents();
        } while (claimAgain && !stopped && !suspended);
      } catch (error) { context.host.log(`[webhooks] ${error.message}`); }
      finally { round = null; }
    })();
    current.done = current.claiming.then(() => Promise.all(current.runs));
  }

  /** Claims what may start now; settles when that round's claims and the runs it started are done. */
  function tick() {
    requestClaims();
    return round?.done ?? Promise.resolve();
  }

  async function getWebhookCredential({ agentId, localId }) {
    const definitions = await transcript.getAgentAutomations(agentId);
    const automation = definitions.find(item => item.id === localId);
    if (!automation) throw new Error(`Automation not found: ${localId}`);
    if (!hasWebhookTrigger(automation.trigger)) throw new Error(`Automation is not webhook-triggered: ${localId}`);
    const credential = await call('automation-webhooks', 'credential', {
      agentId, localId, createdAt: automation.createdAt,
    });
    const origin = publicOrigin(process.env.ROKBOT_PUBLIC_URL ?? process.env.GROKBOT_PUBLIC_URL, baseOrigin);
    return { url: `${origin}/automations/webhook/${credential.automationId}`, key: credential.key };
  }

  timer = setInterval(() => void tick(), interval); timer.unref();
  const api = {
    tick,
    getWebhookCredential,
    suspend() { suspended = true; },
    resume() { suspended = false; void tick(); },
    async close() {
      stopped = true; clearInterval(timer);
      // Nothing new is claimed; events already claimed still run and finish.
      while (round || lanes.size) await Promise.allSettled([round?.claiming, ...lanes.values()]);
      await mappings.tail;
    },
  };
  context.onStop(() => api.close()); void tick(); return api;
}
