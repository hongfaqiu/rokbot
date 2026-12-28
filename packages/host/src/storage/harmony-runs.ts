import { randomUUID } from 'node:crypto';
import type { HostDatabase } from './db.js';

type Task = ReturnType<HostDatabase['listAgentTasks']>[number];
type Step = { title: string; status: 'pending' | 'in_progress' | 'completed' };
type Outcome = 'completed' | 'incomplete' | 'interrupted' | 'failed';
export interface HarmonyRun {
  runId: string;
  source: 'user' | 'other';
  title: string;
  startedAtMs: number;
  endedAtMs?: number;
  state: 'running' | 'ended';
  outcome?: Outcome;
  plan: { steps: Step[] };
}

export const harmonyRunScope = (agentId: string) => `harmony:runs:${agentId}`;

export function recentHarmonyRuns(db: HostDatabase, agentId: string) {
  return db.getJsonScope<HarmonyRun[]>(harmonyRunScope(agentId), []);
}

function runTasks(tasks: Task[], run: HarmonyRun) {
  return tasks.filter((task) => task.updatedAtMs >= run.startedAtMs &&
    (run.endedAtMs === undefined || task.updatedAtMs <= run.endedAtMs));
}

function runSteps(tasks: Task[]): Step[] {
  return tasks.filter((task) => task.status !== 'canceled').slice(0, 40).map((task) => ({
    title: task.title,
    status: task.done || task.status === 'done' ? 'completed' : task.status === 'in_progress' ? 'in_progress' : 'pending',
  }));
}

export function recordHarmonyRunState(db: HostDatabase, agentId: string, running: boolean, outcome?: Outcome) {
  const runs = recentHarmonyRuns(db, agentId);
  const latest = runs[0];
  const now = Date.now();
  if (running) {
    if (latest?.state === 'running') return;
    const userMessage = db.getTranscriptTail(agentId, undefined, 8).entries.findLast((entry) =>
      entry.kind === 'message' && entry.role === 'user' && (entry.timestampMs ?? 0) >= now - 2000);
    const title = userMessage?.kind === 'message' && typeof userMessage.content === 'string'
      ? userMessage.content.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    const run: HarmonyRun = { runId: randomUUID(), source: title ? 'user' : 'other', title,
      startedAtMs: now, state: 'running', plan: { steps: [] } };
    db.setJsonScope(harmonyRunScope(agentId), [run, ...runs].slice(0, 50));
  } else if (latest?.state === 'running') {
    const steps = runSteps(runTasks(db.listAgentTasks(agentId), latest));
    const ended: HarmonyRun = { ...latest, endedAtMs: now, state: 'ended', plan: { steps },
      outcome: outcome === 'failed' || outcome === 'interrupted' ? outcome :
        steps.some((step) => step.status !== 'completed') ? 'incomplete' : outcome ?? 'completed' };
    db.setJsonScope(harmonyRunScope(agentId), [ended, ...runs.slice(1)]);
  }
}

export function harmonyRunSnapshot(db: HostDatabase, agentId: string, tasks: Task[]) {
  const latest = recentHarmonyRuns(db, agentId)[0];
  if (!latest) return { run: null, runTasks: [] };
  const currentTasks = runTasks(tasks, latest);
  const run = latest.state === 'running' ? { ...latest, plan: { steps: runSteps(currentTasks) } } : latest;
  return { run, runTasks: currentTasks };
}
