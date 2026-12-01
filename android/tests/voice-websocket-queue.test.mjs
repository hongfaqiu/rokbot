// Voice-call WebSocket send queue (WebSocketClient.java, used by VoiceManager). Microphone audio, control
// frames and the hang-up share one writer. On an uplink slower than the audio, the original unbounded queue
// grew without limit, a hang-up waited behind every pending audio frame, and a server ping blocked the reader
// behind the stuck write. These JVM checks drive the real WebSocketClient against a local WebSocket server
// that stops reading (a stalled uplink) or reads at full speed (a healthy one).
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NATIVE_ROOT = path.resolve(__dirname, '..');
const SRC = path.join(NATIVE_ROOT, 'companion/src/main/java/dev/rokbot/nativeapp');
const read = name => fs.readFileSync(path.join(SRC, name), 'utf8');

const BURST = 3000; // audio frames queued while the uplink is stalled; keep in sync with the harness
const BUDGET_FRAMES = 25; // MAX_PENDING_AUDIO_BYTES (64 KiB) / 2607-byte audio frame = about 1 s of audio

// Finds a JDK 17+ (javac and java): JAVA_HOME, PATH, Homebrew openjdk*, standard macOS installs, Android Studio.
function findJdk() {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const dirs = [];
  if (process.env.JAVA_HOME) dirs.push(path.join(process.env.JAVA_HOME, 'bin'));
  dirs.push(null);
  for (const root of ['/opt/homebrew/opt', '/usr/local/opt']) {
    try {
      for (const name of fs.readdirSync(root).filter(n => n.startsWith('openjdk')).sort().reverse()) dirs.push(path.join(root, name, 'bin'));
    } catch {}
  }
  try {
    for (const name of fs.readdirSync('/Library/Java/JavaVirtualMachines')) dirs.push(path.join('/Library/Java/JavaVirtualMachines', name, 'Contents/Home/bin'));
  } catch {}
  dirs.push('/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin');
  for (const dir of dirs) {
    const javac = dir ? path.join(dir, `javac${exe}`) : 'javac';
    const java = dir ? path.join(dir, `java${exe}`) : 'java';
    let res;
    try { res = cp.spawnSync(javac, ['-version'], { encoding: 'utf8' }); } catch { continue; }
    const major = /javac (\d+)/.exec(`${res.stdout ?? ''}${res.stderr ?? ''}`);
    if (res.status !== 0 || !major || Number(major[1]) < 17) continue;
    try { if (cp.spawnSync(java, ['-version']).status !== 0) continue; } catch { continue; }
    return { javac, java };
  }
  return null;
}

// Test-only stand-in for android.util.Base64, the one Android class WebSocketClient needs.
const BASE64_STUB = String.raw`package android.util;

public final class Base64 {
    public static final int DEFAULT = 0;
    public static final int NO_WRAP = 2;

    private Base64() {}

    public static String encodeToString(byte[] input, int flags) {
        return java.util.Base64.getEncoder().encodeToString(input);
    }

    public static byte[] decode(String str, int flags) {
        return java.util.Base64.getDecoder().decode(str.replaceAll("\\s", ""));
    }
}
`;

