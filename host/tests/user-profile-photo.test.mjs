import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';

import { Profile } from '../server/profile.mjs';
import {
  PROFILE_PHOTO_RPC_PATH,
  PROFILE_RPC_PATH,
  USER_PROFILE_PHOTO_KIND,
  UserProfilePhoto,
  clientProfile,
} from '../server/user-profile-photo.mjs';


// The Android 1.27 avatar page's Done (SetGrokBotUserProfilePhoto) and every screen's round avatar
// (GetGrokBotUserProfile + userProfileOf) had no Host route: the profile read failed, the avatar
// page's selfie state stayed "unreadable" and the save fell through to a 404. The Host profile
// (user-profile.json) is the one avatar every client shows, so both RPCs map onto it.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dependencies = fs.existsSync(path.join(HERE, '../server/node_modules/@msgpack/msgpack'));

/** A minimal valid PNG (IHDR + one IDAT row + IEND with correct CRCs), so validateAvatar accepts it. */
function png(width = 2, height = 2, seed = 0) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, seed)]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(row)), chunk('IEND', Buffer.alloc(0))]);
}
const dataUrl = bytes => `data:image/png;base64,${bytes.toString('base64')}`;

async function profileIn(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-profile-photo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, profile: await new Profile(dir).load() };
}

const origin = 'http://127.0.0.1:18080';
const photo = (profile, request = { headers: {} }) => new UserProfilePhoto({ profile, origin: () => origin }).save(request.input ?? {
  kind: USER_PROFILE_PHOTO_KIND, imageDataUrl: request.avatar,
}, { headers: { 'accept-language': request.language ?? 'zh-CN' } });

test('clientProfile maps the Host avatar to the client UserProfile shape', async t => {
  const { profile } = await profileIn(t);
  assert.deepEqual(clientProfile(profile.current(), { origin }), { displayName: '本地工作区' });
  await profile.save({ displayName: '本地工作区', avatarDataUrl: dataUrl(png()) }, { extra: { avatarVersion: 3 } });
  const value = clientProfile(profile.current(), { origin });
  assert.equal(value.displayName, '本地工作区');
  assert.deepEqual(value.selfie, { imageUrl: `${origin}/local/profile/avatar`, version: '3' });
  assert.equal(typeof value.selfieFirstSavedAtMs, 'number');
});

test('SetGrokBotUserProfilePhoto saves the generated avatar into user-profile.json (same record as /local/profile)', async t => {
  const { dir, profile } = await profileIn(t);
  const saved = await photo(profile, { avatar: dataUrl(png(4, 4, 10)) });
  assert.equal(saved.profile.selfie.imageUrl, `${origin}/local/profile/avatar`);
  assert.equal(saved.profile.selfie.version, '1');
  const stored = JSON.parse(fs.readFileSync(path.join(dir, 'user-profile.json'), 'utf8'));
  assert.ok(stored.avatarDataUrl.startsWith('data:image/png;base64,'));
  assert.equal(stored.avatarVersion, 1);
  assert.ok(Date.parse(stored.updatedAt) > 0, 'updatedAt moves with the save');

  // A second save bumps the version, so every client's image cache key changes.
  const again = await photo(profile, { avatar: dataUrl(png(4, 4, 20)) });
  assert.equal(again.profile.selfie.version, '2');

  // The same avatar is what GET /local/profile and the avatar image route report.
  assert.equal(profile.current().avatarDataUrl, `data:image/png;base64,${png(4, 4, 20).toString('base64')}`);
});

test('saving the same photo twice does not bump the version again', async t => {
  const { profile } = await profileIn(t);
  const value = dataUrl(png());
  await photo(profile, { avatar: value });
  const same = await photo(profile, { avatar: value });
  assert.equal(same.profile.selfie.version, '1');
});

test('an empty imageDataUrl clears the avatar and keeps the display name', async t => {
  const { profile } = await profileIn(t);
  await profile.save({ displayName: 'Dana', avatarDataUrl: dataUrl(png()) }, { extra: { avatarVersion: 1 } });
  const cleared = await photo(profile, { avatar: '' });
  assert.equal(cleared.profile.selfie, undefined);
  assert.equal(cleared.profile.displayName, 'Dana');
  assert.equal(profile.current().avatarDataUrl, null);
});

