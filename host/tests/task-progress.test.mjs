import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  createTaskProgressHub,
  computeActiveProgress,
  selectCurrentTasks,
  STALE_IN_PROGRESS_MS,
  STALE_OPEN_MS,
} from '../runtime/task-progress.mjs';
import { createLocalTrackedTasksPort, publishAutomationsForSession } from '../runtime/local-state-tools.mjs';
import { createListArrangement } from '../runtime/list-arrangement.mjs';
import { scopeEventFrame } from '../server/event-frame-filter.mjs';

test('computeActiveProgress summarizes open tasks, blocked cards, and live workers', () => {
  assert.equal(computeActiveProgress({ tasks: [], workers: [], isRunning: false }), null);

  const working = computeActiveProgress({
    tasks: [
      { key: 'T-1', title: 'Collect specs', status: 'done' },
      { key: 'T-2', title: 'Compare prices', status: 'in_progress' },
      { key: 'T-3', title: 'Summarize report', status: 'queued' },
    ],
    workers: [{ kind: 'subagent', workId: 'w-1', status: 'running', title: 'Fetch hotel rates', lastActivity: 'Reading booking page' }],
    isRunning: true,
    updatedAtMs: 1000,
  });
  assert.equal(working.phase, 'working');
  assert.equal(working.done, 1);
  assert.equal(working.total, 3);
  assert.equal(working.runningWorkers, 1);
  assert.match(working.summary, /1\/3 · Compare prices/);

  const blocked = computeActiveProgress({
    tasks: [{ key: 'T-1', title: 'Confirm hotel choice', status: 'for_review' }],
    workers: [],
    isRunning: false,
  });
  assert.equal(blocked.phase, 'blocked');
  assert.match(blocked.summary, /待确认 · Confirm hotel choice/);
});

test('createTaskProgressHub aggregates tracked tasks + live workers, mutates, and emits SSE events', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rokbot-task-progress-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const events = [];
  const rosterRefreshes = [];
  const subListeners = new Set();
  const fakeTm = {
    roster: {
      listAgentsSync: () => [{ id: 'bot-1', name: 'Muse Ops', isRunning: false }],
      emitAgentUpdate: (id) => rosterRefreshes.push(id),
    },
    rokbotBackgroundRecovery: {
      subscribe: (fn) => { subListeners.add(fn); return () => subListeners.delete(fn); },
      getLiveWork: (id) => id === 'bot-1'
        ? [{ agentId: 'bot-1', kind: 'subagent', workId: 'sub-9', title: 'Scrape prices', status: 'running', elapsedMs: 12000, toolCallCount: 4, lastActivity: 'Searching', stalled: false }]
        : [],
      abortWorker: (_id, workId) => ({ ok: true, abortedLive: true, workId }),
    },
  };

  const hub = createTaskProgressHub({
    tm: fakeTm,
    resolveAgentDir: () => dir,
    rosterRefresh: (id) => fakeTm.roster.emitAgentUpdate(id),
    runWake: async () => 'delivered',
  });
  t.after(() => hub.dispose());
  hub.subscribe((frame) => events.push(frame));

  const port = createLocalTrackedTasksPort({
    library: {},
    agentDir: dir,
    onChange: () => hub.notifyTasksChanged('bot-1'),
  });
  const createTool = port.tools.find((tool) => tool.name === 'CreateTrackedTasks');
  await createTool.execute({}, null, (async function* () {
    yield JSON.stringify({ tasks: [{ title: 'Step A', status: 'in_progress' }, { title: 'Step B', status: 'queued' }] });
  })());

  const snap = hub.getSnapshot('bot-1');
  assert.equal(snap.tasks.length, 2);
  assert.equal(snap.workers.length, 1);
  assert.equal(snap.activeProgress.total, 2);
  assert.equal(snap.activeProgress.done, 0);

  const mutated = hub.mutateTask('bot-1', { op: 'update', key: 'T-1', status: 'done' });
  assert.equal(mutated.ok, true);
  assert.equal(mutated.snapshot.activeProgress.done, 1);

  const nudgeRes = await hub.nudge('bot-1', { kind: 'status' });
  assert.equal(nudgeRes.ok, true);
  assert.equal(nudgeRes.outcome, 'delivered');

  const abortRes = await hub.nudge('bot-1', { kind: 'cancel_worker', workId: 'sub-9' });
  assert.equal(abortRes.ok, true);
  assert.equal(abortRes.abortedLive, true);

  await new Promise((r) => setTimeout(r, 90));
  assert.ok(events.some((e) => e.channel === 'task-progress' && e.payload?.agentId === 'bot-1'));
  assert.ok(rosterRefreshes.includes('bot-1'));
});