const HARNESS = String.raw`package dev.rokbot.nativeapp;

import java.io.BufferedInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public final class WebSocketQueueHarness {
    static final int BURST = 3000; // ~7.8 MB of audio: more than the OS send and receive buffers absorb
    static final int PCM_BYTES = 1920; // VoiceManager capture frame: 40 ms of 24 kHz mono 16-bit PCM
    static final String GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

    // Local WebSocket server. Until resume() it reads nothing after the handshake, like a stalled uplink.
    static final class Server implements Runnable {
        final ServerSocket ss;
        final Object lock = new Object();
        boolean reading;
        final List<String> events = new ArrayList<>();
        final CountDownLatch done = new CountDownLatch(1);
        volatile OutputStream out;
        volatile long endNs;

        Server(boolean reading) throws IOException {
            ss = new ServerSocket();
            ss.setReceiveBufferSize(8192);
            ss.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0));
            this.reading = reading;
        }

        void resume() {
            synchronized (lock) { reading = true; lock.notifyAll(); }
        }

        void event(String e) {
            synchronized (events) {
                events.add(e);
                if (e.startsWith("end:")) endNs = System.nanoTime();
            }
        }

        boolean has(String e) {
            synchronized (events) { return events.contains(e); }
        }

        public void run() {
            try (Socket s = ss.accept()) {
                InputStream raw = s.getInputStream();
                out = s.getOutputStream();
                handshake(raw);
                synchronized (lock) { while (!reading) lock.wait(); }
                readFrames(new BufferedInputStream(raw, 65536));
            } catch (Throwable t) {
                event("end:" + t.getClass().getSimpleName());
            } finally {
                done.countDown();
            }
        }

        void handshake(InputStream in) throws Exception {
            String key = null, proto = null;
            StringBuilder line = new StringBuilder();
            int c;
            while ((c = in.read()) != -1) {
                if (c != '\n') { line.append((char) c); continue; }
                String l = line.toString().trim();
                line.setLength(0);
                if (l.isEmpty()) break;
                int colon = l.indexOf(':');
                if (colon <= 0) continue;
                String name = l.substring(0, colon).trim().toLowerCase(Locale.US);
                if (name.equals("sec-websocket-key")) key = l.substring(colon + 1).trim();
                if (name.equals("sec-websocket-protocol")) proto = l.substring(colon + 1).trim();
            }
            String accept = java.util.Base64.getEncoder().encodeToString(
                MessageDigest.getInstance("SHA-1").digest((key + GUID).getBytes(StandardCharsets.US_ASCII)));
            String resp = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Accept: " + accept + "\r\n"
                + (proto != null ? "Sec-WebSocket-Protocol: " + proto + "\r\n" : "") + "\r\n";
            out.write(resp.getBytes(StandardCharsets.US_ASCII));
            out.flush();
        }

        static byte[] readExact(InputStream in, int count) throws IOException {
            byte[] buf = new byte[count];
            int off = 0;
            while (off < count) {
                int n = in.read(buf, off, count - off);
                if (n < 0) throw new EOFException("EOF inside a frame");
                off += n;
            }
            return buf;
        }

        void readFrames(InputStream in) {
            try {
                while (true) {
                    int b0 = in.read();
                    if (b0 < 0) { event("end:eof"); return; }
                    int b1 = in.read();
                    if (b1 < 0) throw new EOFException("EOF inside a frame");
                    int opcode = b0 & 0x0f;
                    long len = b1 & 0x7f;
                    if (len == 126) {
                        byte[] e = readExact(in, 2);
                        len = ((e[0] & 0xff) << 8) | (e[1] & 0xff);
                    } else if (len == 127) {
                        byte[] e = readExact(in, 8);
                        len = 0;
                        for (int i = 0; i < 8; i++) len = (len << 8) | (e[i] & 0xffL);
                    }
                    byte[] mask = (b1 & 0x80) != 0 ? readExact(in, 4) : null;
                    byte[] p = readExact(in, (int) len);
                    if (mask != null) for (int i = 0; i < p.length; i++) p[i] ^= mask[i % 4];
                    if (opcode == 0x1) {
                        String text = new String(p, StandardCharsets.UTF_8);
                        if (text.startsWith("{\"type\":\"input_audio_buffer.append\"")) {
                            int a = text.indexOf("\"audio\":\"") + 9;
                            byte[] pcm = java.util.Base64.getDecoder().decode(text.substring(a, text.indexOf('"', a)));
                            event("a:" + (((pcm[0] & 0xff) << 24) | ((pcm[1] & 0xff) << 16) | ((pcm[2] & 0xff) << 8) | (pcm[3] & 0xff)));
                        } else {
                            int t = text.indexOf("\"type\":\"") + 8;
                            event("t:" + text.substring(t, text.indexOf('"', t)));
                        }
                    } else if (opcode == 0x8) {
                        int code = p.length >= 2 ? (((p[0] & 0xff) << 8) | (p[1] & 0xff)) : 1005;
                        event("close:" + code + ":" + new String(p, Math.min(2, p.length), Math.max(0, p.length - 2), StandardCharsets.UTF_8));
                    } else if (opcode == 0xA) {
                        event("pong");
                    }
                }
            } catch (IOException e) {
                event("end:" + e.getClass().getSimpleName());
            }
        }

        void sendToClient(int opcode, byte[] payload) throws IOException {
            byte[] f = new byte[2 + payload.length];
            f[0] = (byte) (0x80 | opcode);
            f[1] = (byte) payload.length;
            System.arraycopy(payload, 0, f, 2, payload.length);
            out.write(f);
            out.flush();
        }
    }

    static final List<String> errors = new ArrayList<>();
    static final CountDownLatch opened = new CountDownLatch(1);
    static volatile long firstTextNs = 0;

    static String audio(int seq) {
        byte[] pcm = new byte[PCM_BYTES];
        pcm[0] = (byte) (seq >>> 24);
        pcm[1] = (byte) (seq >>> 16);
        pcm[2] = (byte) (seq >>> 8);
        pcm[3] = (byte) seq;
        for (int i = 4; i < pcm.length; i++) pcm[i] = (byte) (i * 31 + seq);
        return "{\"type\":\"input_audio_buffer.append\",\"audio\":\"" + java.util.Base64.getEncoder().encodeToString(pcm) + "\"}";
    }

    // VoiceManager.hangUp(): session.close, then close(1000, "hung-up").
    static void hangUp(WebSocketClient c) {
        if (c.isOpen()) {
            c.sendText("{\"type\":\"session.close\"}");
            c.close(1000, "hung-up");
        }
    }

    static boolean alive(String name) {
        for (Thread t : Thread.getAllStackTraces().keySet()) {
            if (name.equals(t.getName()) && t.isAlive()) return true;
        }
        return false;
    }

    // Precondition of the stalled scenarios: the writer thread sits in a socket write for several polls in a row.
    static boolean awaitWriterBlocked() throws InterruptedException {
        long end = System.nanoTime() + 5000000000L;
        int seen = 0;
        while (System.nanoTime() < end && seen < 3) {
            boolean inWrite = false;
            for (java.util.Map.Entry<Thread, StackTraceElement[]> e : Thread.getAllStackTraces().entrySet()) {
                if (!"rokbot-ws-writer".equals(e.getKey().getName())) continue;
                for (StackTraceElement el : e.getValue()) {
                    String cls = el.getClassName();
                    if ((cls.startsWith("java.net.") || cls.startsWith("sun.nio.ch."))
                            && el.getMethodName().toLowerCase(Locale.US).contains("write")) inWrite = true;
                }
            }
            seen = inWrite ? seen + 1 : 0;
            Thread.sleep(50);
        }
        return seen >= 3;
    }

    static double ms(long ns) {
        return Math.round(ns / 100000.0) / 10.0;
    }

    static String summary(Server srv) {
        List<String> ev;
        synchronized (srv.events) { ev = new ArrayList<>(srv.events); }
        StringBuilder runs = new StringBuilder(), controls = new StringBuilder();
        int runStart = -1, prev = -2, count = 0, lastAudio = -1;
        String close = null, end = null;
        for (String e : ev) {
            if (e.startsWith("a:")) {
                int seq = Integer.parseInt(e.substring(2));
                count++;
                if (seq != prev + 1) {
                    if (runStart >= 0) runs.append(runs.length() > 0 ? "," : "").append("[" + runStart + "," + prev + "]");
                    runStart = seq;
                }
                prev = seq;
                lastAudio = seq;
            } else if (e.startsWith("t:")) {
                controls.append(controls.length() > 0 ? "," : "").append("{\"type\":\"" + e.substring(2) + "\",\"afterSeq\":" + lastAudio + "}");
            } else if (e.startsWith("close:")) {
                close = e.substring(6);
            } else if (e.startsWith("end:")) {
                end = e.substring(4);
            }
        }
        if (runStart >= 0) runs.append(runs.length() > 0 ? "," : "").append("[" + runStart + "," + prev + "]");
        return "\"audioCount\":" + count + ",\"runs\":[" + runs + "],\"controls\":[" + controls + "],\"closeFrame\":"
            + (close == null ? "null" : "\"" + close + "\"") + ",\"end\":" + (end == null ? "null" : "\"" + end + "\"");
    }

    public static void main(String[] args) throws Exception {
        String scenario = args[0];
        Server srv = new Server(scenario.equals("healthy"));
        Thread st = new Thread(srv, "harness-server");
        st.setDaemon(true);
        st.start();
        WebSocketClient c = new WebSocketClient("ws://127.0.0.1:" + srv.ss.getLocalPort() + "/v1/realtime",
            "xai-client-secret.test", null, new WebSocketClient.Listener() {
                public void onOpen(String negotiatedProtocol) { opened.countDown(); }
                public void onTextMessage(String text) { if (firstTextNs == 0) firstTextNs = System.nanoTime(); }
                public void onClosed(int code, String reason) {}
                public void onError(Throwable error) { synchronized (errors) { errors.add(String.valueOf(error)); } }
            });
        c.connect();
        if (!opened.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("WebSocket did not open");
        if (scenario.equals("ping-stalled")) {
            // Fixed send buffer: macOS grows an auto-tuned one as the server's frames arrive, which lets the stuck
            // write finish a frame so that a pong can slip in between two audio frames.
            Field sock = WebSocketClient.class.getDeclaredField("mSocket");
            sock.setAccessible(true);
            ((Socket) sock.get(c)).setSendBufferSize(65536);
        }

        // VoiceManager.sendPcmFrame() sends audio through sendAudioText(); before it existed, through sendText().
        Method audioSend;
        try {
            audioSend = WebSocketClient.class.getMethod("sendAudioText", String.class);
        } catch (NoSuchMethodException e) {
            audioSend = WebSocketClient.class.getMethod("sendText", String.class);
        }
        StringBuilder extra = new StringBuilder(",\"audioSend\":\"" + audioSend.getName() + "\"");

        if (scenario.equals("healthy")) {
            long start = System.nanoTime();
            for (int i = 0; i < 40; i++) {
                long wait = start + i * 40000000L - System.nanoTime();
                if (wait > 0) Thread.sleep(wait / 1000000L, (int) (wait % 1000000L));
                audioSend.invoke(c, audio(i));
                if (i == 9) c.sendText("{\"type\":\"input_audio_buffer.commit\"}");
                if (i == 29) c.sendText("{\"type\":\"response.cancel\"}");
            }
            long t0 = System.nanoTime();
            hangUp(c);
            srv.done.await(5, TimeUnit.SECONDS);
            long writerGone = -1;
            while (System.nanoTime() - t0 < 3000000000L) {
                if (!alive("rokbot-ws-writer")) { writerGone = System.nanoTime() - t0; break; }
                Thread.sleep(10);
            }
            extra.append(",\"endMs\":" + (srv.endNs == 0 ? -1 : ms(srv.endNs - t0)) + ",\"writerGoneMs\":" + (writerGone < 0 ? -1 : ms(writerGone)));
        } else {
            for (int i = 0; i < BURST; i++) audioSend.invoke(c, audio(i));
            extra.append(",\"writerBlocked\":" + awaitWriterBlocked());
            if (scenario.equals("backlog")) {
                c.sendText("{\"type\":\"input_audio_buffer.commit\"}");
                for (int i = BURST; i < BURST + 5; i++) audioSend.invoke(c, audio(i));
                Thread.sleep(300);
                srv.resume();
                long t0 = System.nanoTime();
                while (!srv.has("a:" + (BURST + 4)) && srv.endNs == 0 && System.nanoTime() - t0 < 15000000000L) Thread.sleep(10);
                hangUp(c);
            } else if (scenario.equals("hangup-stalled")) {
                Thread.sleep(500); // longer than STALE_AUDIO_MS: everything still queued is backlog
                long t0 = System.nanoTime();
                hangUp(c);
                long closeReturn = System.nanoTime() - t0;
                long writerGone = -1, readerGone = -1;
                while (System.nanoTime() - t0 < 4000000000L && (writerGone < 0 || readerGone < 0)) {
                    if (writerGone < 0 && !alive("rokbot-ws-writer")) writerGone = System.nanoTime() - t0;
                    if (readerGone < 0 && !alive("rokbot-ws-client")) readerGone = System.nanoTime() - t0;
                    Thread.sleep(10);
                }
                extra.append(",\"closeReturnMs\":" + ms(closeReturn) + ",\"writerGoneMs\":" + (writerGone < 0 ? -1 : ms(writerGone))
                    + ",\"readerGoneMs\":" + (readerGone < 0 ? -1 : ms(readerGone)));
                srv.resume();
            } else if (scenario.equals("hangup-recovering")) {
                // A control frame ends up at the head of the queue with more than the budget of audio behind it.
                c.sendText("{\"type\":\"response.cancel\"}");
                for (int i = BURST; i < BURST + 30; i++) audioSend.invoke(c, audio(i));
                Thread.sleep(500); // longer than STALE_AUDIO_MS: everything queued so far is backlog
                for (int i = BURST + 30; i < BURST + 40; i++) audioSend.invoke(c, audio(i)); // fresh audio
                hangUp(c);
                Thread.sleep(300); // the uplink recovers before the close deadline
                srv.resume();
            } else if (scenario.equals("ping-stalled")) {
                Thread.sleep(200);
                long t0 = System.nanoTime();
                // Several pings, so a single pong cannot get lucky between two writes.
                for (int i = 0; i < 3; i++) srv.sendToClient(0x9, "hb".getBytes(StandardCharsets.UTF_8));
                srv.sendToClient(0x1, "{\"type\":\"response.created\"}".getBytes(StandardCharsets.UTF_8));
                while (firstTextNs == 0 && System.nanoTime() - t0 < 2000000000L) Thread.sleep(10);
                extra.append(",\"textMs\":" + (firstTextNs == 0 ? -1 : ms(firstTextNs - t0)));
                hangUp(c);
                srv.resume();
            } else {
                throw new IllegalArgumentException(scenario);
            }
            srv.done.await(15, TimeUnit.SECONDS);
        }
        String errs;
        synchronized (errors) { errs = String.valueOf(errors.size()); }
        System.out.println("RESULT {\"scenario\":\"" + scenario + "\"" + extra + ",\"errors\":" + errs + "," + summary(srv) + "}");
        System.out.flush();
        System.exit(0);
    }
}
`;