test('invalid avatar data is a readable 400 naming the formats, never a silent success', async t => {
  const { profile } = await profileIn(t);
  for (const [avatar, zh, en] of [
    ['data:image/gif;base64,R0lGODlhAQABAAAAACw=', /PNG、JPEG 或 WebP/, /PNG, JPEG or WebP/],
    ['data:image/png;base64,AAAA', /PNG、JPEG 或 WebP/, /PNG, JPEG or WebP/],
    [`data:image/png;base64,${Buffer.alloc(3 * 1024 * 1024, 1).toString('base64')}`, /2 MiB/, /2 MiB/],
  ]) {
    await assert.rejects(photo(profile, { avatar }), error => {
      assert.ok([400, 413].includes(error.status), `status ${error.status}`);
      assert.match(error.message, zh);
      return true;
    });
    await assert.rejects(photo(profile, { avatar, language: 'en-US' }), error => {
      assert.match(error.message, en);
      return true;
    });
  }
  await assert.rejects(photo(profile, { input: { kind: 'OTHER', imageDataUrl: '' } }),
    error => error.status === 400 && /头像类型/.test(error.message));
  assert.equal(profile.current().avatarDataUrl, null);
});

test('the committed sources route both RPCs and keep the avatar image behind the Host', async () => {
  const index = fs.readFileSync(path.join(HERE, '../server/index.mjs'), 'utf8');
  assert.match(index, /PROFILE_RPC_PATHS\.includes\(path\)/);
  assert.match(index, /userProfilePhoto\.route\(request, response\)/);
  assert.match(index, /path === "\/local\/profile\/avatar"/);
  // The avatar is only shared through the Host: imageUrl never carries a cloud or data URL.
  assert.doesNotMatch(clientProfile({ displayName: 'x', avatarDataUrl: dataUrl(png()) }, { origin }).selfie.imageUrl, /^data:/);
  assert.equal(PROFILE_RPC_PATH, '/aiserver.v1.GrokBotService/GetGrokBotUserProfile');
  assert.equal(PROFILE_PHOTO_RPC_PATH, '/aiserver.v1.GrokBotService/SetGrokBotUserProfilePhoto');
});

test('serveAvatar answers the stored bytes with their type, and 404 before any avatar', t => {
  const bytes = png(3, 3, 7);
  const respond = value => {
    const out = { headers: null, body: null };
    const response = { writeHead: (status, headers) => { out.status = status; out.headers = headers; }, end: body => { out.body = body; } };
    clientProfile(value, { origin });
    new UserProfilePhoto({ profile: { current: () => value } }).serveAvatar(response);
    return out;
  };
  const found = respond({ displayName: 'x', avatarDataUrl: dataUrl(bytes) });
  assert.equal(found.status, 200);
  assert.equal(found.headers['content-type'], 'image/png');
  assert.ok(Buffer.from(found.body).equals(bytes));
  const missing = respond({ displayName: 'x', avatarDataUrl: null });
  assert.equal(missing.status, 404);
});

