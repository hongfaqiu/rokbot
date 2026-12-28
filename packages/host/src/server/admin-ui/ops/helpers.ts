export const ADMIN_UI_OPS_HELPERS_JS = `
  /* ========================== OPS HELPERS & SAFE FALLBACKS ========================== */
  function opsEnsureState() {
    if (typeof state.execBoxDraft === 'undefined') state.execBoxDraft = null;
    if (!Array.isArray(state.vncViewers)) state.vncViewers = [];
    if (!state.updatesData) state.updatesData = null;
    if (!Array.isArray(state.invites)) state.invites = [];
    if (!Array.isArray(state.securityAudit)) state.securityAudit = [];
    if (!state.auditSubTab) state.auditSubTab = 'rules';
    if (!state.diagSubTab) state.diagSubTab = 'system';
    if (!state.legacyMigrateRemoteDraft) {
      state.legacyMigrateRemoteDraft = {
        baseUrl: '',
        username: '',
        password: '',
        includeCredentials: true,
        includeTranscripts: true,
        includeAttachments: true,
        pauseImportedAutomations: true,
        rewriteDockerInternalHost: false
      };
    }
    if (!state.legacyMigrateArchiveDraft) {
      state.legacyMigrateArchiveDraft = {
        localPath: '',
        includeTranscripts: true,
        includeAttachments: true,
        pauseImportedAutomations: true,
        includeUsage: false,
        includeDevices: false,
        rewriteDockerInternalHost: false
      };
    }
    if (typeof state.pushTestFeedback === 'undefined') state.pushTestFeedback = null;
    if (typeof state.boxRegistry === 'undefined') state.boxRegistry = null;
    if (typeof state.instaboxResult === 'undefined') state.instaboxResult = null;
    if (!Array.isArray(state.instaboxMachines)) state.instaboxMachines = [];
    if (typeof state.instaboxAdvOpen === 'undefined') state.instaboxAdvOpen = false;
    if (typeof state.tenantBoxPolicy === 'undefined') state.tenantBoxPolicy = null;
    if (!Array.isArray(state.agents)) state.agents = [];
    if (!state.devicesFilter) state.devicesFilter = 'active';
    if (typeof state.devicesSummary === 'undefined') state.devicesSummary = null;
  }

  function opsFmtRelativeAge(ms) {
    var ts = Number(ms || 0);
    if (!ts || !isFinite(ts)) return '-';
    var diff = Math.max(0, Date.now() - ts);
    if (diff < 60000) return t('刚刚', 'just now');
    if (diff < 3600000) return Math.floor(diff / 60000) + t(' 分钟前', 'm ago');
    if (diff < 86400000) return Math.floor(diff / 3600000) + t(' 小时前', 'h ago');
    return Math.floor(diff / 86400000) + t(' 天前', 'd ago');
  }

  function opsBoxKindLabel(kind) {
    if (kind === 'local') return t('本机 Box', 'Local Box');
    if (kind === 'instabox') return t('Instabox 云电脑', 'Instabox Cloud');
    if (kind === 'remote') return t('远程执行节点', 'Remote Node');
    return String(kind || '-');
  }

  function opsBoxStatusBadgeHtml(status) {
    var s = String(status || 'unknown').toLowerCase();
    if (s === 'running') return '<span class="badge badge-success">' + t('运行中', 'Running') + '</span>';
    if (s === 'starting') return '<span class="badge badge-info">' + t('启动中', 'Starting') + '</span>';
    if (s === 'suspended' || s === 'stopped') return '<span class="badge badge-warning">' + (s === 'suspended' ? t('已休眠', 'Suspended') : t('已停止', 'Stopped')) + '</span>';
    if (s === 'disabled') return '<span class="badge">' + t('已停用', 'Disabled') + '</span>';
    if (s === 'unavailable' || s === 'error') return '<span class="badge badge-danger">' + t('不可用', 'Unavailable') + '</span>';
    return '<span class="badge">' + t('待检测', 'Unknown') + '</span>';
  }

  function opsPolicyModeLabel(mode) {
    if (mode === 'per-user') return t('每用户独立 Box', 'Per-User Box');
    if (mode === 'advanced') return t('进阶池 / 覆盖模式', 'Advanced Pool / Overrides');
    return t('共享默认 Box', 'Shared Default Box');
  }

  function opsBoxTargetText(box) {
    var ep = (box && box.endpoint) || {};
    return ep.execUrl || ep.url || (ep.host ? (ep.host + ':' + (ep.execPort || 1337)) : '-');
  }

  function opsBuildBoxSelectOptions(boxes, selectedVal, opts) {
    var o = opts || {};
    var cur = selectedVal || (o.includeDefault ? 'default' : '');
    var html = '';
    if (o.includeDefault) {
      html += '<option value="default"' + (cur === 'default' ? ' selected' : '') + '>' + esc(o.defaultLabel || t('跟随默认 / 用户 Box', 'Follow Default / User')) + '</option>';
    }
    var list = boxes || [];
    for (var i = 0; i < list.length; i++) {
      var bx = list[i];
      var lbl = bx.name + ' · ' + opsBoxKindLabel(bx.kind) + (bx.enabled === false ? (' (' + t('已停用', 'disabled') + ')') : '');
      html += '<option value="' + esc(bx.id) + '"' + (cur === bx.id ? ' selected' : '') + '>' + esc(lbl) + '</option>';
    }
    if (o.includeHost !== false) {
      html += '<option value="host"' + (cur === 'host' ? ' selected' : '') + '>' + esc(t('宿主机直跑 (host)', 'Host Direct (host)')) + '</option>';
    }
    if (o.includeNone !== false) {
      html += '<option value="none"' + (cur === 'none' ? ' selected' : '') + '>' + esc(t('不使用 Box (none)', 'No Box (none)')) + '</option>';
    }
    return html;
  }

  function opsChevSvg(up) {
    return '<svg class="ui-chev-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex-shrink:0" aria-hidden="true">' +
      (up ? '<polyline points="18 15 12 9 6 15"/>' : '<polyline points="6 9 12 15 18 9"/>') +
      '</svg>';
  }

  function opsOpenBoxModal(existing, onDone) {
    var isEdit = Boolean(existing && existing.id);
    var bx = existing || { kind: 'remote', name: '', enabled: true, hasDesktop: true, endpoint: { privateNetwork: false } };
    var ep = bx.endpoint || {};
    var body =
      '<form id="regBoxModalForm">' +
      '<div class="grid-2">' +
      '<div class="field-group"><label class="field-label">' + t('显示名称', 'Display Name') + '</label><input class="input" id="rbName" value="' + esc(bx.name || '') + '" placeholder="' + t('例如：东京节点 / 本机备用', 'e.g. Tokyo Node') + '" required /></div>' +
      '<div class="field-group"><label class="field-label">' + t('节点类型', 'Box Kind') + '</label><select class="select" id="rbKind"' + (bx.builtin ? ' disabled' : '') + '>' +
      '<option value="local"' + (bx.kind === 'local' ? ' selected' : '') + '>' + t('本机 Box (local)', 'Local Box (local)') + '</option>' +
      '<option value="remote"' + (bx.kind === 'remote' ? ' selected' : '') + '>' + t('远程执行节点 (remote)', 'Remote Node (remote)') + '</option>' +
      '<option value="instabox"' + (bx.kind === 'instabox' ? ' selected' : '') + '>' + t('Instabox 云电脑 (instabox)', 'Instabox Cloud (instabox)') + '</option>' +
      '</select></div>' +
      '</div>' +
      '<div class="field-group"><label class="field-label">' + t('节点地址 / Exec URL', 'Endpoint / Exec URL') + '</label><input class="input mono" id="rbExecUrl" value="' + esc(ep.execUrl || ep.url || '') + '" placeholder="https://18443-xxx.instabox.tech  or  http://127.0.0.1:1337" required /></div>' +
      '<div class="grid-2">' +
      '<div class="field-group"><label class="field-label">' + t('Window URL (可选)', 'Window URL (optional)') + '</label><input class="input mono" id="rbWindowUrl" value="' + esc(ep.windowUrl || '') + '" placeholder="http://127.0.0.1:1339" /></div>' +
      '<div class="field-group"><label class="field-label">' + t('Desktop VNC URL (可选)', 'Desktop VNC URL (optional)') + '</label><input class="input mono" id="rbDesktopVncUrl" value="' + esc(ep.desktopVncUrl || '') + '" placeholder="http://127.0.0.1:6080" /></div>' +
      '</div>' +
      '<div class="field-group"><label class="field-label">' + t('Fork VNC URL (可选)', 'Fork VNC URL (optional)') + '</label><input class="input mono" id="rbVncUrl" value="' + esc(ep.vncUrl || '') + '" placeholder="http://127.0.0.1:6081" /></div>' +
      '<div class="grid-2">' +
      '<div class="field-group"><label class="field-label">' + t('节点密钥 Token（留空保留）', 'Node Token (blank to keep)') + '</label><input class="input mono" type="password" id="rbToken" placeholder="' + (bx.hasToken ? '••••••••' : 'Bearer token') + '" /></div>' +
      '<div class="field-group"><label class="field-label">' + t('边缘 Cookie（Instabox 可选）', 'Edge Cookie (optional)') + '</label><input class="input mono" type="password" id="rbEdgeCookie" placeholder="' + (bx.hasEdgeCookie ? '••••••••' : '__Host-instabox_port_auth=...') + '" /></div>' +
      '</div>' +
      '<div class="row" style="gap:18px;margin:8px 0 14px;flex-wrap:wrap">' +
      '<label class="row" style="gap:8px;font-size:13px">' + switchHtml('rbEnabled', bx.enabled !== false) + '<span>' + t('启用节点', 'Enabled') + '</span></label>' +
      '<label class="row" style="gap:8px;font-size:13px">' + switchHtml('rbHasDesktop', bx.hasDesktop !== false) + '<span>' + t('支持桌面画面', 'Has Desktop') + '</span></label>' +
      '<label class="row" style="gap:8px;font-size:13px">' + switchHtml('rbPrivateNet', Boolean(ep.privateNetwork || bx.kind === 'local')) + '<span>' + t('内网 / Private HTTP', 'Private Network') + '</span></label>' +
      (!isEdit ? '<label class="row" style="gap:8px;font-size:13px">' + switchHtml('rbSetDefault', false) + '<span>' + t('设为全局默认', 'Set as Default') + '</span></label>' : '') +
      '</div>' +
      '<div class="row" style="justify-content:flex-end;gap:8px"><button type="submit" class="btn btn-sm">' + (isEdit ? t('保存修改', 'Save Changes') : t('注册 Box', 'Register Box')) + '</button></div>' +
      '</form>';

    openModal(isEdit ? t('编辑 Box 节点', 'Edit Box Node') : t('注册 Box 执行节点', 'Register Box Node'), body, function (close) {
      document.getElementById('regBoxModalForm').onsubmit = async function (ev) {
        ev.preventDefault();
        var rawKind = document.getElementById('rbKind').value;
        var rawExec = document.getElementById('rbExecUrl').value.trim();
        var payload = {
          name: document.getElementById('rbName').value.trim(),
          kind: rawKind,
          enabled: Boolean(document.getElementById('rbEnabled').checked),
          hasDesktop: Boolean(document.getElementById('rbHasDesktop').checked),
          endpoint: {
            url: (rawKind === 'instabox' || (rawKind === 'remote' && rawExec.indexOf(':1337') < 0)) ? rawExec : '',
            execUrl: rawExec,
            windowUrl: document.getElementById('rbWindowUrl').value.trim(),
            desktopVncUrl: document.getElementById('rbDesktopVncUrl').value.trim(),
            vncUrl: document.getElementById('rbVncUrl').value.trim(),
            privateNetwork: Boolean(document.getElementById('rbPrivateNet').checked)
          }
        };
        var tok = document.getElementById('rbToken').value.trim();
        if (tok) payload.endpoint.token = tok;
        var ck = document.getElementById('rbEdgeCookie').value.trim();
        if (ck) payload.endpoint.edgeCookie = ck;
        if (!isEdit && document.getElementById('rbSetDefault') && document.getElementById('rbSetDefault').checked) {
          payload.isDefault = true;
        }
        try {
          if (isEdit) {
            await api('/boxes/' + encodeURIComponent(bx.id), { method: 'PUT', body: JSON.stringify(payload) });
            toast(t('Box 节点已更新', 'Box updated'), 'success');
          } else {
            await api('/boxes', { method: 'POST', body: JSON.stringify(payload) });
            toast(t('Box 节点已注册', 'Box registered'), 'success');
          }
          close();
          if (onDone) await onDone();
        } catch (err) {
          toast(err.message, 'danger');
        }
      };
    });
  }

  function opsOpenUserBoxModal(user, boxes, onDone) {
    var cfg = (user && user.boxConfig) || {};
    var curBoxId = cfg.executionBoxId || 'default';
    var preset = cfg.preset || 'standard';
    var idleMin = cfg.idleStopMinutes || 30;
    var enabled = cfg.enabled !== false;
    var dedicatedHost = cfg.dedicatedHost || '';
    var body =
      '<form id="userBoxModalForm">' +
      '<div class="field-group"><label class="field-label">' + t('分配给该用户的 Box', 'Assigned Box') + '</label>' +
      '<select class="select" id="ubBoxId">' + opsBuildBoxSelectOptions(boxes, curBoxId, { includeDefault: true, defaultLabel: t('跟随全局默认 Box', 'Follow Global Default') }) + '</select></div>' +
      '<div class="grid-2">' +
      '<div class="field-group"><label class="field-label">' + t('资源规格配额', 'Quota Preset') + '</label>' +
      '<select class="select" id="ubPreset">' +
      '<option value="standard"' + (preset === 'standard' ? ' selected' : '') + '>' + t('2核 4G (standard)', '2 vCPU / 4G (standard)') + '</option>' +
      '<option value="high"' + (preset === 'high' ? ' selected' : '') + '>' + t('4核 8G (high)', '4 vCPU / 8G (high)') + '</option>' +
      '</select></div>' +
      '<div class="field-group"><label class="field-label">' + t('空闲自动停止（分钟）', 'Idle Stop (min)') + '</label>' +
      '<input class="input" id="ubIdle" type="number" min="5" max="1440" value="' + esc(String(idleMin)) + '" required /></div>' +
      '</div>' +
      '<div class="field-group"><label class="field-label">' + t('独立主机地址覆盖（可选）', 'Dedicated Host URL Override (optional)') + '</label>' +
      '<input class="input mono" id="ubDedicatedHost" value="' + esc(dedicatedHost) + '" placeholder="https://box-alice.internal:18443" /></div>' +
      '<div class="row" style="justify-content:space-between;margin:10px 0 16px">' +
      '<div><div style="font-size:13px;font-weight:600">' + t('允许该用户使用 Box', 'Allow Box for User') + '</div><div style="font-size:11.5px;color:var(--text-muted)">' + t('关闭后该用户的 Bot 将以无 Box 模式运行', 'When disabled, this user bots run in no-box mode') + '</div></div>' +
      switchHtml('ubEnabled', enabled) +
      '</div>' +
      '<div class="row" style="justify-content:space-between">' +
      '<button type="button" class="btn btn-secondary btn-sm" id="ubResetBtn">' + t('重置为全局默认', 'Reset to Default') + '</button>' +
      '<button type="submit" class="btn btn-sm">' + t('保存用户 Box 配置', 'Save User Box') + '</button>' +
      '</div>' +
      '</form>';

    openModal(t('配置用户 Box：', 'User Box Config: ') + (user.displayName || user.username), body, function (close) {
      document.getElementById('ubResetBtn').onclick = async function () {
        try {
          await api('/users/' + encodeURIComponent(user.id) + '/box', { method: 'DELETE' });
          close();
          toast(t('已恢复为全局默认 Box', 'Reset to global default'), 'success');
          if (onDone) await onDone();
        } catch (err) { toast(err.message, 'danger'); }
      };
      document.getElementById('userBoxModalForm').onsubmit = async function (ev) {
        ev.preventDefault();
        var payload = {
          executionBoxId: document.getElementById('ubBoxId').value,
          preset: document.getElementById('ubPreset').value,
          idleStopMinutes: Number(document.getElementById('ubIdle').value || 30),
          enabled: Boolean(document.getElementById('ubEnabled').checked),
          dedicatedHost: document.getElementById('ubDedicatedHost').value.trim()
        };
        try {
          await api('/users/' + encodeURIComponent(user.id) + '/box', { method: 'PUT', body: JSON.stringify(payload) });
          close();
          toast(t('用户 Box 配置已保存', 'User Box config saved'), 'success');
          if (onDone) await onDone();
        } catch (err) { toast(err.message, 'danger'); }
      };
    });
  }

  function opsOpenBotWorkspaceModal(agent, currentWorkspaceDir, boxConfig, onDone) {
    var bc = (boxConfig && boxConfig.config) || {};
    var wsBase = bc.hostWorkspaceDir || '';
    var isoMode = bc.hostWorkspaceIsolation === 'isolated' ? 'isolated' : 'shared';
    var extraRoots = Array.isArray(bc.hostAllowedRoots) ? bc.hostAllowedRoots : [];
    var placeholder = (wsBase || '/path/to/host-workspace') + '/' + (agent.id || 'bot');
    var infoHtml =
      '<div style="font-size:12px;color:var(--text-secondary);line-height:1.5;margin-bottom:12px;padding:10px 12px;border-radius:10px;background:var(--bg-surface-2);border:1px solid var(--border-subtle)">' +
      '<div>' + t('当前隔离模式：', 'Isolation mode: ') + '<span class="mono">' + esc(isoMode) + '</span></div>' +
      '<div>' + t('全局工作目录：', 'Global workspace dir: ') + '<span class="mono">' + esc(wsBase || t('未设置', 'unset')) + '</span></div>' +
      (extraRoots.length > 0 ? '<div>' + t('允许的额外根目录：', 'Allowed extra roots: ') + '<span class="mono">' + esc(extraRoots.join(':')) + '</span></div>' : '') +
      '</div>';
    var body =
      '<form id="botWsModalForm">' +
      infoHtml +
      '<div class="field-group"><label class="field-label">' + t('显式工作目录覆盖（绝对路径）', 'Explicit Workspace Override (absolute path)') + '</label>' +
      '<input class="input mono" id="bwWorkspaceDir" value="' + esc(currentWorkspaceDir || '') + '" placeholder="' + esc(placeholder) + '" /></div>' +
      '<p style="margin:-4px 0 16px;font-size:11.5px;color:var(--text-muted);line-height:1.5">' +
      t('必须是位于宿主工作目录或允许的额外根目录内的绝对路径，禁止包含 <code>..</code>，不能指向其他 Bot 的默认隔离目录或共享根目录本身。设置显式覆盖后，即使全局处于 <code>shared</code> 模式，该 Bot 的允许根目录也会收敛到该目录。', 'Must be an absolute path inside hostWorkspaceDir or hostAllowedRoots, without <code>..</code>, and cannot point to another Bot default isolated directory or the shared root itself. Setting an override narrows this Bot allowed roots even when global mode is <code>shared</code>.') +
      '</p>' +
      '<p style="margin:-10px 0 16px;font-size:11.5px;color:var(--text-muted);line-height:1.5">' +
      t('注意：workspaceDir 只限制文件工具与 shell 默认 cwd。Shell 隔离需要设置环境变量 <code>ROKBOT_HOST_SANDBOX=workspace-write</code>（bwrap / Seatbelt）；未设置时 <code>box_exec</code> 仍可读写工作目录之外的文件。即使开启沙箱，读取共享目录仍然可行（--ro-bind / /），<code>os.tmpdir()</code> 保持可写；前台与后台的 <code>box_exec</code>（包括 background: true）都会被包进操作系统沙箱。', 'Note: workspaceDir only confines the file tools and the default shell cwd. Shell confinement requires <code>ROKBOT_HOST_SANDBOX=workspace-write</code> (bwrap / Seatbelt); without it <code>box_exec</code> can still read and write outside the workspace dir. Even with the sandbox, reads of shared directories remain possible (--ro-bind / /) and <code>os.tmpdir()</code> stays writable; both foreground and background <code>box_exec</code> (background: true) are wrapped in the OS sandbox.') +
      '</p>' +
      '<div class="row" style="justify-content:space-between">' +
      '<button type="button" class="btn btn-secondary btn-sm" id="bwClearBtn">' + t('清除覆盖', 'Clear Override') + '</button>' +
      '<button type="submit" class="btn btn-sm">' + t('保存工作目录', 'Save Workspace Dir') + '</button>' +
      '</div>' +
      '</form>';

    openModal(t('配置 Bot 工作目录：', 'Bot Workspace Override: ') + (agent.name || agent.id), body, function (close) {
      document.getElementById('bwClearBtn').onclick = async function () {
        try {
          await api('/bots/' + encodeURIComponent(agent.id) + '/box', {
            method: 'PUT',
            body: JSON.stringify({ workspaceDir: null })
          });
          close();
          toast(t('已清除 Bot 工作目录覆盖', 'Cleared Bot workspace override'), 'success');
          if (onDone) await onDone();
        } catch (err) { toast(err.message, 'danger'); }
      };
      document.getElementById('botWsModalForm').onsubmit = async function (ev) {
        ev.preventDefault();
        var val = document.getElementById('bwWorkspaceDir').value.trim();
        try {
          await api('/bots/' + encodeURIComponent(agent.id) + '/box', {
            method: 'PUT',
            body: JSON.stringify({ workspaceDir: val || null })
          });
          close();
          toast(val ? t('Bot 工作目录覆盖已保存', 'Bot workspace override saved') : t('已清除 Bot 工作目录覆盖', 'Cleared Bot workspace override'), 'success');
          if (onDone) await onDone();
        } catch (err) { toast(err.message, 'danger'); }
      };
    });
  }

  function opsOpenTenantBoxPolicyModal(policy, onDone) {
    var p = policy || {
      mode: 'shared',
      shared: { image: 'rokbot/box-native:local', cpuLimit: 4, memoryMb: 8192, idleStopMinutes: 60 },
      perUser: { defaultPreset: 'standard', maxRunning: 8 },
      advanced: { provider: 'local-docker', externalUrl: '', pool: { maxContainers: 8, defaultPreset: 'standard' }, perUserOverrides: {} }
    };
    var body =
      '<form id="tenantBoxPolicyForm">' +
      '<div class="field-group"><label class="field-label">' + t('多用户 Box 分配模式', 'Multi-User Box Mode') + '</label>' +
      '<select class="select" id="tbpMode">' +
      '<option value="shared"' + (p.mode === 'shared' ? ' selected' : '') + '>' + t('共享模式（多用户共用默认 Box）', 'Shared Default Box') + '</option>' +
      '<option value="per-user"' + (p.mode === 'per-user' ? ' selected' : '') + '>' + t('每用户独立模式（支持按用户专属绑定与配额）', 'Per-User Dedicated Box') + '</option>' +
      '<option value="advanced"' + (p.mode === 'advanced' ? ' selected' : '') + '>' + t('进阶模式（容器池 / 外部管理 / 用户覆盖）', 'Advanced Pool / External Manager') + '</option>' +
      '</select></div>' +
      '<div id="tbpPanelShared" style="' + (p.mode === 'shared' ? '' : 'display:none') + '">' +
      '<div class="grid-2">' +
      '<div class="field-group"><label class="field-label">' + t('共享 Box 镜像', 'Shared Image') + '</label><input class="input mono" id="tbpSharedImage" value="' + esc((p.shared && p.shared.image) || '') + '" /></div>' +
      '<div class="field-group"><label class="field-label">' + t('CPU 核心上限', 'CPU Limit') + '</label><input class="input" id="tbpSharedCpu" type="number" step="0.5" min="0.5" max="64" value="' + esc(String((p.shared && p.shared.cpuLimit) || 4)) + '" /></div>' +
      '<div class="field-group"><label class="field-label">' + t('内存上限 (MiB)', 'Memory (MiB)') + '</label><input class="input" id="tbpSharedMem" type="number" step="256" min="512" max="131072" value="' + esc(String((p.shared && p.shared.memoryMb) || 8192)) + '" /></div>' +
      '<div class="field-group"><label class="field-label">' + t('空闲停止 (分钟)', 'Idle Stop (min)') + '</label><input class="input" id="tbpSharedIdle" type="number" min="5" max="1440" value="' + esc(String((p.shared && p.shared.idleStopMinutes) || 60)) + '" /></div>' +
      '</div></div>' +
      '<div id="tbpPanelPerUser" style="' + (p.mode === 'per-user' ? '' : 'display:none') + '">' +
      '<div class="grid-2">' +
      '<div class="field-group"><label class="field-label">' + t('默认规格预设', 'Default Preset') + '</label><select class="select" id="tbpPerUserPreset">' +
      '<option value="standard"' + ((p.perUser && p.perUser.defaultPreset) === 'standard' ? ' selected' : '') + '>' + t('2核 4G (standard)', '2 vCPU / 4G (standard)') + '</option>' +
      '<option value="high"' + ((p.perUser && p.perUser.defaultPreset) === 'high' ? ' selected' : '') + '>' + t('4核 8G (high)', '4 vCPU / 8G (high)') + '</option>' +
      '</select></div>' +
      '<div class="field-group"><label class="field-label">' + t('同时运行上限', 'Max Running') + '</label><input class="input" id="tbpPerUserMax" type="number" min="1" max="256" value="' + esc(String((p.perUser && p.perUser.maxRunning) || 8)) + '" /></div>' +
      '</div></div>' +
      '<div id="tbpPanelAdvanced" style="' + (p.mode === 'advanced' ? '' : 'display:none') + '">' +
      '<div class="grid-2">' +
      '<div class="field-group"><label class="field-label">' + t('池提供方', 'Provider') + '</label><select class="select" id="tbpAdvProvider">' +
      '<option value="local-docker"' + ((p.advanced && p.advanced.provider) !== 'external' ? ' selected' : '') + '>local-docker</option>' +
      '<option value="external"' + ((p.advanced && p.advanced.provider) === 'external' ? ' selected' : '') + '>external</option>' +
      '</select></div>' +
      '<div class="field-group"><label class="field-label">' + t('池上限 (maxContainers)', 'Pool Max') + '</label><input class="input" id="tbpAdvMax" type="number" min="1" max="256" value="' + esc(String((p.advanced && p.advanced.pool && p.advanced.pool.maxContainers) || 8)) + '" /></div>' +
      '</div>' +
      '<div class="field-group"><label class="field-label">' + t('外部管理服务 URL (externalUrl)', 'External URL') + '</label><input class="input mono" id="tbpAdvUrl" value="' + esc((p.advanced && p.advanced.externalUrl) || '') + '" placeholder="https://box-manager.internal:9100" /></div>' +
      '<div class="field-group"><label class="field-label">' + t('默认池规格预设', 'Pool Default Preset') + '</label><select class="select" id="tbpAdvPreset">' +
      '<option value="standard"' + ((p.advanced && p.advanced.pool && p.advanced.pool.defaultPreset) === 'standard' ? ' selected' : '') + '>' + t('2核 4G (standard)', '2 vCPU / 4G (standard)') + '</option>' +
      '<option value="high"' + ((p.advanced && p.advanced.pool && p.advanced.pool.defaultPreset) === 'high' ? ' selected' : '') + '>' + t('4核 8G (high)', '4 vCPU / 8G (high)') + '</option>' +
      '</select></div>' +
      '</div>' +
      '<div class="row" style="justify-content:flex-end;margin-top:14px"><button type="submit" class="btn btn-sm">' + t('保存分配策略', 'Save Policy') + '</button></div>' +
      '</form>';

    openModal(t('多用户 Box 分配策略', 'Multi-User Box Policy'), body, function (close) {
      var modeSel = document.getElementById('tbpMode');
      function syncPanels() {
        var m = modeSel.value;
        document.getElementById('tbpPanelShared').style.display = m === 'shared' ? '' : 'none';
        document.getElementById('tbpPanelPerUser').style.display = m === 'per-user' ? '' : 'none';
        document.getElementById('tbpPanelAdvanced').style.display = m === 'advanced' ? '' : 'none';
      }
      modeSel.onchange = syncPanels;
      document.getElementById('tenantBoxPolicyForm').onsubmit = async function (ev) {
        ev.preventDefault();
        var payload = {
          mode: modeSel.value,
          shared: {
            image: document.getElementById('tbpSharedImage').value.trim(),
            cpuLimit: Number(document.getElementById('tbpSharedCpu').value || 4),
            memoryMb: Number(document.getElementById('tbpSharedMem').value || 8192),
            idleStopMinutes: Number(document.getElementById('tbpSharedIdle').value || 60)
          },
          perUser: {
            defaultPreset: document.getElementById('tbpPerUserPreset').value,
            maxRunning: Number(document.getElementById('tbpPerUserMax').value || 8)
          },
          advanced: {
            provider: document.getElementById('tbpAdvProvider').value,
            externalUrl: document.getElementById('tbpAdvUrl').value.trim() || null,
            pool: {
              maxContainers: Number(document.getElementById('tbpAdvMax').value || 8),
              defaultPreset: document.getElementById('tbpAdvPreset').value
            }
          }
        };
        try {
          await api('/tenant-box-policy', { method: 'PUT', body: JSON.stringify(payload) });
          close();
          toast(t('多用户 Box 分配策略已更新', 'Tenant box policy updated'), 'success');
          if (onDone) await onDone();
        } catch (err) { toast(err.message, 'danger'); }
      };
    });
  }

  function opsBuildBoxDraft(boxConfig, diag) {
    var bc = (boxConfig && boxConfig.config) || {};
    var d = diag || {};
    var mode = (boxConfig && boxConfig.mode) || bc.mode || d.boxMode || 'local';
    if (mode !== 'none' && mode !== 'host' && mode !== 'local' && mode !== 'remote') mode = 'local';
    return {
      mode: mode,
      hostWorkspaceDir: bc.hostWorkspaceDir || '',
      hostWorkspaceIsolation: bc.hostWorkspaceIsolation === 'isolated' ? 'isolated' : 'shared',
      hostAllowedRoots: Array.isArray(bc.hostAllowedRoots) ? bc.hostAllowedRoots.join(':') : (bc.hostAllowedRoots || ''),
      hostVncUrl: bc.hostVncUrl || '',
      hostVncUsername: bc.hostVncUsername || '',
      hostVncPassword: '',
      hasHostVncPassword: Boolean(bc.hasHostVncPassword),
      hostGuiEnabled: bc.hostGuiEnabled !== false,
      hostFullFs: Boolean(bc.hostFullFs),
      remoteExecUrl: bc.remoteExecUrl || '',
      remoteWindowUrl: bc.remoteWindowUrl || '',
      remoteVncUrl: bc.remoteVncUrl || '',
      remoteDesktopVncUrl: bc.remoteDesktopVncUrl || '',
      remoteToken: '',
      hasRemoteToken: Boolean(bc.hasRemoteToken)
    };
  }

  function opsSyncBoxDraftFromDom() {
    if (!state.execBoxDraft) return;
    var el;
    el = document.getElementById('boxHostWorkspace');
    if (el) state.execBoxDraft.hostWorkspaceDir = el.value;
    el = document.getElementById('boxHostWorkspaceIsolation');
    if (el) state.execBoxDraft.hostWorkspaceIsolation = el.checked ? 'isolated' : 'shared';
    el = document.getElementById('boxHostRoots');
    if (el) state.execBoxDraft.hostAllowedRoots = el.value;
    el = document.getElementById('boxHostVncUrl');
    if (el) state.execBoxDraft.hostVncUrl = el.value;
    el = document.getElementById('boxHostVncUsername');
    if (el) state.execBoxDraft.hostVncUsername = el.value;
    el = document.getElementById('boxHostVncPassword');
    if (el) state.execBoxDraft.hostVncPassword = el.value;
    el = document.getElementById('boxHostGuiEnabled');
    if (el) state.execBoxDraft.hostGuiEnabled = Boolean(el.checked);
    el = document.getElementById('boxHostFullFs');
    if (el) state.execBoxDraft.hostFullFs = Boolean(el.checked);
    el = document.getElementById('boxRemoteExecUrl');
    if (el) state.execBoxDraft.remoteExecUrl = el.value;
    el = document.getElementById('boxRemoteWindowUrl');
    if (el) state.execBoxDraft.remoteWindowUrl = el.value;
    el = document.getElementById('boxRemoteVncUrl');
    if (el) state.execBoxDraft.remoteVncUrl = el.value;
    el = document.getElementById('boxRemoteDesktopVncUrl');
    if (el) state.execBoxDraft.remoteDesktopVncUrl = el.value;
    el = document.getElementById('boxRemoteToken');
    if (el) state.execBoxDraft.remoteToken = el.value;
  }

  function opsSvgIcon(kind, color, size) {
    var sz = size || 16;
    var st = color ? ' style="color:' + color + ';flex-shrink:0"' : ' style="flex-shrink:0"';
    if (kind === 'check') {
      return '<svg viewBox="0 0 24 24" width="' + sz + '" height="' + sz + '" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"' + st + ' aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 12.2l2.3 2.3 4.7-4.8"/></svg>';
    }
    if (kind === 'warn') {
      return '<svg viewBox="0 0 24 24" width="' + sz + '" height="' + sz + '" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"' + st + ' aria-hidden="true"><path d="M12 3L2.8 19a1.4 1.4 0 0 0 1.2 2h16a1.4 1.4 0 0 0 1.2-2L12 3z"/><line x1="12" y1="9" x2="12" y2="13.5"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
    }
    if (kind === 'error') {
      return '<svg viewBox="0 0 24 24" width="' + sz + '" height="' + sz + '" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"' + st + ' aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>';
    }
    if (kind === 'box-none') {
      return '<svg viewBox="0 0 24 24" width="' + sz + '" height="' + sz + '" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"' + st + ' aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
    }
    if (kind === 'box-host') {
      return '<svg viewBox="0 0 24 24" width="' + sz + '" height="' + sz + '" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"' + st + ' aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><line x1="8" y1="20" x2="16" y2="20"/><line x1="12" y1="16" x2="12" y2="20"/><polyline points="8 9 10.5 11 8 13"/><line x1="12.5" y1="13" x2="16" y2="13"/></svg>';
    }
    if (kind === 'box-remote') {
      return '<svg viewBox="0 0 24 24" width="' + sz + '" height="' + sz + '" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"' + st + ' aria-hidden="true"><path d="M12 2l8.5 4.9v9.8L12 21.6 3.5 16.7V6.9L12 2z"/><polyline points="3.5 6.9 12 11.8 20.5 6.9"/><line x1="12" y1="11.8" x2="12" y2="21.6"/></svg>';
    }
    if (kind === 'info') {
      return '<svg viewBox="0 0 24 24" width="' + sz + '" height="' + sz + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' + st + ' aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
    }
    return RokBotSvg.icon(kind, sz);
  }

  function opsFmtBytes(bytes) {
    var n = Number(bytes || 0);
    if (!isFinite(n) || n <= 0) return '-';
    if (n >= 1073741824) return (n / 1073741824).toFixed(1) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return Math.round(n) + ' B';
  }

  function opsRenderQrSafe(primaryText, fallbackText, size) {
    var sz = size || 148;
    try {
      if (RokBotSvg && typeof RokBotSvg.qrSvg === 'function') {
        var svg = RokBotSvg.qrSvg(primaryText, sz);
        if (svg) return svg;
      }
    } catch (e) {}
    try {
      if (fallbackText && RokBotSvg && typeof RokBotSvg.qrSvg === 'function') {
        var svg2 = RokBotSvg.qrSvg(fallbackText, sz);
        if (svg2) return svg2;
      }
    } catch (e2) {}
    return '<div style="width:' + sz + 'px;height:' + sz + 'px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:11.5px;color:var(--text-muted);padding:10px">' + t('地址过长，请直接复制链接', 'URL too long for QR; copy link instead') + '</div>';
  }

  function opsParseDoctorItems(doc) {
    var items = [];
    if (!doc || typeof doc !== 'object') return items;

    if (Array.isArray(doc.checks) && doc.checks.length > 0) {
      for (var i = 0; i < doc.checks.length; i++) {
        var ch = doc.checks[i] || {};
        var st = String(ch.status || (ch.ok === false ? 'error' : (ch.warn ? 'warn' : 'ok'))).toLowerCase();
        var level = (st === 'error' || st === 'fail' || st === 'failed' || ch.ok === false)
          ? 'error'
          : ((st === 'warn' || st === 'warning') ? 'warn' : 'ok');
        items.push({
          level: level,
          label: ch.label || ch.name || ch.id || ('Check #' + (i + 1)),
          detail: ch.detail || ch.message || (ch.ok === false ? t('检查未通过', 'Check failed') : t('正常', 'OK')),
          hint: ch.hint || ''
        });
      }
      return items;
    }

    var mode = doc.mode || (state.execBoxDraft && state.execBoxDraft.mode) || 'unknown';
    if (doc.error) {
      items.push({
        level: 'error',
        label: t('运行环境连接异常', 'Runtime Check Failed'),
        detail: String(doc.error),
        hint: mode === 'remote'
          ? t('请检查 boxd 服务是否在线、URL 与 Token 是否正确，或切换至宿主模式 (host)', 'Verify boxd service, URL & Token, or switch to host mode.')
          : t('请查看上方配置参数后重新运行自检', 'Review the configuration on the left and retry.')
      });
    }

    if (mode === 'none') {
      items.push({
        level: 'ok',
        label: t('无 Box 轻量模式 (none)', 'No-Box Mode (none)'),
        detail: doc.message || t('已关闭云电脑执行工具，仅保留对话与 MCP 连接器', 'Cloud computer tools disabled; chat & MCP connectors active.'),
        hint: t('如需终端/文件或桌面操作能力，可随时切换至宿主模式 (host) 或远程 boxd', 'Switch to host or remote mode to enable terminal/file/GUI tools.')
      });
      return items;
    }

    if (mode === 'host') {
      items.push({
        level: doc.ok === false ? 'error' : 'ok',
        label: t('宿主运行环境', 'Host Runtime'),
        detail: (doc.hostname ? doc.hostname + ' · ' : '') + (doc.os || '-') + ' / ' + (doc.arch || '-') + (doc.cpus ? (' · ' + doc.cpus + ' vCPU') : ''),
        hint: doc.memoryTotalBytes ? (t('内存可用 ', 'Free RAM ') + opsFmtBytes(doc.memoryFreeBytes) + ' / ' + opsFmtBytes(doc.memoryTotalBytes)) : ''
      });
      items.push({
        level: doc.workspaceRoot ? 'ok' : 'warn',
        label: t('工作目录与授权范围', 'Workspace & Allowed Roots'),
        detail: doc.workspaceRoot || t('未设置工作目录', 'Workspace root not set'),
        hint: Array.isArray(doc.allowedRoots) && doc.allowedRoots.length > 0
          ? (t('额外允许目录: ', 'Extra roots: ') + doc.allowedRoots.join(', '))
          : t('未配置额外允许目录，仅限工作目录内读写', 'Restricted to workspace directory only.')
      });
      items.push({
        level: doc.fullFs ? 'warn' : 'ok',
        label: t('完整文件系统权限', 'Full Filesystem Access'),
        detail: doc.fullFs ? t('已开启（高风险）', 'Enabled (high risk)') : t('已关闭（推荐）', 'Disabled (recommended)'),
        hint: doc.fullFs
          ? t('Bot 可读写整台部署机文件，仅建议个人可信环境使用', 'Bot can access the entire host filesystem; use only in trusted personal environments.')
          : t('文件访问受沙箱目录保护', 'File operations stay within allowed roots.')
      });
      var gui = doc.gui;
      var guiAvail = gui && (gui.available === true || gui.enabled === true || gui.ok === true);
      var guiDesc = typeof gui === 'object' && gui !== null
        ? (gui.reason || gui.backend || gui.status || (guiAvail ? t('桌面工具可用', 'GUI tools available') : t('未检测到桌面控制能力', 'GUI tools unavailable')))
        : (guiAvail ? t('可用', 'Available') : t('不可用', 'Unavailable'));
      items.push({
        level: guiAvail ? 'ok' : 'warn',
        label: t('桌面 GUI 工具能力', 'Host GUI Capability'),
        detail: String(guiDesc),
        hint: doc.vncAvailable ? t('VNC 会话已就绪', 'VNC available') : t('可选：在左侧填写宿主 VNC 地址以支持实时画面预览', 'Optional: configure Host VNC URL for live viewer.')
      });
      if (doc.timezone) {
        items.push({
          level: 'ok',
          label: t('时区配置', 'Timezone'),
          detail: String(doc.timezone),
          hint: ''
        });
      }
      return items;
    }

    if (mode === 'local' || mode === 'remote') {
      items.push({
        level: doc.ok ? 'ok' : 'error',
        label: mode === 'local' ? t('本机 Box 连通性', 'Local Box Health') : t('执行节点 boxd 连通性', 'Box Node Health'),
        detail: doc.ok ? t('健康检查通过', 'Health check passed') : (doc.error || t('无法连接 boxd 服务', 'Cannot reach boxd')),
        hint: doc.health && typeof doc.health === 'object'
          ? (doc.health.version ? ('boxd v' + doc.health.version) : (doc.health.status ? ('status: ' + doc.health.status) : ''))
          : ''
      });
      if (doc.vncOrigin) {
        items.push({
          level: 'ok',
          label: t('noVNC 桌面预览网关', 'noVNC Desktop Origin'),
          detail: String(doc.vncOrigin),
          hint: ''
        });
      } else if (doc.ok) {
        items.push({
          level: 'warn',
          label: t('noVNC 桌面预览网关', 'noVNC Desktop Origin'),
          detail: t('未配置 VNC 地址', 'No VNC URL configured'),
          hint: t('如需在客户端实时观看云电脑画面，请填写 noVNC Desktop URL', 'Fill in noVNC Desktop URL to enable live screen view.')
        });
      }
    }

    if (items.length === 0) {
      items.push({
        level: doc.ok === false ? 'error' : 'ok',
        label: t('自检结果', 'Doctor Result'),
        detail: doc.message || (doc.ok === false ? t('发现异常，请展开原始 JSON 排查', 'Issue detected; expand raw JSON below.') : t('运行正常', 'Healthy')),
        hint: ''
      });
    }
    return items;
  }

  function opsOpenVncViewer(agentId, slot) {
    var safeAgent = agentId || 'main';
    var safeSlot = slot === 'fork' ? 'fork' : 'desktop';
    var baseWeb = (state.sessionMeta && state.sessionMeta.webLoginUrl)
      ? state.sessionMeta.webLoginUrl.replace(/\\/login\\/?$/, '')
      : '/web';
    var directUrl = baseWeb + '/?agent=' + encodeURIComponent(safeAgent) + '&view=screen&slot=' + encodeURIComponent(safeSlot);
    api('/agents/' + encodeURIComponent(safeAgent) + '/vnc-ticket', {
      method: 'POST',
      body: JSON.stringify({ slot: safeSlot })
    }).then(function (r) {
      var target = (r && (r.viewerUrl || r.url || r.vncUrl)) || directUrl;
      window.open(target, '_blank', 'noopener');
      toast(t('已打开 VNC 画面', 'Opened VNC viewer'), 'success');
    }).catch(function () {
      window.open(directUrl, '_blank', 'noopener');
      toast(t('已在新窗口打开工作区屏幕视图', 'Opened workspace screen view'), 'success');
    });
  }

`;
