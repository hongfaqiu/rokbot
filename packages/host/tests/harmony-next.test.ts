import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHostServer } from '../src/server/app.js';
import { recentHarmonyRuns } from '../src/storage/harmony-runs.js';

describe('HarmonyOS NEXT on the TypeScript Host', () => {
  it('pairs once, preserves native identity, and serves authenticated, signed update ranges', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-harmony-'));
    const delivered: Array<Record<string, unknown>> = [];
    const host = createHostServer({
      dataDir: dir, port: 0, forceDemoLlm: true,
      fetchImpl: async (input, options) => {
        if (!input.startsWith('https://push-api.cloud.huawei.com/')) throw new Error('unexpected remote request');
        delivered.push(JSON.parse(String(options.body)) as Record<string, unknown>);
        return Response.json({ code: '80000000' });
      },
    });
    try {
      const user = host.auth.setupFirstRun({ username: 'admin', password: 'harmony-test-password' });
      await host.start(false);
      const call = (endpoint: string, init?: RequestInit) => fetch(host.url + endpoint, init);
      const csrf = { 'Content-Type': 'application/json', 'x-rokbot-csrf': '1' };
      const session = await call('/admin/api/login', { method: 'POST', headers: csrf,
        body: JSON.stringify({ username: 'admin', password: 'harmony-test-password' }) });
      expect(session.status).toBe(200);
      const admin = { ...csrf, Cookie: session.headers.get('set-cookie')!.split(';')[0]! };
      expect((await call('/admin/api/harmony/pairing', { method: 'POST' })).status).toBe(401);
      const pairing = await call('/admin/api/harmony/pairing', { method: 'POST', headers: admin });
      expect(pairing.status).toBe(201);
      const pair = await pairing.json() as { pairingKey: string; pairUri: string };
      expect(pair.pairingKey).toMatch(/^\d{6}$/);
      const qrKey = new URL(pair.pairUri).searchParams.get('key')!;
      const login = (key: string, clientKind = 'harmonyos') => call('/connect/pair', {
        method: 'POST', headers: csrf,
        body: JSON.stringify({ pairingKey: key, platform: 'desktop', clientKind, deviceName: 'Harmony', clientDeviceId: 'harmony-test' }),
      });
      expect((await login(qrKey, 'android')).status).toBe(410);
      const paired = await login(qrKey);
      expect(paired.status).toBe(201);
      const { token, deviceId } = await paired.json() as { token: string; deviceId: string };
      expect((await login(pair.pairingKey)).status).toBe(401);
      const device = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
      expect(await (await call('/connect/status', { headers: device })).json()).toMatchObject({ platform: 'harmonyos', connected: true });
      expect(host.boxManager.isHarmonyVncDevice(deviceId, user.id)).toBe(true);
      expect((await call('/local/exec/nodes', { headers: device })).status).toBe(403);

      const agents = await call('/api/listAgents', { method: 'POST', headers: device, body: '{}' });
      expect(agents.status).toBe(200);
      const [{ id }] = await agents.json() as Array<{ id: string }>;
      expect((await call('/local/boxes', { headers: device })).status).toBe(200);
      expect((await call('/local/bots/' + id + '/box', { headers: device })).status).toBe(200);
      host.db.updateAgentFields(id, { isRunning: true });
      host.db.mutateAgentTask(id, { op: 'create', title: 'Harmony progress test' });
      host.db.updateAgentFields(id, { isRunning: false });
      expect(await (await call('/local/tasks/' + id + '?history=1', { headers: device })).json()).toMatchObject({
        snapshot: { recentRuns: [{ state: 'ended', plan: { steps: [{ title: 'Harmony progress test' }] } }] },
      });
      const prompt = 'Hello from HarmonyOS';
      expect(await (await call('/api/sendPrompt', { method: 'POST', headers: device,
        body: JSON.stringify({ agentId: id, clientNonce: 'harmony-test-prompt-1', prompt }) })).json()).toMatchObject({ accepted: true });
      await host.kernel.drainAgent(id);
      expect(host.db.getTranscriptTail(id).entries.some((entry) => entry.kind === 'send-message')).toBe(true);
      const secret = { name: 'HARMONY_TEST', value: 'test-only-value' };
      expect((await call('/local/vault', { method: 'PUT', headers: device, body: JSON.stringify(secret) })).status).toBe(200);
      const list = await (await call('/local/vault', { headers: device })).text();
      expect(list).toContain(secret.name);
      expect(list).not.toContain(secret.value);

      const accountKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
      const push = await call('/admin/api/harmony/push', { method: 'PUT', headers: admin, body: JSON.stringify({
        serviceAccount: { projectId: 'test-project', keyId: 'test-key', subAccount: 'test-account', privateKey: accountKey },
      }) });
      expect(push.status).toBe(200);
      expect((await call('/local/device', { method: 'PUT', headers: device, body: JSON.stringify({
        kind: 'desktop', pushCapable: true, push: { provider: 'huawei', huaweiToken: 'test-device-token' },
      }) })).status).toBe(200);
      const message = { notificationId: 'same-event', title: 'RokBot', body: 'Test' };
      await host.push.dispatchToUserDevices(user.id, message);
      await host.push.dispatchToUserDevices(user.id, message);
      expect(delivered).toHaveLength(1);

      const upload = await call('/admin/api/harmony/releases?filename=test.hap&versionName=2.0.0&versionCode=200',
        { method: 'POST', headers: { ...admin, 'Content-Type': 'application/octet-stream' }, body: 'abcdef' });
      expect(upload.status).toBe(200);
      const feed = '/local/updates/harmony.json';
      expect((await call(feed)).status).toBe(401);
      const manifest = await (await call(feed, { headers: device })).json() as {
        schema: string; latest: { downloadUrl: string }; publicKeyPem: string; signature: string;
      };
      expect(manifest.schema).toBe('rokbot-harmony-update/v1');
      const fields = ['schema', 'track', 'available', 'versionName', 'versionCode', 'bundleName', 'sizeBytes',
        'sha256', 'releaseNotes', 'downloadUrl', 'appGalleryUrl', 'enterpriseInstallUrl', 'publishedAt',
        'version', 'build', 'bundleId', 'size', 'latest'];
      expect(verify('sha256', Buffer.from(JSON.stringify(manifest, fields)), createPublicKey(manifest.publicKeyPem),
        Buffer.from(manifest.signature, 'base64'))).toBe(true);
      const file = await fetch(manifest.latest.downloadUrl, { headers: { ...device, Range: 'bytes=1-3' } });
      expect(file.status).toBe(206);
      expect(await file.text()).toBe('bcd');
      expect(host.db.deleteAgents([id])).toEqual([id]);
      expect(recentHarmonyRuns(host.db, id)).toEqual([]);
    } finally {
      await host.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
