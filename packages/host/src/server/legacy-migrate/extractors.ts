import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FetchLike } from '../../kernel/providers/types.js';
import { badRequest, HttpError } from '../../util/http.js';
import { uuid } from '../../util/ids.js';
import { extractTarFileToDir } from '../../util/tar.js';
import { parseZipBuffer } from '../../util/zip.js';
import { mimeForFilename } from '../attachments.js';
import { LEGACY_EXPORT_SCHEMA, LEGACY_CONFIG_BACKUP_KIND, type LegacyMigrationSourceKind, type LegacyAttachmentItem, type LegacyAgentEntry, type LegacyUserEntry, type LegacyHostMigrationBundle, type LegacyMigrationPreview, VALID_ID_RE, safeReadJson, safeReadText, isPlainObject, parseModelEnvToRouting, normalizeModelRoutingObject, unsealLegacyConnectorValue, readMemoryDir, isLegacyBlankDraftAgent, readLegacyAgentStoreDb, readAgentAvatarFile, emptyBundle } from './types-and-parsers.js';

export async function parseLegacyDataDirectory(
  inputDir: string,
  opts: {
    sourceKind?: LegacyMigrationSourceKind;
    includeTranscripts?: boolean;
    includeAttachments?: boolean;
    includeUsage?: boolean;
    tempDirsToCleanup?: string[];
  } = {},
): Promise<LegacyHostMigrationBundle> {
  const absDir = path.resolve(inputDir);
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw badRequest(`legacy data directory not found: ${absDir}`);
  }
  const bundle = emptyBundle(opts.sourceKind ?? 'directory');
  const includeTranscripts = opts.includeTranscripts !== false;
  const includeAttachments = opts.includeAttachments !== false;
  const includeUsage = Boolean(opts.includeUsage);

  // Detect backup.py directory layout: manifest.json + *_host-data.tar.gz
  let dataDir = absDir;
  const manifestObj = safeReadJson(path.join(absDir, 'manifest.json'));
  if (isPlainObject(manifestObj) && Array.isArray(manifestObj.volumes)) {
    const hostVol = manifestObj.volumes.find(
      (v) => isPlainObject(v) && (v.suffix === 'host-data' || String(v.file ?? '').includes('host-data')),
    ) as Record<string, unknown> | undefined;
    if (hostVol && typeof hostVol.file === 'string') {
      const archivePath = path.join(absDir, path.basename(hostVol.file));
      if (fs.existsSync(archivePath)) {
        const innerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-backuppy-extract-'));
        opts.tempDirsToCleanup?.push(innerDir);
        await extractTarFileToDir(archivePath, innerDir);
        dataDir = innerDir;
      }
    }
  }

  // Handle single top-level wrapper folder (e.g. from zip/tar archive)
  const hasRootMarkers = (d: string) =>
    fs.existsSync(path.join(d, 'model.env')) ||
    fs.existsSync(path.join(d, 'auth.json')) ||
    fs.existsSync(path.join(d, 'runtime', 'host-data')) ||
    fs.existsSync(path.join(d, 'agents'));
  if (!hasRootMarkers(dataDir)) {
    const entries = fs.readdirSync(dataDir);
    if (entries.length === 1) {
      const sub = path.join(dataDir, entries[0]!);
      if (fs.statSync(sub).isDirectory() && hasRootMarkers(sub)) {
        dataDir = sub;
      }
    }
  }

  const hostDataDir = fs.existsSync(path.join(dataDir, 'runtime', 'host-data'))
    ? path.join(dataDir, 'runtime', 'host-data')
    : dataDir;

  // 1. model.env
  const modelEnvRaw = safeReadText(path.join(dataDir, 'model.env'));
  if (modelEnvRaw) {
    bundle.modelRouting = parseModelEnvToRouting(modelEnvRaw, bundle.warnings);
    if (bundle.modelRouting?.providers.some((p) => Boolean(p.apiKey))) {
      bundle.includesCredentials = true;
    }
  }

  // 2. External services (voice.json, speech.json, media.json, web-services.json)
  for (const [key, fname] of [
    ['voice', 'voice.json'],
    ['speech', 'speech.json'],
    ['media', 'media.json'],
    ['webServices', 'web-services.json'],
  ] as const) {
    const obj = safeReadJson(path.join(dataDir, fname));
    if (isPlainObject(obj)) {
      bundle.externalServices[key] = obj;
    }
  }

  // 3. auth.json (convert {salt, hash} -> scrypt$n=32768$salt$hash)
  const authObj = safeReadJson(path.join(dataDir, 'auth.json'));
  if (isPlainObject(authObj)) {
    const users = Array.isArray(authObj.users) ? authObj.users : [];
    if (users.length > 0) {
      for (const u of users) {
        if (!isPlainObject(u)) continue;
        const ph = isPlainObject(u.passwordHash) ? u.passwordHash : null;
        bundle.users.push({
          id: String(u.id ?? 'default'),
          username: String(u.username ?? 'admin'),
          displayName: String(u.displayName ?? u.username ?? 'Admin'),
          role: u.role === 'admin' ? 'admin' : 'member',
          disabled: Boolean(u.disabled),
          isPrimary: Boolean(u.isPrimary),
          createdAt: typeof u.createdAt === 'string' ? u.createdAt : null,
          ...(ph && typeof ph.salt === 'string' && typeof ph.hash === 'string'
            ? { passwordScrypt: { salt: ph.salt, hash: ph.hash } }
            : {}),
        });
      }
      if (bundle.users.some((u) => Boolean(u.passwordScrypt))) bundle.includesCredentials = true;
    } else if (isPlainObject(authObj.admin) && typeof authObj.admin.salt === 'string' && typeof authObj.admin.hash === 'string') {
      bundle.users.push({
        id: 'default',
        username: 'admin',
        displayName: 'Admin',
        role: 'admin',
        disabled: false,
        isPrimary: true,
        passwordScrypt: { salt: authObj.admin.salt, hash: authObj.admin.hash },
      });
      bundle.includesCredentials = true;
    }
    const rawDevices = Array.isArray(authObj.devices) ? authObj.devices : [];
    const devices: Array<Record<string, unknown>> = [];
    for (const d of rawDevices) {
      if (!isPlainObject(d)) continue;
      if (d.revokedAt) continue;
      if (typeof d.hash !== 'string' || !d.hash.trim()) continue;
      devices.push(d);
    }
    bundle.devices = devices;
  }

  // 3b. User profiles (user-profile.json + tenants/<uid>/profile.json)
  const userProfiles: Record<string, Record<string, unknown>> = {};
  const rootUserProfile = safeReadJson(path.join(dataDir, 'user-profile.json'));
  if (isPlainObject(rootUserProfile)) {
    userProfiles.default = rootUserProfile;
  }
  const tenantsProfileRoot = path.join(dataDir, 'tenants');
  if (fs.existsSync(tenantsProfileRoot) && fs.statSync(tenantsProfileRoot).isDirectory()) {
    for (const tenantName of fs.readdirSync(tenantsProfileRoot)) {
      const tp = safeReadJson(path.join(tenantsProfileRoot, tenantName, 'profile.json'));
      if (isPlainObject(tp)) userProfiles[tenantName] = tp;
    }
  }
  bundle.userProfiles = userProfiles;

  // 4. tenants.json & tenants/bot-owners.json for agent ownership
  const ownerByAgent = new Map<string, string>();
  const applyOwnerMap = (obj: unknown) => {
    if (!isPlainObject(obj)) return;
    for (const key of ['botOwners', 'agentOwners', 'owners', 'agents']) {
      const m = obj[key];
      if (!isPlainObject(m)) continue;
      for (const [aid, owner] of Object.entries(m)) {
        if (typeof owner === 'string' && owner.trim()) {
          ownerByAgent.set(aid, owner.trim());
        } else if (isPlainObject(owner)) {
          const oid =
            typeof owner.ownerId === 'string' && owner.ownerId.trim()
              ? owner.ownerId.trim()
              : typeof owner.userId === 'string' && owner.userId.trim()
                ? owner.userId.trim()
                : '';
          if (oid) ownerByAgent.set(aid, oid);
        }
      }
    }
  };
  const tenantsObj =
    safeReadJson(path.join(dataDir, 'tenants.json')) ??
    safeReadJson(path.join(hostDataDir, 'tenants.json'));
  applyOwnerMap(tenantsObj);
  const tenantsObjAlt = safeReadJson(path.join(hostDataDir, 'tenants.json'));
  if (tenantsObjAlt && tenantsObjAlt !== tenantsObj) applyOwnerMap(tenantsObjAlt);
  const botOwnersObj = safeReadJson(path.join(hostDataDir, 'tenants', 'bot-owners.json'));
  applyOwnerMap(botOwnersObj);

  // 5. user-memory
  const primaryMem = [
    safeReadText(path.join(hostDataDir, 'USER.md')).trim(),
    readMemoryDir(path.join(hostDataDir, 'user-memory')),
  ]
    .filter(Boolean)
    .join('\n\n')
    .trim();
  if (primaryMem) bundle.userMemories.default = primaryMem;
  const tenantsMemRoot = path.join(hostDataDir, 'tenants');
  if (fs.existsSync(tenantsMemRoot) && fs.statSync(tenantsMemRoot).isDirectory()) {
    for (const tenantName of fs.readdirSync(tenantsMemRoot)) {
      const tm = readMemoryDir(path.join(tenantsMemRoot, tenantName, 'user-memory'));
      if (tm) bundle.userMemories[tenantName] = tm;
    }
  }

  // Pre-load host-data/settings.json so blank-draft filtering never skips pinned/sectioned agents.
  const hostDataSettings = safeReadJson(path.join(hostDataDir, 'settings.json'));
  const referencedAgentIds = new Set<string>();
  if (isPlainObject(hostDataSettings)) {
    if (Array.isArray(hostDataSettings.pinnedAgentIds)) {
      for (const id of hostDataSettings.pinnedAgentIds) {
        if (typeof id === 'string' && id.trim()) referencedAgentIds.add(id.trim());
      }
    }
    if (Array.isArray(hostDataSettings.sidebarSections)) {
      for (const sec of hostDataSettings.sidebarSections) {
        if (!isPlainObject(sec) || !Array.isArray(sec.agentIds)) continue;
        for (const id of sec.agentIds) {
          if (typeof id === 'string' && id.trim()) referencedAgentIds.add(id.trim());
        }
      }
    }
  }

  // 6. agents/*
  let skippedBlankDrafts = 0;
  const agentsRoot = path.join(hostDataDir, 'agents');
  if (fs.existsSync(agentsRoot) && fs.statSync(agentsRoot).isDirectory()) {
    for (const agentId of fs.readdirSync(agentsRoot).sort()) {
      if (!VALID_ID_RE.test(agentId)) continue;
      const agentDir = path.join(agentsRoot, agentId);
      let st: fs.Stats;
      try {
        st = fs.lstatSync(agentDir);
      } catch {
        continue;
      }
      if (!st.isDirectory() || st.isSymbolicLink()) continue;

      const profileJson = safeReadJson(path.join(agentDir, 'profile.json'));
      const settingsJson = safeReadJson(path.join(agentDir, 'settings.json'));
      const directMem = safeReadText(path.join(agentDir, 'MEMORY.md')).trim();
      const subMem = readMemoryDir(path.join(agentDir, 'memory'));
      const memory = [directMem, subMem].filter(Boolean).join('\n\n').trim();
      const instructions =
        safeReadText(path.join(agentDir, 'instructions.md')).trim() ||
        safeReadText(path.join(agentDir, 'SOUL.md')).trim();
      const avatarImage = readAgentAvatarFile(agentDir);
      const sqliteData = includeTranscripts
        ? readLegacyAgentStoreDb(agentDir, bundle.warnings)
        : { kv: {}, transcriptEntries: [] };

      const automations: Array<Record<string, unknown>> = [];
      const autoDir = path.join(agentDir, 'automations');
      if (fs.existsSync(autoDir) && fs.statSync(autoDir).isDirectory()) {
        for (const entryName of fs.readdirSync(autoDir).sort()) {
          const entryPath = path.join(autoDir, entryName);
          let entryStat: fs.Stats;
          try {
            entryStat = fs.lstatSync(entryPath);
          } catch {
            continue;
          }
          if (entryStat.isSymbolicLink()) continue;
          if (entryStat.isFile() && entryName.endsWith('.json')) {
            const parsed = safeReadJson(entryPath);
            if (isPlainObject(parsed)) {
              automations.push({ slug: entryName.replace(/\.json$/i, ''), ...parsed });
            }
          } else if (entryStat.isDirectory()) {
            const nestedAuto = safeReadJson(path.join(entryPath, 'automation.json'));
            if (isPlainObject(nestedAuto)) {
              automations.push({ slug: entryName, ...nestedAuto });
            }
          }
        }
      }

      const attachments: LegacyAttachmentItem[] = [];
      const assets: LegacyAttachmentItem[] = [];
      if (includeAttachments) {
        const attDir = path.join(agentDir, 'attachments');
        if (fs.existsSync(attDir) && fs.statSync(attDir).isDirectory()) {
          for (const fname of fs.readdirSync(attDir).sort()) {
            const full = path.join(attDir, fname);
            try {
              const lst = fs.lstatSync(full);
              if (!lst.isFile() || lst.isSymbolicLink()) continue;
              attachments.push({
                name: fname,
                sizeBytes: lst.size,
                mimeType: mimeForFilename(fname),
                localPath: full,
              });
            } catch {
              // ignore
            }
          }
        }
        const assetDir = path.join(agentDir, 'assets');
        if (fs.existsSync(assetDir) && fs.statSync(assetDir).isDirectory()) {
          for (const fname of fs.readdirSync(assetDir).sort()) {
            const full = path.join(assetDir, fname);
            try {
              const lst = fs.lstatSync(full);
              if (!lst.isFile() || lst.isSymbolicLink()) continue;
              assets.push({
                name: fname,
                sizeBytes: lst.size,
                mimeType: mimeForFilename(fname),
                localPath: full,
              });
            } catch {
              // ignore
            }
          }
        }
      }

      const groupJson = safeReadJson(path.join(agentDir, 'group.json'));
      const isGroup = isPlainObject(groupJson) && Array.isArray(groupJson.memberIds);
      const groupMemberIds = isGroup
        ? (groupJson.memberIds as unknown[]).map((m) => String(m).trim()).filter(Boolean)
        : undefined;

      const trackedTasksObj = safeReadJson(path.join(agentDir, 'tracked-tasks.json'));
      const tasks: Array<Record<string, unknown>> =
        isPlainObject(trackedTasksObj) && Array.isArray(trackedTasksObj.tasks)
          ? trackedTasksObj.tasks.filter(isPlainObject)
          : [];

      const voiceCalls: Array<Record<string, unknown>> = [];
      const vcDir = path.join(agentDir, 'voice-calls');
      if (fs.existsSync(vcDir) && fs.statSync(vcDir).isDirectory()) {
        for (const fname of fs.readdirSync(vcDir).filter((n) => n.endsWith('.json')).sort()) {
          const parsed = safeReadJson(path.join(vcDir, fname));
          if (isPlainObject(parsed)) voiceCalls.push(parsed);
        }
      }

      let minTs = Number.POSITIVE_INFINITY;
      let maxTs = 0;
      for (const te of sqliteData.transcriptEntries) {
        const inner = isPlainObject(te.entry) ? te.entry : te;
        const ts =
          typeof inner.timestampMs === 'number' && Number.isFinite(inner.timestampMs)
            ? inner.timestampMs
            : typeof inner.createdAtMs === 'number' && Number.isFinite(inner.createdAtMs)
              ? inner.createdAtMs
              : 0;
        if (ts > 0) {
          if (ts < minTs) minTs = ts;
          if (ts > maxTs) maxTs = ts;
        }
      }

      const kvMeta = isPlainObject(sqliteData.kv.metadata) ? sqliteData.kv.metadata : {};
      const profileObjForCheck = isPlainObject(profileJson) ? profileJson : {};
      if (
        isLegacyBlankDraftAgent({
          agentId,
          isGroup,
          transcriptCount: sqliteData.transcriptEntries.length,
          automationsCount: automations.length,
          attachmentsCount: attachments.length,
          assetsCount: assets.length,
          tasksCount: tasks.length,
          voiceCallsCount: voiceCalls.length,
          memory,
          instructions,
          hasAvatar: Boolean(avatarImage),
          referencedAgentIds,
          profile: profileObjForCheck,
          kvMeta,
        })
      ) {
        skippedBlankDrafts += 1;
        continue;
      }

      const metaCreatedMs =
        typeof kvMeta.createdAtMs === 'number' && Number.isFinite(kvMeta.createdAtMs) && kvMeta.createdAtMs > 0
          ? Math.floor(kvMeta.createdAtMs)
          : typeof kvMeta.createdAt === 'number' && Number.isFinite(kvMeta.createdAt) && kvMeta.createdAt > 0
            ? Math.floor(kvMeta.createdAt)
            : typeof kvMeta.createdAt === 'string'
              ? Date.parse(kvMeta.createdAt) || 0
              : 0;
      const unreadObj = isPlainObject(sqliteData.kv.unreadState) ? sqliteData.kv.unreadState : {};
      const unreadTs =
        typeof unreadObj.lastActivityAt === 'number' && Number.isFinite(unreadObj.lastActivityAt) && unreadObj.lastActivityAt > 0
          ? Math.floor(unreadObj.lastActivityAt)
          : typeof unreadObj.lastViewedAt === 'number' && Number.isFinite(unreadObj.lastViewedAt) && unreadObj.lastViewedAt > 0
            ? Math.floor(unreadObj.lastViewedAt)
            : 0;
      let storeMtimeMs = 0;
      if (metaCreatedMs <= 0 && unreadTs <= 0) {
        try {
          const storePath = path.join(agentDir, 'store.db');
          if (fs.existsSync(storePath)) {
            const mt = Math.floor(fs.statSync(storePath).mtimeMs);
            if (Number.isFinite(mt) && mt > 0) storeMtimeMs = mt;
          }
        } catch {
          // ignore
        }
      }
      const createdAtMs =
        Number.isFinite(minTs) && minTs > 0
          ? minTs
          : metaCreatedMs > 0
            ? metaCreatedMs
            : unreadTs > 0
              ? unreadTs
              : storeMtimeMs > 0
                ? storeMtimeMs
                : undefined;
      const lastActivityAtMs = maxTs > 0 ? maxTs : createdAtMs;

      bundle.agents.push({
        id: agentId,
        ownerUserId: ownerByAgent.get(agentId) ?? 'default',
        profile: profileObjForCheck,
        settings: isPlainObject(settingsJson) ? settingsJson : {},
        metadata: kvMeta,
        origin: typeof sqliteData.kv.origin === 'string' ? sqliteData.kv.origin : 'user',
        unreadState: sqliteData.kv.unreadState ?? null,
        instructions,
        memory,
        avatarImage,
        ...(isGroup ? { isGroup: true, groupMemberIds } : {}),
        transcriptEntries: sqliteData.transcriptEntries,
        automations,
        attachments,
        assets,
        tasks,
        voiceCalls,
        ...(createdAtMs ? { createdAtMs } : {}),
        ...(lastActivityAtMs ? { lastActivityAtMs } : {}),
      });
    }
    if (skippedBlankDrafts > 0) {
      bundle.warnings.push(`已跳过 ${skippedBlankDrafts} 个旧版空白草稿 Bot（无对话记录且未命名）`);
    }
  }

  // 7. Skills (skill-catalog.json + managed-skills/skills/*/SKILL.md)
  const skillCatalog = safeReadJson(path.join(dataDir, 'skill-catalog.json'));
  if (isPlainObject(skillCatalog) && Array.isArray(skillCatalog.skills)) {
    for (const s of skillCatalog.skills) {
      if (!isPlainObject(s)) continue;
      bundle.skills.push({
        id: String(s.id ?? uuid().slice(0, 10)),
        name: String(s.name ?? s.id ?? 'Skill'),
        description: String(s.description ?? ''),
        content: typeof s.current === 'string' ? s.current : typeof s.baseline === 'string' ? s.baseline : '',
        enabled: s.enabled !== false,
        source: String(s.source ?? 'host'),
      });
    }
  }
  const managedSkillsDir = path.join(hostDataDir, 'managed-skills', 'skills');
  if (fs.existsSync(managedSkillsDir) && fs.statSync(managedSkillsDir).isDirectory()) {
    for (const dirName of fs.readdirSync(managedSkillsDir).sort()) {
      const skillMd = path.join(managedSkillsDir, dirName, 'SKILL.md');
      if (!fs.existsSync(skillMd)) continue;
      const content = safeReadText(skillMd);
      if (!content.trim()) continue;
      if (!bundle.skills.some((s) => s.id === dirName || s.name === dirName)) {
        bundle.skills.push({
          id: dirName,
          name: dirName,
          description: '',
          content,
          enabled: true,
          source: 'managed',
        });
      }
    }
  }
  const workflowsDir = path.join(hostDataDir, 'workflows');
  if (fs.existsSync(workflowsDir) && fs.statSync(workflowsDir).isDirectory()) {
    for (const dirName of fs.readdirSync(workflowsDir).sort()) {
      const skillMd = path.join(workflowsDir, dirName, 'SKILL.md');
      if (!fs.existsSync(skillMd)) continue;
      const content = safeReadText(skillMd);
      if (!content.trim()) continue;
      if (!bundle.skills.some((s) => s.id === dirName || s.name === dirName)) {
        bundle.skills.push({
          id: dirName,
          name: dirName,
          description: '',
          content,
          enabled: true,
          source: 'workflow',
        });
      }
    }
  }

  // 8. Connectors & encryption.key decryption
  const keyPath = path.join(dataDir, 'connectors', 'encryption.key');
  let connKeyBuf: Buffer | null = null;
  if (fs.existsSync(keyPath)) {
    try {
      const raw = fs.readFileSync(keyPath);
      if (raw.length === 32) connKeyBuf = raw;
    } catch {
      connKeyBuf = null;
    }
  }
  const catalogJson = safeReadJson(path.join(dataDir, 'connectors', 'catalog.json'));
  if (isPlainObject(catalogJson)) {
    const rawConns = Array.isArray(catalogJson.connectors) ? catalogJson.connectors : [];
    const states = Array.isArray(catalogJson.states) ? catalogJson.states : [];
    for (const c of rawConns) {
      if (!isPlainObject(c) || c.builtin) continue;
      const stRow = states.find((s) => isPlainObject(s) && s.id === c.id) as Record<string, unknown> | undefined;
      const unsealed =
        unsealLegacyConnectorValue(connKeyBuf, stRow?.sealedCredential) ??
        unsealLegacyConnectorValue(connKeyBuf, c.sealedCredential);
      bundle.connectors.push({
        id: c.id,
        name: c.name,
        description: c.description ?? '',
        transport: c.transport ?? 'streamable-http',
        url: c.url ?? '',
        enabled: c.enabled !== false,
        customInstructions: c.customInstructions ?? '',
        disabledTools: Array.isArray(c.disabledTools) ? c.disabledTools : [],
        tools: Array.isArray(c.tools) ? c.tools : [],
        auth: isPlainObject(c.auth) ? c.auth : { type: 'none' },
        ...(unsealed ? { credentials: unsealed } : {}),
      });
      if (unsealed) bundle.includesCredentials = true;
    }
    const rawOAuthApps = Array.isArray(catalogJson.oauthApps) ? catalogJson.oauthApps : [];
    for (const app of rawOAuthApps) {
      if (!isPlainObject(app)) continue;
      const accts = isPlainObject(app.accounts) && Array.isArray(app.accounts.items) ? app.accounts.items : [];
      bundle.oauthApps.push({
        id: app.id,
        enabled: app.enabled !== false,
        accounts: accts.filter(isPlainObject).map((acct) => {
          const cred = unsealLegacyConnectorValue(connKeyBuf, acct.sealedCredential);
          if (cred) bundle.includesCredentials = true;
          return {
            id: acct.id,
            label: acct.label ?? '',
            email: acct.email ?? null,
            scopes: Array.isArray(acct.scopes) ? acct.scopes : [],
            ...(cred ? { credential: cred } : {}),
          };
        }),
      });
    }
  }

  // 9. auto-approve-rules.json
  const autoApproveObj =
    safeReadJson(path.join(dataDir, 'auto-approve-rules.json')) ??
    safeReadJson(path.join(hostDataDir, 'auto-approve-rules.json'));
  if (isPlainObject(autoApproveObj)) {
    bundle.autoApprove = {
      mode: typeof autoApproveObj.mode === 'string' ? autoApproveObj.mode : 'off',
      rules: Array.isArray(autoApproveObj.rules) ? autoApproveObj.rules.filter(isPlainObject) : [],
    };
  }

  // 10. webhooks.json & automation-webhooks.json
  const webhooksObj = safeReadJson(path.join(dataDir, 'webhooks.json'));
  if (isPlainObject(webhooksObj) && Array.isArray(webhooksObj.hooks)) {
    for (const h of webhooksObj.hooks) {
      if (isPlainObject(h)) {
        bundle.webhooks.push(h);
        if (typeof h.secret === 'string' || typeof h.key === 'string') bundle.includesCredentials = true;
      }
    }
  }
  const autoHooksObj = safeReadJson(path.join(dataDir, 'automation-webhooks.json'));
  if (isPlainObject(autoHooksObj) && isPlainObject(autoHooksObj.credentials)) {
    bundle.automationWebhookCredentials = autoHooksObj.credentials;
  }

  // 11. canvases/*
  const canvasesDir = path.join(dataDir, 'canvases');
  if (fs.existsSync(canvasesDir) && fs.statSync(canvasesDir).isDirectory()) {
    for (const cname of fs.readdirSync(canvasesDir).sort()) {
      const cdir = path.join(canvasesDir, cname);
      if (!fs.statSync(cdir).isDirectory()) continue;
      const meta = safeReadJson(path.join(cdir, 'meta.json'));
      if (!isPlainObject(meta)) continue;
      const bundleJs = safeReadText(path.join(cdir, 'bundle.js'));
      bundle.canvases.push({
        ...meta,
        sourceTsx: safeReadText(path.join(cdir, 'source.canvas.tsx')) || safeReadText(path.join(cdir, 'source.tsx')),
        html: safeReadText(path.join(cdir, 'index.html')) || safeReadText(path.join(cdir, 'bundle.html')),
        ...(bundleJs ? { bundleJs } : {}),
      });
    }
  }

  // 12. proactive-settings.json
  const rootProactive = safeReadJson(path.join(dataDir, 'proactive-settings.json'));
  if (isPlainObject(rootProactive)) bundle.proactive.default = rootProactive;
  const dataTenantsDir = path.join(dataDir, 'tenants');
  if (fs.existsSync(dataTenantsDir) && fs.statSync(dataTenantsDir).isDirectory()) {
    for (const tname of fs.readdirSync(dataTenantsDir)) {
      const tp = safeReadJson(path.join(dataTenantsDir, tname, 'proactive-settings.json'));
      if (isPlainObject(tp)) bundle.proactive[tname] = tp;
    }
  }

  // 13. Settings files
  const settings: Record<string, unknown> = {};
  const profileObj = safeReadJson(path.join(dataDir, 'profile.json'));
  if (profileObj) settings.profile = profileObj;
  const harnessObj =
    safeReadJson(path.join(dataDir, 'harness-settings.json')) ??
    safeReadJson(path.join(dataDir, 'harness.json'));
  if (harnessObj) settings.harness = harnessObj;
  const notifObj = safeReadJson(path.join(dataDir, 'notification-settings.json'));
  if (notifObj) settings.notificationSettings = notifObj;
  const compObj = safeReadJson(path.join(dataDir, 'auto-compaction.json'));
  if (compObj) settings.autoCompaction = compObj;
  const suggObj = safeReadJson(path.join(dataDir, 'suggestions-settings.json'));
  if (suggObj) settings.suggestions = suggObj;
  const promptCat = safeReadJson(path.join(dataDir, 'prompt-catalog.json'));
  if (promptCat) settings.prompts = isPlainObject(promptCat) && promptCat.entries ? promptCat.entries : promptCat;
  if (hostDataSettings) settings.hostDataSettings = hostDataSettings;
  const agentSectionsObj = safeReadJson(path.join(dataDir, 'agent-sections.json'));
  if (agentSectionsObj) settings.agentSections = agentSectionsObj;
  if (isPlainObject(tenantsObj) && isPlainObject(tenantsObj.userSettings)) {
    settings.tenantUserSettings = tenantsObj.userSettings;
  }
  bundle.settings = settings;

  // 13b. suggestions-habits.json
  const habitsObj = safeReadJson(path.join(dataDir, 'suggestions-habits.json'));
  if (isPlainObject(habitsObj)) {
    bundle.suggestionHabits = habitsObj;
  }

  // 14. Optional usage/*.jsonl
  if (includeUsage) {
    const usageDir = path.join(dataDir, 'usage');
    if (fs.existsSync(usageDir) && fs.statSync(usageDir).isDirectory()) {
      for (const f of fs.readdirSync(usageDir).filter((n) => n.endsWith('.jsonl')).sort()) {
        const text = safeReadText(path.join(usageDir, f));
        for (const line of text.split(/\r?\n/)) {
          if (!line.trim()) continue;
          try {
            const parsed = JSON.parse(line) as unknown;
            if (isPlainObject(parsed)) bundle.usage.push(parsed);
          } catch {
            // ignore
          }
        }
      }
      if (bundle.usage.length > 300_000) bundle.usage.splice(0, bundle.usage.length - 300_000);
    }
  }

  return bundle;
}