const jdk = findJdk();
const noJdk = jdk ? false : 'JDK 17+ (javac + java) not found via JAVA_HOME, PATH, Homebrew openjdk*, /Library/Java or Android Studio';
let tmp = null;
let classes = null;
after(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

function harness(scenario) {
  if (!classes) {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-ws-queue-'));
    const stub = path.join(tmp, 'src/android/util/Base64.java');
    const main = path.join(tmp, 'src/dev/rokbot/nativeapp/WebSocketQueueHarness.java');
    fs.mkdirSync(path.dirname(stub), { recursive: true });
    fs.mkdirSync(path.dirname(main), { recursive: true });
    fs.writeFileSync(stub, BASE64_STUB);
    fs.writeFileSync(main, HARNESS);
    const out = path.join(tmp, 'classes');
    cp.execFileSync(jdk.javac, ['--release', '17', '-encoding', 'UTF-8', '-d', out, stub, path.join(SRC, 'WebSocketClient.java'), main], { stdio: 'pipe' });
    classes = out;
  }
  const res = cp.spawnSync(jdk.java, ['-cp', classes, 'dev.rokbot.nativeapp.WebSocketQueueHarness', scenario], { encoding: 'utf8', timeout: 90000 });
  assert.equal(res.status, 0, `harness ${scenario} failed: ${res.stderr || res.error}`);
  const line = res.stdout.split('\n').find(l => l.startsWith('RESULT '));
  assert.ok(line, `harness ${scenario} printed no RESULT: ${res.stdout}`);
  return JSON.parse(line.slice('RESULT '.length));
}

// Frames from runs ([[first, last], ...]) whose sequence number is in [from, to].
const countIn = (runs, from, to) => runs.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, to) - Math.max(a, from) + 1), 0);
const stalled = r => assert.equal(r.writerBlocked, true, 'precondition: the writer is blocked on the stalled socket');