test('list-arrangement attaches activeProgress and event-frame-filter isolates task-progress SSE per tenant', async () => {
  const arrangement = createListArrangement({
    readTail: async () => [],
    readTaskSummary: (id) => (id === 'bot-a' ? { summary: '1/2 · Step 2', phase: 'working', done: 1, total: 2 } : null),
  });
  const decorated = await arrangement.decorateAll([{ id: 'bot-a' }, { id: 'bot-b' }]);
  assert.equal(decorated[0].activeProgress.summary, '1/2 · Step 2');
  assert.equal(decorated[1].activeProgress ?? null, null);

  const canAccess = (id) => id === 'bot-a';
  const allowedFrame = scopeEventFrame({ channel: 'task-progress', payload: { agentId: 'bot-a', activeProgress: { done: 1 } } }, { canAccess, isPrimary: false });
  const deniedFrame = scopeEventFrame({ channel: 'task-progress', payload: { agentId: 'bot-b', activeProgress: { done: 1 } } }, { canAccess, isPrimary: false });
  assert.ok(allowedFrame);
  assert.equal(deniedFrame, null);
});

test('selectCurrentTasks and computeActiveProgress exclude done, canceled, and stale tasks, and pick newest first', async (t) => {
  const now = 1_800_000_000_000;
  const tasks = [
    { key: 'T-1', title: 'Old Done', status: 'done', updatedAtMs: now - STALE_OPEN_MS - 1000 },
    { key: 'T-2', title: 'Recent Done', status: 'done', updatedAtMs: now - 60_000 },
    { key: 'T-3', title: 'Canceled', status: 'canceled', updatedAtMs: now - 30_000 },
    { key: 'T-4', title: 'Stale Idle InProgress', status: 'in_progress', updatedAtMs: now - STALE_IN_PROGRESS_MS - 1000 },
    { key: 'T-5', title: 'Stale Old Review', status: 'for_review', updatedAtMs: now - STALE_OPEN_MS - 1000 },
    { key: 'T-6', title: 'Active Earlier', status: 'in_progress', updatedAtMs: now - 120_000 },
    { key: 'T-7', title: 'Active Latest', status: 'in_progress', updatedAtMs: now - 10_000 },
  ];
  const current = selectCurrentTasks(tasks, { nowMs: now, isRunning: false, workers: [] });
  assert.deepEqual(current.map((x) => x.key), ['T-7', 'T-6']);

  // While a live run is active, recently paused in_progress (>6h but <=24h) still remains visible
  const whileRunning = selectCurrentTasks(tasks, { nowMs: now, isRunning: true, workers: [] });
  assert.deepEqual(whileRunning.map((x) => x.key), ['T-7', 'T-6', 'T-4']);

  const ap = computeActiveProgress({ tasks, workers: [], isRunning: false, nowMs: now });
  assert.equal(ap.done, 1);
  assert.equal(ap.total, 3);
  assert.match(ap.summary, /1\/3 · Active Latest/);

  // Snapshot returns only current open tasks (never historical done/stale)
  const dir = await mkdtemp(join(tmpdir(), 'rokbot-tp-cur-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let tick = now;
  const hub = createTaskProgressHub({ tm: {}, resolveAgentDir: () => dir, now: () => tick });
  t.after(() => hub.dispose());
  const port = createLocalTrackedTasksPort({ library: {}, agentDir: dir, onChange: () => hub.notifyTasksChanged('b1') });
  const createTool = port.tools.find((x) => x.name === 'CreateTrackedTasks');
  await createTool.execute({}, null, (async function* () {
    yield JSON.stringify({ tasks: [{ title: 'Done Step', status: 'done' }, { title: 'Live Step', status: 'in_progress' }] });
  })());
  tick = Date.now() + 1000;
  const snap = hub.getSnapshot('b1');
  assert.deepEqual(snap.tasks.map((x) => x.title), ['Live Step']);
  assert.equal(snap.archivedCount, 1);
});

test('publishAutomationsForSession broadcasts even when session is not Host activeSession', () => {
  const published = [];
  const emitted = [];
  const fakeTm = {
    sessions: { activeSession: { id: 'other-bot' } },
    automationRuntime: {
      publishAutomations: (agentId, automations) => published.push({ agentId, automations }),
      emitAutomations: (s) => emitted.push(s.id),
    },
  };
  const session = { id: 'bg-bot', automations: { list: () => [{ id: 'r1', isEnabled: true }] } };
  publishAutomationsForSession(fakeTm, session);
  assert.equal(emitted.length, 0);
  assert.deepEqual(published, [{ agentId: 'bg-bot', automations: [{ id: 'r1', isEnabled: true }] }]);
});

test('getSnapshot merges runner.getActivitySnapshot() lines even when noteActivity has prior entries', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rokbot-tp-act-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const hub = createTaskProgressHub({
    tm: {
      roster: { listAgentsSync: () => [{ id: 'b1', name: 'Bot 1', isRunning: true }] },
      runnerRegistry: {
        peekRunner: (id) => (id === 'b1' ? { getActivitySnapshot: () => ['Reading server.mjs', 'Running grep'] } : null),
      },
    },
    resolveAgentDir: () => dir,
  });
  t.after(() => hub.dispose());
  hub.noteActivity('b1', { kind: 'message', label: '收到用户消息' });
  const snap = hub.getSnapshot('b1');
  assert.deepEqual(
    snap.activity.map((x) => x.label),
    ['收到用户消息', 'Reading server.mjs', 'Running grep'],
  );
});
