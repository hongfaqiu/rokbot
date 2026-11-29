// Regression for https://github.com/hongfaqiu/rokbot/issues/61: the "Bot 的电脑" viewer was pinned to
// :1 (the image's own desktop that box-doctor checks, noVNC 6080) while the session the Bot draws on
// is a later display (:2, :3, ... with noVNC 6080 + N), so the viewer showed an empty desktop.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createExecutionGateway, createViewerRouter } from '../deploy/execution-gateway.mjs';
import { ExecutionNode } from '../server/execution-node.mjs';
import {
  DesktopDisplayResolver, PROBE_COMMAND, displayNumberOf, isNovncResponse,
  novncPortForDisplay, parseProbeOutput, resolveSessionDisplay, withPort,
} from '../runtime/box-desktop-display.mjs';

const okResponse = (server = 'WebSockify Python/3.13.5') => ({
  status: 200, headers: new Headers({ server, 'content-type': 'text/html' }), body: null,
});
const probeReport = entries => ({ result: { case: 'success', value: { exitCode: 0, stdout: JSON.stringify({ ok: true, entries }) + '\n' } } });
const silent = () => {};

test('reads DISPLAY values the way the box writes them', () => {
  assert.equal(displayNumberOf(':2'), 2);
  assert.equal(displayNumberOf(':3.0'), 3);
  assert.equal(displayNumberOf('localhost:4'), 4);
  assert.equal(displayNumberOf('unix:5'), 5);
  assert.equal(displayNumberOf('3'), null, 'a bare number is not a DISPLAY');
  assert.equal(displayNumberOf(':0'), null);
  assert.equal(displayNumberOf('127.0.0.1:3'), null);
  assert.equal(displayNumberOf(undefined), null);
  assert.equal(novncPortForDisplay(2), 6082);
  assert.equal(withPort('http://box:6080', 6082), 'http://box:6082');
});

test('session on :2 resolves to its own noVNC port (6082)', () => {
  const entries = [
    { display: 1, agent: false, principal: 'box', cmdline: 'start-desktop.sh' },
    { display: 2, agent: true, principal: 'box', cmdline: 'exec-daemon' },
  ];
  assert.deepEqual(resolveSessionDisplay(entries), {
    display: 2,
    novncPort: 6082,
    source: 'session',
    evidence: { display: 2, pids: 1, sessionProcesses: 1, boxProcesses: 0 },
  });
});

test('a session process is never the box principal alone; :1 from box-doctor is not a session', () => {
  // Only the image's desktop (:1) is running: box-doctor's display, not the Bot's.
  const doctorOnly = [
    { display: 1, agent: false, principal: 'box' },
    { display: 1, agent: false, principal: 'box' },
  ];
  assert.equal(resolveSessionDisplay(doctorOnly), null);
  // The image's :1 stays first in the list; an agent process on another display still wins.
  const both = [...doctorOnly, { display: 3, agent: true, principal: 'box' }];
  assert.equal(resolveSessionDisplay(both).display, 3);
  // The box's own desktop is the principal only when nothing else claims the display.
  const nonBox = [{ display: 2, agent: false, principal: 'someone-else' }];
  assert.equal(resolveSessionDisplay(nonBox).display, 2);
  assert.equal(resolveSessionDisplay([]), null);
});

test('probe output is parsed strictly', () => {
  const entries = parseProbeOutput(probeReport([{ pid: 7, ppid: 1, display: 3, agent: true, principal: 'box', cmdline: 'node' }]));
  assert.deepEqual(entries, [{ pid: 7, ppid: 1, display: 3, agent: true, principal: 'box', cmdline: 'node' }]);
  assert.deepEqual(parseProbeOutput(probeReport([{ pid: 7, display: 3.0 }]))[0].display, 3);
  assert.throws(() => parseProbeOutput({ result: { case: 'success', value: { exitCode: 1, stdout: '' } } }), /exited with 1/);
  assert.throws(() => parseProbeOutput({ result: { case: 'error' } }), /did not run/);
});

test('PROBE_COMMAND hands node one well-formed program', async () => {
  const out = await new Promise((resolve, reject) => execFile('sh', ['-c', PROBE_COMMAND], { timeout: 20_000 }, (error, stdout) => {
    // On a machine without /proc the probe reports the error instead; anything else is a parse failure.
    if (error && !/ENOENT/.test(error.message)) reject(error); else resolve(stdout);
  }));
  if (!out.trim()) return;
  const report = JSON.parse(out.split('\n').find(line => line.startsWith('{')));
  assert.equal(report.ok, true);
  assert.ok(Array.isArray(report.entries));
  // It reports the probe's own process too: every entry it found carries a DISPLAY.
  assert.ok(report.entries.every(entry => Number.isInteger(entry.display)));
});