test('stalled uplink: pending audio stays within the budget, oldest dropped, control frames kept in order (JVM)', { skip: noJdk }, t => {
  const r = harness('backlog');
  t.diagnostic(JSON.stringify(r));
  stalled(r);
  const last = BURST + 4;
  const tail = r.runs.at(-1);
  assert.ok(tail && tail[1] === last, `newest audio frame ${last} delivered: ${JSON.stringify(r.runs)}`);
  for (let i = 1; i < r.runs.length; i++) assert.ok(r.runs[i][0] > r.runs[i - 1][1], `audio stays in order: ${JSON.stringify(r.runs)}`);
  assert.ok(r.audioCount < BURST + 5, `stale audio was dropped instead of queued without bound (delivered ${r.audioCount} of ${BURST + 5})`);
  // What was still queued when the uplink recovered is the newest run; the frame being written may join it.
  const tailLen = tail[1] - tail[0] + 1;
  assert.ok(tailLen <= BUDGET_FRAMES + 1, `at most ~1 s of audio was queued when the uplink recovered (${tailLen} frames)`);
  const commit = r.controls.find(c => c.type === 'input_audio_buffer.commit');
  assert.ok(commit, 'control frame queued behind the backlog is never dropped');
  assert.equal(commit.afterSeq, BURST - 1, 'commit still follows the audio sent before it');
  assert.equal(r.errors, 0);
});