export function parseLegacyBundleJson(
  rawObj: Record<string, unknown>,
  sourceKind?: LegacyMigrationSourceKind,
): LegacyHostMigrationBundle {
  // Format A: rokbot-legacy-host-bundle/v1
  if (rawObj.schema === LEGACY_EXPORT_SCHEMA) {
    const bundle = emptyBundle(sourceKind ?? 'bundle-json');
    bundle.exportedAt = typeof rawObj.exportedAt === 'string' ? rawObj.exportedAt : bundle.exportedAt;
    bundle.includesCredentials = Boolean(rawObj.includesCredentials);
    bundle.modelRouting = normalizeModelRoutingObject(rawObj.modelRouting);
    if (isPlainObject(rawObj.externalServices)) {
      for (const [k, v] of Object.entries(rawObj.externalServices)) {
        if (isPlainObject(v)) bundle.externalServices[k] = v;
      }
    }
    bundle.users = Array.isArray(rawObj.users) ? (rawObj.users.filter(isPlainObject) as unknown as LegacyUserEntry[]) : [];
    if (isPlainObject(rawObj.userMemories)) {
      for (const [k, v] of Object.entries(rawObj.userMemories)) {
        if (typeof v === 'string' && v.trim()) bundle.userMemories[k] = v;
      }
    }
    bundle.agents = Array.isArray(rawObj.agents) ? (rawObj.agents.filter(isPlainObject) as unknown as LegacyAgentEntry[]) : [];
    bundle.skills = Array.isArray(rawObj.skills) ? rawObj.skills.filter(isPlainObject) : [];
    bundle.connectors = Array.isArray(rawObj.connectors) ? rawObj.connectors.filter(isPlainObject) : [];
    bundle.oauthApps = Array.isArray(rawObj.oauthApps) ? rawObj.oauthApps.filter(isPlainObject) : [];
    if (isPlainObject(rawObj.autoApprove)) {
      bundle.autoApprove = {
        mode: typeof rawObj.autoApprove.mode === 'string' ? rawObj.autoApprove.mode : 'off',
        rules: Array.isArray(rawObj.autoApprove.rules) ? rawObj.autoApprove.rules.filter(isPlainObject) : [],
      };
    }
    bundle.webhooks = Array.isArray(rawObj.webhooks) ? rawObj.webhooks.filter(isPlainObject) : [];
    if (isPlainObject(rawObj.automationWebhookCredentials)) {
      bundle.automationWebhookCredentials = rawObj.automationWebhookCredentials;
    }
    bundle.canvases = Array.isArray(rawObj.canvases) ? rawObj.canvases.filter(isPlainObject) : [];
    if (isPlainObject(rawObj.proactive)) {
      for (const [k, v] of Object.entries(rawObj.proactive)) {
        if (isPlainObject(v)) bundle.proactive[k] = v;
      }
    }
    bundle.settings = isPlainObject(rawObj.settings) ? rawObj.settings : {};
    bundle.usage = Array.isArray(rawObj.usage) ? rawObj.usage.filter(isPlainObject) : [];
    bundle.warnings = Array.isArray(rawObj.warnings) ? rawObj.warnings.map(String) : [];
    return bundle;
  }

  // Format B: rokbot-host-config-backup (redacted snapshot from old config-backup.mjs)
  if (rawObj.kind === LEGACY_CONFIG_BACKUP_KIND && isPlainObject(rawObj.sections)) {
    const secs = rawObj.sections;
    const bundle = emptyBundle('config-backup-json');
    bundle.exportedAt = typeof rawObj.exportedAt === 'string' ? rawObj.exportedAt : bundle.exportedAt;
    bundle.includesCredentials = false;
    bundle.settings = {
      ...(isPlainObject(secs.profile) ? { profile: secs.profile } : {}),
      ...(isPlainObject(secs.harness) ? { harness: secs.harness } : {}),
      ...(isPlainObject(secs.notificationSettings) ? { notificationSettings: secs.notificationSettings } : {}),
      ...(isPlainObject(secs.autoCompaction) ? { autoCompaction: secs.autoCompaction } : {}),
      ...(isPlainObject(secs.suggestions) ? { suggestions: secs.suggestions } : {}),
      ...(isPlainObject(secs.prompts) ? { prompts: secs.prompts } : {}),
    };
    if (Array.isArray(secs.skills)) {
      for (const s of secs.skills) {
        if (!isPlainObject(s)) continue;
        let content = '';
        if (Array.isArray(s.files)) {
          const md = s.files.find((f) => isPlainObject(f) && String(f.path ?? '').toLowerCase().endsWith('.md')) as
            | Record<string, unknown>
            | undefined;
          if (md && typeof md.content === 'string') {
            content = md.encoding === 'base64' ? Buffer.from(md.content, 'base64').toString('utf8') : md.content;
          }
        } else if (typeof s.content === 'string') {
          content = s.content;
        }
        bundle.skills.push({
          id: String(s.id ?? uuid().slice(0, 10)),
          name: String(s.name ?? s.id ?? 'Skill'),
          description: String(s.description ?? ''),
          content,
          enabled: s.enabled !== false,
          source: 'host',
        });
      }
    }
    if (Array.isArray(secs.connectors)) {
      bundle.connectors = secs.connectors.filter(isPlainObject);
    }
    if (Array.isArray(secs.webhooks)) {
      bundle.webhooks = secs.webhooks.filter(isPlainObject);
    }
    bundle.warnings.push('此文件为旧版脱敏配置备份（rokbot-host-config-backup），不包含模型 API Key 与聊天记录。');
    return bundle;
  }

  throw badRequest('无法识别的旧版 Host 迁移 JSON 格式');
}

