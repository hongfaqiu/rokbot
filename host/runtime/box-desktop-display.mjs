// "Bot 的电脑" viewer target resolution (issue #61).
//
// A box container runs two kinds of X desktops:
//   * the image's own desktop on :1 (x11vnc 5900, noVNC 6080) that the image probe and `box-doctor`
//     start first, owned by the container's claim principal (`GROK_BOT_CLAIM_PRINCIPAL=box`);
//   * the session desktop the running agent actually draws on (`:2`, `:3`, ... with x11vnc
//     5900 + N and noVNC 6080 + N). The box's desktop supervisor starts it, and the per-session
//     agent processes (the daemons that take screenshots) carry `CURSOR_AGENT=1` in their env.
// The Host used to forward every VNC request to the fixed compose target `http://box:6080`, i.e.
// the empty :1 desktop. The viewer now resolves the target the way the session works: the display
// number is read from the box process environment, the noVNC port follows from it, and only when
// nothing can be resolved does it fall back to the configured target - and it says so out loud.

const PRINCIPAL_ENV = 'GROK_BOT_CLAIM_PRINCIPAL';
const MAX_DISPLAY_NUMBER = 63;

/** Normalize `DISPLAY` (`:2`, `:2.0`, `localhost:2`) into a local display number, or null. */
const DISPLAY_SEPARATOR = ":"; // a local DISPLAY is written ":N" or "host:N[.S]"
export function displayNumberOf(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const separator = text.indexOf(DISPLAY_SEPARATOR);
  if (separator < 0) return null;
  const hostPart = text.slice(0, separator);
  if (hostPart !== "" && hostPart !== "localhost" && hostPart !== "unix") return null;
  const number = Number(text.slice(separator + 1).split(".")[0]);
  return Number.isInteger(number) && number > 0 && number <= MAX_DISPLAY_NUMBER ? number : null;
}

/** noVNC ports follow the display number: :N is served on 6080 + N (6080 for :1, 6082 for :2). */
export function novncPortForDisplay(number) {
  return Number.isInteger(number) && number > 0 ? 6080 + number : null;
}

/** Rewrite an HTTP(S) origin so its port carries the display's noVNC service. */
export function withPort(origin, port) {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  try {
    const url = new URL(origin);
    url.port = String(port);
    return url.origin;
  } catch {
    return null;
  }
}

/** `DISPLAY` of one `/proc` entry as text; serialized reports may carry the bare number. */
function displayText(entry) {
  if (!entry) return "";
  const value = entry.display;
  if (typeof value === "string") return value;
  return Number.isInteger(value) ? DISPLAY_SEPARATOR + String(value) : "";
}
/**
 * Pure resolution of the process listing read from the box.
 * `entries` holds one `{ pid, ppid, display, agent, principal, cmdline }` per live `/proc/<pid>`.
 */
export function resolveSessionDisplay(entries = [], { principal = 'box' } = {}) {
  const displays = new Map();
  for (const entry of entries) {
    const number = displayNumberOf(displayText(entry));
    if (number === null) continue;
    const item = displays.get(number) ?? { display: number, session: 0, boxOnly: 0, pids: 0 };
    item.pids += 1;
    // An agent-marked environment is the strongest signal (=== the per-session daemons); a live
    // process that is not the image's claim principal also has to belong to the session.
    if (entry.agent === true || (entry.principal && entry.principal !== principal)) item.session += 1;
    else if (entry.principal === principal) item.boxOnly += 1;
    displays.set(number, item);
  }
  const sessions = [...displays.values()].filter(item => item.session > 0).sort((a, b) => b.display - a.display);
  if (sessions.length === 0) return null;
  const chosen = sessions[0];
  return {
    display: chosen.display,
    novncPort: novncPortForDisplay(chosen.display),
    source: 'session',
    evidence: { display: chosen.display, pids: chosen.pids, sessionProcesses: chosen.session, boxProcesses: chosen.boxOnly },
  };
}