test('stalled uplink: hang-up skips pending audio and ends the socket within the close deadline (JVM)', { skip: noJdk }, t => {
  const r = harness('hangup-stalled');
  t.diagnostic(JSON.stringify(r));
  stalled(r);
  assert.ok(r.closeReturnMs < 200, `close() does not block the caller (${r.closeReturnMs} ms)`);
  assert.ok(r.writerGoneMs >= 0 && r.writerGoneMs <= 3000, `writer thread ends within the close deadline, got ${r.writerGoneMs} ms (-1 = still blocked after 4 s)`);
  assert.ok(r.readerGoneMs >= 0 && r.readerGoneMs <= 3000, `reader thread ends within the close deadline, got ${r.readerGoneMs} ms`);
  assert.ok(r.audioCount < BURST / 2, `audio still queued at hang-up is not uploaded afterwards (${r.audioCount} of ${BURST} frames reached the server)`);
  assert.equal(r.end, 'SocketException', 'the stalled connection is reset, so audio left in the OS send buffer is discarded');
  assert.equal(r.errors, 0, 'a forced close after hang-up is not reported as an error');
});

test('recovering uplink: hang-up skips backlogged audio, keeps fresh audio and control frames, closes gracefully (JVM)', { skip: noJdk }, t => {
  const r = harness('hangup-recovering');
  t.diagnostic(JSON.stringify(r));
  stalled(r);
  assert.ok(r.audioCount < BURST / 2, `backlogged audio is not uploaded after the hang-up (${r.audioCount} of ${BURST + 40} frames)`);
  // Frames queued 500 ms before the hang-up are backlog; only the frame already being written may still go out.
  const stale = countIn(r.runs, BURST - BUDGET_FRAMES, BURST + 29);
  assert.ok(stale <= 1, `backlogged audio skipped at hang-up (${stale} stale frames sent): ${JSON.stringify(r.runs)}`);
  assert.equal(countIn(r.runs, BURST + 30, BURST + 39), 10, `audio queued just before the hang-up still goes out: ${JSON.stringify(r.runs)}`);
  assert.deepEqual(r.controls.map(c => c.type), ['response.cancel', 'session.close'], 'control frames survive the budget and the hang-up');
  assert.equal(r.controls[1].afterSeq, BURST + 39, 'session.close follows the last audio frame');
  assert.equal(r.closeFrame, '1000:hung-up');
  assert.equal(r.end, 'eof', 'graceful close once the uplink moves again within the deadline');
  assert.equal(r.errors, 0);
});