export async function parseLegacyArchiveFile(
  archivePath: string,
  filename: string,
  opts: { includeTranscripts?: boolean; includeAttachments?: boolean; includeUsage?: boolean } = {},
): Promise<{ bundle: LegacyHostMigrationBundle; tempDirs: string[] }> {
  const tempDirs: string[] = [];
  const lower = filename.toLowerCase();

  // Detect by magic bytes too in case filename lacks extension
  const head = Buffer.alloc(4);
  const fd = fs.openSync(archivePath, 'r');
  try {
    fs.readSync(fd, head, 0, 4, 0);
  } finally {
    fs.closeSync(fd);
  }
  const isGzip = head[0] === 0x1f && head[1] === 0x8b;
  const isZip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;

  if (lower.endsWith('.json') && !isGzip && !isZip) {
    const raw = JSON.parse(fs.readFileSync(archivePath, 'utf8')) as unknown;
    if (!isPlainObject(raw)) throw badRequest('迁移 JSON 必须是对象');
    return { bundle: parseLegacyBundleJson(raw), tempDirs };
  }

  if (isGzip || lower.endsWith('.tar.gz') || lower.endsWith('.tgz') || lower.endsWith('.tar')) {
    const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-tgz-extract-'));
    tempDirs.push(extractDir);
    await extractTarFileToDir(archivePath, extractDir);
    const bundle = await parseLegacyDataDirectory(extractDir, {
      ...opts,
      sourceKind: 'archive-tgz',
      tempDirsToCleanup: tempDirs,
    });
    return { bundle, tempDirs };
  }

  if (isZip || lower.endsWith('.zip')) {
    const buf = fs.readFileSync(archivePath);
    const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-zip-extract-'));
    tempDirs.push(extractDir);
    const entries = parseZipBuffer(buf, { maxTotalUncompressedBytes: 512 * 1024 * 1024 });
    for (const entry of entries) {
      const cleaned = entry.name.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
      if (!cleaned || cleaned.split('/').includes('..')) continue;
      const target = path.resolve(extractDir, cleaned);
      if (!target.startsWith(extractDir + path.sep)) continue;
      if (entry.name.endsWith('/')) {
        fs.mkdirSync(target, { recursive: true });
      } else {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, entry.readBuffer());
      }
    }
    const bundle = await parseLegacyDataDirectory(extractDir, {
      ...opts,
      sourceKind: 'archive-zip',
      tempDirsToCleanup: tempDirs,
    });
    return { bundle, tempDirs };
  }

  // Fallback: try parsing as JSON
  try {
    const raw = JSON.parse(fs.readFileSync(archivePath, 'utf8')) as unknown;
    if (isPlainObject(raw)) {
      return { bundle: parseLegacyBundleJson(raw), tempDirs };
    }
  } catch {
    // ignore
  }
  throw badRequest('不支持的迁移文件格式，请上传 .tar.gz、.tgz、.tar、.zip 或 .json 文件');
}