async function listen(t, handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function startHost(t, dir) {
  const { createSelfHostServer } = await import('../server/index.mjs');
  const coreUrl = await listen(t, (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('null'); });
  const host = await createSelfHostServer({ dataDir: dir, hostUrl: coreUrl, vncUrl: coreUrl, forkVncUrl: coreUrl,
    internalToken: 'c'.repeat(40), speechEnv: {} });
  await host.start(0, '127.0.0.1');
  t.after(async () => { await host.close(); await rm(dir, { recursive: true, force: true }); });
  await host.auth.setup(host.auth.setupKey, 'AdminPass123');
  const { token } = await host.auth.pair({ password: 'AdminPass123', deviceName: 'Phone', platform: 'desktop', clientKind: 'android' });
  return { origin: `http://127.0.0.1:${host.server.address().port}`, token, dir };
}

test('self-host server: the avatar page saves through SetGrokBotUserProfilePhoto and GetGrokBotUserProfile reads it back',
  { skip: !dependencies && 'run npm ci --prefix host/server' }, async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rokbot-profile-photo-e2e-'));
    const { origin, token } = await startHost(t, dir);
    const json = { 'content-type': 'application/json' };
    const auth = { ...json, authorization: `Bearer ${token}`, accept: 'application/json' };

    // Unpaired callers get the device error, never the profile.
    for (const [method, path] of [['GET', PROFILE_RPC_PATH], ['POST', PROFILE_PHOTO_RPC_PATH]])
      assert.equal((await fetch(`${origin}${path}`, { method, headers: json, body: method === 'POST' ? '{}' : undefined })).status, 401);

    const before = await fetch(`${origin}${PROFILE_RPC_PATH}`, { method: 'POST', headers: auth, body: '{}' });
    assert.equal(before.status, 200);
    assert.deepEqual(await before.json(), { profile: { displayName: '本地工作区' } });

    // Done on the generated avatar: a PNG the client rendered (what toAvatarPNG produces).
    const avatar = dataUrl(png(8, 8, 3));
    const saved = await fetch(`${origin}${PROFILE_PHOTO_RPC_PATH}`, { method: 'POST', headers: auth,
      body: JSON.stringify({ kind: USER_PROFILE_PHOTO_KIND, imageDataUrl: avatar }) });
    assert.equal(saved.status, 200);
    const profile = (await saved.json()).profile;
    assert.deepEqual(profile.selfie, { imageUrl: `${origin}/local/profile/avatar`, version: '1' });
    assert.ok(profile.selfieFirstSavedAtMs > 0);

    // Every screen: GET user profile -> selfie -> the Host serves those exact bytes.
    const read = await fetch(`${origin}${PROFILE_RPC_PATH}`, { headers: auth }).then(response => response.json());
    assert.deepEqual(read.profile.selfie, profile.selfie);
    const image = await fetch(read.profile.selfie.imageUrl, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.ok(Buffer.from(await image.arrayBuffer()).equals(png(8, 8, 3)));
    assert.equal((await fetch(read.profile.selfie.imageUrl)).status, 401, 'the avatar needs the device credential');

    // The same avatar is the web/desktop profile (one record: user-profile.json).
    const local = await fetch(`${origin}/local/profile`, { headers: auth }).then(response => response.json());
    assert.equal(local.avatarDataUrl, avatar);
    assert.equal(local.avatarVersion, 1);

    // Loading the avatar page again no longer shows "unreadable".
    const again = await fetch(`${origin}${PROFILE_RPC_PATH}`, { method: 'POST', headers: auth, body: '{}' })
      .then(response => response.json());
    assert.equal(again.profile.selfie.imageUrl, `${origin}/local/profile/avatar`);

    // A rejected photo answers with the reason, not a silent 200, and leaves the saved avatar alone.
    const bad = await fetch(`${origin}${PROFILE_PHOTO_RPC_PATH}`, { method: 'POST', headers: { ...auth, 'accept-language': 'en-US' },
      body: JSON.stringify({ kind: USER_PROFILE_PHOTO_KIND, imageDataUrl: 'data:image/png;base64,AAAA' }) });
    assert.equal(bad.status, 400);
    assert.equal(bad.headers.get('x-rokbot-error'), 'profile-type');
    const badBody = await bad.json();
    assert.match(badBody.error.error, /PNG, JPEG or WebP/);
    assert.equal((await fetch(`${origin}/local/profile`, { headers: auth }).then(response => response.json())).avatarDataUrl, avatar);

    // Clearing from the same panel removes it again.
    const cleared = await fetch(`${origin}${PROFILE_PHOTO_RPC_PATH}`, { method: 'POST', headers: auth,
      body: JSON.stringify({ kind: USER_PROFILE_PHOTO_KIND, imageDataUrl: '' }) }).then(response => response.json());
    assert.equal(cleared.profile.selfie, undefined);
    assert.equal((await fetch(read.profile.selfie.imageUrl, { headers: auth })).status, 404);
  });