test('stalled uplink: a server ping does not block incoming messages behind the stuck write (JVM)', { skip: noJdk }, t => {
  const r = harness('ping-stalled');
  t.diagnostic(JSON.stringify(r));
  stalled(r);
  assert.ok(r.textMs >= 0 && r.textMs <= 1000, `message after the ping reaches the listener, got ${r.textMs} ms (-1 = blocked for 2 s)`);
});

test('healthy uplink: nothing dropped, order kept, graceful close as before (JVM)', { skip: noJdk }, t => {
  const r = harness('healthy');
  t.diagnostic(JSON.stringify(r));
  assert.deepEqual(r.runs, [[0, 39]], 'every audio frame delivered in order');
  assert.deepEqual(r.controls, [
    { type: 'input_audio_buffer.commit', afterSeq: 9 },
    { type: 'response.cancel', afterSeq: 29 },
    { type: 'session.close', afterSeq: 39 },
  ], 'control frames keep their place between audio frames');
  assert.equal(r.closeFrame, '1000:hung-up');
  assert.equal(r.end, 'eof', 'graceful close, not a reset');
  assert.ok(r.endMs >= 0 && r.endMs < 1000, `close completes promptly (${r.endMs} ms)`);
  assert.ok(r.writerGoneMs >= 0 && r.writerGoneMs < 1000, `writer thread ends (${r.writerGoneMs} ms)`);
  assert.equal(r.errors, 0);
});