export function validateRemoteHostUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw badRequest('旧版 Host 地址格式无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw badRequest('旧版 Host 地址仅支持 http:// 或 https://');
  }
  if (parsed.username || parsed.password) {
    throw badRequest('旧版 Host 地址不能包含内嵌账号密码');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === '100.100.100.200' || host === 'metadata.google.internal') {
    throw badRequest('禁止访问云元数据地址');
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

export function extractSetCookieHeader(res: Response): string {
  const hdrs = res.headers as unknown as { getSetCookie?: () => string[] };
  const list = typeof hdrs.getSetCookie === 'function' ? hdrs.getSetCookie() : [];
  if (list.length > 0) {
    return list.map((c) => c.split(';')[0]!.trim()).filter(Boolean).join('; ');
  }
  const single = res.headers.get('set-cookie');
  if (!single) return '';
  return single.split(';')[0]!.trim();
}

export async function pullFromLegacyHost(opts: {
  baseUrl: string;
  username?: string;
  password: string;
  includeCredentials?: boolean;
  includeTranscripts?: boolean;
  includeAttachments?: boolean;
  includeUsage?: boolean;
  fetchImpl?: FetchLike;
}): Promise<{ bundle: LegacyHostMigrationBundle; tempDirs: string[] }> {
  const baseUrl = validateRemoteHostUrl(opts.baseUrl);
  const fetchFn = opts.fetchImpl ?? (globalThis.fetch as FetchLike);
  const includeCredentials = opts.includeCredentials !== false;
  const includeTranscripts = opts.includeTranscripts !== false;
  const includeAttachments = opts.includeAttachments !== false;
  const includeUsage = Boolean(opts.includeUsage);
  const tempDirs: string[] = [];

  if (!opts.password) {
    throw badRequest('请提供旧版 Host 管理员密码');
  }

  let cookieHeader = '';
  let pairedDeviceId: string | null = null;

  const adminHeaders = (extra: Record<string, string> = {}): Record<string, string> => ({
    Origin: new URL(baseUrl).origin,
    'x-rokbot-csrf': '1',
    ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    ...extra,
  });

  // 1. Login to legacy Host admin API
  const loginRes = await fetchFn(`${baseUrl}/admin/api/login`, {
    method: 'POST',
    headers: adminHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      ...(opts.username?.trim() ? { username: opts.username.trim() } : {}),
      password: opts.password,
    }),
  });
  if (!loginRes.ok) {
    const errText = await loginRes.text().catch(() => '');
    throw new HttpError(
      loginRes.status === 401 ? 401 : 502,
      `登录旧版 Host 失败 (${loginRes.status}): ${errText.slice(0, 200)}`,
    );
  }
  cookieHeader = extractSetCookieHeader(loginRes);

  try {
    // 2. Prefer full authenticated export endpoint (includes API keys & secrets)
    const expRes = await fetchFn(`${baseUrl}/admin/api/migrate/host-export`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        password: opts.password,
        includeCredentials,
        includeTranscripts,
        includeAttachments,
        includeUsage,
      }),
    });

    if (expRes.ok) {
      const expJson = (await expRes.json()) as Record<string, unknown>;
      const bundle = parseLegacyBundleJson(expJson, 'remote-full');

      // Download large non-inline attachments into staging temp dir
      if (includeAttachments) {
        const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-remote-att-'));
        let downloadedAny = false;
        for (const ag of bundle.agents) {
          for (const att of ag.attachments ?? []) {
            if (!att.downloadable || att.inlineBase64) continue;
            try {
              const attRes = await fetchFn(
                `${baseUrl}/admin/api/migrate/host-export/attachment?agentId=${encodeURIComponent(ag.id)}&name=${encodeURIComponent(att.name)}`,
                { method: 'GET', headers: adminHeaders() },
              );
              if (attRes.ok) {
                const buf = Buffer.from(await attRes.arrayBuffer());
                const safeAgentDir = path.join(dlDir, ag.id.replace(/[^A-Za-z0-9._-]/g, '_'));
                fs.mkdirSync(safeAgentDir, { recursive: true });
                const outFile = path.join(safeAgentDir, path.basename(att.name));
                fs.writeFileSync(outFile, buf);
                att.localPath = outFile;
                downloadedAny = true;
              } else {
                bundle.warnings.push(`附件 ${ag.id}/${att.name} 下载失败 (HTTP ${attRes.status})`);
              }
            } catch (err) {
              bundle.warnings.push(`附件 ${ag.id}/${att.name} 下载失败: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
        }
        if (downloadedAny) tempDirs.push(dlDir);
        else fs.rmSync(dlDir, { recursive: true, force: true });
      }

      return { bundle, tempDirs };
    }

    if (expRes.status !== 404) {
      const errText = await expRes.text().catch(() => '');
      throw new HttpError(
        expRes.status === 401 ? 401 : 502,
        `旧版 Host 导出失败 (${expRes.status}): ${errText.slice(0, 200)}`,
      );
    }

    // 3. Compatibility fallback for older un-upgraded Hosts (404 on /host-export)
    const bundle = emptyBundle('remote-compat');
    bundle.includesCredentials = false;
    bundle.warnings.push(
      '目标旧版 Host 尚未升级完整导出接口 (/admin/api/migrate/host-export)，已自动使用兼容模式拉取。由于旧版接口会脱敏 API Key，请在下方补填缺失的 API Key 后再执行导入。',
    );

    const fetchJsonOpt = async (urlPath: string, init: RequestInit = {}): Promise<Record<string, unknown> | null> => {
      try {
        const r = await fetchFn(`${baseUrl}${urlPath}`, {
          ...init,
          headers: adminHeaders((init.headers as Record<string, string>) ?? {}),
        });
        if (!r.ok) return null;
        const j = (await r.json()) as unknown;
        return isPlainObject(j) ? j : null;
      } catch {
        return null;
      }
    };

    const modelRes = await fetchJsonOpt('/admin/api/model');
    if (modelRes) {
      bundle.modelRouting = normalizeModelRoutingObject(modelRes.routing ?? modelRes.config ?? modelRes);
    }

    const backupRes = await fetchJsonOpt('/admin/api/backup/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (backupRes && isPlainObject(backupRes.sections)) {
      const parsedBackup = parseLegacyBundleJson(backupRes, 'remote-compat');
      bundle.settings = parsedBackup.settings;
      bundle.skills = parsedBackup.skills;
      bundle.connectors = parsedBackup.connectors;
      bundle.webhooks = parsedBackup.webhooks;
    }

    const aaRes = await fetchJsonOpt('/admin/api/auto-approve');
    if (aaRes) {
      bundle.autoApprove = {
        mode: typeof aaRes.mode === 'string' ? aaRes.mode : 'off',
        rules: Array.isArray(aaRes.rules) ? aaRes.rules.filter(isPlainObject) : [],
      };
    }

    const usersRes = await fetchJsonOpt('/admin/api/users');
    if (usersRes && Array.isArray(usersRes.users)) {
      for (const u of usersRes.users) {
        if (!isPlainObject(u)) continue;
        bundle.users.push({
          id: String(u.id ?? 'default'),
          username: String(u.username ?? 'admin'),
          displayName: String(u.displayName ?? u.username ?? 'User'),
          role: u.role === 'admin' ? 'admin' : 'member',
          disabled: Boolean(u.disabled),
          isPrimary: Boolean(u.isPrimary),
        });
      }
    }

    const voiceRes = await fetchJsonOpt('/admin/api/voice');
    if (voiceRes) bundle.externalServices.voice = voiceRes;
    const speechRes = await fetchJsonOpt('/admin/api/speech');
    if (speechRes) bundle.externalServices.speech = speechRes;
    const proactiveRes = await fetchJsonOpt('/admin/api/proactive');
    if (proactiveRes) bundle.proactive.default = proactiveRes;

    // Create temporary paired device to fetch agents, avatars, transcripts, memories, automations
    const pairKeyRes = await fetchJsonOpt('/admin/api/pairing-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const pairingCode =
      typeof pairKeyRes?.code === 'string'
        ? pairKeyRes.code
        : typeof pairKeyRes?.key === 'string'
          ? pairKeyRes.key
          : typeof pairKeyRes?.pairingKey === 'string'
            ? pairKeyRes.pairingKey
            : '';

    if (pairingCode) {
      const pairRes = await fetchFn(`${baseUrl}/connect/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: pairingCode,
          pairingKey: pairingCode,
          deviceName: 'RokBot Migration Puller',
          platform: 'web',
          clientDeviceId: `mig-${uuid().slice(0, 12)}`,
        }),
      });
      if (pairRes.ok) {
        const pairData = (await pairRes.json()) as Record<string, unknown>;
        const deviceToken = String(pairData.token ?? pairData.accessToken ?? '');
        pairedDeviceId =
          typeof pairData.deviceId === 'string'
            ? pairData.deviceId
            : isPlainObject(pairData.device) && typeof pairData.device.id === 'string'
              ? pairData.device.id
              : null;

        if (deviceToken) {
          const devHeaders = { Authorization: `Bearer ${deviceToken}`, 'Content-Type': 'application/json' };
          const rpcCall = async (rpcName: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown> | null> => {
            try {
              const r = await fetchFn(`${baseUrl}/api/${rpcName}`, {
                method: 'POST',
                headers: devHeaders,
                body: JSON.stringify(body),
              });
              if (!r.ok) return null;
              const j = (await r.json()) as unknown;
              return isPlainObject(j) ? j : null;
            } catch {
              return null;
            }
          };

          const listAgentsRes = await rpcCall('listAgents', {});
          const rawAgents = Array.isArray(listAgentsRes?.agents) ? listAgentsRes.agents : [];
          for (const ra of rawAgents) {
            if (!isPlainObject(ra) || typeof ra.id !== 'string') continue;
            const agentId = ra.id;
            const entry: LegacyAgentEntry = {
              id: agentId,
              ownerUserId: 'default',
              profile: {
                name: ra.name ?? ra.title ?? agentId,
                title: ra.title ?? '',
                description: ra.description ?? '',
                avatarShape: ra.avatarShape ?? 'circle',
                avatarColor: ra.avatarColor ?? 'blue',
              },
              transcriptEntries: [],
              automations: [],
              attachments: [],
            };

            if (includeAttachments) {
              try {
                const avRes = await fetchFn(`${baseUrl}/avatars/${encodeURIComponent(agentId)}`, {
                  headers: { Authorization: `Bearer ${deviceToken}` },
                });
                if (avRes.ok) {
                  const buf = Buffer.from(await avRes.arrayBuffer());
                  if (buf.length > 0 && buf.length <= 5 * 1024 * 1024) {
                    entry.avatarImage = {
                      mimeType: avRes.headers.get('content-type') || 'image/png',
                      base64: buf.toString('base64'),
                    };
                  }
                }
              } catch {
                // ignore
              }
            }

            if (includeTranscripts) {
              const trRes =
                (await rpcCall('getTranscript', { agentId, limit: 500 })) ??
                (await rpcCall('getTranscriptWindow', { agentId, limit: 500 }));
              const items = Array.isArray(trRes?.entries)
                ? trRes.entries
                : Array.isArray(trRes?.messages)
                  ? trRes.messages
                  : [];
              entry.transcriptEntries = items.filter(isPlainObject).map((m, idx) => ({ seq: idx + 1, id: String(m.id ?? uuid()), entry: m }));
            }

            const memRes = await rpcCall('getAgentMemory', { agentId });
            if (typeof memRes?.content === 'string') entry.memory = memRes.content;

            const autoRes = await rpcCall('getAgentAutomations', { agentId });
            if (Array.isArray(autoRes?.automations)) {
              entry.automations = autoRes.automations.filter(isPlainObject);
            }

            bundle.agents.push(entry);
          }

          const uMemRes = await rpcCall('getUserMemory', {});
          if (typeof uMemRes?.content === 'string' && uMemRes.content.trim()) {
            bundle.userMemories.default = uMemRes.content;
          }
        }
      }
    }

    return { bundle, tempDirs };
  } finally {
    if (pairedDeviceId) {
      await fetchFn(`${baseUrl}/admin/api/devices/${encodeURIComponent(pairedDeviceId)}/revoke`, {
        method: 'POST',
        headers: adminHeaders({ 'Content-Type': 'application/json' }),
        body: '{}',
      }).catch(() => {});
    }
    await fetchFn(`${baseUrl}/admin/api/logout`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: '{}',
    }).catch(() => {});
  }
}

