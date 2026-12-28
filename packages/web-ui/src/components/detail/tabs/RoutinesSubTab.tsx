import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { Check, ChevronDown, ChevronLeft, Clock, Copy, Eye, EyeOff, Globe, Hand, Loader2, Pause, Pencil, Play, Plus, RefreshCw, Save, Trash2, Zap } from 'lucide-react';
import { buildCronFromVisual, formatCronSchedule, formatNextRunFullTime, formatNextRunTime, formatRoutineTriggerSummary, isValidCronExpression, normalizeCronMacro, parseCronToVisual, type VisualCronFrequency, type VisualCronState } from '@rokbot/protocol';
import { copyTextToClipboard } from '@/lib/clipboard';
import { bi, formatListTime } from '@/lib/i18n';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { detailCacheKeys, fetchWithSwr, getBotDetailCacheValue, invalidateBotDetailCacheKey } from '@/lib/bot-detail-cache';
import { api, TransportError, type AutomationWebhookCredentialResponse, type RoutineRunRecord, type WebhookDeliveryLog, type WebhookTestDelivery } from '@/transport';
import { Modal } from '@/components/common/Modal';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';
import { ROUTINE_TIMEZONES, CRON_VISUAL_PRESETS, resolveRoutineTriggerType, resolveRoutineCron, resolveRoutineTimeZone, browserTimeZone, pad2, visualTimeValue, parseVisualTimeValue, ROUTINE_VISUAL_FREQUENCIES, ROUTINE_WEEKDAY_ORDER, ROUTINE_WEEKDAY_ZH, ROUTINE_WEEKDAY_EN, type RoutineTriggerKind, type RoutineItem } from './routine-helpers';