test('noVNC identification does not accept proxy error pages', () => {
  assert.equal(isNovncResponse(200, { server: 'WebSockify Python/3.13.5', 'content-type': 'text/html' }), true);
  assert.equal(isNovncResponse(502, { server: 'WebSockify Python/3.13.5', 'content-type': 'text/html' }), false);
  assert.equal(isNovncResponse(200, { server: 'nginx', 'content-type': 'text/html' }), false);
});

test('resolver follows the session display: session on :2 -> 6082', async () => {
  const fetched = [];
  const resolver = new DesktopDisplayResolver({
    slot: 'desktop',
    origin: 'http://box:6080',
    probe: async () => probeReport([
      { display: 1, agent: false, principal: 'box' },
      { display: 2, agent: true, principal: 'box' },
    ]),
    fetchImpl: async url => { fetched.push(url); return okResponse(); },
    log: silent,
  });
  const { target, state } = await resolver.resolve();
  assert.equal(target, 'http://box:6082');
  assert.equal(state.source, 'session');
  assert.equal(state.display, 2);
  assert.equal(state.novncPort, 6082);
  assert.equal(state.fallback, false);
  assert.deepEqual(fetched, ['http://box:6082/vnc.html']);
});

test('resolver falls back to the configured :1 target and says so', async () => {
  const logged = [];
  const resolver = new DesktopDisplayResolver({
    slot: 'desktop',
    origin: 'http://box:6080',
    probe: async () => probeReport([{ display: 1, agent: false, principal: 'box' }]),
    fetchImpl: async () => okResponse(),
    log: line => logged.push(line),
  });
  const { target, state } = await resolver.resolve();
  assert.equal(target, 'http://box:6080');
  assert.equal(state.fallback, true);
  assert.equal(state.source, 'configured');
  assert.match(state.reason, /:1/);
  assert.match(state.reason, /没有会话显示/);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /viewer fallback/);
});

test('a resolver that cannot read the box at all also marks the fallback', async () => {
  const resolver = new DesktopDisplayResolver({
    slot: 'desktop', origin: 'http://box:6080',
    probe: async () => { throw new Error('Exec answered HTTP 502'); },
    fetchImpl: async () => okResponse(), log: silent,
  });
  const { target, state } = await resolver.resolve();
  assert.equal(target, 'http://box:6080');
  assert.equal(state.fallback, true);
  assert.match(state.reason, /HTTP 502/);
});

test('the resolver checks the resolved noVNC before switching and keeps the last one when it goes away', async () => {
  let entries = [{ display: 3, agent: true, principal: 'box' }];
  let reachable = true;
  const resolver = new DesktopDisplayResolver({
    slot: 'desktop', origin: 'http://box:6080', ttlMs: 0, retryAfterMs: 0,
    probe: async () => probeReport(entries),
    fetchImpl: async () => { if (!reachable) throw new Error('ECONNREFUSED'); return okResponse(); },
    log: silent,
  });
  assert.equal((await resolver.resolve()).target, 'http://box:6083');
  // The session desktop restarts on a new display and the old noVNC is gone: stay where we were,
  // but report the fallback instead of silently showing nothing.
  entries = [{ display: 2, agent: true, principal: 'box' }];
  reachable = false;
  const after = await resolver.resolve();
  assert.equal(after.target, 'http://box:6083');
  assert.equal(after.state.source, 'last-seen');
  assert.equal(after.state.fallback, true);
  assert.equal(after.state.lastSeen.display, 3);
  // A page that is not noVNC (a proxy error page) is not treated as the session either.
  reachable = true;
  const resolver2 = new DesktopDisplayResolver({
    slot: 'desktop', origin: 'http://box:6080',
    probe: async () => probeReport([{ display: 2, agent: true, principal: 'box' }]),
    fetchImpl: async () => ({ status: 502, headers: new Headers({ server: 'nginx', 'content-type': 'text/html' }), body: null }),
    log: silent,
  });
  const failed = await resolver2.resolve();
  assert.equal(failed.target, 'http://box:6080');
  assert.equal(failed.state.fallback, true);
  assert.match(failed.state.reason, /HTTP 502/);
});

