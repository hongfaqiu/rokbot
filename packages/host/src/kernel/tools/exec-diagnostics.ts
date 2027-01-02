import { resolveCalendarDayBoundsMs } from '../../util/time-zone.js';
import {
  authorizeDiagnosticToolCall,
  buildBotIsolatedUsageDiagnostic,
  isDiagnosticToolName,
} from '../diagnostics/grants.js';
import { listDiagnosticAlerts } from '../diagnostics/alerts.js';
import { getPluginAndConnectorHealth } from '../diagnostics/health-errors.js';
import { listDiagnosticReports } from '../diagnostics/reports.js';
import { queryTurnDiagnostics } from '../diagnostics/turn-telemetry.js';
import type { ToolExecutionResult, ToolExecOpts, ToolRunnerAccess } from './types.js';

export async function execDiagnosticsTool(
  runner: ToolRunnerAccess,
  agentId: string,
  userId: string,
  convId: string,
  toolName: string,
  args: Record<string, unknown>,
  opts?: ToolExecOpts,
): Promise<ToolExecutionResult | null> {
  if (!isDiagnosticToolName(toolName)) {
    return null;
  }

  const botPerms = runner.connectors?.getBotToolPermissions(agentId);
  if (botPerms?.tools[toolName] === 'deny') {
    runner.db.recordSecurityAudit({
      eventType: 'diagnostic_tool_denied',
      actorUserId: (typeof userId === 'string' && userId.trim()) ? userId.trim() : 'unknown',
      targetId: agentId,
      outcome: 'denied',
      detail: {
        toolName,
        code: 'tool_denied',
        policySource: 'explicit',
      },
    });
    return {
      output: {
        ok: false,
        code: 'tool_denied',
        error: `Tool "${toolName}" is denied for agent "${agentId}"`,
      },
      isError: true,
    };
  }

  // Server-side permission enforcement: checks active non-expired/non-revoked grant
  // (or strict admin 1:1 default when no explicit policy exists), cross-bot, cross-user,
  // cross-scenario, group/automation/shared-access isolation, and records security audit.
  const decision = authorizeDiagnosticToolCall(runner.db, {
    agentId,
    userId,
    toolName,
    conversationAgentId: opts?.conversationAgentId,
    role: opts?.role,
    automationRun: opts?.automationRun,
    isGroup: opts?.isGroup,
    isSharedAccess: opts?.isSharedAccess,
    isProactive: opts?.proactiveTurn,
    peerDelegation: opts?.peerDelegation,
    isWorker: opts?.isWorker,
    activeScenario: opts?.scenario ?? null,
    requestedScenario: typeof args.scenario === 'string' ? args.scenario : null,
    requestedAgentId: typeof args.agentId === 'string' ? args.agentId : null,
    requestedUserId: typeof args.userId === 'string' ? args.userId : null,
    audit: true,
  });

  if (!decision.allowed) {
    return {
      output: {
        ok: false,
        code: decision.code,
        error: decision.reason,
      },
      isError: true,
    };
  }

  if (toolName === 'DiagnoseUsage') {
    const range = typeof args.range === 'string' ? args.range : '7d';
    const timeZone = typeof args.timeZone === 'string' && args.timeZone.trim() ? args.timeZone.trim() : undefined;
    const summary = buildBotIsolatedUsageDiagnostic(runner.db, {
      agentId: decision.scopedAgentId,
      userId: decision.scopedUserId,
      allowedScenarios: decision.effectiveScenarios,
      includeNullScenario: decision.includeNullScenario,
      range,
      timeZone,
    });
    return {
      output: {
        ...summary,
        grant: {
          id: decision.grant.id,
          preset: decision.grant.preset,
          source: decision.policySource,
          expiresAtMs: decision.grant.expiresAtMs,
        },
      },
    };
  }

  if (toolName === 'DiagnoseLatencyAndCache') {
    const range = ['today', '7d', '30d', 'all'].includes(typeof args.range === 'string' ? args.range : '')
      ? String(args.range)
      : '7d';
    const nowMs = Date.now();
    const rawTz =
      (typeof args.timeZone === 'string' && args.timeZone.trim() ? args.timeZone.trim() : undefined) ||
      runner.db.getHostSettings(decision.scopedUserId).userTimeZone ||
      'UTC';
    const dayBounds = range === 'today' ? resolveCalendarDayBoundsMs(nowMs, rawTz) : null;
    const sinceMs =
      dayBounds
        ? dayBounds.startMs
        : range === '30d'
          ? nowMs - 30 * 86_400_000
          : range === 'all'
            ? undefined
            : nowMs - 7 * 86_400_000;
    const untilMs = dayBounds ? dayBounds.endExclusiveMs - 1 : undefined;
    const limitRaw = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.floor(args.limit) : 25;
    const limit = Math.max(1, Math.min(50, limitRaw));
    const report = queryTurnDiagnostics(runner.db, {
      agentId: decision.scopedAgentId,
      userId: decision.scopedUserId,
      allowedScenarios: decision.effectiveScenarios,
      includeNullScenario: decision.includeNullScenario,
      sinceMs,
      untilMs,
      limit,
    });
    return {
      output: {
        ...report,
        timeZone: dayBounds ? dayBounds.timeZone : rawTz,
        range,
        ...(dayBounds ? { today: dayBounds.dateStr } : {}),
        isolation: {
          botId: decision.scopedAgentId,
          userId: decision.scopedUserId,
          scenarios: decision.effectiveScenarios ?? 'all_authorized',
          rawDataAccess: false,
        },
        grant: {
          id: decision.grant.id,
          preset: decision.grant.preset,
          source: decision.policySource,
          expiresAtMs: decision.grant.expiresAtMs,
        },
      },
    };
  }

  if (toolName === 'DiagnoseSystemHealth') {
    const range = typeof args.range === 'string' ? args.range : '7d';
    const nowMs = Date.now();
    const rawTz = runner.db.getHostSettings(decision.scopedUserId).userTimeZone || 'UTC';
    const dayBounds = range === 'today' ? resolveCalendarDayBoundsMs(nowMs, rawTz) : null;
    const sinceMs =
      dayBounds
        ? dayBounds.startMs
        : range === '30d'
          ? nowMs - 30 * 86_400_000
          : nowMs - 7 * 86_400_000;
    const health = getPluginAndConnectorHealth(runner.db, {
      userId: decision.scopedUserId,
      role: 'member',
      agentId: decision.scopedAgentId,
      allowedScenarios: decision.effectiveScenarios,
      sinceMs,
    });
    const alerts = listDiagnosticAlerts(runner.db, {
      agentId: decision.scopedAgentId,
      userId: decision.scopedUserId,
      includeGlobal: false,
      limit: 20,
    });
    const reports = decision.grant.scopes.includes('reports:read')
      ? listDiagnosticReports(runner.db, {
          agentId: decision.scopedAgentId,
          userId: decision.scopedUserId,
          includeGlobal: false,
          limit: 5,
        }).map((r) => ({
          id: r.id,
          reportType: r.reportType,
          periodKey: r.periodKey,
          hostVersion: r.hostVersion,
          outboundPolicy: r.outboundPolicy,
          outboundDispatched: r.outboundDispatched,
          summary: r.summary,
          createdAtMs: r.createdAtMs,
        }))
      : [];
    return {
      output: {
        ok: true,
        isolation: {
          botId: decision.scopedAgentId,
          userId: decision.scopedUserId,
          scenarios: decision.effectiveScenarios ?? 'all_authorized',
          rawDataAccess: false,
        },
        grant: {
          id: decision.grant.id,
          preset: decision.grant.preset,
          source: decision.policySource,
          expiresAtMs: decision.grant.expiresAtMs,
        },
        summary: health.summary,
        errorStratification: health.errorStratification,
        plugins: health.items,
        alerts,
        reports,
      },
    };
  }

  return null;
}