export function buildLegacyMigrationPreview(previewId: string, bundle: LegacyHostMigrationBundle): LegacyMigrationPreview {
  const providers = (bundle.modelRouting?.providers ?? []).map((p) => {
    const hasKey = Boolean(p.apiKey && p.apiKey.length > 0);
    return {
      id: p.id,
      name: p.name,
      apiFormat: p.apiFormat,
      baseUrl: p.baseUrl,
      hasApiKey: hasKey,
      ...(p.authType ? { authType: p.authType } : {}),
    };
  });
  const missingApiKeyProviders = providers
    .filter((p) => !p.hasApiKey && p.baseUrl !== 'demo://local' && p.authType !== 'oauth')
    .map(({ id, name, apiFormat, baseUrl }) => ({ id, name, apiFormat, baseUrl }));

  let transcripts = 0;
  let attachments = 0;
  let automations = 0;
  let memories = Object.keys(bundle.userMemories).length;

  const bots = bundle.agents.map((a) => {
    const msgCnt = a.transcriptEntries?.length ?? 0;
    const attCnt = a.attachments?.length ?? 0;
    const autoCnt = a.automations?.length ?? 0;
    transcripts += msgCnt;
    attachments += attCnt;
    automations += autoCnt;
    if (a.memory?.trim()) memories += 1;
    const prof = a.profile ?? {};
    const meta = a.metadata ?? {};
    return {
      id: a.id,
      name: String(prof.name ?? meta.name ?? a.id),
      title: String(prof.title ?? meta.title ?? ''),
      messagesCount: msgCnt,
      attachmentsCount: attCnt,
      automationsCount: autoCnt,
      hasMemory: Boolean(a.memory?.trim()),
      hasAvatar: Boolean(a.avatarImage?.base64),
    };
  });

  return {
    previewId,
    sourceKind: bundle.sourceKind,
    exportedAt: bundle.exportedAt,
    includesCredentials: bundle.includesCredentials,
    counts: {
      providers: providers.length,
      profiles: bundle.modelRouting?.profiles.length ?? 0,
      users: bundle.users.length,
      agents: bundle.agents.length,
      transcripts,
      memories,
      attachments,
      skills: bundle.skills.length,
      automations,
      connectors: bundle.connectors.length,
      autoApproveRules: bundle.autoApprove.rules.length,
      webhooks: bundle.webhooks.length,
      canvases: bundle.canvases.length,
      proactive: Object.keys(bundle.proactive).length,
      externalServices: Object.keys(bundle.externalServices).length,
      usage: bundle.usage.length,
      hasSettings: Object.keys(bundle.settings).length > 0,
    },
    providers,
    missingApiKeyProviders,
    bots,
    warnings: [...bundle.warnings],
  };
}