test('VoiceManager sends PCM through sendAudioText and hangs up with control frames', () => {
  const vm = read('VoiceManager.java');
  const pcm = /public void sendPcmFrame\(byte\[\] pcmBytes\) \{([\s\S]*?)\n    \}/.exec(vm);
  assert.ok(pcm, 'sendPcmFrame found');
  assert.match(pcm[1], /mSocket\.sendAudioText\(new JSONObject\(\)\s*\.put\("type", "input_audio_buffer\.append"\)/, 'PCM frames are droppable audio');
  assert.equal((vm.match(/sendAudioText\(/g) || []).length, 1, 'only PCM frames use sendAudioText');
  assert.match(vm, /mSocket\.sendText\(new JSONObject\(\)\.put\("type", "session\.close"\)\.toString\(\)\);\s*mSocket\.close\(1000, "hung-up"\);/, 'hang-up as emulated by the harness');
  const ws = read('WebSocketClient.java');
  assert.match(ws, /MAX_PENDING_AUDIO_BYTES = 64 \* 1024;/, 'audio budget matches BUDGET_FRAMES above');
  assert.ok(!/newSingleThreadExecutor/.test(ws), 'no unbounded executor queue');
});

test('committed classes2.dex contains the bounded WebSocket send queue', () => {
  const dex = fs.readFileSync(path.join(NATIVE_ROOT, 'bin/classes2.dex'));
  for (const marker of ['sendAudioText', 'MAX_PENDING_AUDIO_BYTES', 'rokbot-ws-close-timeout', 'Ldev/rokbot/nativeapp/WebSocketClient$OutFrame;']) {
    assert.ok(dex.includes(Buffer.from(marker)), `classes2.dex contains ${marker} (run companion/build.sh)`);
  }
});
