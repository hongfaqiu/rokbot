// Appended after the bundle's own statements, before the exports tail.
//
// The box readiness probe must not depend on ControlService.Ping / PingRequest. Those two names are
// lazy-init (`__esm`) locals of init_control_service_pb, not top-level bindings of this library, so an
// export slot for them stays `undefined` forever; and a Unary method needs `MethodKind`, which this
// library does not bind either. What a broken probe did: `new PingRequest()` threw inside the same
// `try` as the call, classifyPingFailure read that TypeError as `crash`, waitUntilReady retried that
// verdict until its 90000 ms deadline and every box tool went missing.
//
// The probe keeps its old surface (same timeout, `ok` / `timeout` / `refused` / `crash`, same
// `latencyMs` / `causeSummary`, still quoted by the unreachable error) and asks the daemon
// over the client protocol instead of connect-web: one unary request (`content-type:
// application/json`, `connect-protocol-version: 1`) to ControlService.Exec, an existing
// ServerStreaming method. The body still names the requested execId, so a daemon that streams frames
// fails to parse instead of silently answering. The largest timeout setTimeout accepts (2^31-1 ms)
// stops an oversized one from overflowing into an immediate abort.
// See docs/ARCHITECTURE.md, "Box readiness probe".
const __rokbotProbeMaxTimerMs = 2147483647;
function __rokbotProbeUrl(endpoint) {
  const host = String(endpoint.host);
  const authority = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `http://${authority}:${endpoint.port}/agent.v1.ControlService/Exec`;
}
async function __rokbotProbeClassified(ctx, endpoint, timeoutMs) {
  void ctx;
  const start = Date.now();
  const remaining = Math.max(1, Math.min(timeoutMs, __rokbotProbeMaxTimerMs));
  let issued = false;
  try {
    const response = await fetch(__rokbotProbeUrl(endpoint), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "connect-protocol-version": "1",
        "authorization": `Bearer ${endpoint.authToken}`,
        ...(endpoint.headers ?? {}),
      },
      body: JSON.stringify({ execId: "rokbot-readiness-probe" }),
      signal: AbortSignal.timeout(remaining),
    });
    issued = true;
    await response.body?.cancel();
    return { outcome: "ok", latencyMs: Date.now() - start };
  } catch (error64) {
    // A failure before the request went out is this probe's own bug, never a verdict on the daemon:
    // say so, so it cannot read as a healthy-but-slow box or retry silently for 90 s.
    if (!issued) reportHostDiagnosticOrStderr({ kind: "box_readiness_probe_failed", errorClass: errorLogTag(error64) });
    const connectError = error64 instanceof ConnectError ? error64 : ConnectError.from(error64);
    const errno = findSystemErrno(error64);
    const codeName = Code[connectError.code] ?? "unknown";
    const causeSummary = errno != null ? `${codeName}/${errno}` : codeName;
    if (connectError.code === Code.DeadlineExceeded || (error64 instanceof Error && error64.name === "TimeoutError")) {
      return { outcome: "timeout", latencyMs: Date.now() - start, causeSummary };
    }
    if (errno === "ECONNREFUSED" || /ECONNREFUSED/i.test(connectError.message)) {
      return { outcome: "refused", latencyMs: Date.now() - start, causeSummary };
    }
    return { outcome: "crash", latencyMs: Date.now() - start, causeSummary };
  }
}
async function pingBoxTransportClassified(ctx, transport, timeoutMs = 1500) {
  return await __rokbotProbeClassified(ctx, transport.endpoint, timeoutMs);
}