export const RoutinesSubTab: React.FC<{ agentId: string }> = ({ agentId }) => {
  const lang = useSessionStore((s) => s.lang);
  const activeAccount = useSessionStore((s) => s.activeAccount);
  const pushToast = useUiStore((s) => s.pushToast);

  const [routines, setRoutines] = useState<RoutineItem[]>(
    () => getBotDetailCacheValue<RoutineItem[]>(detailCacheKeys.routines(agentId)) ?? [],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingId, setEditingId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [triggerType, setTriggerType] = useState<RoutineTriggerKind>('cron');
  const [cron, setCron] = useState('0 9 * * *');
  const [visualCron, setVisualCron] = useState<VisualCronState>(() => parseCronToVisual('0 9 * * *'));
  const [cronError, setCronError] = useState<string | null>(null);
  const [timeZone, setTimeZone] = useState<string>(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
    } catch {
      return 'Asia/Shanghai';
    }
  });
  const [eventName, setEventName] = useState('file.changed');
  const [prompt, setPrompt] = useState('');
  const [saving, setSaving] = useState(false);

  const [webhookCred, setWebhookCred] = useState<(AutomationWebhookCredentialResponse & { targetUrl?: string; headers?: Record<string, string> }) | null>(null);
  const [credLoading, setCredLoading] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [showHeader, setShowHeader] = useState(false);
  const [webhookTargetUrl, setWebhookTargetUrl] = useState('');
  const [webhookHeaderRows, setWebhookHeaderRows] = useState<Array<{ id: string; key: string; value: string }>>([]);
  const [webhookSaving, setWebhookSaving] = useState(false);
  const [webhookRotating, setWebhookRotating] = useState(false);
  const [needsReconnectConnectors, setNeedsReconnectConnectors] = useState<Array<{ id: string; name: string; status: string }>>([]);
  const openConnectors = useUiStore((s) => s.openConnectors);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [runs, setRuns] = useState<RoutineRunRecord[]>([]);
  const [runsCursor, setRunsCursor] = useState<string | null>(null);
  const [runsLoading, setRunsLoading] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [expandedRunIds, setExpandedRunIds] = useState<Record<string, boolean>>({});
  const [testingRun, setTestingRun] = useState(false);
  const [testStatus, setTestStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [webhookTestDelivery, setWebhookTestDelivery] = useState<WebhookTestDelivery | null>(null);
  const [webhookTestStatus, setWebhookTestStatus] = useState<number | null>(null);
  const [webhookTestError, setWebhookTestError] = useState<string | null>(null);
  const [webhookLogsOpen, setWebhookLogsOpen] = useState(false);
  const [webhookLogsLoading, setWebhookLogsLoading] = useState(false);
  const [webhookLogs, setWebhookLogs] = useState<WebhookDeliveryLog[]>([]);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Per-routine serialization queue to prevent rapid toggle races
  const toggleQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const latestEnabledIntentRef = useRef<Map<string, boolean>>(new Map());

  const load = useCallback(
    (force = false) => {
      const key = detailCacheKeys.routines(agentId);
      const cached = getBotDetailCacheValue<RoutineItem[]>(key);
      if (cached !== undefined) {
        setRoutines(cached);
      }
      void fetchWithSwr(
        key,
        () =>
          api
            .getAgentAutomations(agentId)
            .then((list) => (Array.isArray(list) ? list : [])),
        { force },
      )
        .then((list) => setRoutines(list))
        .catch(() => {
          if (cached === undefined) setRoutines([]);
        });
    },
    [agentId],
  );

  useEffect(() => {
    setSelectedId(null);
    setFormMode('closed');
    setTestStatus(null);
    setDeleteConfirmOpen(false);
    load();
    if (typeof api.listConnectors === 'function') {
      void api
        .listConnectors()
        .then((list) => {
          const items = Array.isArray(list) ? (list as Array<Record<string, unknown>>) : [];
          const bad = items
            .filter((c) => {
              const st = String(c.status ?? '').toLowerCase();
              return st === 'needs_reconnect' || st === 'expired' || st === 'error';
            })
            .map((c) => ({
              id: String(c.id ?? ''),
              name: String(c.name ?? c.catalogId ?? c.id ?? ''),
              status: String(c.status ?? ''),
            }));
          setNeedsReconnectConnectors(bad);
        })
        .catch(() => setNeedsReconnectConnectors([]));
    }
  }, [agentId, load]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const selectedRoutine = routines.find((r) => r.id === selectedId) ?? null;
  const selectedTriggerType = selectedRoutine ? resolveRoutineTriggerType(selectedRoutine) : null;

  const loadRuns = useCallback(
    (automationId: string, cursor?: string) => {
      setRunsLoading(true);
      if (cursor) {
        void api
          .listAutomationRuns(automationId, { cursor, limit: 10 })
          .then((page) => {
            const extra = (Array.isArray(page?.runs) ? page.runs : []) as unknown as RoutineRunRecord[];
            setRuns((prev) => [...prev, ...extra]);
            setRunsCursor(page?.nextCursor ?? null);
          })
          .catch(() => setRunsCursor(null))
          .finally(() => setRunsLoading(false));
        return;
      }
      void api
        .getAutomationRuns(agentId, automationId, 10)
        .then((list) => {
          const items = Array.isArray(list) ? list : [];
          setRuns(items);
          setRunsCursor(null);
          if (items.length === 10 && typeof api.listAutomationRuns === 'function') {
            void api
              .listAutomationRuns(automationId, { limit: 10 })
              .then((page) => {
                if (page?.nextCursor) setRunsCursor(page.nextCursor);
              })
              .catch(() => undefined);
          }
        })
        .catch(() => setRuns([]))
        .finally(() => setRunsLoading(false));
    },
    [agentId],
  );

  const handleRerun = async (automationId: string) => {
    if (rerunning) return;
    setRerunning(true);
    try {
      await api.rerunAutomation(automationId);
      pushToast(bi('已触发重新运行', 'Triggered rerun', lang), 'success');
      loadRuns(automationId);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Rerun failed', 'danger');
    } finally {
      setRerunning(false);
    }
  };

  useEffect(() => {
    setShowSecret(false);
    setShowHeader(false);
    setWebhookCred(null);
    setWebhookTargetUrl('');
    setWebhookHeaderRows([]);
    setWebhookTestDelivery(null);
    setWebhookTestStatus(null);
    setWebhookTestError(null);
    setWebhookLogsOpen(false);
    setWebhookLogs([]);
    setRuns([]);
    setExpandedRunIds({});
    setTestStatus(null);
    if (!selectedRoutine) return;
    loadRuns(selectedRoutine.id);
    if (selectedTriggerType !== 'webhook') return;
    let cancelled = false;
    setCredLoading(true);
    void api
      .getAutomationWebhookCredential(agentId, selectedRoutine.id)
      .then((cred) => {
        if (!cancelled) {
          setWebhookCred(cred);
          setWebhookTargetUrl(typeof cred?.targetUrl === 'string' ? cred.targetUrl : '');
          const hdrs = cred?.headers && typeof cred.headers === 'object' ? Object.entries(cred.headers) : [];
          setWebhookHeaderRows(hdrs.map(([key, value], idx) => ({ id: `hdr-${idx}-${key}`, key, value: String(value ?? '') })));
          const wid = cred?.webhookId || selectedRoutine.webhook?.id;
          if (wid && typeof api.getWebhookLogs === 'function') {
            void api
              .getWebhookLogs(wid)
              .then((logs) => {
                if (!cancelled) setWebhookLogs(Array.isArray(logs) ? logs : []);
              })
              .catch(() => undefined);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setWebhookCred(null);
      })
      .finally(() => {
        if (!cancelled) setCredLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, selectedRoutine?.id, selectedTriggerType, loadRuns]);

  const loadWebhookLogs = useCallback(async (webhookId: string) => {
    if (!webhookId || typeof api.getWebhookLogs !== 'function') return;
    setWebhookLogsLoading(true);
    try {
      const logs = await api.getWebhookLogs(webhookId);
      setWebhookLogs(Array.isArray(logs) ? logs : []);
    } catch {
      setWebhookLogs([]);
    } finally {
      setWebhookLogsLoading(false);
    }
  }, []);

  const handleTestWebhook = async (webhookId: string) => {
    if (!webhookId || testingWebhook) return;
    setTestingWebhook(true);
    setWebhookTestDelivery(null);
    setWebhookTestStatus(null);
    setWebhookTestError(null);
    try {
      const res = await api.testWebhook(webhookId);
      const status =
        typeof res?.delivery?.statusCode === 'number'
          ? res.delivery.statusCode
          : res?.ok
            ? 200
            : null;
      const delivery = res?.delivery ?? {
        ok: Boolean(res?.ok),
        ...(status !== null ? { statusCode: status } : {}),
      };
      setWebhookTestStatus(status);
      setWebhookTestDelivery(delivery);
      if (delivery.ok) {
        pushToast(bi('Webhook 测试投递成功', 'Webhook test delivered', lang), 'success');
      } else {
        pushToast(delivery.error || bi('Webhook 测试未通过', 'Webhook test failed', lang), 'warning');
      }
      await loadWebhookLogs(webhookId);
    } catch (err) {
      const status = err instanceof TransportError && err.status > 0 ? err.status : null;
      const msg = err instanceof Error ? err.message : bi('Webhook 测试失败', 'Webhook test failed', lang);
      setWebhookTestStatus(status);
      setWebhookTestError(msg);
      pushToast(msg, 'danger');
      await loadWebhookLogs(webhookId);
    } finally {
      setTestingWebhook(false);
    }
  };

  const handleSerializedToggle = (routineId: string, nextEnabled: boolean) => {
    const previous = routines.find((r) => r.id === routineId)?.enabled ?? !nextEnabled;
    latestEnabledIntentRef.current.set(routineId, nextEnabled);
    setRoutines((prev) =>
      prev.map((r) => (r.id === routineId ? { ...r, enabled: nextEnabled } : r)),
    );

    const prevChain = toggleQueueRef.current.get(routineId) ?? Promise.resolve();
    const nextChain = prevChain
      .catch(() => undefined)
      .then(async () => {
        try {
          await api.setAgentAutomationEnabled(agentId, routineId, nextEnabled);
        } catch (err) {
          if (latestEnabledIntentRef.current.get(routineId) === nextEnabled) {
            setRoutines((prev) =>
              prev.map((r) => (r.id === routineId ? { ...r, enabled: previous } : r)),
            );
            pushToast(err instanceof Error ? err.message : bi('切换失败', 'Toggle failed', lang), 'danger');
          }
        }
      });
    toggleQueueRef.current.set(routineId, nextChain);
  };

  const handleTestRoutine = async (routineId: string) => {
    setTestingRun(true);
    setTestStatus(null);
    try {
      await api.runAgentAutomationNow(agentId, routineId);
      const okMsg = bi('测试运行已触发', 'Test run triggered', lang);
      setTestStatus({ ok: true, text: okMsg });
      pushToast(okMsg, 'success');
      loadRuns(routineId);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : bi('测试运行失败', 'Test run failed', lang);
      setTestStatus({ ok: false, text: errMsg });
      pushToast(errMsg, 'danger');
    } finally {
      setTestingRun(false);
    }
  };

  const handleConfirmDeleteRoutine = async () => {
    if (!selectedRoutine) return;
    setDeleting(true);
    try {
      await api.deleteAgentAutomation(agentId, selectedRoutine.id);
      setDeleteConfirmOpen(false);
      setSelectedId(null);
      // Drop the row right away and bypass the SWR cache: without `force` the
      // 20s detail cache keeps serving the deleted routine (stale card in UI).
      setRoutines((prev) => prev.filter((r) => r.id !== selectedRoutine.id));
      invalidateBotDetailCacheKey(detailCacheKeys.routines(agentId));
      load(true);
      pushToast(bi('已删除例行任务', 'Routine deleted', lang), 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('删除失败', 'Delete failed', lang), 'danger');
    } finally {
      setDeleting(false);
    }
  };

  const resolveGatewayFullUrl = (pathOrUrl: string): string => {
    if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
    const base =
      activeAccount?.gatewayUrl?.replace(/\/+$/, '') ||
      (typeof window !== 'undefined' && window.location.protocol.startsWith('http')
        ? window.location.origin
        : 'http://192.168.31.169:18990');
    return `${base}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`;
  };

  const copyText = async (key: string, value: string, labelZh: string, labelEn: string) => {
    try {
      await copyTextToClipboard(value);
      setCopiedKey(key);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1500);
      pushToast(bi(`已复制${labelZh}`, `Copied ${labelEn}`, lang), 'success');
    } catch {
      pushToast(bi('无法访问剪贴板', 'Clipboard unavailable', lang), 'warning');
    }
  };

  const applyVisualCron = (next: VisualCronState) => {
    setVisualCron(next);
    const nextCron = buildCronFromVisual(next);
    setCron(nextCron);
    setCronError(isValidCronExpression(nextCron) ? null : bi('Cron 表达式无效', 'Invalid cron expression', lang));
  };

  const handleCronInputChange = (value: string) => {
    setCron(value);
    setVisualCron(parseCronToVisual(value));
    setCronError(isValidCronExpression(value) ? null : bi('Cron 表达式无效', 'Invalid cron expression', lang));
  };

  const handleVisualFrequencyChange = (frequency: VisualCronFrequency) => {
    const next: VisualCronState =
      frequency === 'custom'
        ? { ...visualCron, frequency, customCron: cron }
        : {
            ...visualCron,
            frequency,
            minute: frequency === 'interval' ? 0 : visualCron.minute,
            weekdays:
              frequency === 'weekly' && visualCron.weekdays.length === 0 ? [1] : visualCron.weekdays,
            dayOfMonth: Math.min(31, Math.max(1, visualCron.dayOfMonth || 1)),
            intervalValue:
              frequency === 'interval'
                ? Math.min(
                    visualCron.intervalUnit === 'hour' ? 23 : 59,
                    Math.max(1, visualCron.intervalValue || 15),
                  )
                : visualCron.intervalValue,
          };
    applyVisualCron(next);
  };

  const updateVisualCron = (patch: Partial<VisualCronState>) => {
    applyVisualCron({ ...visualCron, ...patch });
  };

  const openCreateForm = () => {
    setFormMode('create');
    setEditingId(null);
    setName('');
    setTriggerType('cron');
    setCron('0 9 * * *');
    setVisualCron(parseCronToVisual('0 9 * * *'));
    setCronError(null);
    setEventName('file.changed');
    setPrompt('');
  };

  const openEditForm = (routine: RoutineItem) => {
    setFormMode('edit');
    setEditingId(routine.id);
    setName(routine.name);
    setTriggerType(resolveRoutineTriggerType(routine));
    const nextCron = resolveRoutineCron(routine) || '0 9 * * *';
    setCron(nextCron);
    setVisualCron(parseCronToVisual(nextCron));
    setCronError(null);
    if (routine.timeZone || routine.schedule?.timeZone) {
      setTimeZone(routine.timeZone || routine.schedule?.timeZone || timeZone);
    }
    const eventVal = routine.eventTrigger?.event;
    if (typeof eventVal === 'string' && eventVal.trim()) {
      setEventName(eventVal.trim());
    }
    setPrompt(routine.prompt);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !prompt.trim()) return;
    if (triggerType === 'cron' && !isValidCronExpression(cron)) {
      setCronError(bi('Cron 表达式无效', 'Invalid cron expression', lang));
      return;
    }
    setSaving(true);
    try {
      const normalizedCron =
        triggerType === 'cron' ? normalizeCronMacro(cron.trim() || '0 9 * * *') : '';
      const payload = {
        name: name.trim(),
        triggerType: triggerType as 'cron' | 'webhook' | 'event' | 'manual',
        ...(triggerType === 'cron' ? { cron: normalizedCron, timeZone } : { cron: '' }),
        ...(triggerType === 'event' ? { eventTrigger: { event: eventName } } : {}),
        prompt: prompt.trim(),
        schedule:
          triggerType === 'webhook'
            ? { kind: 'webhook' as const }
            : triggerType === 'event'
              ? { kind: 'event' as const }
              : triggerType === 'manual'
                ? { kind: 'manual' as const }
                : { kind: 'cron' as const, cron: normalizedCron, timeZone },
      };

      if (formMode === 'edit' && editingId) {
        const updated = await api.updateAgentAutomation(agentId, editingId, payload);
        setRoutines((prev) => prev.map((r) => (r.id === editingId ? updated : r)));
        setSelectedId(updated.id);
        setFormMode('closed');
        pushToast(bi('例行任务已更新', 'Routine updated', lang), 'success');
      } else {
        const created = await api.createAgentAutomation(agentId, {
          ...payload,
          enabled: true,
        });
        setRoutines((prev) => (prev.some((r) => r.id === created.id) ? prev : [...prev, created]));
        setFormMode('closed');
        if (resolveRoutineTriggerType(created) === 'webhook' || triggerType === 'webhook') {
          setSelectedId(created.id);
        }
        pushToast(bi('例行任务已创建', 'Routine created', lang), 'success');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const renderForm = () => (
    <form
      data-testid="routine-form"
      onSubmit={handleSubmitForm}
      className="p-3.5 rounded-[14px] bg-[var(--rok-bg-surface-2)]/75 border border-[var(--rok-border-subtle)] space-y-2.5"
    >
      <input
        type="text"
        required
        autoFocus
        data-testid="routine-name-input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={bi('任务名称', 'Routine name', lang)}
        className="w-full h-9 px-3 rounded-lg bg-[var(--rok-bg-card)] text-[13px] outline-none"
      />

      {/* Trigger type toggle: 定时 / Webhook / 事件 / 手动 */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-[10px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
        <button
          type="button"
          data-testid="routine-trigger-cron"
          onClick={() => setTriggerType('cron')}
          className={`h-7 rounded-[7px] text-[11.5px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition ${
            triggerType === 'cron'
              ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
              : 'text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]'
          }`}
        >
          <Clock className="w-3 h-3" />
          <span>{bi('定时', 'Cron', lang)}</span>
        </button>
        <button
          type="button"
          data-testid="routine-trigger-webhook"
          onClick={() => setTriggerType('webhook')}
          className={`h-7 rounded-[7px] text-[11.5px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition ${
            triggerType === 'webhook'
              ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
              : 'text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]'
          }`}
        >
          <Globe className="w-3 h-3" />
          <span>Webhook</span>
        </button>
        <button
          type="button"
          data-testid="routine-trigger-event"
          onClick={() => setTriggerType('event')}
          className={`h-7 rounded-[7px] text-[11.5px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition ${
            triggerType === 'event'
              ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
              : 'text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]'
          }`}
        >
          <span>{bi('事件', 'Event', lang)}</span>
        </button>
        <button
          type="button"
          data-testid="routine-trigger-manual"
          onClick={() => setTriggerType('manual')}
          className={`h-7 rounded-[7px] text-[11.5px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition ${
            triggerType === 'manual'
              ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
              : 'text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]'
          }`}
        >
          <span>{bi('手动', 'Manual', lang)}</span>
        </button>
      </div>

      {triggerType === 'cron' && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1">
            {CRON_VISUAL_PRESETS.map((preset) => (
              <button
                key={preset.cron}
                type="button"
                data-testid={`routine-cron-preset-${preset.cron}`}
                onClick={() => handleCronInputChange(preset.cron)}
                className={`h-6 px-2 rounded-full text-[11px] font-medium cursor-pointer ${
                  cron.trim() === preset.cron
                    ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                    : 'bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)]'
                }`}
              >
                {bi(preset.labelZh, preset.labelEn, lang)}
              </button>
            ))}
          </div>

          <div className="space-y-2 p-2.5 rounded-[10px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
            <div className="text-[11px] font-semibold text-[var(--rok-text-muted)]">
              {bi('可视化计划构建器', 'Visual Schedule Builder', lang)}
            </div>
            <div className="flex flex-wrap gap-1">
              {ROUTINE_VISUAL_FREQUENCIES.map((item) => {
                const active = visualCron.frequency === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-testid={`routine-visual-freq-${item.key}`}
                    aria-pressed={active}
                    onClick={() => handleVisualFrequencyChange(item.key)}
                    className={`h-6 px-2 rounded-full text-[11px] font-medium cursor-pointer ${
                      active
                        ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                        : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)]'
                    }`}
                  >
                    {bi(item.zh, item.en, lang)}
                  </button>
                );
              })}
            </div>

            {visualCron.frequency === 'hourly' && (
              <label className="flex items-center gap-2 text-[11.5px] text-[var(--rok-text-secondary)]">
                <span>{bi('分钟', 'Minute', lang)}</span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  data-testid="routine-visual-minute"
                  value={visualCron.minute}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (!Number.isFinite(n)) return;
                    updateVisualCron({ minute: Math.max(0, Math.min(59, Math.trunc(n))) });
                  }}
                  className="w-16 h-7 px-2 rounded-md bg-[var(--rok-bg-surface-2)] text-[12px] font-mono outline-none"
                />
              </label>
            )}

            {(visualCron.frequency === 'daily' ||
              visualCron.frequency === 'weekdays' ||
              visualCron.frequency === 'weekly' ||
              visualCron.frequency === 'monthly') && (
              <div className="space-y-2">
                {visualCron.frequency === 'weekly' && (
                  <div className="flex flex-wrap gap-1">
                    {ROUTINE_WEEKDAY_ORDER.map((day) => {
                      const active = visualCron.weekdays.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          data-testid={`routine-visual-weekday-${day}`}
                          aria-pressed={active}
                          onClick={() => {
                            if (active && visualCron.weekdays.length <= 1) return;
                            const nextDays = active
                              ? visualCron.weekdays.filter((d) => d !== day)
                              : [...visualCron.weekdays, day].sort((a, b) => a - b);
                            updateVisualCron({ weekdays: nextDays });
                          }}
                          className={`h-6 min-w-6 px-1.5 rounded-full text-[11px] font-semibold cursor-pointer ${
                            active
                              ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                              : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)]'
                          }`}
                        >
                          {bi(ROUTINE_WEEKDAY_ZH[day] ?? String(day), ROUTINE_WEEKDAY_EN[day] ?? String(day), lang)}
                        </button>
                      );
                    })}
                  </div>
                )}
                {visualCron.frequency === 'monthly' && (
                  <label className="flex items-center gap-2 text-[11.5px] text-[var(--rok-text-secondary)]">
                    <span>{bi('每月第几日', 'Day of month', lang)}</span>
                    <select
                      data-testid="routine-visual-dom"
                      value={visualCron.dayOfMonth}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (!Number.isFinite(n)) return;
                        updateVisualCron({ dayOfMonth: Math.max(1, Math.min(31, Math.trunc(n))) });
                      }}
                      className="h-7 px-2 rounded-md bg-[var(--rok-bg-surface-2)] text-[12px] outline-none"
                    >
                      {Array.from({ length: 31 }, (_, idx) => idx + 1).map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="flex items-center gap-2 text-[11.5px] text-[var(--rok-text-secondary)]">
                  <span>{bi('时间', 'Time', lang)}</span>
                  <input
                    type="time"
                    data-testid="routine-visual-time"
                    value={visualTimeValue(visualCron.hour, visualCron.minute)}
                    onChange={(e) => {
                      const parsed = parseVisualTimeValue(e.target.value);
                      if (!parsed) return;
                      updateVisualCron({ hour: parsed.hour, minute: parsed.minute });
                    }}
                    className="h-7 px-2 rounded-md bg-[var(--rok-bg-surface-2)] text-[12px] font-mono outline-none"
                  />
                </label>
              </div>
            )}

            {visualCron.frequency === 'interval' && (
              <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--rok-text-secondary)]">
                <span>{bi('每', 'Every', lang)}</span>
                <input
                  type="number"
                  min={1}
                  max={visualCron.intervalUnit === 'hour' ? 23 : 59}
                  data-testid="routine-visual-interval-value"
                  value={visualCron.intervalValue}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (!Number.isFinite(n)) return;
                    const max = visualCron.intervalUnit === 'hour' ? 23 : 59;
                    updateVisualCron({ intervalValue: Math.max(1, Math.min(max, Math.trunc(n))) });
                  }}
                  className="w-16 h-7 px-2 rounded-md bg-[var(--rok-bg-surface-2)] text-[12px] font-mono outline-none"
                />
                <div className="flex gap-1">
                  <button
                    type="button"
                    data-testid="routine-visual-interval-minute"
                    onClick={() =>
                      updateVisualCron({
                        intervalUnit: 'minute',
                        intervalValue: Math.max(1, Math.min(59, visualCron.intervalValue)),
                      })
                    }
                    className={`h-6 px-2 rounded-full text-[11px] font-medium cursor-pointer ${
                      visualCron.intervalUnit === 'minute'
                        ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                        : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)]'
                    }`}
                  >
                    {bi('分钟', 'Minutes', lang)}
                  </button>
                  <button
                    type="button"
                    data-testid="routine-visual-interval-hour"
                    onClick={() =>
                      updateVisualCron({
                        intervalUnit: 'hour',
                        intervalValue: Math.max(1, Math.min(23, visualCron.intervalValue)),
                      })
                    }
                    className={`h-6 px-2 rounded-full text-[11px] font-medium cursor-pointer ${
                      visualCron.intervalUnit === 'hour'
                        ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                        : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)]'
                    }`}
                  >
                    {bi('小时', 'Hours', lang)}
                  </button>
                </div>
              </div>
            )}

            {visualCron.frequency === 'custom' && (
              <div className="text-[11px] text-[var(--rok-text-muted)]">
                {bi('复杂表达式请直接在下方高级 Cron 输入框中编辑。', 'Edit complex expressions in Advanced Cron below.', lang)}
              </div>
            )}

            {isValidCronExpression(cron) && !cronError ? (
              <div
                data-testid="routine-cron-preview"
                className="text-[11.5px] text-[var(--rok-text-secondary)]"
              >
                {bi('将在：', 'Runs: ', lang)}
                <span className="font-semibold text-[var(--rok-text-primary)]">
                  {formatCronSchedule(cron, lang)}
                </span>
                {bi(' 执行', '', lang)}
              </div>
            ) : (
              <div
                data-testid="routine-cron-error"
                className="text-[11.5px] text-[var(--rok-danger)]"
              >
                {cronError || bi('Cron 表达式无效', 'Invalid cron expression', lang)}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            <label className="space-y-1">
              <span className="text-[10.5px] text-[var(--rok-text-muted)]">
                {bi('高级：Cron 表达式', 'Advanced: Cron expression', lang)}
              </span>
              <input
                type="text"
                data-testid="routine-cron-input"
                value={cron}
                onChange={(e) => handleCronInputChange(e.target.value)}
                placeholder="0 9 * * *"
                className="w-full h-9 px-3 rounded-lg bg-[var(--rok-bg-card)] text-[13px] font-mono outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10.5px] text-[var(--rok-text-muted)]">
                {bi('时区', 'Time zone', lang)}
              </span>
              <RokBotSelect
                size="sm"
                testId="routine-tz-select"
                value={timeZone}
                options={Array.from(new Set([timeZone, ...ROUTINE_TIMEZONES])).map((tz) => ({ value: tz, label: tz }))}
                onChange={(val) => setTimeZone(val)}
                className="w-full h-9 bg-[var(--rok-bg-card)]"
              />
            </label>
          </div>
        </div>
      )}

      {triggerType === 'event' && (
        <RokBotSelect
          size="sm"
          testId="routine-event-select"
          value={eventName}
          options={[
            { value: 'file.changed', label: bi('文件变更时 (file.changed)', 'On file change (file.changed)', lang) },
            { value: 'message.mentioned', label: bi('被 @ 提及时 (message.mentioned)', 'On mention (message.mentioned)', lang) },
            { value: 'task.completed', label: bi('后台任务完成时 (task.completed)', 'On task completion (task.completed)', lang) },
          ]}
          onChange={(val) => setEventName(val)}
          className="w-full h-9 bg-[var(--rok-bg-card)]"
        />
      )}

      <textarea
        rows={3}
        required
        data-testid="routine-prompt-input"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder={bi('指令提示词…', 'Instructions…', lang)}
        className="w-full p-2.5 rounded-lg bg-[var(--rok-bg-card)] text-[13px] outline-none"
      />

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => setFormMode('closed')}
          className="h-7 px-3 rounded-full bg-[var(--rok-bg-card)] text-xs cursor-pointer"
        >
          {bi('取消', 'Cancel', lang)}
        </button>
        <button
          type="submit"
          data-testid="routine-submit-btn"
          disabled={
            saving ||
            !name.trim() ||
            !prompt.trim() ||
            (triggerType === 'cron' && !isValidCronExpression(cron))
          }
          className="h-7 px-3.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-semibold disabled:opacity-50 cursor-pointer"
        >
          {saving ? bi('保存中…', 'Saving…', lang) : bi('保存', 'Save', lang)}
        </button>
      </div>
    </form>
  );

  // 1:1 RoutineDetail view
  if (selectedRoutine && formMode === 'closed') {
    const isWebhook = selectedTriggerType === 'webhook';
    const resolvedWebhookId = webhookCred?.webhookId || selectedRoutine.webhook?.id || '';
    const rawUrl = webhookCred?.url || webhookCred?.webhookUrl || (selectedRoutine.webhook?.id ? `/webhooks/trigger/${selectedRoutine.webhook.id}` : '');
    const fullUrl = rawUrl ? resolveGatewayFullUrl(rawUrl) : '';
    const secretVal = webhookCred?.secret || webhookCred?.key || '';
    const headerVal = webhookCred?.header || (secretVal ? `Authorization: Bearer ${secretVal}` : '');
    const maskedSecret = secretVal ? '••••••••••••••••••••••••' : '••••••••';
    const maskedHeader = secretVal ? 'Authorization: Bearer ••••••••••••' : 'Authorization: Bearer ••••••••';

    return (
      <div data-testid="routine-detail" className="space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            data-testid="routine-detail-back-btn"
            onClick={() => setSelectedId(null)}
            className="flex items-center gap-1 text-[14px] font-semibold text-[var(--rok-text-primary)] hover:opacity-80 min-w-0 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4 shrink-0" />
            <span className="truncate">{selectedRoutine.name}</span>
          </button>
          <span
            className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
              selectedRoutine.enabled
                ? 'bg-[var(--rok-success)]/12 text-[var(--rok-success)]'
                : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]'
            }`}
          >
            {selectedRoutine.enabled ? bi('运行中', 'Active', lang) : bi('已暂停', 'Paused', lang)}
          </span>
        </div>

        {/* 指令 */}
        <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-1.5">
          <div className="text-[11.5px] font-semibold text-[var(--rok-text-muted)]">
            {bi('指令', 'Instructions', lang)}
          </div>
          <p className="text-[13.5px] leading-relaxed text-[var(--rok-text-primary)] whitespace-pre-wrap m-0">
            {selectedRoutine.prompt}
          </p>
        </div>

        {/* 何时运行 */}
        {(() => {
          const detailTriggerType: RoutineTriggerKind = selectedTriggerType ?? 'cron';
          const detailCron = resolveRoutineCron(selectedRoutine) || '0 9 * * *';
          const detailTz = resolveRoutineTimeZone(selectedRoutine);
          const detailNextAt = selectedRoutine.nextRunAtMs;
          const detailNextFull =
            detailTriggerType === 'cron' && selectedRoutine.enabled && detailNextAt
              ? formatNextRunFullTime(detailNextAt, lang, { timeZone: detailTz || undefined })
              : '';
          const detailPrimary = formatRoutineTriggerSummary(
            {
              triggerType: detailTriggerType,
              cron: detailCron,
              schedule: selectedRoutine.schedule,
              triggerDescription: selectedRoutine.triggerDescription,
              eventTrigger: selectedRoutine.eventTrigger,
            },
            lang,
          );
          return (
            <div
              data-testid="routine-when-card"
              className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-1.5"
            >
              <div className="text-[11.5px] font-semibold text-[var(--rok-text-muted)]">
                {bi('何时运行', 'When it runs', lang)}
              </div>
              <div className="flex items-center gap-2 text-[13.5px] text-[var(--rok-text-primary)]">
                {detailTriggerType === 'webhook' ? (
                  <Globe className="w-4 h-4 text-[var(--rok-text-primary)] shrink-0" />
                ) : detailTriggerType === 'event' ? (
                  <Zap className="w-4 h-4 text-[var(--rok-text-secondary)] shrink-0" />
                ) : detailTriggerType === 'manual' ? (
                  <Hand className="w-4 h-4 text-[var(--rok-text-secondary)] shrink-0" />
                ) : (
                  <Clock className="w-4 h-4 text-[var(--rok-text-secondary)] shrink-0" />
                )}
                <span data-testid="routine-when-primary" className="font-semibold">
                  {detailPrimary}
                </span>
              </div>
              {detailNextFull && (
                <div
                  data-testid="routine-detail-next-run"
                  className="text-[12px] text-[var(--rok-text-secondary)]"
                >
                  {bi(`下次运行：${detailNextFull}`, `Next run: ${detailNextFull}`, lang)}
                </div>
              )}
              {detailTriggerType === 'cron' && (
                <div
                  data-testid="routine-detail-meta"
                  className="text-[11px] text-[var(--rok-text-muted)] break-all"
                >
                  {bi(
                    `时区：${detailTz || browserTimeZone() || '本地'} · Cron: ${detailCron}`,
                    `Time zone: ${detailTz || browserTimeZone() || 'Local'} · Cron: ${detailCron}`,
                    lang,
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* Conditional Webhook card ONLY when triggerType === 'webhook' */}
        {isWebhook && (
          <div
            data-testid="routine-webhook-card"
            className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-3"
          >
            <div className="text-[12.5px] font-bold text-[var(--rok-text-primary)]">Webhook</div>

            {credLoading ? (
              <div className="text-xs text-[var(--rok-text-muted)]">
                {bi('加载 Webhook 凭据…', 'Loading webhook credentials…', lang)}
              </div>
            ) : (
              <>
                {/* POST 到 */}
                <div className="space-y-1">
                  <div className="text-[11.5px] font-medium text-[var(--rok-text-muted)]">
                    {bi('POST 到', 'POST to', lang)}
                  </div>
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--rok-bg-surface-2)]/70 text-[11.5px]">
                    <code
                      data-testid="routine-webhook-url"
                      className="flex-1 font-mono truncate text-[var(--rok-text-primary)]"
                    >
                      {fullUrl || '—'}
                    </code>
                    {fullUrl && (
                      <button
                        type="button"
                        data-testid="routine-webhook-copy-url"
                        data-copied={copiedKey === 'wh-url' ? 'true' : 'false'}
                        onClick={() => void copyText('wh-url', fullUrl, '触发地址', 'URL')}
                        className={`h-6 px-1.5 rounded-md flex items-center justify-center gap-1 shrink-0 cursor-pointer transition-all ${
                          copiedKey === 'wh-url'
                            ? 'bg-[var(--rok-success)]/15 text-[var(--rok-success)] font-semibold text-[11px]'
                            : 'hover:bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)]'
                        }`}
                        aria-label={bi('复制地址', 'Copy URL', lang)}
                      >
                        {copiedKey === 'wh-url' ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>{bi('已复制 ✓', 'Copied ✓', lang)}</span>
                          </>
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* 密钥 */}
                <div className="space-y-1">
                  <div className="text-[11.5px] font-medium text-[var(--rok-text-muted)]">
                    {bi('密钥', 'Secret', lang)}
                  </div>
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--rok-bg-surface-2)]/70 text-[11.5px]">
                    <code
                      data-testid="routine-webhook-secret"
                      className="flex-1 font-mono truncate text-[var(--rok-text-primary)]"
                    >
                      {showSecret ? secretVal || '—' : maskedSecret}
                    </code>
                    <button
                      type="button"
                      data-testid="routine-webhook-toggle-secret"
                      onClick={() => setShowSecret((v) => !v)}
                      className="w-6 h-6 rounded hover:bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] flex items-center justify-center shrink-0 cursor-pointer"
                      aria-label={showSecret ? bi('隐藏密钥', 'Hide secret', lang) : bi('显示密钥', 'Show secret', lang)}
                    >
                      {showSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    {secretVal && (
                      <button
                        type="button"
                        data-testid="routine-webhook-copy-secret"
                        data-copied={copiedKey === 'wh-secret' ? 'true' : 'false'}
                        onClick={() => void copyText('wh-secret', secretVal, '密钥', 'secret')}
                        className={`h-6 px-1.5 rounded-md flex items-center justify-center gap-1 shrink-0 cursor-pointer transition-all ${
                          copiedKey === 'wh-secret'
                            ? 'bg-[var(--rok-success)]/15 text-[var(--rok-success)] font-semibold text-[11px]'
                            : 'hover:bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)]'
                        }`}
                        aria-label={bi('复制密钥', 'Copy secret', lang)}
                      >
                        {copiedKey === 'wh-secret' ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>{bi('已复制 ✓', 'Copied ✓', lang)}</span>
                          </>
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="routine-webhook-rotate-secret"
                      disabled={webhookRotating}
                      onClick={() => {
                        setWebhookRotating(true);
                        void api
                          .updateAutomationWebhook(selectedRoutine.id, { rotateSecret: true })
                          .then((next) => {
                            setWebhookCred(next);
                            setShowSecret(true);
                            pushToast(bi('Webhook 密钥已轮换', 'Webhook secret rotated', lang), 'success');
                          })
                          .catch((err) => pushToast(err instanceof Error ? err.message : String(err), 'danger'))
                          .finally(() => setWebhookRotating(false));
                      }}
                      title={bi('轮换密钥', 'Rotate secret', lang)}
                      className="h-6 px-1.5 rounded-md hover:bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] inline-flex items-center gap-1 text-[11px] shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${webhookRotating ? 'animate-spin' : ''}`} />
                      <span>{bi('轮换', 'Rotate', lang)}</span>
                    </button>
                  </div>
                </div>

                {/* 出站回调地址与自定义请求头 */}
                <div className="pt-2 border-t border-[var(--rok-border-subtle)] space-y-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11.5px] font-medium text-[var(--rok-text-muted)]">
                      {bi('回调目标 URL（可选）', 'Outbound Target URL (optional)', lang)}
                    </label>
                    <input
                      type="url"
                      data-testid="routine-webhook-target-url"
                      value={webhookTargetUrl}
                      onChange={(e) => setWebhookTargetUrl(e.target.value)}
                      placeholder="https://example.com/hook"
                      className="w-full h-8 px-2.5 rounded-lg bg-[var(--rok-bg-surface-2)]/70 text-[11.5px] font-mono text-[var(--rok-text-primary)] outline-none"
                    />
                  </div>

                  <div data-testid="routine-webhook-headers-editor" className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-medium text-[var(--rok-text-muted)]">
                        {bi('自定义请求头', 'Custom Headers', lang)}
                      </span>
                      <button
                        type="button"
                        data-testid="routine-webhook-add-header"
                        disabled={webhookHeaderRows.length >= 20}
                        onClick={() =>
                          setWebhookHeaderRows((prev) => [
                            ...prev,
                            { id: `hdr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, key: '', value: '' },
                          ])
                        }
                        className="h-6 px-2 rounded-full bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                      >
                        <Plus className="w-3 h-3" />
                        <span>{bi('添加请求头', 'Add Header', lang)}</span>
                      </button>
                    </div>
                    {webhookHeaderRows.map((row) => (
                      <div key={row.id} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={row.key}
                          onChange={(e) =>
                            setWebhookHeaderRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r)),
                            )
                          }
                          placeholder="X-Custom-Header"
                          className="w-[42%] h-7 px-2 rounded-lg bg-[var(--rok-bg-surface-2)]/70 text-[11px] font-mono outline-none"
                        />
                        <input
                          type="text"
                          value={row.value}
                          onChange={(e) =>
                            setWebhookHeaderRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r)),
                            )
                          }
                          placeholder="value"
                          className="flex-1 min-w-0 h-7 px-2 rounded-lg bg-[var(--rok-bg-surface-2)]/70 text-[11px] font-mono outline-none"
                        />
                        <button
                          type="button"
                          aria-label={bi('删除请求头', 'Remove header', lang)}
                          onClick={() => setWebhookHeaderRows((prev) => prev.filter((r) => r.id !== row.id))}
                          className="w-6 h-6 rounded hover:bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)] flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      data-testid="routine-webhook-save-config"
                      disabled={webhookSaving}
                      onClick={() => {
                        const headers: Record<string, string> = {};
                        for (const r of webhookHeaderRows) {
                          const k = r.key.trim();
                          if (k) headers[k] = r.value;
                        }
                        setWebhookSaving(true);
                        void api
                          .updateAutomationWebhook(selectedRoutine.id, {
                            targetUrl: webhookTargetUrl.trim(),
                            headers,
                          })
                          .then((next) => {
                            setWebhookCred(next);
                            setWebhookTargetUrl(typeof next?.targetUrl === 'string' ? next.targetUrl : '');
                            pushToast(bi('Webhook 配置已保存', 'Webhook config saved', lang), 'success');
                          })
                          .catch((err) => pushToast(err instanceof Error ? err.message : String(err), 'danger'))
                          .finally(() => setWebhookSaving(false));
                      }}
                      className="h-7 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3 h-3" />
                      <span>{webhookSaving ? bi('保存中…', 'Saving…', lang) : bi('保存配置', 'Save Config', lang)}</span>
                    </button>
                  </div>
                </div>

                {/* 标头 Authorization: Bearer <key> */}
                <div className="space-y-1">
                  <div className="text-[11.5px] font-medium text-[var(--rok-text-muted)]">
                    {bi('标头', 'Header', lang)}
                  </div>
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--rok-bg-surface-2)]/70 text-[11.5px]">
                    <code
                      data-testid="routine-webhook-header"
                      className="flex-1 font-mono truncate text-[var(--rok-text-primary)]"
                    >
                      {showHeader ? headerVal || '—' : maskedHeader}
                    </code>
                    <button
                      type="button"
                      data-testid="routine-webhook-toggle-header"
                      onClick={() => setShowHeader((v) => !v)}
                      className="w-6 h-6 rounded hover:bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] flex items-center justify-center shrink-0 cursor-pointer"
                      aria-label={showHeader ? bi('隐藏标头', 'Hide header', lang) : bi('显示标头', 'Show header', lang)}
                    >
                      {showHeader ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    {headerVal && (
                      <button
                        type="button"
                        data-testid="routine-webhook-copy-header"
                        data-copied={copiedKey === 'wh-header' ? 'true' : 'false'}
                        onClick={() => void copyText('wh-header', headerVal, '标头', 'header')}
                        className={`h-6 px-1.5 rounded-md flex items-center justify-center gap-1 shrink-0 cursor-pointer transition-all ${
                          copiedKey === 'wh-header'
                            ? 'bg-[var(--rok-success)]/15 text-[var(--rok-success)] font-semibold text-[11px]'
                            : 'hover:bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)]'
                        }`}
                        aria-label={bi('复制标头', 'Copy header', lang)}
                      >
                        {copiedKey === 'wh-header' ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>{bi('已复制 ✓', 'Copied ✓', lang)}</span>
                          </>
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-[11.5px] leading-relaxed text-[var(--rok-text-muted)] m-0">
                  {bi(
                    '发送方使用此密钥进行身份验证：在 Webhook 请求中加入 “Authorization: Bearer <key>” 请求头',
                    'Senders authenticate with this key by including an "Authorization: Bearer <key>" header in the webhook request.',
                    lang,
                  )}
                </p>

                {resolvedWebhookId && (
                  <div className="pt-2 border-t border-[var(--rok-border-subtle)] space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="routine-webhook-test-btn"
                        disabled={testingWebhook}
                        onClick={() => void handleTestWebhook(resolvedWebhookId)}
                        className="h-7 px-3 rounded-full bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[var(--rok-text-primary)] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {testingWebhook ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Play className="w-3 h-3" />
                        )}
                        <span>{bi('测试 Webhook', 'Test Webhook', lang)}</span>
                      </button>

                      <button
                        type="button"
                        data-testid="routine-webhook-logs-toggle"
                        aria-expanded={webhookLogsOpen}
                        onClick={() => {
                          const next = !webhookLogsOpen;
                          setWebhookLogsOpen(next);
                          if (next) void loadWebhookLogs(resolvedWebhookId);
                        }}
                        className="h-7 px-3 rounded-full bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[var(--rok-text-secondary)] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <span>
                          {bi('投递日志', 'Delivery Logs', lang)}
                          {webhookLogs.length > 0 ? ` (${webhookLogs.length})` : ''}
                        </span>
                        <ChevronDown
                          className={`w-3 h-3 transition-transform ${webhookLogsOpen ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </div>

                    {(webhookTestDelivery || webhookTestError) && (
                      <div
                        data-testid="routine-webhook-test-result"
                        className={`px-2.5 py-1.5 rounded-lg text-[11.5px] flex items-center justify-between gap-2 ${
                          webhookTestDelivery?.ok
                            ? 'bg-[var(--rok-success)]/12 text-[var(--rok-success)]'
                            : 'bg-[var(--rok-danger)]/12 text-[var(--rok-danger)]'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono font-semibold shrink-0">
                            {webhookTestStatus !== null
                              ? `HTTP ${webhookTestStatus}`
                              : webhookTestDelivery?.ok
                                ? 'HTTP 200'
                                : 'ERR'}
                          </span>
                          <span className="truncate">
                            {webhookTestError ||
                              webhookTestDelivery?.error ||
                              (webhookTestDelivery?.ok
                                ? bi('投递成功', 'Delivered', lang)
                                : bi('投递失败', 'Failed', lang))}
                          </span>
                        </div>
                        {typeof webhookTestDelivery?.latencyMs === 'number' && (
                          <span className="font-mono text-[10.5px] shrink-0">
                            {webhookTestDelivery.latencyMs}ms
                          </span>
                        )}
                      </div>
                    )}

                    {webhookLogsOpen && (
                      <div
                        data-testid="routine-webhook-logs"
                        className="rounded-lg bg-[var(--rok-bg-surface-2)]/60 border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] max-h-56 overflow-y-auto"
                      >
                        {webhookLogsLoading ? (
                          <div className="p-2.5 text-[11.5px] text-[var(--rok-text-muted)]">
                            {bi('加载日志…', 'Loading logs…', lang)}
                          </div>
                        ) : webhookLogs.length === 0 ? (
                          <div className="p-2.5 text-[11.5px] text-[var(--rok-text-muted)]">
                            {bi('暂无投递记录', 'No webhook deliveries yet', lang)}
                          </div>
                        ) : (
                          webhookLogs.map((log) => (
                            <div key={log.id} className="p-2 space-y-1 text-[11px]">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`px-1.5 py-0 rounded font-mono font-semibold ${
                                      log.ok
                                        ? 'bg-[var(--rok-success)]/15 text-[var(--rok-success)]'
                                        : 'bg-[var(--rok-danger)]/15 text-[var(--rok-danger)]'
                                    }`}
                                  >
                                    {log.statusCode}
                                  </span>
                                  {typeof log.latencyMs === 'number' && (
                                    <span className="font-mono text-[var(--rok-text-muted)]">
                                      {log.latencyMs}ms
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10.5px] text-[var(--rok-text-muted)]">
                                  {formatListTime(log.receivedAtMs, lang)}
                                </span>
                              </div>
                              {log.error && (
                                <div className="text-[var(--rok-danger)] truncate">{log.error}</div>
                              )}
                              {log.payloadJson && (
                                <pre className="m-0 p-1.5 rounded bg-[var(--rok-bg-card)] text-[10px] font-mono text-[var(--rok-text-secondary)] overflow-x-auto max-h-16">
                                  {log.payloadJson.slice(0, 240)}
                                </pre>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {testStatus && (
          <div
            data-testid="routine-test-status"
            className={`px-3 py-2 rounded-[10px] text-xs font-medium ${
              testStatus.ok
                ? 'bg-[var(--rok-success)]/12 text-[var(--rok-success)]'
                : 'bg-[var(--rok-danger)]/12 text-[var(--rok-danger)]'
            }`}
          >
            {testStatus.text}
          </div>
        )}

        {/* Bottom action bar: 暂停 / 测试 / 编辑 / 删除 */}
        <div className="grid grid-cols-4 gap-1.5 pt-1">
          <button
            type="button"
            data-testid="routine-action-toggle"
            onClick={() => handleSerializedToggle(selectedRoutine.id, !selectedRoutine.enabled)}
            className="h-9 rounded-[12px] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[12px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
          >
            {selectedRoutine.enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{selectedRoutine.enabled ? bi('暂停', 'Pause', lang) : bi('恢复', 'Resume', lang)}</span>
          </button>

          <button
            type="button"
            data-testid="routine-action-test"
            disabled={testingRun}
            onClick={() => void handleTestRoutine(selectedRoutine.id)}
            className="h-9 rounded-[12px] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[12px] font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
          >
            {testingRun ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>{testingRun ? bi('运行中…', 'Running…', lang) : bi('测试', 'Test', lang)}</span>
          </button>

          <button
            type="button"
            data-testid="routine-action-edit"
            onClick={() => openEditForm(selectedRoutine)}
            className="h-9 rounded-[12px] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[12px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>{bi('编辑', 'Edit', lang)}</span>
          </button>

          <button
            type="button"
            data-testid="routine-action-delete"
            onClick={() => setDeleteConfirmOpen(true)}
            className="h-9 rounded-[12px] bg-[var(--rok-danger)]/10 hover:bg-[var(--rok-danger)]/20 text-[var(--rok-danger)] text-[12px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{bi('删除', 'Delete', lang)}</span>
          </button>
        </div>

        {/* Recent Runs History (limit 10, expandable rows) */}
        <div
          data-testid="routine-run-history"
          className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold text-[var(--rok-text-muted)]">
              {bi('最近运行记录', 'Recent Runs', lang)} ({runs.length})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="routine-rerun-btn"
                disabled={rerunning}
                onClick={() => void handleRerun(selectedRoutine.id)}
                className="text-[11px] font-semibold text-[var(--rok-text-primary)] hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <Play className="w-3 h-3" />
                <span>{bi('重跑', 'Rerun', lang)}</span>
              </button>
              <button
                type="button"
                data-testid="routine-runs-refresh"
                onClick={() => loadRuns(selectedRoutine.id)}
                className="text-[11px] text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${runsLoading ? 'animate-spin' : ''}`} />
                <span>{bi('刷新', 'Refresh', lang)}</span>
              </button>
            </div>
          </div>
          {runsLoading && runs.length === 0 ? (
            <div className="py-3 flex justify-center text-[var(--rok-text-muted)]">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
          ) : runs.length === 0 ? (
            <div className="py-2 text-xs text-[var(--rok-text-muted)]">
              {bi('暂无运行记录', 'No runs recorded yet', lang)}
            </div>
          ) : (
            <div data-testid="routine-runs-list" className="divide-y divide-[var(--rok-border-subtle)]">
              {runs.map((run) => {
                const expanded = Boolean(expandedRunIds[run.id]);
                const isOk = run.status === 'ok' || run.status === 'success';
                const isErr = run.status === 'error' || run.status === 'failed';
                const dur =
                  typeof run.durationMs === 'number'
                    ? run.durationMs >= 1000
                      ? `${(run.durationMs / 1000).toFixed(1)}s`
                      : `${run.durationMs}ms`
                    : '—';
                return (
                  <div key={run.id} data-testid={`routine-run-row-${run.id}`} className="py-2 first:pt-0 last:pb-0">
                    <button
                      type="button"
                      data-testid={`routine-run-toggle-${run.id}`}
                      onClick={() =>
                        setExpandedRunIds((prev) => ({ ...prev, [run.id]: !prev[run.id] }))
                      }
                      className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold uppercase shrink-0 ${
                            isOk
                              ? 'bg-[var(--rok-success)]/12 text-[var(--rok-success)]'
                              : isErr
                                ? 'bg-[var(--rok-danger)]/12 text-[var(--rok-danger)]'
                                : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-primary)]'
                          }`}
                        >
                          {run.status}
                        </span>
                        <span className="text-[11.5px] text-[var(--rok-text-secondary)] truncate">
                          {run.startedAtMs ? formatListTime(run.startedAtMs, lang) : run.id}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-mono text-[var(--rok-text-muted)]">
                        <span>{dur}</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            expanded ? 'rotate-180' : ''
                          }`}
                        />
                      </div>
                    </button>
                    {expanded && (
                      <div
                        data-testid={`routine-run-output-${run.id}`}
                        className="mt-2 p-2.5 rounded-[10px] bg-[var(--rok-bg-surface-2)]/70 text-[11.5px] font-mono whitespace-pre-wrap break-words text-[var(--rok-text-primary)]"
                      >
                        {run.error || run.output || run.summary || bi('无输出详情', 'No output recorded', lang)}
                      </div>
                    )}
                  </div>
                );
              })}
              {runsCursor && (
                <div className="pt-2 flex justify-center">
                  <button
                    type="button"
                    data-testid="routine-runs-load-more"
                    disabled={runsLoading}
                    onClick={() => loadRuns(selectedRoutine.id, runsCursor)}
                    className="h-7 px-3 rounded-full bg-[var(--rok-bg-surface-2)] text-[11px] font-medium cursor-pointer"
                  >
                    {bi('加载更多记录', 'Load more runs', lang)}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <Modal
          open={deleteConfirmOpen}
          onClose={() => !deleting && setDeleteConfirmOpen(false)}
          closeDisabled={deleting}
          title={bi('删除例行任务', 'Delete Routine', lang)}
          maxWidthClass="max-w-sm"
          testId="routine-delete-confirm-modal"
        >
          <div className="p-4 space-y-4">
            <p className="text-sm text-[var(--rok-text-secondary)] m-0">
              {bi(
                `确定要删除例行任务“${selectedRoutine.name}”吗？此操作无法撤销。`,
                `Delete routine "${selectedRoutine.name}"? This action cannot be undone.`,
                lang,
              )}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-testid="routine-delete-cancel-btn"
                disabled={deleting}
                onClick={() => setDeleteConfirmOpen(false)}
                className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] text-xs font-semibold cursor-pointer"
              >
                {bi('取消', 'Cancel', lang)}
              </button>
              <button
                type="button"
                data-testid="routine-delete-confirm-btn"
                disabled={deleting}
                onClick={() => void handleConfirmDeleteRoutine()}
                className="h-9 px-4 rounded-full bg-[var(--rok-danger)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{bi('确认删除', 'Delete', lang)}</span>
              </button>
            </div>
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <div data-testid="detail-routines-tab" className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-[12px] font-medium text-[var(--rok-text-muted)]">
          {bi('例行任务', 'Routines', lang)}
        </h3>
        <button
          type="button"
          data-testid="routine-create-btn"
          onClick={() => (formMode === 'create' ? setFormMode('closed') : openCreateForm())}
          className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[12px] font-semibold flex items-center gap-1 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{bi('新建', 'New', lang)}</span>
        </button>
      </div>

      {needsReconnectConnectors.length > 0 && (
        <div
          data-testid="routine-connectors-reconnect-badge"
          className="px-3 py-2 rounded-[12px] bg-amber-500/12 border border-amber-500/30 text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2 text-[11.5px]"
        >
          <span className="truncate">
            {bi(
              `连接器待重新授权：${needsReconnectConnectors.map((c) => c.name).join('、')}`,
              `Connector needs reconnect: ${needsReconnectConnectors.map((c) => c.name).join(', ')}`,
              lang,
            )}
          </span>
          <button
            type="button"
            onClick={() => openConnectors('accounts')}
            className="h-6 px-2.5 rounded-full bg-amber-600 text-white text-[11px] font-semibold shrink-0 cursor-pointer"
          >
            {bi('重连', 'Reconnect', lang)}
          </button>
        </div>
      )}

      {formMode !== 'closed' && renderForm()}

      {routines.length === 0 ? (
        <div className="text-[13px] text-[var(--rok-text-muted)] py-2">
          {bi('暂无例行任务', 'No routines yet', lang)}
        </div>
      ) : (
        <div className="space-y-2">
          {routines.map((r) => {
            const triggerKind = resolveRoutineTriggerType(r);
            const rawCron = resolveRoutineCron(r);
            const routineTz = resolveRoutineTimeZone(r);
            const scheduleLabel = formatRoutineTriggerSummary(
              {
                triggerType: triggerKind,
                cron: rawCron,
                schedule: r.schedule,
                triggerDescription: r.triggerDescription,
                eventTrigger: r.eventTrigger,
              },
              lang,
            );
            const nextRunText =
              triggerKind === 'cron' && r.enabled && r.nextRunAtMs
                ? formatNextRunTime(r.nextRunAtMs, lang, { timeZone: routineTz || undefined })
                : '';
            const showTzHint =
              triggerKind === 'cron' && Boolean(routineTz) && routineTz !== browserTimeZone();
            const timeTitle =
              triggerKind === 'cron' ? [rawCron, routineTz].filter(Boolean).join(' · ') : undefined;
            return (
              <div
                key={r.id}
                data-testid={`routine-item-${r.id}`}
                role="button"
                tabIndex={0}
                onClick={() => {
                  setFormMode('closed');
                  setSelectedId(r.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setFormMode('closed');
                    setSelectedId(r.id);
                  }
                }}
                className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] hover:bg-[var(--rok-bg-surface-2)]/55 transition space-y-1.5 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[13.5px] truncate">{r.name}</span>
                  <div
                    className="flex items-center gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <span
                      className={`text-[10.5px] px-2 py-0.5 rounded-full font-medium shrink-0 ${
                        r.enabled
                          ? 'bg-[var(--rok-success)]/12 text-[var(--rok-success)]'
                          : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]'
                      }`}
                    >
                      {r.enabled ? bi('已启用', 'Active', lang) : bi('已暂停', 'Paused', lang)}
                    </span>
                    <RokBotSwitch
                      size="sm"
                      testId={`routine-row-switch-${r.id}`}
                      ariaLabel={r.name}
                      checked={r.enabled}
                      onChange={(checked) => handleSerializedToggle(r.id, checked)}
                    />
                  </div>
                </div>
                <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--rok-text-muted)] min-w-0">
                  {triggerKind === 'webhook' ? (
                    <Globe className="w-3.5 h-3.5 text-[var(--rok-text-primary)] shrink-0" />
                  ) : triggerKind === 'event' ? (
                    <Zap className="w-3.5 h-3.5 shrink-0" />
                  ) : triggerKind === 'manual' ? (
                    <Hand className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate" title={timeTitle}>
                    {scheduleLabel}
                  </span>
                  {nextRunText && (
                    <span
                      data-testid="routine-next-run"
                      className="shrink-0 text-[11px] text-[var(--rok-text-muted)] opacity-80"
                    >
                      · {bi('下次', 'Next', lang)} {nextRunText}
                    </span>
                  )}
                  {showTzHint && (
                    <span
                      data-testid="routine-tz-hint"
                      className="shrink-0 px-1.5 py-0 rounded bg-[var(--rok-bg-surface-2)] text-[10px] text-[var(--rok-text-muted)]"
                    >
                      {routineTz}
                    </span>
                  )}
                </div>
                <p className="text-[12.5px] text-[var(--rok-text-secondary)] line-clamp-2 m-0">
                  {r.prompt}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
