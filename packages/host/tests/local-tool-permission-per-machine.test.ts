import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHostServer, type HostServer } from '../src/server/app.js';

const servers: HostServer[] = [];
const tmpDirs: string[] = [];

afterEach(async () => {
  await Promise.allSettled(servers.splice(0).map((s) => s.stop()));
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function setupServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-perm-machine-'));
  tmpDirs.push(dataDir);
  const server = createHostServer({ dataDir, port: 0, forceDemoLlm: true });
  servers.push(server);
  server.auth.setupFirstRun({ username: 'admin', password: 'password123' });
  await server.start(false);

  const admin = server.db.getUserByUsername('admin')!;
  const { token } = server.auth.pair(
    { deviceName: 'Test Desktop', platform: 'desktop', clientDeviceId: 'desk-test', password: 'password123' },
    server.url,
  );
  return { server, admin, token };
}

describe('Per-machine localToolPermission storage and resolution', () => {
  it('stores localToolPermissionMachineId under localToolPermissionByMachineId without mutating global default or leaking scalar key', async () => {
    const { server, admin } = await setupServer();

    // Seed a legacy stray key to ensure cleanup too.
    server.db.setJsonScope('global', {
      localToolPermission: 'ask',
      localToolPermissionMachineId: 'stale-id',
      localToolPermissionByMachineId: {
        'win-legacy-1': 'always',
      },
    });

    const result = server.db.setHostSettings(admin.id, 'admin', {
      localToolPermission: 'always',
      localToolPermissionMachineId: '4cbed630ec079a1b0f6f70e6276eef32',
    });

    expect(result.fields).toContain('localToolPermissionByMachineId');
    expect(result.fields).not.toContain('localToolPermission');
    expect(result.fields).not.toContain('localToolPermissionMachineId');

    const globalRaw = server.db.getJsonScope<Record<string, unknown>>('global', {});
    expect(globalRaw.localToolPermission).toBe('ask');
    expect(globalRaw.localToolPermissionMachineId).toBeUndefined();
    expect(globalRaw.localToolPermissionByMachineId).toEqual({
      'win-legacy-1': 'always',
      '4cbed630ec079a1b0f6f70e6276eef32': 'always',
    });
  });

  it('resolves CUA tool approval and /local/computers per registered machineId with global fallback', async () => {
    const { server, admin, token } = await setupServer();

    for (const comp of [
      { id: 'desk-always', label: 'Win Always', platform: 'win32' },
      { id: 'desk-never', label: 'Mac Never', platform: 'darwin' },
      { id: 'desk-default', label: 'Linux Default', platform: 'linux' },
    ]) {
      const reg = await fetch(`${server.url}/local/computers/register`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...comp, cuaEnabled: true }),
      });
      expect(reg.status).toBe(201);
    }

    server.db.setHostSettings(admin.id, 'admin', {
      localToolPermission: 'always',
      localToolPermissionMachineId: 'desk-always',
    });
    server.db.setHostSettings(admin.id, 'admin', {
      localToolPermission: 'never',
      localToolPermissionMachineId: 'desk-never',
    });

    const allowCheck = server.kernel.tools.checkAutoReview(
      'main',
      admin.id,
      'plg_cua_driver_local_exec',
      { computerId: 'desk-always', command: 'echo ok' },
    );
    expect(allowCheck.required).toBe(false);
    expect(allowCheck.blocked).not.toBe(true);

    const denyCheck = server.kernel.tools.checkAutoReview(
      'main',
      admin.id,
      'plg_cua_driver_local_exec',
      { computerId: 'desk-never', command: 'echo no' },
    );
    expect(denyCheck.blocked).toBe(true);

    const askCheck = server.kernel.tools.checkAutoReview(
      'main',
      admin.id,
      'plg_cua_driver_local_exec',
      { computerId: 'desk-default', command: 'echo ask' },
    );
    expect(askCheck.required).toBe(true);
    expect(askCheck.blocked).not.toBe(true);

    const listRes = await fetch(`${server.url}/local/computers`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      computers: Array<{ id: string; localToolPermission?: string }>;
    };
    const byId = new Map(listJson.computers.map((c) => [c.id, c.localToolPermission]));
    expect(byId.get('desk-always')).toBe('always');
    expect(byId.get('desk-never')).toBe('never');
    expect(byId.get('desk-default')).toBe('ask');
  });
});
