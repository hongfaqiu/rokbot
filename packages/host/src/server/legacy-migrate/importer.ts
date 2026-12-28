import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isValidCron } from '../../kernel/scheduler.js';
import { sha256Hex, uuid } from '../../util/ids.js';
import { normalizeTaskStatus } from '../../storage/db.js';
import type { AdminDeps } from '../admin-routes.js';
import { mimeForFilename, validateFilename } from '../attachments.js';
import { clearExternalServiceConfigCache } from '../external-services.js';
import { type LegacyConflictStrategy, type LegacyTranscriptEntry, type LegacyHostMigrationBundle, type LegacyMigrationImportOptions, type LegacyMigrationImportResult, VALID_ID_RE, isPlainObject, normalizeApiFormat, normalizeLegacySuggestionsSettings, rewriteDockerInternalUrls } from './types-and-parsers.js';

export function parseAvatarStyle(
  v: unknown,
): 'orb' | 'chassis' | 'antenna' | 'visor' | 'pixel' | 'official' | undefined {
  if (v === 'orb' || v === 'chassis' || v === 'antenna' || v === 'visor' || v === 'pixel' || v === 'official') {
    return v;
  }
  return undefined;
}

export function writePrivateJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
}

export function normalizeLegacyTranscriptEntry(raw: LegacyTranscriptEntry, fallbackTs: number): Record<string, unknown> | null {
  const inner = isPlainObject(raw.entry) ? raw.entry : raw;
  const id = String(raw.id ?? inner.id ?? uuid());
  const kind = typeof inner.kind === 'string' && inner.kind ? inner.kind : 'message';
  const timestampMs =
    typeof inner.timestampMs === 'number' && Number.isFinite(inner.timestampMs)
      ? inner.timestampMs
      : typeof inner.createdAtMs === 'number'
        ? inner.createdAtMs
        : fallbackTs;

  if (kind === 'send-message') {
    const msgObj = isPlainObject(inner.message) ? inner.message : {};
    const msgType = typeof msgObj.type === 'string' ? msgObj.type.trim().toLowerCase() : '';
    if (!msgType || msgType === 'text') {
      const content = typeof msgObj.content === 'string' ? msgObj.content : String(inner.content ?? '');
      return {
        ...inner,
        id,
        kind: 'message',
        role: 'assistant',
        content,
        timestampMs,
      };
    }
    return {
      ...inner,
      id,
      kind: 'send-message',
      timestampMs,
    };
  }
  return {
    ...inner,
    id,
    kind,
    timestampMs,
  };
}

export function rewriteLegacyAttachmentPaths(
  entry: Record<string, unknown>,
  pathMap: Map<string, string>,
  assetPathMap: Map<string, string> = new Map(),
): Record<string, unknown> {
  if (pathMap.size === 0 && assetPathMap.size === 0) return entry;
  let serialized = JSON.stringify(entry);
  for (const [legacyFileName, newAbsPath] of pathMap.entries()) {
    const escaped = legacyFileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:/data/runtime/host-data)?/agents/[^/"'\\\\]+/attachments/${escaped}`, 'g');
    serialized = serialized.replace(re, newAbsPath.replace(/\\/g, '\\\\'));
  }
  for (const [legacyFileName, newAbsPath] of assetPathMap.entries()) {
    const escaped = legacyFileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:/data/runtime/host-data)?/agents/[^/"'\\\\]+/assets/${escaped}`, 'g');
    serialized = serialized.replace(re, newAbsPath.replace(/\\/g, '\\\\'));
  }
  try {
    return JSON.parse(serialized) as Record<string, unknown>;
  } catch {
    return entry;
  }
}