test('each slot remembers its own display, and the fork slot never shares the desktop one', async () => {
  const seen = [];
  const make = slot => new DesktopDisplayResolver({
    slot, origin: slot === 'fork' ? 'http://box:6081' : 'http://box:6080',
    probe: async () => probeReport([{ display: 2, agent: true, principal: 'box' }]),
    fetchImpl: async () => okResponse(), log: silent,
  });
  const desktop = make('desktop');
  await desktop.resolve();
  seen.push(desktop.state().lastSeen?.display);
  const fork = make('fork');
  await fork.resolve();
  seen.push(fork.state().lastSeen);
  assert.deepEqual(seen, [2, null]);
});

test('the resolver validates the session noVNC over HTTP before switching to it', async () => {
  // A websockify-like page: the stand-in answers HEAD without a body, as noVNC does.
  const hits = [];
  const server = http.createServer((request, response) => {
    hits.push([request.url, request.method]);
    response.writeHead(200, { server: 'WebSockify Python/3.13.5', 'content-type': 'text/html' });
    response.end(request.method === 'HEAD' ? undefined : '<html>session desktop</html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    // :2 maps to port 6082; the stand-in plays that port on loopback.
    const origin = `http://127.0.0.1:${port}`;
    const resolver = new DesktopDisplayResolver({
      slot: 'desktop',
      origin,
      probe: async () => probeReport([{ display: 1, agent: false, principal: 'box' }, { display: 2, agent: true, principal: 'box' }]),
      fetchImpl: url => fetch(url.replace('http://127.0.0.1:6082', origin), { method: 'HEAD', redirect: 'error' }),
      log: silent,
    });
    const { target, state } = await resolver.resolve();
    assert.equal(target, 'http://127.0.0.1:6082');
    assert.equal(state.novncPort, 6082);
    // Only the session display is checked, with a bodyless HEAD; the image's :1 is never fetched.
    assert.deepEqual(hits, [['/vnc.html', 'HEAD']]);
  } finally {
    server.close();
  }
});

test('plain { status, headers } answers from a caller probe are checked like a Response', async () => {
  const plain = headers => () => Promise.resolve({ status: 200, headers });
  const probe = display => async () => probeReport([{ display, agent: true, principal: 'box' }]);
  // A Web Headers instance: the same lookup as a real Response.
  const withHeaders = new DesktopDisplayResolver({ slot: 'desktop', origin: 'http://box:6080', probe: probe(2),
    fetchImpl: plain(new Headers({ server: 'WebSockify Python/3.13.5', 'content-type': 'text/html' })), log: silent });
  assert.equal((await withHeaders.resolve()).target, 'http://box:6082');
  // A plain object of header names, as the execution gateway's own HEAD helper returns.
  const withObject = new DesktopDisplayResolver({ slot: 'desktop', origin: 'http://box:6080', probe: probe(3),
    fetchImpl: plain({ server: 'WebSockify Python/3.13.5', 'content-type': 'text/html' }), log: silent });
  assert.equal((await withObject.resolve()).target, 'http://box:6083');
  // An answer that is not noVNC stays a visible fallback.
  const notNovnc = new DesktopDisplayResolver({ slot: 'desktop', origin: 'http://box:6080', probe: probe(3),
    fetchImpl: plain({ server: 'nginx', 'content-type': 'text/html' }), log: silent });
  assert.equal((await notNovnc.resolve()).state.fallback, true);
});



// --- Host side: ExecutionNode resolves the viewer over its Exec endpoint and remembers the display.
/** The real daemon streams stdio as JSON lines; a stdout frame carries base64 data. */
function fakeExecNode(entries) {
  return http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      if (request.url !== '/exec/agent.v1.ControlService/Exec' || request.headers.authorization !== `Bearer ${'k'.repeat(32)}`) {
        response.writeHead(401); return response.end();
      }
      const frames = [
        { event: { case: 'stdout', value: { data: Buffer.from(JSON.stringify({ ok: true, entries }) + '\n').toString('base64'), encoding: 'base64' } } },
        { event: { case: 'exit', value: { success: true, exitCode: 0 } } },
      ];
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(frames.map(frame => JSON.stringify(frame)).join('\n') + '\n');
    });
  });
}

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