// Program run inside the box over Exec: it only reads /proc and never touches the desktop. It is
// passed to `node -e` as one argv element, so the quoting never depends on the box shell. It runs
// inside the container, so it uses no regular expressions and no nested templates.
const probeProgram = [
  'const fs=require(process.argv[1]);const principal=process.argv[2];',
  'const numberOf=value=>{const text=String(value??"").trim();const index=text.indexOf(String.fromCharCode(58));if(index<0)return null;const host=text.slice(0,index);if(host!==""&&host!=="localhost"&&host!=="unix")return null;const digits=text.slice(index+1).split(".")[0];if(digits===""||digits.length>3)return null;for(const ch of digits){if(ch<"0"||ch>"9")return null;}const n=Number(digits);return n>0&&n<=63?n:null;};',
  'const list=[];',
  'for(const d of fs.readdirSync("/proc")){',
  ' let env;try{if(!fs.statSync("/proc/"+d).isDirectory())continue;env=fs.readFileSync("/proc/"+d+"/environ","latin1");}catch{continue;}',
  ' const fields=Object.create(null);for(const pair of env.split(String.fromCharCode(0))){const i=pair.indexOf("=");if(i>0)fields[pair.slice(0,i)]=pair.slice(i+1);}',
  ' const n=numberOf(fields.DISPLAY);if(n===null)continue;',
  ' let ppid=0;try{const stat=fs.readFileSync("/proc/"+d+"/stat","latin1");ppid=Number(stat.slice(stat.lastIndexOf(")")+2).split(" ")[1])}catch{}',
  ' let cmd="";try{cmd=fs.readFileSync("/proc/"+d+"/cmdline","latin1").split(String.fromCharCode(0)).filter(Boolean).join(" ")}catch{}',
  ' list.push({pid:Number(d),ppid:Number.isInteger(ppid)?ppid:0,display:n,agent:fields.CURSOR_AGENT==="1",principal:fields[principal]??null,cmdline:cmd.slice(0,160)});',
  '}',
  'process.stdout.write(JSON.stringify({ok:true,entries:list})+String.fromCharCode(10));',
].join('\n');

/** POSIX single-quote: the only character that needs care is the quote itself. */
function singleQuote(value) {
  return "'" + String(value).split("'").join("'\\''") + "'";
}

/** Shell command for the Exec shell executor; exactly one JSON line on stdout. */
export const PROBE_COMMAND = ['node', '-e', singleQuote(probeProgram), 'fs', singleQuote(PRINCIPAL_ENV)].join(' ');

function firstJsonLine(stdout) {
  return String(stdout ?? '').split('\n').map(part => part.trim()).find(part => part.startsWith('{')) ?? null;
}

function count(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : 0;
}

/** Parse the probe's stdout; throws when the box answered with anything other than the report. */
export function parseProbeOutput(execResult) {
  if (execResult?.result?.case !== 'success') throw new Error('probe did not run');
  const { exitCode, stdout } = execResult.result.value ?? {};
  if (exitCode !== 0) throw new Error(`probe exited with ${exitCode}`);
  const line = firstJsonLine(stdout);
  if (!line) throw new Error('probe produced no report');
  const report = JSON.parse(line);
  if (report?.ok !== true || !Array.isArray(report.entries)) throw new Error('probe report is malformed');
  return report.entries.map(entry => ({
    pid: count(entry?.pid),
    ppid: count(entry?.ppid),
    display: typeof entry?.display === 'number' ? entry.display : displayNumberOf(entry?.display),
    agent: entry?.agent === true,
    principal: typeof entry?.principal === 'string' ? entry.principal : null,
    cmdline: typeof entry?.cmdline === 'string' ? entry.cmdline : '',
  }));
}

/** True when the response is the noVNC page served by websockify, not a proxy error page. */
export function isNovncResponse(status, headers = {}) {
  const server = String(headers.server ?? '').toLowerCase();
  const type = String(headers['content-type'] ?? '').toLowerCase();
  return status === 200 && server.includes('websockify') && type.includes('text/html');
}

function configuredState(origin, reason, checkedAt) {
  let novncPort = null;
  try {
    const url = new URL(origin);
    novncPort = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  } catch { /* origin is validated by the server */ }
  return { target: origin, display: null, novncPort, source: 'configured', fallback: Boolean(reason), reason: reason ?? null, checkedAt };
}

/**
 * Resolve where the desktop viewer should connect (one instance per slot).
 *
 * Each slot caches its own answer. The order is: session display read from the box -> that
 * display's noVNC port on the configured origin -> the last display seen for the slot -> the
 * configured origin with `fallback: true` and a reason, so a failed resolution stays visible
 * (status and logs) instead of a silently empty screen.
 */
export class DesktopDisplayResolver {
  constructor({ slot, origin, probe, fetchImpl = globalThis.fetch, log = console.warn,
    ttlMs = 10_000, retryAfterMs = 30_000, lastSeen = null, now = Date.now, portFor = novncPortForDisplay } = {}) {
    this.slot = slot;
    this.origin = origin;
    this.probe = probe;
    this.fetchImpl = fetchImpl;
    this.log = log;
    this.ttlMs = ttlMs;
    this.retryAfterMs = retryAfterMs;
    this.now = now;
    this.portFor = portFor;
    this.lastSeen = lastSeen;
    this.current = configuredState(origin, null, null);
    this.previousTarget = null;
    this.cached = null;
    this.inFlight = null;
  }

