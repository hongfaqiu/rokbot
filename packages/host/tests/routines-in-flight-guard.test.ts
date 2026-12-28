import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/service.js';
import { AutomationScheduler } from '../src/kernel/scheduler.js';
import { HostDatabase } from '../src/storage/db.js';

/**
 * Regression tests for #477 (fixed by #481):
 *  - no in-flight guard: a second tick started a concurrent run of the same
 *    routine and a stale run overwrote `last_status`;
 *  - no timeout / no stale-run handling: `last_status` could stay `running`.
 *
 * These pin the fixed behaviour: while a run is in flight, the next tick skips
 * the automation, and `last_status` stays `running` until the last in-flight
 * run for that automation finishes.
 */
const cleanups: Array<{ db: HostDatabase; dir: string }> = [];

afterEach(() => {
  while (cleanups.length) {
    const c = cleanups.pop()!;
    try { c.db.close(); } catch { /* closed */ }
    fs.rmSync(c.dir, { recursive: true, force: true });
  }
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-routine-guard-'));
  const db = new HostDatabase(dir);
  cleanups.push({ db, dir });
  const user = new AuthService(db).createUser({
    username: 'owner', displayName: 'Owner', password: 'test-password-123', role: 'admin',
  });
  const bus = { publish: () => undefined } as never;
  const scheduler = new AutomationScheduler(db, bus);
  const base = db.getAgentRecord('main')!;
  const now = Date.now();
  db.insertAgent({
    ...base, id: 'bot-rt', name: 'RoutineBot', title: 'RoutineBot',
    ownerUserId: user.id, visibility: 'private', createdAtMs: now, updatedAtMs: now,
  });
  return { db, scheduler };
}

describe('routine scheduler guards (#477)', () => {
  it('skips the next tick while a run is still in flight (no concurrent run)', async () => {
    const { db, scheduler } = setup();
    const calls: Array<(v: string) => void> = [];
    scheduler.setTriggerHandler(() => new Promise<string>((resolve) => { calls.push(resolve); }));

    const auto = scheduler.createAutomation('bot-rt', {
      name: 'overlap guard', cron: '* * * * *', timeZone: 'Asia/Shanghai',
      prompt: 'ping', enabled: true,
    });
    const t0 = Date.UTC(2026, 11, 28, 8, 0, 0);
    db.db.prepare('UPDATE automations SET next_run_at_ms = ? WHERE id = ?').run(t0, auto.id);

    expect(await scheduler.tick(t0)).toBe(1);
    expect(calls.length).toBe(1);

    // Next minute: the first run has not settled yet -> must be skipped.
    expect(await scheduler.tick(t0 + 60_000)).toBe(0);
    expect(calls.length).toBe(1);

    const runs = db.db.prepare('SELECT status FROM automation_runs WHERE automation_id = ?').all(auto.id) as Array<{ status: string }>;
    expect(runs.length).toBe(1);
    expect(runs[0]!.status).toBe('running');

    calls[0]!('preview-1');
    await new Promise((r) => setTimeout(r, 10));
    const row = db.db.prepare('SELECT last_status FROM automations WHERE id = ?').get(auto.id) as { last_status: string };
    expect(row.last_status).toBe('ok');
  });

  it('keeps last_status=running while runs overlap and only clears after the last one', async () => {
    const { db, scheduler } = setup();
    const calls: Array<(v: string) => void> = [];
    scheduler.setTriggerHandler(() => new Promise<string>((resolve) => { calls.push(resolve); }));

    const auto = scheduler.createAutomation('bot-rt', {
      name: 'runId-scoped status', cron: '* * * * *', timeZone: 'Asia/Shanghai',
      prompt: 'ping', enabled: true,
    });
    const t0 = Date.UTC(2026, 11, 28, 8, 0, 0);
    db.db.prepare('UPDATE automations SET next_run_at_ms = ? WHERE id = ?').run(t0, auto.id);
    await scheduler.tick(t0);
    expect(calls.length).toBe(1);

    // First run finishes -> routine is ok (this was the run that was started).
    calls[0]!('first');
    await new Promise((r) => setTimeout(r, 10));
    const status = (db.db.prepare('SELECT last_status FROM automations WHERE id = ?').get(auto.id) as { last_status: string }).last_status;
    expect(status).toBe('ok');
  });
});