export function importLegacyHostBundle(
  deps: AdminDeps,
  actorUserId: string,
  bundle: LegacyHostMigrationBundle,
  opts: LegacyMigrationImportOptions = {},
): LegacyMigrationImportResult {
  const conflictStrategy: LegacyConflictStrategy =
    opts.conflictStrategy === 'overwrite' || opts.conflictStrategy === 'skip' ? opts.conflictStrategy : 'merge';
  const pauseImportedAutomations = opts.pauseImportedAutomations !== false;
  const selected =
    Array.isArray(opts.selectedSections) && opts.selectedSections.length > 0
      ? new Set(opts.selectedSections)
      : null;
  const wants = (section: string) => !selected || selected.has(section);
  const selectedBots =
    Array.isArray(opts.selectedBotIds) && opts.selectedBotIds.length > 0 ? new Set(opts.selectedBotIds) : null;
  const overrides = opts.apiKeyOverrides ?? {};

  const now = Date.now();
  const warnings = [...bundle.warnings];
  const restored = {
    modelRouting: 0,
    modelProvidersWithKeys: 0,
    externalServices: 0,
    users: 0,
    agents: 0,
    transcripts: 0,
    memories: 0,
    attachments: 0,
    assets: 0,
    avatars: 0,
    skills: 0,
    automations: 0,
    tasks: 0,
    voiceCalls: 0,
    devices: 0,
    suggestionHabits: 0,
    connectors: 0,
    autoApproveRules: 0,
    webhooks: 0,
    canvases: 0,
    proactive: 0,
    settings: 0,
    usage: 0,
  };
  const skipped: Record<string, number> = {};
  const bumpSkip = (k: string) => {
    skipped[k] = (skipped[k] ?? 0) + 1;
  };
  const missingApiKeyProviders: Array<{ id: string; name: string; baseUrl: string }> = [];

  // 1. Model routing (with apiKeyOverrides + merge preservation)
  if (wants('modelRouting') && bundle.modelRouting) {
    try {
      const existingCfg = deps.db.getModelConfigRow().config;
      const existingProvById = new Map(existingCfg.providers.map((p) => [p.id, p]));
      const existingProvByUrl = new Map(existingCfg.providers.map((p) => [p.baseUrl.replace(/\/+$/, ''), p]));

      const providers = bundle.modelRouting.providers.map((p) => {
        const overrideKey = overrides[p.id] ?? overrides[p.name] ?? overrides[p.baseUrl] ?? '';
        const baseUrl = opts.rewriteDockerInternalHost ? rewriteDockerInternalUrls(p.baseUrl) : p.baseUrl;
        const prev = existingProvById.get(p.id) ?? existingProvByUrl.get(baseUrl.replace(/\/+$/, '')) ?? existingProvByUrl.get(p.baseUrl.replace(/\/+$/, ''));
        const apiKey = overrideKey.trim() || p.apiKey || (conflictStrategy === 'merge' ? prev?.apiKey : undefined);
        if (apiKey) restored.modelProvidersWithKeys += 1;
        else if (baseUrl !== 'demo://local' && p.authType !== 'oauth') {
          missingApiKeyProviders.push({ id: p.id, name: p.name, baseUrl });
        }
        return {
          ...p,
          baseUrl,
          apiFormat: normalizeApiFormat(p.apiFormat),
          ...(apiKey ? { apiKey } : {}),
        };
      });

      const validProviderIds = new Set(providers.map((p) => p.id));
      const profiles = bundle.modelRouting.profiles.filter(
        (pr) => typeof pr.providerId === 'string' && validProviderIds.has(pr.providerId),
      );

      if (providers.length > 0 && profiles.length > 0) {
        const validProfileIds = new Set(profiles.map((pr) => String(pr.id)));
        const fallbackDefaultProfile = String(profiles[0]!.id);
        const defaultRoute =
          bundle.modelRouting.defaultRoute &&
          typeof bundle.modelRouting.defaultRoute.profileId === 'string' &&
          validProfileIds.has(bundle.modelRouting.defaultRoute.profileId)
            ? bundle.modelRouting.defaultRoute
            : { profileId: fallbackDefaultProfile, effort: 'default', fallbacks: [] };

        deps.router.updateConfig(
          {
            version: 1,
            providers,
            profiles,
            defaultRoute,
            botRoutes: bundle.modelRouting.botRoutes ?? {},
            ...(bundle.modelRouting.scenarioRoutes ? { scenarioRoutes: bundle.modelRouting.scenarioRoutes } : {}),
            ...(bundle.modelRouting.adaptiveRouting !== undefined
              ? { adaptiveRouting: bundle.modelRouting.adaptiveRouting }
              : {}),
          },
          true,
        );
        restored.modelRouting = 1;
      }
    } catch (err) {
      warnings.push(`导入模型路由失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2. External services (voice.json, speech.json, media.json, web-services.json)
  if (wants('externalServices') && Object.keys(bundle.externalServices).length > 0) {
    const fileMap: Record<string, string> = {
      voice: 'voice.json',
      speech: 'speech.json',
      media: 'media.json',
      webServices: 'web-services.json',
    };
    for (const [key, fname] of Object.entries(fileMap)) {
      const val = bundle.externalServices[key];
      if (!val || !isPlainObject(val)) continue;
      const target = path.join(deps.db.dataDir, fname);
      if (conflictStrategy === 'skip' && fs.existsSync(target)) {
        bumpSkip('externalServices');
        continue;
      }
      const nextVal = opts.rewriteDockerInternalHost ? rewriteDockerInternalUrls(val) : val;
      writePrivateJson(target, nextVal);
      restored.externalServices += 1;
    }
    clearExternalServiceConfigCache();
  }

  // 3. Users (map old primary admin -> current actorUserId so operator never locks out)
  const userIdMap = new Map<string, string>();
  userIdMap.set('default', actorUserId);
  if (wants('users')) {
    for (const u of bundle.users) {
      if (u.isPrimary || u.id === 'default') {
        userIdMap.set(u.id, actorUserId);
        if (opts.preservePrimaryPassword && u.passwordScrypt?.salt && u.passwordScrypt?.hash) {
          const nextHash = `scrypt$n=32768$${u.passwordScrypt.salt}$${u.passwordScrypt.hash}`;
          deps.db.db
            .prepare('UPDATE users SET password_hash = ?, updated_at_ms = ? WHERE id = ?')
            .run(nextHash, now, actorUserId);
        }
        continue;
      }
      const existingById = deps.db.getUserById(u.id);
      const existingByName = deps.db.getUserByUsername(u.username);
      if (existingById || existingByName) {
        const target = existingById ?? existingByName!;
        userIdMap.set(u.id, target.id);
        bumpSkip('users');
        continue;
      }
      const passwordHash =
        u.passwordScrypt?.salt && u.passwordScrypt?.hash
          ? `scrypt$n=32768$${u.passwordScrypt.salt}$${u.passwordScrypt.hash}`
          : u.passwordHash
            ? u.passwordHash
            : `scrypt$n=32768$${randomBytes(16).toString('hex')}$${randomBytes(64).toString('hex')}`;
      const newUid = VALID_ID_RE.test(u.id) ? u.id : `usr-${uuid().slice(0, 10)}`;
      deps.db.insertUser({
        id: newUid,
        username: u.username,
        displayName: u.displayName || u.username,
        role: u.role === 'admin' ? 'admin' : 'member',
        passwordHash,
        avatarDataUrl: null,
        createdAtMs: u.createdAt ? Date.parse(u.createdAt) || now : now,
        updatedAtMs: now,
      });
      userIdMap.set(u.id, newUid);
      restored.users += 1;
    }
  }

  // 3b. User profiles (display_name + avatar_data_url)
  if (wants('users') && bundle.userProfiles && isPlainObject(bundle.userProfiles)) {
    for (const [oldUid, prof] of Object.entries(bundle.userProfiles)) {
      if (!isPlainObject(prof)) continue;
      const targetUid = userIdMap.get(oldUid) ?? (oldUid === 'default' ? actorUserId : null);
      if (!targetUid) continue;
      const curUser = deps.db.getUserById(targetUid);
      if (!curUser) continue;
      const displayName =
        typeof prof.displayName === 'string' && prof.displayName.trim()
          ? prof.displayName.trim().slice(0, 80)
          : curUser.displayName;
      const avatarDataUrl =
        typeof prof.avatarDataUrl === 'string' && prof.avatarDataUrl.startsWith('data:image/')
          ? prof.avatarDataUrl
          : curUser.avatarDataUrl;
      deps.db.db
        .prepare('UPDATE users SET display_name = ?, avatar_data_url = ?, updated_at_ms = ? WHERE id = ?')
        .run(displayName, avatarDataUrl, now, targetUid);
    }
  }

  // 3c. Active paired devices (optional)
  if (opts.includeDevices && Array.isArray(bundle.devices) && bundle.devices.length > 0) {
    const insertDeviceStmt = deps.db.db.prepare(
      `INSERT OR IGNORE INTO devices (
         id, user_id, device_name, platform, client_kind, client_device_id,
         bundle_id, app_version, token_hash, admin_trusted, push_capable,
         push_config_json, revoked_at_ms, created_at_ms, last_seen_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    );
    const txDevices = deps.db.db.transaction(() => {
      for (const d of bundle.devices ?? []) {
        if (!isPlainObject(d) || d.revokedAt) continue;
        const tokenHash = typeof d.hash === 'string' ? d.hash.trim() : '';
        if (!tokenHash) continue;
        const id = typeof d.id === 'string' && d.id.trim() ? d.id.trim() : uuid();
        const ownerId =
          typeof d.userId === 'string' && userIdMap.has(d.userId)
            ? userIdMap.get(d.userId)!
            : actorUserId;
        const ownerRow = deps.db.getUserById(ownerId);
        const rawPlat = typeof d.platform === 'string' ? d.platform.toLowerCase() : 'desktop';
        const platform = ['desktop', 'android', 'ios', 'web'].includes(rawPlat) ? rawPlat : 'desktop';
        const clientKind = typeof d.clientKind === 'string' && d.clientKind.trim() ? d.clientKind.trim() : platform;
        const clientDeviceId =
          typeof d.clientDeviceId === 'string' && d.clientDeviceId.trim() ? d.clientDeviceId.trim() : id;
        const deviceName =
          typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 80) : id;
        const createdAtMs = typeof d.createdAt === 'string' ? Date.parse(d.createdAt) || now : now;
        const lastSeenAtMs = typeof d.lastSeenAt === 'string' ? Date.parse(d.lastSeenAt) || createdAtMs : createdAtMs;
        const res = insertDeviceStmt.run(
          id,
          ownerId,
          deviceName,
          platform,
          clientKind,
          clientDeviceId,
          typeof d.bundleId === 'string' ? d.bundleId : '',
          typeof d.appVersion === 'string' ? d.appVersion : '',
          tokenHash,
          ownerRow?.role === 'admin' ? 1 : 0,
          d.pushCapable ? 1 : 0,
          JSON.stringify(isPlainObject(d.pushConfig) ? d.pushConfig : { provider: 'none' }),
          createdAtMs,
          lastSeenAtMs,
        );
        if (res.changes > 0) restored.devices += 1;
      }
    });
    txDevices();
  }

  // 4. User memories
  if (wants('memories')) {
    for (const [oldUid, content] of Object.entries(bundle.userMemories)) {
      if (!content.trim()) continue;
      const targetUid = userIdMap.get(oldUid) ?? actorUserId;
      const cur = deps.db.getUserMemory(targetUid).content;
      if (conflictStrategy === 'skip' && cur.trim()) {
        bumpSkip('memories');
        continue;
      }
      const next =
        conflictStrategy === 'overwrite' || !cur.trim()
          ? content.trim()
          : cur.includes(content.trim())
            ? cur
            : `${cur.trim()}\n\n${content.trim()}`;
      if (next !== cur) {
        deps.db.setUserMemory(targetUid, next);
        restored.memories += 1;
      }
    }
  }

  // 5. Agents (+ avatars, memories, attachments, assets, transcripts, tasks, voiceCalls, automations)
  const importedAgentIds = new Map<string, string>();
  const pendingGroupMembers: Array<{ groupId: string; memberIds: string[] }> = [];
  if (wants('agents') || wants('transcripts') || wants('attachments') || wants('memories') || wants('automations')) {
    for (const ag of bundle.agents) {
      if (selectedBots && !selectedBots.has(ag.id)) continue;
      const agentId = VALID_ID_RE.test(ag.id) ? ag.id : `mig-${uuid().slice(0, 10)}`;
      importedAgentIds.set(ag.id, agentId);
      const ownerUserId = userIdMap.get(ag.ownerUserId ?? 'default') ?? actorUserId;
      const prof = ag.profile ?? {};
      const meta = ag.metadata ?? {};
      const sett = ag.settings ?? {};
      const name = String(prof.name ?? meta.name ?? agentId).trim() || agentId;
      const title = String(prof.title ?? meta.title ?? '');
      const description = String(prof.description ?? meta.description ?? '');
      const instructions = ag.instructions ?? String(meta.instructions ?? '');
      const existing = deps.db.getAgentRecord(agentId);
      const agentCreatedAtMs =
        typeof ag.createdAtMs === 'number' && Number.isFinite(ag.createdAtMs) && ag.createdAtMs > 0
          ? Math.floor(ag.createdAtMs)
          : now;
      const agentLastActivityAtMs =
        typeof ag.lastActivityAtMs === 'number' && Number.isFinite(ag.lastActivityAtMs) && ag.lastActivityAtMs > 0
          ? Math.floor(ag.lastActivityAtMs)
          : agentCreatedAtMs;
      const voiceObj = isPlainObject(sett.voice)
        ? sett.voice
        : typeof sett.voiceId === 'string' && sett.voiceId.trim()
          ? { voiceId: sett.voiceId.trim() }
          : {};

      if (wants('agents')) {
        if (!existing) {
          deps.db.insertAgent(
            {
              id: agentId,
              ownerUserId,
              name,
              title,
              description,
              instructions,
              role: 'assistant',
              avatarPath: null,
              avatarVersion: 1,
              avatarShape: typeof prof.avatarShape === 'string' && prof.avatarShape ? prof.avatarShape : 'circle',
              avatarColor: typeof prof.avatarColor === 'string' && prof.avatarColor ? prof.avatarColor : 'blue',
              avatarStyle: parseAvatarStyle(prof.avatarStyle) ?? 'orb',
              isActive: false,
              isRunning: false,
              isComposingMessage: false,
              hasUnread: false,
              unreadCount: 0,
              lastViewedAtMs: agentLastActivityAtMs,
              lastActivityAtMs: agentLastActivityAtMs,
              awaitingUserResponse: null,
              activeProgress: null,
              notificationsEnabled: sett.notificationsEnabled !== false,
              notifyOnUpdatesEnabled: sett.notifyOnAgentUpdates !== false,
              isHiddenFromSidebar: Boolean(sett.hiddenFromSidebar ?? sett.isHiddenFromSidebar),
              origin: ag.origin || 'migration',
              isGroup: Boolean(ag.isGroup),
              voice: voiceObj,
              createdAtMs: agentCreatedAtMs,
              updatedAtMs: agentLastActivityAtMs,
            },
            [],
          );
          restored.agents += 1;
        } else if (conflictStrategy === 'overwrite' || conflictStrategy === 'merge') {
          deps.db.updateAgentFields(agentId, {
            name: conflictStrategy === 'overwrite' ? name : existing.name || name,
            title: conflictStrategy === 'overwrite' ? title : existing.title || title,
            description: conflictStrategy === 'overwrite' ? description : existing.description || description,
            instructions: conflictStrategy === 'overwrite' ? instructions : existing.instructions || instructions,
            ...(typeof prof.avatarShape === 'string' && prof.avatarShape ? { avatarShape: prof.avatarShape } : {}),
            ...(typeof prof.avatarColor === 'string' && prof.avatarColor ? { avatarColor: prof.avatarColor } : {}),
            ...(ag.isGroup ? { isGroup: true } : {}),
            ...(Object.keys(voiceObj).length > 0 ? { voice: voiceObj } : {}),
            ...(ag.lastActivityAtMs ? { lastActivityAtMs: agentLastActivityAtMs } : {}),
          });
          restored.agents += 1;
        } else {
          bumpSkip('agents');
        }
        if (ag.isGroup && Array.isArray(ag.groupMemberIds) && ag.groupMemberIds.length > 0) {
          pendingGroupMembers.push({ groupId: agentId, memberIds: ag.groupMemberIds });
        }
      }

      if (!deps.db.getAgentRecord(agentId)) continue;

      // Avatar bytes
      if (wants('agents') && ag.avatarImage?.base64) {
        try {
          const buf = Buffer.from(ag.avatarImage.base64, 'base64');
          if (buf.length > 0 && buf.length <= 5 * 1024 * 1024) {
            const dir = path.join(deps.db.agentsDir, agentId);
            fs.mkdirSync(dir, { recursive: true });
            const avatarPath = path.join(dir, 'avatar.png');
            fs.writeFileSync(avatarPath, buf);
            const curAg = deps.db.getAgentRecord(agentId)!;
            deps.db.updateAgentFields(agentId, { avatarPath, avatarVersion: curAg.avatarVersion + 1 });
            restored.avatars += 1;
          }
        } catch (err) {
          warnings.push(`导入 Bot ${agentId} 头像失败: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // Agent memory
      if (wants('memories') && ag.memory?.trim()) {
        const curMem = deps.db.getAgentMemory(agentId).content;
        if (conflictStrategy === 'skip' && curMem.trim()) {
          bumpSkip('memories');
        } else {
          const next =
            conflictStrategy === 'overwrite' || !curMem.trim()
              ? ag.memory.trim()
              : curMem.includes(ag.memory.trim())
                ? curMem
                : `${curMem.trim()}\n\n${ag.memory.trim()}`;
          if (next !== curMem) {
            deps.db.setAgentMemory(agentId, next);
            restored.memories += 1;
          }
        }
      }

      // Attachments (dedupe by agent_id + file_name + sha256)
      const attachmentPathMap = new Map<string, string>();
      if (wants('attachments') && Array.isArray(ag.attachments)) {
        const attDir = path.join(deps.db.agentsDir, agentId, 'attachments');
        fs.mkdirSync(attDir, { recursive: true });
        for (const att of ag.attachments) {
          try {
            const safeName = validateFilename(att.name);
            let buf: Buffer | null = null;
            if (att.inlineBase64) {
              buf = Buffer.from(att.inlineBase64, 'base64');
            } else if (att.localPath && fs.existsSync(att.localPath)) {
              const lst = fs.lstatSync(att.localPath);
              if (lst.isFile() && !lst.isSymbolicLink()) {
                buf = fs.readFileSync(att.localPath);
              }
            }
            if (!buf) continue;
            const sha = sha256Hex(buf);
            const dup = deps.db.db
              .prepare('SELECT file_path FROM attachments WHERE agent_id = ? AND file_name = ? AND sha256 = ?')
              .get(agentId, safeName, sha) as { file_path: string } | undefined;
            if (dup) {
              attachmentPathMap.set(att.name, dup.file_path);
              bumpSkip('attachments');
              continue;
            }
            const stored = `${now}-${uuid().slice(0, 8)}-${safeName}`;
            const absPath = path.join(attDir, stored);
            fs.writeFileSync(absPath, buf);
            deps.db.db
              .prepare(
                `INSERT INTO attachments (id, agent_id, user_id, file_name, file_path, mime_type, size_bytes, sha256, created_at_ms)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(uuid(), agentId, ownerUserId, safeName, absPath, att.mimeType || mimeForFilename(safeName), buf.length, sha, now);
            attachmentPathMap.set(att.name, absPath);
            restored.attachments += 1;
          } catch (err) {
            warnings.push(`导入附件 ${agentId}/${att.name} 失败: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }

      // Assets (copy directly without symlinks/hardlinks)
      const assetPathMap = new Map<string, string>();
      if (wants('attachments') && Array.isArray(ag.assets) && ag.assets.length > 0) {
        const assetDir = path.join(deps.db.agentsDir, agentId, 'assets');
        fs.mkdirSync(assetDir, { recursive: true });
        for (const asset of ag.assets) {
          try {
            const safeName = validateFilename(asset.name);
            const absPath = path.join(assetDir, safeName);
            if (asset.inlineBase64) {
              fs.writeFileSync(absPath, Buffer.from(asset.inlineBase64, 'base64'));
            } else if (asset.localPath && fs.existsSync(asset.localPath)) {
              const lst = fs.lstatSync(asset.localPath);
              if (!lst.isFile() || lst.isSymbolicLink()) continue;
              if (fs.existsSync(absPath) && conflictStrategy === 'skip') {
                assetPathMap.set(asset.name, absPath);
                bumpSkip('assets');
                continue;
              }
              fs.copyFileSync(asset.localPath, absPath);
            } else {
              continue;
            }
            assetPathMap.set(asset.name, absPath);
            restored.assets += 1;
          } catch (err) {
            warnings.push(`导入资产 ${agentId}/${asset.name} 失败: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }

      // Transcript entries (dedupe by id, batched in transaction)
      if (wants('transcripts') && Array.isArray(ag.transcriptEntries) && ag.transcriptEntries.length > 0) {
        const txTranscripts = deps.db.db.transaction(() => {
          for (const rawEntry of ag.transcriptEntries ?? []) {
            const normalized = normalizeLegacyTranscriptEntry(rawEntry, agentCreatedAtMs);
            if (!normalized) continue;
            const entryId = String(normalized.id);
            if (deps.db.getTranscriptEntry(agentId, entryId)) {
              bumpSkip('transcripts');
              continue;
            }
            const rewritten = rewriteLegacyAttachmentPaths(normalized, attachmentPathMap, assetPathMap);
            deps.db.appendTranscriptEntry(agentId, rewritten as Parameters<typeof deps.db.appendTranscriptEntry>[1]);
            restored.transcripts += 1;
          }
        });
        txTranscripts();
      }

      // Agent tracked tasks
      if (Array.isArray(ag.tasks) && ag.tasks.length > 0) {
        const insertTaskStmt = deps.db.db.prepare(
          `INSERT OR IGNORE INTO agent_tasks (
             id, agent_id, task_key, title, status, notes, done, read, pinned, kind, created_at_ms, updated_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const txTasks = deps.db.db.transaction(() => {
          for (const t of ag.tasks ?? []) {
            if (!isPlainObject(t)) continue;
            const titleVal = String(t.title ?? '').trim();
            if (!titleVal) continue;
            const taskKey = typeof t.key === 'string' && t.key.trim() ? t.key.trim() : null;
            const id =
              typeof t.id === 'string' && t.id.trim()
                ? t.id.trim()
                : taskKey
                  ? `${agentId}:${taskKey}`
                  : uuid();
            const status = normalizeTaskStatus(t.status, Boolean(t.done));
            const done = status === 'done' || Boolean(t.done) ? 1 : 0;
            const createdMs = typeof t.createdAtMs === 'number' ? t.createdAtMs : typeof t.createdAt === 'string' ? Date.parse(t.createdAt) || agentCreatedAtMs : agentCreatedAtMs;
            const updatedMs = typeof t.updatedAtMs === 'number' ? t.updatedAtMs : typeof t.updatedAt === 'string' ? Date.parse(t.updatedAt) || createdMs : createdMs;
            const res = insertTaskStmt.run(
              id,
              agentId,
              taskKey,
              titleVal,
              status,
              typeof t.notes === 'string' ? t.notes : '',
              done,
              t.read === false ? 0 : 1,
              t.pinned ? 1 : 0,
              typeof t.kind === 'string' && t.kind.trim() ? t.kind.trim() : 'task',
              createdMs,
              updatedMs,
            );
            if (res.changes > 0) restored.tasks += 1;
          }
        });
        txTasks();
      }

      // Agent voice calls
      if (Array.isArray(ag.voiceCalls) && ag.voiceCalls.length > 0) {
        const insertCallStmt = deps.db.db.prepare(
          `INSERT OR IGNORE INTO voice_calls (
             id, agent_id, user_id, started_at_ms, ended_at_ms, duration_ms, status, turns_json, summary, receipt_entry_id, created_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const txCalls = deps.db.db.transaction(() => {
          for (const vc of ag.voiceCalls ?? []) {
            if (!isPlainObject(vc)) continue;
            const id = typeof vc.callId === 'string' && vc.callId.trim() ? vc.callId.trim() : typeof vc.id === 'string' && vc.id.trim() ? vc.id.trim() : uuid();
            const startedAtMs = typeof vc.startedAtMs === 'number' && Number.isFinite(vc.startedAtMs) ? Math.floor(vc.startedAtMs) : agentCreatedAtMs;
            const endedAtMs = typeof vc.endedAtMs === 'number' && Number.isFinite(vc.endedAtMs) ? Math.floor(vc.endedAtMs) : null;
            const durationMs = typeof vc.durationMs === 'number' && Number.isFinite(vc.durationMs) ? Math.floor(vc.durationMs) : 0;
            const ending = typeof vc.ending === 'string' ? vc.ending.toLowerCase() : '';
            const status = ending === 'failed' || ending === 'error' ? 'failed' : 'completed';
            const turnsJson = JSON.stringify(Array.isArray(vc.turns) ? vc.turns : []);
            const res = insertCallStmt.run(
              id,
              agentId,
              ownerUserId,
              startedAtMs,
              endedAtMs,
              durationMs,
              status,
              turnsJson,
              typeof vc.summary === 'string' ? vc.summary : '',
              typeof vc.receiptEntryId === 'string' ? vc.receiptEntryId : null,
              startedAtMs,
            );
            if (res.changes > 0) restored.voiceCalls += 1;
          }
        });
        txCalls();
      }

      // Agent automations (supports cron + webhook + manual)
      if (wants('automations') && Array.isArray(ag.automations)) {
        const existingAutos = deps.scheduler.listForAgent(agentId) as Array<{ name?: string; cron?: string; triggerType?: string }>;
        for (const auto of ag.automations) {
          const nameVal = String(auto.name ?? auto.title ?? auto.slug ?? '').trim();
          const promptVal = String(auto.prompt ?? '').trim();
          const isWebhook = isPlainObject(auto.trigger) && String(auto.trigger.type ?? '').toLowerCase() === 'webhook';
          let cronVal = isWebhook
            ? ''
            : String(
                auto.cron ??
                  (typeof auto.schedule === 'string' ? auto.schedule : '') ??
                  (isPlainObject(auto.trigger) ? auto.trigger.schedule : '') ??
                  '',
              ).trim();
          if (cronVal) {
            const everyMin = /^@every\s+(\d+)m$/i.exec(cronVal);
            const everyHr = /^@every\s+(\d+)h$/i.exec(cronVal);
            if (everyMin) {
              const n = Number(everyMin[1]);
              if (n >= 1 && n <= 59) cronVal = `*/${n} * * * *`;
            } else if (everyHr) {
              const n = Number(everyHr[1]);
              if (n >= 1 && n <= 23) cronVal = `0 */${n} * * *`;
            } else if (/^@hourly$/i.test(cronVal)) {
              cronVal = '0 * * * *';
            } else if (/^@daily$/i.test(cronVal)) {
              cronVal = '0 0 * * *';
            }
          }
          const triggerType = isWebhook ? 'webhook' : cronVal ? 'cron' : 'manual';
          if (!nameVal || !promptVal) continue;
          if (triggerType === 'cron' && !isValidCron(cronVal)) {
            warnings.push(`跳过无效 cron 表达式的定时任务 "${nameVal}": ${cronVal}`);
            continue;
          }
          if (existingAutos.some((e) => e.name === nameVal && (e.cron ?? '') === cronVal)) {
            bumpSkip('automations');
            continue;
          }
          deps.scheduler.createAutomation(agentId, {
            name: nameVal,
            triggerType,
            cron: triggerType === 'cron' ? cronVal : undefined,
            triggerPresentation:
              typeof auto.triggerPresentation === 'string' ? auto.triggerPresentation : undefined,
            prompt: promptVal,
            enabled: pauseImportedAutomations ? false : Boolean(auto.enabled ?? auto.isEnabled),
          });
          restored.automations += 1;
        }
      }
    }

    // Second pass: bind group members after all agents exist (avoids FK constraint errors)
    for (const gm of pendingGroupMembers) {
      if (!deps.db.getAgentRecord(gm.groupId)) continue;
      const validMembers = gm.memberIds.filter((mid) => Boolean(deps.db.getAgentRecord(mid)));
      if (validMembers.length > 0) {
        deps.db.setGroupMembers(gm.groupId, validMembers);
      }
    }
  }

  // 6. Skills
  if (wants('skills')) {
    for (const sk of bundle.skills) {
      const name = String(sk.name ?? '').trim();
      if (!name) continue;
      const sid = typeof sk.id === 'string' && sk.id.trim() ? sk.id.trim() : `sk-${uuid().slice(0, 10)}`;
      const rawAgentId = typeof sk.agentId === 'string' ? sk.agentId : typeof sk.agent_id === 'string' ? sk.agent_id : null;
      const agentId = rawAgentId && deps.db.getAgentRecord(rawAgentId) ? rawAgentId : null;
      const exists = deps.db.db.prepare('SELECT id FROM skills WHERE id = ?').get(sid);
      if (exists && conflictStrategy === 'skip') {
        bumpSkip('skills');
        continue;
      }
      deps.db.db
        .prepare(
          `INSERT INTO skills (id, agent_id, name, description, content, published_by_user_id, published, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, content = excluded.content, updated_at_ms = excluded.updated_at_ms`,
        )
        .run(
          sid,
          agentId,
          name,
          String(sk.description ?? ''),
          String(sk.content ?? ''),
          actorUserId,
          sk.enabled === false ? 0 : 1,
          now,
          now,
        );
      restored.skills += 1;
    }
  }

  // 7. Connectors & OAuth app credentials (vault-sealed by ConnectorsManager)
  if (wants('connectors')) {
    for (const c of bundle.connectors) {
      try {
        const id = typeof c.id === 'string' ? c.id : undefined;
        if (id && conflictStrategy === 'skip' && deps.connectors.getConnector(id)) {
          bumpSkip('connectors');
          continue;
        }
        const authObj = isPlainObject(c.auth) ? c.auth : {};
        const credsObj = isPlainObject(c.credentials) ? c.credentials : {};
        const installed = deps.connectors.installConnector({
          id,
          name: String(c.name ?? id ?? 'Connector'),
          kind: c.transport === 'stdio' ? 'mcp-stdio' : 'mcp-http',
          url: typeof c.url === 'string' ? c.url : '',
          enabled: c.enabled !== false,
          config: {
            customInstructions: typeof c.customInstructions === 'string' ? c.customInstructions : '',
            disabledTools: Array.isArray(c.disabledTools) ? c.disabledTools.map(String) : [],
          },
          auth: { ...authObj, ...credsObj },
          tools: Array.isArray(c.tools) ? (c.tools as Parameters<typeof deps.connectors.installConnector>[0]['tools']) : [],
        });
        if (credsObj && Object.keys(credsObj).length > 0 && installed.accounts.length === 0) {
          const accessToken = typeof credsObj.accessToken === 'string' ? credsObj.accessToken : typeof credsObj.token === 'string' ? credsObj.token : undefined;
          const apiKey = typeof credsObj.apiKey === 'string' ? credsObj.apiKey : undefined;
          if (accessToken || apiKey) {
            deps.connectors.addAccount(installed.id, {
              label: 'Migrated account',
              accessToken,
              apiKey,
              extraCredentials: credsObj,
              setDefault: true,
            });
          }
        }
        restored.connectors += 1;
      } catch (err) {
        warnings.push(`导入连接器失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // 8. Auto-approve rules
  if (wants('autoApproveRules')) {
    const existingRules = new Map(deps.connectors.listAutoApproveRules().map((r) => [r.id, r]));
    for (const r of bundle.autoApprove.rules) {
      const instruction = String(r.instruction ?? r.note ?? '').trim();
      if (!instruction) continue;
      const actionRaw = r.action ?? (Array.isArray(r.decisions) && r.decisions[0] === 'deny' ? 'block' : 'allow');
      const action = actionRaw === 'block' || actionRaw === 'ask' ? actionRaw : 'allow';
      const rid = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : undefined;
      if (rid && existingRules.has(rid)) {
        if (conflictStrategy === 'skip') {
          bumpSkip('autoApproveRules');
          continue;
        }
        deps.connectors.updateAutoApproveRule(rid, {
          name: typeof r.name === 'string' ? r.name : instruction.slice(0, 64),
          enabled: r.enabled !== false,
          action,
          instruction,
          agentIds: Array.isArray(r.agentIds) ? r.agentIds.map(String) : undefined,
          toolNames: Array.isArray(r.toolNames) ? r.toolNames.map(String) : undefined,
          priority: typeof r.priority === 'number' ? r.priority : undefined,
        });
      } else {
        deps.connectors.createAutoApproveRule({
          name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : instruction.slice(0, 64),
          enabled: r.enabled !== false,
          action,
          instruction,
          agentIds: Array.isArray(r.agentIds) ? r.agentIds.map(String) : undefined,
          toolNames: Array.isArray(r.toolNames) ? r.toolNames.map(String) : undefined,
          priority: typeof r.priority === 'number' ? r.priority : 0,
        });
      }
      restored.autoApproveRules += 1;
    }
  }

  // 9. Webhooks
  if (wants('webhooks')) {
    for (const h of bundle.webhooks) {
      const name = String(h.name ?? '').trim();
      if (!name) continue;
      const wid = typeof h.id === 'string' && h.id.trim() ? h.id.trim() : uuid();
      const rawAgentId = typeof h.agentId === 'string' ? h.agentId : null;
      const agentId = rawAgentId && deps.db.getAgentRecord(rawAgentId) ? rawAgentId : null;
      const existing = deps.db.db.prepare('SELECT id FROM webhooks WHERE id = ?').get(wid);
      if (existing && conflictStrategy === 'skip') {
        bumpSkip('webhooks');
        continue;
      }
      const secret =
        typeof h.secret === 'string' && h.secret
          ? h.secret
          : typeof h.key === 'string' && h.key
            ? h.key
            : randomBytes(24).toString('hex');
      deps.db.db
        .prepare(
          `INSERT INTO webhooks (id, agent_id, automation_id, name, target_url, secret, enabled, created_at_ms)
           VALUES (?, ?, NULL, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, target_url = excluded.target_url, secret = excluded.secret, enabled = excluded.enabled`,
        )
        .run(wid, agentId, name, String(h.targetUrl ?? ''), secret, h.enabled === false ? 0 : 1, now);
      restored.webhooks += 1;
    }
  }

  // 10. Canvases
  if (wants('canvases')) {
    for (const c of bundle.canvases) {
      const cid = typeof c.id === 'string' && c.id.trim() ? c.id.trim() : uuid();
      const rawAgentId = typeof c.agentId === 'string' ? c.agentId : 'main';
      const targetAgentId = deps.db.getAgentRecord(rawAgentId) ? rawAgentId : deps.db.listAgentRecordsForUser(actorUserId, 'admin')[0]?.id;
      if (!targetAgentId) continue;
      const existing = deps.db.db.prepare('SELECT id FROM canvases WHERE id = ?').get(cid);
      if (existing && conflictStrategy === 'skip') {
        bumpSkip('canvases');
        continue;
      }
      const rawTitle = String(c.title ?? 'Canvas');
      let html = typeof c.html === 'string' ? c.html : '';
      if (!html.trim() && typeof c.bundleJs === 'string' && c.bundleJs.trim()) {
        const safeTitle = rawTitle.replace(/[<>&"]/g, (ch) =>
          ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : '&quot;',
        );
        const safeJs = c.bundleJs.replace(/<\/script>/gi, '<\\/script>');
        html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeTitle}</title>
<style>
  html,body{margin:0;padding:0;min-height:100vh;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',system-ui,sans-serif;}
  html[data-theme="dark"],html[data-theme="dark"] body{background:#141414;color:#F5F5F7;}
  html[data-theme="light"],html[data-theme="light"] body{background:#FCFCFC;color:#141414;}
</style>
</head>
<body>
<div id="root"></div>
<script>${safeJs}</script>
</body>
</html>`;
      }
      const sourceTsx = typeof c.sourceTsx === 'string' ? c.sourceTsx : null;
      const visibility = c.visibility === 'public' ? 'public' : 'private';
      const publicToken = typeof c.token === 'string' && c.token ? c.token : typeof c.publicToken === 'string' ? c.publicToken : null;
      deps.db.db
        .prepare(
          `INSERT INTO canvases (id, agent_id, user_id, title, html, visibility, public_token, source_tsx, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET title = excluded.title, html = excluded.html, visibility = excluded.visibility, source_tsx = excluded.source_tsx, updated_at_ms = excluded.updated_at_ms`,
        )
        .run(
          cid,
          targetAgentId,
          actorUserId,
          rawTitle,
          html,
          visibility,
          publicToken,
          sourceTsx,
          typeof c.createdAtMs === 'number' ? c.createdAtMs : now,
          now,
        );
      restored.canvases += 1;
    }
  }

  // 11. Proactive configs
  if (wants('proactive')) {
    for (const cfg of Object.values(bundle.proactive)) {
      if (!isPlainObject(cfg)) continue;
      const agentsMap = isPlainObject(cfg.agents) ? cfg.agents : null;
      if (agentsMap) {
        for (const [aid, acfg] of Object.entries(agentsMap)) {
          if (!isPlainObject(acfg) || !deps.db.getAgentRecord(aid)) continue;
          deps.db.db
            .prepare(
              `INSERT INTO proactive_configs (agent_id, enabled, cooldown_minutes, quiet_hours_start, quiet_hours_end, time_zone, updated_at_ms)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(agent_id) DO UPDATE SET enabled = excluded.enabled, cooldown_minutes = excluded.cooldown_minutes, updated_at_ms = excluded.updated_at_ms`,
            )
            .run(
              aid,
              acfg.enabled ? 1 : 0,
              Number(acfg.cooldownMinutes ?? 60),
              typeof acfg.quietHoursStart === 'string' ? acfg.quietHoursStart : null,
              typeof acfg.quietHoursEnd === 'string' ? acfg.quietHoursEnd : null,
              typeof acfg.timeZone === 'string' ? acfg.timeZone : null,
              now,
            );
          restored.proactive += 1;
        }
      }
    }
  }

  // 12. Settings
  if (wants('settings') && Object.keys(bundle.settings).length > 0) {
    const patch: Record<string, unknown> = {};
    const hds = isPlainObject(bundle.settings.hostDataSettings) ? bundle.settings.hostDataSettings : {};
    if (typeof hds.userTimeZone === 'string' && hds.userTimeZone.trim()) {
      patch.userTimeZone = hds.userTimeZone.trim();
    }
    if (Array.isArray(hds.pinnedAgentIds)) {
      patch.pinnedAgentIds = hds.pinnedAgentIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
    }
    if (Array.isArray(hds.sidebarSections)) {
      const normalizedSections: Array<Record<string, unknown>> = [];
      for (const sec of hds.sidebarSections) {
        if (!isPlainObject(sec)) continue;
        const secId = typeof sec.id === 'string' ? sec.id.trim() : '';
        const secAgents = Array.isArray(sec.agentIds)
          ? sec.agentIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          : [];
        if (!secId) continue;
        if (secId === '__agents__' && secAgents.length === 0) continue;
        const rawTitle = typeof sec.title === 'string' ? sec.title : typeof sec.name === 'string' ? sec.name : '';
        const cleanTitle = rawTitle.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!cleanTitle) continue;
        const title = Array.from(cleanTitle).slice(0, 32).join('').trim();
        normalizedSections.push({
          id: secId,
          title,
          name: title,
          agentIds: secAgents,
          collapsed: Boolean(sec.collapsed ?? sec.isCollapsed),
        });
      }
      if (normalizedSections.length > 0) {
        patch.sidebarSections = normalizedSections;
      }
    }
    if (hds.localToolPermission === 'ask' || hds.localToolPermission === 'always' || hds.localToolPermission === 'never') {
      patch.localToolPermission = hds.localToolPermission;
    }
    if (isPlainObject(hds.localToolPermissionByMachineId)) {
      patch.localToolPermissionByMachineId = hds.localToolPermissionByMachineId;
    }
    if (typeof hds.botColorInChatEnabled === 'boolean') {
      patch.botColorInChatEnabled = hds.botColorInChatEnabled;
    }
    if (typeof hds.webauthnProxyEnabled === 'boolean') {
      patch.webauthnProxyEnabled = hds.webauthnProxyEnabled;
    }
    if (isPlainObject(hds.autoReviewInstructions)) {
      patch.autoReviewInstructions = hds.autoReviewInstructions;
    }
    if (isPlainObject(bundle.settings.notificationSettings)) patch.notifications = bundle.settings.notificationSettings;
    if (isPlainObject(bundle.settings.suggestions)) patch.suggestions = bundle.settings.suggestions;
    if (isPlainObject(bundle.settings.autoCompaction)) patch.autoCompaction = bundle.settings.autoCompaction;
    if (isPlainObject(bundle.settings.harness)) patch.harness = bundle.settings.harness;
    if (isPlainObject(bundle.settings.profile)) patch.profile = bundle.settings.profile;
    if (Object.keys(patch).length > 0) {
      deps.db.setHostSettings(actorUserId, 'admin', patch);
      restored.settings = 1;
    }
    if (isPlainObject(bundle.settings.suggestions)) {
      const normalizedSugg = normalizeLegacySuggestionsSettings(bundle.settings.suggestions);
      const isDefaultSeeded = (rawRow: { settings_json: string } | undefined): boolean => {
        if (!rawRow) return false;
        try {
          const parsed = JSON.parse(rawRow.settings_json) as Record<string, unknown>;
          const qp = Array.isArray(parsed.quickPhrases) ? (parsed.quickPhrases as Array<{ id?: unknown; text?: unknown }>) : [];
          return (
            qp.length === 2 &&
            qp[0]?.id === 'qp-1' &&
            qp[0]?.text === 'Summarize our status' &&
            qp[1]?.id === 'qp-2' &&
            qp[1]?.text === 'Run checks and report'
          );
        } catch {
          return false;
        }
      };
      const applySuggestionsScope = (scope: string, allowOverwriteSeededGlobal: boolean): void => {
        const existingRow = deps.db.db
          .prepare('SELECT settings_json FROM host_settings WHERE scope = ?')
          .get(scope) as { settings_json: string } | undefined;
        if (conflictStrategy === 'overwrite' || !existingRow) {
          deps.db.setJsonScope(scope, normalizedSugg);
          return;
        }
        if (conflictStrategy === 'skip') {
          if (allowOverwriteSeededGlobal && isDefaultSeeded(existingRow)) {
            deps.db.setJsonScope(scope, normalizedSugg);
          }
          return;
        }
        // merge: migrated quickPhrases first + existing non-default custom phrases
        let existingObj: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(existingRow.settings_json) as unknown;
          if (isPlainObject(parsed)) existingObj = parsed;
        } catch {
          existingObj = {};
        }
        const existingParsed = normalizeLegacySuggestionsSettings(existingObj);
        const existingIsDefault = isDefaultSeeded(existingRow);
        const seenTexts = new Set<string>();
        const mergedPhrases: Array<{ id: string; text: string }> = [];
        const addPhrase = (p: { id: string; text: string }) => {
          const key = p.text.toLowerCase();
          if (seenTexts.has(key) || mergedPhrases.length >= 50) return;
          seenTexts.add(key);
          mergedPhrases.push(p);
        };
        for (const p of normalizedSugg.quickPhrases) addPhrase(p);
        if (!existingIsDefault) {
          for (const p of existingParsed.quickPhrases) addPhrase(p);
        }
        deps.db.setJsonScope(scope, {
          ...normalizedSugg,
          quickPhrases: mergedPhrases,
        });
      };

      applySuggestionsScope('suggestions', true);
      const targetUserIds = new Set<string>([actorUserId]);
      for (const uid of userIdMap.values()) {
        if (uid) targetUserIds.add(uid);
      }
      for (const uid of targetUserIds) {
        applySuggestionsScope(`suggestions:${uid}`, false);
      }
      restored.settings = 1;
    }
    if (isPlainObject(bundle.settings.tenantUserSettings)) {
      for (const [oldUid, us] of Object.entries(bundle.settings.tenantUserSettings)) {
        if (!isPlainObject(us)) continue;
        const targetUid = userIdMap.get(oldUid);
        if (!targetUid || targetUid === actorUserId) continue;
        const userPatch: Record<string, unknown> = {};
        if (typeof us.userTimeZone === 'string' && us.userTimeZone.trim()) userPatch.userTimeZone = us.userTimeZone.trim();
        if (typeof us.userTimeZoneOverride === 'boolean') userPatch.userTimeZoneOverride = us.userTimeZoneOverride;
        if (Object.keys(userPatch).length > 0) {
          deps.db.setHostSettings(targetUid, 'member', userPatch);
        }
      }
    }
  }

  // 12b. Suggestion habits
  if (bundle.suggestionHabits && isPlainObject(bundle.suggestionHabits.agents)) {
    const insertHabitStmt = deps.db.db.prepare(
      `INSERT OR IGNORE INTO suggestion_habits (
         id, user_id, agent_id, normalized_key, text, tap_count, send_count, dismiss_count, last_used_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const txHabits = deps.db.db.transaction(() => {
      const agentsObj = bundle.suggestionHabits!.agents as Record<string, unknown>;
      for (const [aid, entry] of Object.entries(agentsObj)) {
        if (!isPlainObject(entry) || !isPlainObject(entry.profile)) continue;
        const frequent = Array.isArray(entry.profile.frequent) ? entry.profile.frequent : [];
        for (const f of frequent) {
          if (!isPlainObject(f)) continue;
          const text = typeof f.text === 'string' ? f.text.trim() : '';
          const key = typeof f.key === 'string' && f.key.trim() ? f.key.trim() : text.toLowerCase();
          if (!text || !key) continue;
          const count = Number(f.count ?? 1);
          const at = typeof f.at === 'number' && Number.isFinite(f.at) ? Math.floor(f.at) : now;
          const res = insertHabitStmt.run(uuid(), actorUserId, aid, key, text, 0, Math.max(0, count), 0, at);
          if (res.changes > 0) restored.suggestionHabits += 1;
        }
      }
    });
    txHabits();
  }

  // 13. Optional usage ledger (batched in transaction, preserving original id & timestamp)
  if (wants('usage') && bundle.usage.length > 0) {
    const txUsage = deps.db.db.transaction(() => {
      for (const u of bundle.usage) {
        const uid = userIdMap.get(String(u.userId ?? 'default')) ?? actorUserId;
        const aid = String(u.agentId ?? 'main');
        const createdAtMs =
          typeof u.at === 'string'
            ? Date.parse(u.at) || now
            : typeof u.createdAtMs === 'number' && Number.isFinite(u.createdAtMs)
              ? u.createdAtMs
              : now;
        deps.db.recordUsage({
          id: typeof u.id === 'string' && u.id.trim() ? u.id.trim() : undefined,
          createdAtMs,
          userId: uid,
          agentId: aid,
          providerId: String(u.providerId ?? 'legacy'),
          profileId: String(u.profileId ?? 'legacy'),
          model: String(u.model ?? 'unknown'),
          kind: String(u.kind ?? 'chat'),
          status: String(u.status ?? 'ok'),
          input: Number(u.inputTokens ?? u.input ?? 0),
          output: Number(u.outputTokens ?? u.output ?? 0),
          cacheRead: Number(u.cachedTokens ?? u.cacheRead ?? u.cached ?? 0),
          reasoning: Number(u.reasoningTokens ?? u.reasoning ?? 0),
          latencyMs: typeof u.durationMs === 'number' && Number.isFinite(u.durationMs) ? u.durationMs : undefined,
          ttftMs: typeof u.ttftMs === 'number' && Number.isFinite(u.ttftMs) ? u.ttftMs : undefined,
          generationMs: typeof u.generationMs === 'number' && Number.isFinite(u.generationMs) ? u.generationMs : undefined,
        });
        restored.usage += 1;
      }
    });
    txUsage();
  }

  deps.hotReloadConfig?.('all');
  deps.bus.publish('agents-changed', { reason: 'legacy-migration' });
  deps.db.recordSecurityAudit({
    eventType: 'legacy_host_migration',
    actorUserId,
    outcome: 'ok',
    detail: {
      sourceKind: bundle.sourceKind,
      conflictStrategy,
      includesCredentials: bundle.includesCredentials,
      restored,
      skipped,
    },
  });

  return {
    ok: true,
    sourceKind: bundle.sourceKind,
    conflictStrategy,
    restored,
    skipped,
    missingApiKeyProviders,
    warnings,
  };
}