  /** Cached state without touching the box; this is what the admin status shows. */
  state() {
    const current = this.current, lastSeen = this.lastSeen;
    return {
      slot: this.slot,
      source: current.source,
      display: current.display,
      novncPort: current.novncPort,
      fallback: current.fallback,
      reason: current.reason,
      checkedAt: current.checkedAt,
      lastSeen: lastSeen?.display ? { display: lastSeen.display, novncPort: lastSeen.novncPort, at: lastSeen.at } : null,
    };
  }

  view() {
    return { target: this.current.target, state: this.state() };
  }

  /** Current viewer target; a failed refresh keeps the last answer and marks it as fallback. */
  async resolve() {
    const fresh = this.cached && this.now() - this.cached.at < (this.cached.ok ? this.ttlMs : this.retryAfterMs);
    if (!fresh) {
      if (!this.inFlight) this.inFlight = this.refresh().catch(() => {}).finally(() => { this.inFlight = null; });
      await this.inFlight;
    }
    return this.view();
  }

  fallback(reason, { keepTarget = false } = {}) {
    const checkedAt = new Date(this.now()).toISOString();
    this.cached = { at: this.now(), ok: false };
    let next = configuredState(this.origin, reason, checkedAt);
    if (keepTarget && this.lastSeen?.display) {
      next = {
        target: withPort(this.origin, this.lastSeen.novncPort) ?? this.origin,
        display: this.lastSeen.display,
        novncPort: this.lastSeen.novncPort,
        source: 'last-seen',
        fallback: true,
        reason,
        checkedAt,
      };
    }
    this.current = next;
    const seen = this.lastSeen?.display ? ` (last session display :${this.lastSeen.display} at ${this.lastSeen.at})` : '';
    this.log(`[vnc] ${this.slot} viewer fallback: ${reason} -> ${next.target}${seen}`);
    return this.view();
  }

  async refresh() {
    const checkedAt = new Date(this.now()).toISOString();
    let entries;
    try {
      entries = parseProbeOutput(await this.probe());
    } catch (error) {
      return this.fallback(`无法读取执行桌面里的会话显示（${error?.message ?? 'probe failed'}）`);
    }
    const display = resolveSessionDisplay(entries);
    // The port may be remapped (a stand-in box in tests), everything else follows from the display.
    const session = display ? { ...display, novncPort: this.portFor(display.display) } : null;
    if (!session) {
      const boxDisplays = [...new Set(entries.map(entry => displayNumberOf(displayText(entry))))].filter(Boolean).sort((a, b) => a - b);
      return this.fallback(boxDisplays.length
        ? `执行桌面里只有镜像自检用的显示 ${boxDisplays.map(number => `:${number}`).join('、')}，没有会话显示`
        : '执行桌面里没有找到任何带 DISPLAY 的会话进程');
    }
    const target = withPort(this.origin, session.novncPort);
    if (!target) return this.fallback(`无法把会话显示 :${session.display} 映射到端口 ${session.novncPort}`);
    let response;
    try {
      response = await this.fetchImpl(`${target}/vnc.html`, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5_000) });
    } catch {
      return this.fallback(`会话显示 :${session.display} 的 noVNC（${target}）连不上`, { keepTarget: true });
    }
    // The check may receive a real Response or a plain { status, headers } from a caller's probe.
    const raw = response?.headers;
    const headers = raw && typeof raw.entries === 'function' ? Object.fromEntries(raw.entries())
      : typeof raw?.get === 'function' ? { server: raw.get('server') ?? '', 'content-type': raw.get('content-type') ?? '' }
        : raw ?? {};
    response?.body?.cancel?.()?.catch?.(() => {});
    if (!isNovncResponse(response?.status, headers)) {
      return this.fallback(`会话显示 :${session.display} 的 noVNC（${target}）没有返回查看页（HTTP ${response?.status ?? '无响应'}）`, { keepTarget: true });
    }
    this.cached = { at: this.now(), ok: true };
    // :1 is shared by every bot of the box, so only the desktop slot remembers a seen display.
    if (this.slot === 'desktop') this.lastSeen = { display: session.display, novncPort: session.novncPort, at: checkedAt };
    this.current = { target, display: session.display, novncPort: session.novncPort, source: 'session', fallback: false, reason: null, checkedAt };
    if (this.previousTarget && this.previousTarget !== target) this.log(`[vnc] ${this.slot} viewer target moved to ${target} (session display :${session.display})`);
    this.previousTarget = target;
    return this.view();
  }
}