test('the Host resolves the viewer target from the session and remembers it', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'rokbot-vnc-'));
  const exec = fakeExecNode([{ pid: 968, ppid: 1, display: 1, agent: false, principal: 'box' }, { pid: 4718, ppid: 1, display: 2, agent: true, principal: 'box' }]);
  await listen(exec);
  const session = http.createServer((request, response) => {
    response.writeHead(200, { server: 'WebSockify Python/3.13.5', 'content-type': 'text/html' });
    response.end(request.method === 'HEAD' ? undefined : '<html></html>');
  });
  await listen(session);
  const config = { enabled: true, name: 'box', url: `http://127.0.0.1:${exec.address().port}`, privateNetwork: true, token: 'k'.repeat(32) };
  await writeFile(join(dataDir, 'execution-node.json'), JSON.stringify({ version: 1, revision: 'r1', config }));
  await writeFile(join(dataDir, 'execution-active.json'), JSON.stringify({ revision: 'r1', config }));
  try {
    const node = await new ExecutionNode(dataDir).load();
    // The stand-in serves :2 on its own loopback port instead of 6082.
    node.probeViewerSession = proxyOfFakeExec(exec.address().port);
    node.createViewer = (options) => new DesktopDisplayResolver({ ...options, portFor: () => session.address().port });
    const resolved = await node.viewerTarget('desktop');
    assert.equal(resolved.target, `http://127.0.0.1:${session.address().port}`);
    assert.equal(resolved.state.display, 2);
    assert.equal(resolved.state.fallback, false);
    assert.equal(node.viewerState('desktop').source, 'session');
    const stored = JSON.parse(await readFile(join(dataDir, 'vnc-viewer-state.json'), 'utf8'));
    assert.equal(stored.viewers.desktop.display, 2, 'the display is remembered for the next start');
    // Nothing running but the image's :1: the configured desktop, marked as a fallback with the reason.
    const fresh = await new ExecutionNode(dataDir).load();
    fresh.probeViewerSession = async () => probeReport([{ display: 1, agent: false, principal: 'box' }]);
    const fallback = await fresh.viewerTarget('desktop');
    assert.equal(fallback.state.fallback, true);
    assert.match(fallback.state.reason, /:1/);
    assert.notEqual(fallback.state.source, 'session');
  } finally {
    exec.close();
    session.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

/** Reads the stand-in Exec response back into the probe shape the real daemon streams. */
function proxyOfFakeExec(port) {
  return async () => {
    const response = await fetch(`http://127.0.0.1:${port}/exec/agent.v1.ControlService/Exec`, { method: 'POST', headers: { authorization: `Bearer ${'k'.repeat(32)}` } });
    const frames = (await response.text()).split('\n').filter(Boolean).map(line => JSON.parse(line));
    const stdout = frames.filter(frame => frame.event?.case === 'stdout').map(frame => Buffer.from(frame.event.value.data, 'base64').toString('utf8')).join('');
    return { result: { case: 'success', value: { exitCode: 0, stdout } } };
  };
}

// --- Execution path: the direct exec node gateway routes /vnc/desktop to the session desktop.
test('the execution gateway forwards the viewer slot to the session noVNC', async () => {
  const hits = [];
  const page = label => http.createServer((request, response) => {
    hits.push([label, request.method, request.url]);
    response.writeHead(200, { server: 'WebSockify Python/3.13.5', 'content-type': 'text/html' });
    response.end(label);
  });
  const doctor = page('doctor');
  const session = page('session');
  await Promise.all([listen(doctor), listen(session)]);
  try {
    const doctorPort = doctor.address().port;
    // The stand-in session desktop answers on the next loopback port instead of 6082.
    const viewerPort = createViewerRouter({
      boxHost: '127.0.0.1',
      desktopPort: doctorPort,
      probe: async () => probeReport([{ display: 1, agent: false, principal: 'box' }, { display: 2, agent: true, principal: 'box' }]),
      fetchImpl: url => fetch(url.replace('http://127.0.0.1:6082', `http://127.0.0.1:${session.address().port}`), { method: 'HEAD', redirect: 'error' }),
      portFor: () => session.address().port,
      log: silent,
    });
    assert.equal(await viewerPort('desktop'), session.address().port);
    // Only the image's :1 is running: the gateway keeps the configured desktop (the visible fallback).
    const onlyDoctor = createViewerRouter({
      boxHost: '127.0.0.1', desktopPort: doctorPort,
      probe: async () => probeReport([{ display: 1, agent: false, principal: 'box' }]),
      fetchImpl: async () => okResponse(), log: silent,
    });
    assert.equal(await onlyDoctor('desktop'), doctorPort);
  } finally {
    doctor.close();
    session.close();
  }
});

// --- Host proxy route: a real Host answers a loopback-triggered lookup with the session desktop.
test('the Host keeps the configured desktop unless its own loopback lookup names the session display',
  { skip: !existsSync(new URL('../server/node_modules/ws', import.meta.url)) && 'run npm ci --prefix host/server' }, async t => {
  // The configured target (:1) and the "session" desktop, on loopback.
  const empty = http.createServer((request, response) => {
    response.writeHead(200, { server: 'WebSockify Python/3.13.5', 'content-type': 'text/html' });
    response.end('empty desktop');
  });
  const session = http.createServer((request, response) => {
    response.writeHead(200, { server: 'WebSockify Python/3.13.5', 'content-type': 'text/html' });
    response.end('session desktop');
  });
  const core = http.createServer((request, response) => { response.writeHead(200, { 'content-type': 'application/json' }); response.end('null'); });
  await Promise.all([listen(empty), listen(session), listen(core)]);
  const emptyUrl = `http://127.0.0.1:${empty.address().port}`;
  const sessionUrl = `http://127.0.0.1:${session.address().port}`;
  const dir = await mkdtemp(join(tmpdir(), 'rokbot-vnc-target-'));
  const { createSelfHostServer } = await import('../server/index.mjs');
  const host = await createSelfHostServer({ dataDir: dir, hostUrl: `http://127.0.0.1:${core.address().port}`,
    vncUrl: emptyUrl, forkVncUrl: emptyUrl, internalToken: 'v'.repeat(40) });
  await host.start(0, '127.0.0.1');
  t.after(async () => {
    await host.close();
    for (const server of [empty, session, core]) server.close();
    await rm(dir, { recursive: true, force: true });
  });
  const port = host.server.address().port;
  await host.auth.setup(host.auth.setupKey, 'AdminPass123');
  const paired = await host.auth.pair({ password: 'AdminPass123', deviceName: 'Caller', platform: 'macos', clientKind: 'desktop' });
  const ticket = host.tickets.issue(paired.deviceId, 'desktop');
  const page = headers => fetch(`http://127.0.0.1:${port}/vnc/desktop/vnc.html?ticket=${ticket}&path=websockify`, { headers });
  // Without the Host's own lookup answer: the configured desktop, as before.
  assert.equal(await (await page({})).text(), 'empty desktop');
  // The Host asks itself where the session is and names it on the loopback request only.
  const found = await page({ 'x-rokbot-vnc-target': sessionUrl });
  assert.equal(await found.text(), 'session desktop', 'a listening request cannot choose its upstream');
  assert.equal(await (await page({ 'x-rokbot-vnc-target': 'http://example.invalid:6082' })).text(), 'empty desktop');
});

test('the execution gateway answers the viewer page through its authenticated route', async () => {
  const hits = [];
  const page = label => http.createServer((request, response) => {
    hits.push([label, request.url]);
    response.writeHead(200, { server: 'WebSockify Python/3.13.5', 'content-type': 'text/html' });
    response.end(label);
  });
  const doctor = page('doctor');
  const session = page('session');
  const execPortServer = http.createServer((request, response) => { response.writeHead(404); response.end(); });
  await Promise.all([listen(doctor), listen(session), listen(execPortServer)]);
  // The executor forwards by port; the desktop slot still reaches the configured :1 when nothing else runs.
  const gateway = createExecutionGateway({ token: 'g'.repeat(40), boxHost: '127.0.0.1', boxToken: 'local',
    ports: { exec: execPortServer.address().port, windows: 1, desktop: doctor.address().port, fork: 1 } });
  const address = await gateway.start(0, '127.0.0.1');
  try {
    // Only the image's :1 runs in this environment (no /proc session): the configured desktop answers.
    const response = await fetch(`http://127.0.0.1:${address.port}/vnc/desktop/vnc.html`, { headers: { authorization: `Bearer ${'g'.repeat(40)}` } });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'doctor');
    const health = await (await fetch(`http://127.0.0.1:${address.port}/health`, { headers: { authorization: `Bearer ${'g'.repeat(40)}` } })).json();
    assert.equal(health.services.desktop, true);
  } finally {
    await gateway.close();
    for (const server of [doctor, session, execPortServer]) server.close();
  }
});
