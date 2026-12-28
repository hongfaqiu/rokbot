import os from 'node:os';
import { SCRIPT_DIR, formatBytes, escapeHtml } from './delta.mjs';
import { urlBasename } from './r2-manifest.mjs';

export function renderDeltaTable(deltas, targetSize, label) {
  if (!Array.isArray(deltas) || deltas.length === 0) return '';
  const rows = deltas
    .map((d) => {
      const fromLabel = d.fromVersionName
        ? `v${escapeHtml(d.fromVersionName)}${d.fromVersionCode ? ` (${d.fromVersionCode})` : ''}`
        : d.fromVersion
          ? `v${escapeHtml(d.fromVersion)}`
          : 'baseline';
      const baseSha = String(d.fromApkSha256 ?? d.fromSha256 ?? '');
      const savings = targetSize > 0 ? ((1 - d.size / targetSize) * 100).toFixed(1) : '0.0';
      return `<tr>
        <td>${fromLabel}</td>
        <td class="mono">${escapeHtml(baseSha.slice(0, 10))}…</td>
        <td>${formatBytes(d.size)} <span class="badge-save">-${savings}%</span></td>
        <td><a class="inline-link" href="${escapeHtml(d.url)}">下载补丁</a></td>
      </tr>`;
    })
    .join('\n');
  return `<details class="delta-block">
    <summary>${escapeHtml(label)} 增量补丁 (RBDELTA1 · ${deltas.length} 个基准)</summary>
    <div class="table-wrap">
      <table>
        <thead><tr><th>起始版本</th><th>基准 SHA-256</th><th>补丁大小</th><th>操作</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </details>`;
}

export function renderHostInstallScript({ domain, versionName }) {
  return `#!/usr/bin/env sh
set -eu

DOMAIN="\${ROKBOT_UPDATE_DOMAIN:-${domain}}"
INSTALL_DIR="\${ROKBOT_HOST_HOME:-$HOME/.rokbot-host}"
UA="RokBot-Updater/1.0"

echo "=== RokBot Host 安装 / 升级脚本 (v${versionName}) ==="

if ! command -v node >/dev/null 2>&1; then
  echo "错误：未检测到 Node.js，请先安装 Node.js >= 22。" >&2
  exit 1
fi

NODE_MAJOR=$(node -p "parseInt(process.versions.node.split('.')[0], 10)")
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "错误：当前 Node.js 版本为 $(node -v)，请升级至 >= 22。" >&2
  exit 1
fi

TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

echo "-> 读取版本清单：$DOMAIN/host.json"
MANIFEST_JSON=$(curl -fsSL -A "$UA" "$DOMAIN/host.json")

DOWNLOAD_URL=$(node -e "const m = JSON.parse(process.argv[1]); process.stdout.write(m.downloadUrl || m.url || '');" "$MANIFEST_JSON")
EXPECTED_SHA=$(node -e "const m = JSON.parse(process.argv[1]); process.stdout.write(m.sha256 || '');" "$MANIFEST_JSON")
TARGET_VER=$(node -e "const m = JSON.parse(process.argv[1]); process.stdout.write(m.version || m.versionName || '');" "$MANIFEST_JSON")

if [ -z "$DOWNLOAD_URL" ]; then
  echo "错误：host.json 未包含有效下载地址。" >&2
  exit 1
fi

TAR_FILE="$TMP_DIR/rokbot-host.tar.gz"
echo "-> 下载 RokBot Host v$TARGET_VER ..."
curl -fL -A "$UA" "$DOWNLOAD_URL" -o "$TAR_FILE"

if [ -n "$EXPECTED_SHA" ]; then
  if command -v sha256sum >/dev/null 2>&1; then
    ACTUAL_SHA=$(sha256sum "$TAR_FILE" | awk '{print $1}')
  elif command -v shasum >/dev/null 2>&1; then
    ACTUAL_SHA=$(shasum -a 256 "$TAR_FILE" | awk '{print $1}')
  else
    ACTUAL_SHA=""
  fi
  if [ -n "$ACTUAL_SHA" ] && [ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]; then
    echo "错误：SHA-256 校验失败！(期望 $EXPECTED_SHA，实际 $ACTUAL_SHA)" >&2
    exit 1
  fi
  echo "-> SHA-256 校验通过"
fi

EXTRACT_DIR="$TMP_DIR/extract"
mkdir -p "$EXTRACT_DIR" "$INSTALL_DIR"
tar -xzf "$TAR_FILE" -C "$EXTRACT_DIR"

SRC_ROOT=$(find "$EXTRACT_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)
if [ -z "$SRC_ROOT" ]; then
  SRC_ROOT="$EXTRACT_DIR"
fi

echo "-> 部署至 $INSTALL_DIR（保留已有 .data 数据目录）..."
cp -R "$SRC_ROOT/." "$INSTALL_DIR/"
chmod +x "$INSTALL_DIR/start.sh" 2>/dev/null || true

if command -v npm >/dev/null 2>&1; then
  echo "-> 安装运行时依赖..."
  (cd "$INSTALL_DIR" && npm install --omit=dev --no-audit --no-fund)
fi

echo ""
echo "=== 安装完成！==="
echo "启动命令："
echo "  cd \"$INSTALL_DIR\" && ./start.sh --port 18990 --host 0.0.0.0"
`;
}

export function renderHostStartScript() {
  return `#!/usr/bin/env sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

if ! command -v node >/dev/null 2>&1; then
  echo "错误：未检测到 Node.js，请先安装 Node.js >= 22。" >&2
  exit 1
fi

NODE_MAJOR=$(node -p "parseInt(process.versions.node.split('.')[0], 10)")
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "错误：当前 Node.js 版本为 $(node -v)，请升级至 >= 22。" >&2
  exit 1
fi

if [ ! -d "$SCRIPT_DIR/node_modules" ] && command -v npm >/dev/null 2>&1; then
  echo "[rokbot-host] 首次启动，安装运行时依赖..."
  (cd "$SCRIPT_DIR" && npm install --omit=dev --no-audit --no-fund)
fi

if [ -d "$SCRIPT_DIR/web-dist" ] && [ -z "\${ROKBOT_WEB_DIST:-}" ]; then
  export ROKBOT_WEB_DIST="$SCRIPT_DIR/web-dist"
fi

exec node "$SCRIPT_DIR/dist/cli.standalone.mjs" "$@"
`;
}

export function renderHostOfflineInstallScript() {
  return `#!/usr/bin/env sh
set -eu
echo "提示：请使用旧版 Host，新版 RokBot Host 还在开发中，已从更新页面暂时下线。" >&2
exit 1
`;
}

export function renderLandingHtml({ domain, publishedAt, channel, releaseNotes, android, mac, win, linux, ios, host, web, hasSiteAssets = false, assetHashes = {} }) {
  const asset = (name) => {
    const hash = assetHashes[name];
    return hash ? `${domain}/assets/site/${name}?v=${hash}` : `${domain}/assets/site/${name}`;
  };
  const logoSrc = hasSiteAssets ? asset('logo-256.png') : '';
  const faviconTag = hasSiteAssets ? `<link rel="icon" type="image/png" href="${escapeHtml(asset('favicon-32.png'))}" />` : '';

  const isHostOffline = !host || host.disabled === true || !(host.downloadUrl || host.url);
  const hostOfflineMessage =
    (host && typeof host.message === 'string' && host.message.trim()) ||
    '请使用旧版 Host，新版 Host 还在开发中，已从更新页面暂时下线。';

  const macDmgFile = urlBasename(mac?.dmgUrl || mac?.downloadUrl);
  const macZipFile = urlBasename(mac?.zipUrl);
  const winExeFile = urlBasename(win?.exeUrl);
  const winZipFile = urlBasename(win?.zipUrl);
  const winPortFile = urlBasename(win?.portableUrl);
  const linuxAppImageFile = urlBasename(linux?.appImageUrl);
  const linuxDebFile = urlBasename(linux?.debUrl);
  const linuxArm64AppImageFile = urlBasename(linux?.arm64?.appImageUrl);
  const linuxArm64DebFile = urlBasename(linux?.arm64?.debUrl);
  const iosIpaFile = urlBasename(ios?.ipaUrl || ios?.downloadUrl);
  const androidApkFile = urlBasename(android?.apkUrl || android?.url);
  const hostFile = isHostOffline ? '' : urlBasename(host?.downloadUrl || host?.url);
  const webFile = urlBasename(web?.downloadUrl || web?.url);

  const installCmd = `curl -fsSL -A "RokBot-Updater/1.0" ${domain}/install-host.sh | sh`;

  const versionParts = [
    android?.versionName ? `Android v${android.versionName}` : '',
    mac?.version || mac?.versionName ? `Desktop v${mac.version ?? mac.versionName}` : '',
    !isHostOffline && (host?.version || host?.versionName) ? `Host v${host.version ?? host.versionName}` : '',
    ios?.versionName || ios?.version ? `iOS v${ios.versionName ?? ios.version}` : '',
  ].filter(Boolean);

  const renderShaLine = (label, sha) =>
    sha
      ? `<div class="sha-row"><span class="sha-label">${escapeHtml(label)}</span><code class="sha-val">${escapeHtml(sha.slice(0, 18))}…${escapeHtml(sha.slice(-8))}</code><button type="button" class="copy-mini" data-copy="${escapeHtml(sha)}">复制</button></div>`
      : '';

  const macCard = mac
    ? `<article class="dl-card" id="dl-mac" data-platform="mac">
        <div class="dl-head">
          <div class="dl-title-wrap">
            <div class="os-badge">macOS</div>
            <div>
              <h3>macOS Desktop</h3>
              <p class="dl-sub">Apple Silicon (arm64) · 原生 Electron</p>
            </div>
          </div>
          <span class="pill-ver">v${escapeHtml(mac.version ?? mac.versionName ?? '-')}</span>
        </div>
        <div class="meta">
          ${mac.teamId ? `<span class="tag">Team ${escapeHtml(mac.teamId)}</span>` : ''}
          <span class="tag">${mac.notarized ? 'Developer ID · 已公证' : 'Developer ID 签名'}</span>
          ${mac.dmgSize ? `<span class="tag">DMG ${formatBytes(mac.dmgSize)}</span>` : ''}
        </div>
        <div class="actions">
          <a class="btn primary" href="${escapeHtml(mac.dmgUrl || mac.downloadUrl)}"${macDmgFile ? ` download="${escapeHtml(macDmgFile)}"` : ''}>下载 DMG</a>
          ${mac.zipUrl ? `<a class="btn" href="${escapeHtml(mac.zipUrl)}"${macZipFile ? ` download="${escapeHtml(macZipFile)}"` : ''}>App ZIP</a>` : ''}
          ${mac.latestDmgUrl ? `<a class="btn ghost" href="${escapeHtml(mac.latestDmgUrl)}"${macDmgFile ? ` download="${escapeHtml(macDmgFile)}"` : ''}>最新链接</a>` : ''}
          <a class="btn ghost" href="${escapeHtml(domain)}/mac.json">mac.json</a>
        </div>
        ${renderShaLine('DMG SHA-256', mac.dmgSha256)}
        ${renderDeltaTable(mac.deltas, mac.size || 0, 'macOS')}
      </article>`
    : '';

  const winCard = win && (win.exeUrl || win.zipUrl || win.portableUrl || win.sha256)
    ? `<article class="dl-card" id="dl-win" data-platform="win">
        <div class="dl-head">
          <div class="dl-title-wrap">
            <div class="os-badge">Win</div>
            <div>
              <h3>Windows Desktop</h3>
              <p class="dl-sub">x64 · 桌面端完整体验</p>
            </div>
          </div>
          <span class="pill-ver">v${escapeHtml(win.version ?? win.versionName ?? '-')}</span>
        </div>
        <div class="meta">
          ${win.exeSize ? `<span class="tag">EXE ${formatBytes(win.exeSize)}</span>` : ''}
          ${win.size ? `<span class="tag">ZIP ${formatBytes(win.size)}</span>` : ''}
          <span class="tag">${escapeHtml(win.track || channel)}</span>
        </div>
        <div class="actions">
          ${win.exeUrl ? `<a class="btn primary" href="${escapeHtml(win.exeUrl)}"${winExeFile ? ` download="${escapeHtml(winExeFile)}"` : ''}>下载安装包 (.exe)</a>` : ''}
          ${win.zipUrl ? `<a class="btn ${win.exeUrl ? '' : 'primary'}" href="${escapeHtml(win.zipUrl)}"${winZipFile ? ` download="${escapeHtml(winZipFile)}"` : ''}>下载便携包 (.zip)</a>` : ''}
          ${win.latestZipUrl ? `<a class="btn ghost" href="${escapeHtml(win.latestZipUrl)}"${winZipFile ? ` download="${escapeHtml(winZipFile)}"` : ''}>最新链接</a>` : ''}
          ${win.portableUrl ? `<a class="btn ghost" href="${escapeHtml(win.portableUrl)}"${winPortFile ? ` download="${escapeHtml(winPortFile)}"` : ''}>Portable</a>` : ''}
          <a class="btn ghost" href="${escapeHtml(domain)}/win.json">win.json</a>
        </div>
        ${renderShaLine('EXE SHA-256', win.exeSha256)}
        ${win.sha256 && win.sha256 !== win.exeSha256 ? renderShaLine('ZIP SHA-256', win.sha256) : ''}
        ${renderDeltaTable(win.deltas, win.size || 0, 'Windows')}
      </article>`
    : '';

  const hasLinuxDownloads = Boolean(
    linux &&
      (linux.appImageUrl ||
        linux.debUrl ||
        linux.arm64?.appImageUrl ||
        linux.arm64?.debUrl),
  );
  const linuxCard = hasLinuxDownloads
    ? `<article class="dl-card" id="dl-linux" data-platform="linux">
        <div class="dl-head">
          <div class="dl-title-wrap">
            <div class="os-badge">Linux</div>
            <div>
              <h3>Linux Desktop</h3>
              <p class="dl-sub">${linux.arm64?.appImageUrl || linux.arm64?.debUrl ? 'x64 / arm64' : 'x64'} · AppImage &amp; DEB</p>
            </div>
          </div>
          <span class="pill-ver">v${escapeHtml(linux.version ?? linux.versionName ?? '-')}</span>
        </div>
        <div class="meta">
          ${linux.appImageSize ? `<span class="tag">x64 AppImage ${formatBytes(linux.appImageSize)}</span>` : ''}
          ${linux.debSize ? `<span class="tag">x64 DEB ${formatBytes(linux.debSize)}</span>` : ''}
          ${linux.arm64?.appImageSize ? `<span class="tag">arm64 AppImage ${formatBytes(linux.arm64.appImageSize)}</span>` : ''}
          ${linux.arm64?.debSize ? `<span class="tag">arm64 DEB ${formatBytes(linux.arm64.debSize)}</span>` : ''}
          <span class="tag">${escapeHtml(linux.track || channel)}</span>
        </div>
        <div class="actions">
          ${linux.appImageUrl ? `<a class="btn primary" href="${escapeHtml(linux.appImageUrl)}"${linuxAppImageFile ? ` download="${escapeHtml(linuxAppImageFile)}"` : ''}>下载 AppImage (x64)</a>` : ''}
          ${linux.debUrl ? `<a class="btn ${linux.appImageUrl ? '' : 'primary'}" href="${escapeHtml(linux.debUrl)}"${linuxDebFile ? ` download="${escapeHtml(linuxDebFile)}"` : ''}>下载 DEB (x64)</a>` : ''}
          ${linux.arm64?.appImageUrl ? `<a class="btn ghost" href="${escapeHtml(linux.arm64.appImageUrl)}"${linuxArm64AppImageFile ? ` download="${escapeHtml(linuxArm64AppImageFile)}"` : ''}>AppImage (arm64)</a>` : ''}
          ${linux.arm64?.debUrl ? `<a class="btn ghost" href="${escapeHtml(linux.arm64.debUrl)}"${linuxArm64DebFile ? ` download="${escapeHtml(linuxArm64DebFile)}"` : ''}>DEB (arm64)</a>` : ''}
          <a class="btn ghost" href="${escapeHtml(domain)}/linux.json">linux.json</a>
        </div>
        ${renderShaLine('x64 AppImage SHA-256', linux.appImageSha256)}
        ${renderShaLine('x64 DEB SHA-256', linux.debSha256)}
        ${renderShaLine('arm64 AppImage SHA-256', linux.arm64?.appImageSha256)}
        ${renderShaLine('arm64 DEB SHA-256', linux.arm64?.debSha256)}
        ${renderDeltaTable(linux.deltas, linux.appImageSize || linux.size || 0, 'Linux')}
      </article>`
    : '';

  const androidCard = android
    ? `<article class="dl-card" id="dl-android" data-platform="android">
        <div class="dl-head">
          <div class="dl-title-wrap">
            <div class="os-badge">APK</div>
            <div>
              <h3>Android Native</h3>
              <p class="dl-sub">Jetpack Compose 原生客户端 · 增量热更新</p>
            </div>
          </div>
          <span class="pill-ver">v${escapeHtml(android.versionName ?? '-')}${android.versionCode ? ` (${android.versionCode})` : ''}</span>
        </div>
        <div class="meta">
          <span class="tag">APK v3 正式签名</span>
          ${android.apkSize || android.size ? `<span class="tag">${formatBytes(android.apkSize || android.size)}</span>` : ''}
          <span class="tag">${escapeHtml(android.channel || channel)}</span>
        </div>
        <div class="actions">
          <a class="btn primary" href="${escapeHtml(android.apkUrl || android.url || `${domain}/latest/RokBot-android-latest.apk`)}"${androidApkFile ? ` download="${escapeHtml(androidApkFile)}"` : ''}>下载 APK</a>
          <a class="btn ghost" href="${escapeHtml(android.latestUrl || `${domain}/latest/RokBot-android-latest.apk`)}"${androidApkFile ? ` download="${escapeHtml(androidApkFile)}"` : ''}>最新链接</a>
          <a class="btn ghost" href="${escapeHtml(domain)}/android.json">android.json</a>
        </div>
        ${renderShaLine('APK SHA-256', android.apkSha256 || android.sha256)}
        ${renderDeltaTable(android.deltas, android.apkSize || android.size || 0, 'Android')}
      </article>`
    : '';

  const iosCard = ios
    ? `<article class="dl-card" id="dl-ios" data-platform="ios">
        <div class="dl-head">
          <div class="dl-title-wrap">
            <div class="os-badge">iOS</div>
            <div>
              <h3>iOS Native</h3>
              <p class="dl-sub">SwiftUI 原生客户端 · 对齐全端富文本与语音</p>
            </div>
          </div>
          <span class="pill-ver">v${escapeHtml(ios.versionName ?? ios.version ?? '-')}${ios.versionCode ? ` (${ios.versionCode})` : ''}</span>
        </div>
        <div class="meta">
          ${ios.teamId ? `<span class="tag">Team ${escapeHtml(ios.teamId)}</span>` : ''}
          <span class="tag">${ios.provisioned ? '支持 Safari OTA' : '签名归档 (待登记描述文件)'}</span>
          ${ios.size ? `<span class="tag">${formatBytes(ios.size)}</span>` : ''}
        </div>
        <div class="actions">
          ${ios.provisioned && ios.itmsServicesUrl ? `<a class="btn primary" href="${escapeHtml(ios.itmsServicesUrl)}">Safari 一键安装</a>` : ''}
          <a class="btn ${ios.provisioned ? '' : 'primary'}" href="${escapeHtml(ios.ipaUrl || ios.downloadUrl)}"${iosIpaFile ? ` download="${escapeHtml(iosIpaFile)}"` : ''}>下载 IPA</a>
          ${ios.latestUrl ? `<a class="btn ghost" href="${escapeHtml(ios.latestUrl)}"${iosIpaFile ? ` download="${escapeHtml(iosIpaFile)}"` : ''}>最新链接</a>` : ''}
          ${ios.otaManifestUrl ? `<a class="btn ghost" href="${escapeHtml(ios.otaManifestUrl)}">manifest.plist</a>` : ''}
          <a class="btn ghost" href="${escapeHtml(domain)}/ios.json">ios.json</a>
        </div>
        ${renderShaLine('IPA SHA-256', ios.sha256)}
        ${renderDeltaTable(ios.deltas, ios.size || 0, 'iOS')}
      </article>`
    : '';

  const hostCard = isHostOffline
    ? `<article class="dl-card" id="dl-host" data-platform="host" data-status="offline">
        <div class="dl-head">
          <div class="dl-title-wrap">
            <div class="os-badge dark">Host</div>
            <div>
              <h3>Host 服务端</h3>
              <p class="dl-sub">请使用旧版 Host，新版还在开发中</p>
            </div>
          </div>
          <span class="pill-ver pill-dev">开发中</span>
        </div>
        <p class="dl-offline-note">${escapeHtml(hostOfflineMessage)}当前全平台客户端（macOS、Windows、Linux、Android、iOS、Web）均兼容旧版 Host。</p>
        <div class="meta">
          <span class="tag tag-warn">暂未开放下载（开发中）</span>
          <span class="tag">请使用旧版 Host</span>
        </div>
      </article>`
    : `<article class="dl-card featured" id="dl-host" data-platform="host">
        <div class="dl-head">
          <div class="dl-title-wrap">
            <div class="os-badge dark">Host</div>
            <div>
              <h3>Host 服务端</h3>
              <p class="dl-sub">Node.js >= 22 + SQLite · 自托管全功能内核</p>
            </div>
          </div>
          <span class="pill-ver">v${escapeHtml(host.version ?? host.versionName ?? '-')}</span>
        </div>
        <div class="meta">
          ${host.includesWebUi ? '<span class="tag">内置 Web UI &amp; Admin</span>' : ''}
          <span class="tag">一键安装脚本</span>
          ${host.size ? `<span class="tag">${formatBytes(host.size)}</span>` : ''}
        </div>
        <div class="actions">
          <a class="btn primary" href="${escapeHtml(host.downloadUrl || host.url)}"${hostFile ? ` download="${escapeHtml(hostFile)}"` : ''}>下载 Host 包 (.tar.gz)</a>
          ${host.latestUrl ? `<a class="btn ghost" href="${escapeHtml(host.latestUrl)}"${hostFile ? ` download="${escapeHtml(hostFile)}"` : ''}>最新链接</a>` : ''}
          ${host.installScriptUrl ? `<a class="btn ghost" href="${escapeHtml(host.installScriptUrl)}">install-host.sh</a>` : ''}
          <a class="btn ghost" href="${escapeHtml(domain)}/host.json">host.json</a>
        </div>
        ${renderShaLine('SHA-256', host.sha256)}
      </article>`;

  const webCard = web
    ? `<article class="dl-card" id="dl-web" data-platform="web">
        <div class="dl-head">
          <div class="dl-title-wrap">
            <div class="os-badge">Web</div>
            <div>
              <h3>Web UI 静态包</h3>
              <p class="dl-sub">可独立托管至 Nginx / CDN / Cloudflare Pages</p>
            </div>
          </div>
          <span class="pill-ver">v${escapeHtml(web.version ?? web.versionName ?? '-')}</span>
        </div>
        <div class="meta">
          ${web.size ? `<span class="tag">${formatBytes(web.size)}</span>` : ''}
          <span class="tag">${escapeHtml(web.track || channel)}</span>
        </div>
        <div class="actions">
          <a class="btn primary" href="${escapeHtml(web.downloadUrl || web.url)}"${webFile ? ` download="${escapeHtml(webFile)}"` : ''}>下载静态包 (.tar.gz)</a>
          ${web.latestUrl ? `<a class="btn ghost" href="${escapeHtml(web.latestUrl)}"${webFile ? ` download="${escapeHtml(webFile)}"` : ''}>最新链接</a>` : ''}
          <a class="btn ghost" href="${escapeHtml(domain)}/web.json">web.json</a>
        </div>
        ${renderShaLine('SHA-256', web.sha256)}
      </article>`
    : '';

  const showcaseSection = hasSiteAssets
    ? `<section class="section" id="showcase">
        <div class="section-head">
          <span class="eyebrow">界面预览</span>
          <h2>为多智能体协作重新打磨的每一屏</h2>
          <p>点击任意截图可放大查看高清细节。</p>
        </div>
        <div class="tabs" role="tablist" aria-label="界面预览切换">
          <button type="button" class="tab active" data-tab="desktop">桌面工作台</button>
          <button type="button" class="tab" data-tab="canvas">交互式画布</button>
          <button type="button" class="tab" data-tab="host-ui">Host 控制台</button>
          <button type="button" class="tab" data-tab="connectors">连接器与 CUA</button>
          <button type="button" class="tab" data-tab="usage">用量与成本</button>
          <button type="button" class="tab" data-tab="ecosystem">形象与插件</button>
        </div>
        <div class="stage">
          <figure class="panel active" data-panel="desktop">
            <div class="shot-frame">
              <img src="${escapeHtml(asset('desktop-chat.png'))}" alt="RokBot 桌面工作台" loading="lazy" class="zoomable" data-caption="桌面工作台 — 三栏原生布局、Bot 间协作记录、上下文窗口与用量一览" />
            </div>
            <figcaption>三栏原生布局，实时展示 Bot 间协作动态、上下文窗口占比与今日用量。</figcaption>
          </figure>
          <figure class="panel" data-panel="canvas">
            <div class="shot-frame">
              <img src="${escapeHtml(asset('canvas-share.png'))}" alt="RokBot 交互式画布" loading="lazy" class="zoomable" data-caption="交互式画布 — 沙盒实时渲染可视化看板，支持私密或公开链接分享" />
            </div>
            <figcaption>沙盒实时渲染富交互看板，支持仅自己可见或生成公开链接一键分享。</figcaption>
          </figure>
          <figure class="panel" data-panel="host-ui">
            <div class="shot-frame">
              <img src="${escapeHtml(asset('host-overview.png'))}" alt="RokBot Host 管理控制台" loading="lazy" class="zoomable" data-caption="Host 控制台 — 单机 SQLite 自托管、实时 Token 统计、OAuth 多模型热切换" />
            </div>
            <figcaption>轻量自托管内核与管理后台，总览请求量、缓存命中率与多租户权限。</figcaption>
          </figure>
          <figure class="panel" data-panel="connectors">
            <div class="shot-frame">
              <img src="${escapeHtml(asset('host-connectors.png'))}" alt="RokBot 连接器与 CUA" loading="lazy" class="zoomable" data-caption="连接器与 CUA — 集成 Gmail / Drive / Notion / GitHub / Slack / MCP 与桌面视觉操控" />
            </div>
            <figcaption>统一管理 Gmail、Google Drive、Notion、GitHub、Slack、MCP 服务与桌面 CUA 驱动。</figcaption>
          </figure>
          <figure class="panel" data-panel="usage">
            <div class="shot-frame">
              <img src="${escapeHtml(asset('usage-analytics.png'))}" alt="RokBot 用量与成本统计" loading="lazy" class="zoomable" data-caption="用量与成本 — 缓存命中率、每小时趋势与单 Bot 模型调用明细" />
            </div>
            <figcaption>按今天 / 7 天 / 30 天维度透视 Token 构成、模型分布与每笔调用延迟。</figcaption>
          </figure>
          <figure class="panel" data-panel="ecosystem">
            <div class="two-up">
              <div class="shot-frame">
                <img src="${escapeHtml(asset('avatar-studio.png'))}" alt="RokBot 灵动头像定制" loading="lazy" class="zoomable" data-caption="灵动头像定制 — 20+ 有机形态与多种视觉风格实时预览" />
              </div>
              <div class="shot-frame">
                <img src="${escapeHtml(asset('web-plugins.png'))}" alt="RokBot 插件市场" loading="lazy" class="zoomable" data-caption="插件市场 — 声明式 UI 槽位、主题变量与斜杠命令扩展" />
              </div>
            </div>
            <figcaption>20+ 灵动有机形态头像定制，搭配声明式 UI 槽位与主题插件市场。</figcaption>
          </figure>
        </div>
      </section>

      <section class="section" id="mobile">
        <div class="section-head">
          <span class="eyebrow">原生移动端</span>
          <h2>iOS 与 Android，一致的细腻手感</h2>
          <p>原生 SwiftUI 与 Jetpack Compose 打造，支持流式回复、语音通话卡片、富文本交互与增量热更新。</p>
        </div>
        <div class="phone-grid">
          <figure class="phone-card">
            <div class="phone-bezel">
              <img src="${escapeHtml(asset('ios-chat.png'))}" alt="iOS 原生对话界面" loading="lazy" class="zoomable" data-caption="iOS 原生对话 — 沉浸式气泡、语音通话回执卡片与丝滑滚动" />
            </div>
            <figcaption><strong>iOS 原生对话</strong><span>语音通话卡片与富文本排版</span></figcaption>
          </figure>
          <figure class="phone-card">
            <div class="phone-bezel">
              <img src="${escapeHtml(asset('android-chat.png'))}" alt="Android 原生对话界面" loading="lazy" class="zoomable" data-caption="Android 原生对话 — 实时流式响应、触感反馈与 RBDELTA1 增量更新" />
            </div>
            <figcaption><strong>Android 原生对话</strong><span>流式响应与零抖动定位</span></figcaption>
          </figure>
          <figure class="phone-card">
            <div class="phone-bezel">
              <img src="${escapeHtml(asset('android-shapes.png'))}" alt="Android 灵动 Bot 形态选择" loading="lazy" class="zoomable" data-caption="Android 新建 Bot — 20+ 灵动有机形态与专属配色" />
            </div>
            <figcaption><strong>20+ 灵动 Bot 形态</strong><span>多种材质与配色实时预览</span></figcaption>
          </figure>
        </div>
      </section>`
    : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>RokBot — 全平台原生多智能体工作台</title>
  <meta name="description" content="${isHostOffline ? 'RokBot 是全平台原生多智能体协作工作台，覆盖 macOS、Windows、Linux、iOS、Android 与 Web，兼容旧版 Host（新版 Host 仍在开发中），支持 RBDELTA1 增量更新。' : 'RokBot 是全平台原生多智能体协作工作台，覆盖 macOS、Windows、Linux、iOS、Android、Web 与自托管 Host 服务端，支持 RBDELTA1 增量更新。'}" />
  <meta property="og:title" content="RokBot — 全平台原生多智能体工作台" />
  <meta property="og:description" content="${isHostOffline ? '你的专属多智能体团队，全平台原生直达。下载桌面端或移动端客户端，请继续使用旧版 Host（新版开发中）。' : '你的专属多智能体团队，全平台原生直达。下载桌面端、移动端或一键部署自托管 Host 服务端。'}" />
  <link rel="canonical" href="${escapeHtml(domain)}/" />
  ${hasSiteAssets ? `<meta property="og:image" content="${escapeHtml(asset('desktop-chat.png'))}" />` : ''}
  ${faviconTag}
  <style>
    :root {
      color-scheme: light;
      --bg: #fafafb;
      --bg-elev: #ffffff;
      --bg-soft: #f2f2f5;
      --bg-nav: rgba(250, 250, 251, 0.82);
      --text: #0f0f12;
      --text-2: #52525b;
      --muted: #71717a;
      --border: #e4e4e7;
      --border-soft: rgba(15, 15, 18, 0.08);
      --accent: #0f0f12;
      --accent-text: #ffffff;
      --term-bg: #111114;
      --term-text: #f4f4f5;
      --term-muted: #a1a1aa;
      --shadow-lg: 0 24px 64px -20px rgba(0, 0, 0, 0.16), 0 4px 16px -4px rgba(0, 0, 0, 0.06);
      --shadow-md: 0 12px 32px -12px rgba(0, 0, 0, 0.12);
    }
    html[data-theme="dark"] {
      color-scheme: dark;
      --bg: #09090b;
      --bg-elev: #121215;
      --bg-soft: #1c1c21;
      --bg-nav: rgba(9, 9, 11, 0.78);
      --text: #f4f4f5;
      --text-2: #c4c4cc;
      --muted: #93939f;
      --border: #27272c;
      --border-soft: rgba(255, 255, 255, 0.09);
      --accent: #f4f4f5;
      --accent-text: #09090b;
      --term-bg: #141418;
      --term-text: #f4f4f5;
      --term-muted: #a1a1aa;
      --shadow-lg: 0 24px 64px -20px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(255, 255, 255, 0.06);
      --shadow-md: 0 12px 32px -12px rgba(0, 0, 0, 0.55);
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }
    a { color: inherit; }
    .container { max-width: 1120px; margin: 0 auto; padding: 0 20px; }

    /* Sticky glass navbar */
    .nav {
      position: sticky; top: 0; z-index: 40;
      background: var(--bg-nav);
      backdrop-filter: saturate(180%) blur(18px);
      -webkit-backdrop-filter: saturate(180%) blur(18px);
      border-bottom: 1px solid var(--border-soft);
    }
    .nav-inner {
      height: 62px; display: flex; align-items: center; justify-content: space-between; gap: 16px;
    }
    .brand {
      display: inline-flex; align-items: center; gap: 10px;
      text-decoration: none; font-weight: 700; font-size: 16px; letter-spacing: -0.02em;
    }
    .brand img { width: 30px; height: 30px; border-radius: 8px; display: block; box-shadow: 0 2px 8px rgba(0,0,0,0.12); }
    .brand-dot {
      width: 28px; height: 28px; border-radius: 8px; background: var(--accent); color: var(--accent-text);
      display: inline-flex; align-items: center; justify-content: center; font-weight: 800; font-size: 14px;
    }
    .nav-links { display: flex; align-items: center; gap: 22px; font-size: 13.5px; color: var(--text-2); }
    .nav-links a { text-decoration: none; transition: color 0.15s; }
    .nav-links a:hover { color: var(--text); }
    .nav-right { display: flex; align-items: center; gap: 8px; }
    .icon-btn {
      width: 34px; height: 34px; border-radius: 999px; border: 1px solid var(--border);
      background: var(--bg-elev); color: var(--text); cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; font-size: 14px;
    }
    .icon-btn:hover { background: var(--bg-soft); }

    /* Buttons */
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      height: 38px; padding: 0 16px; border-radius: 999px; font-size: 13.5px; font-weight: 600;
      text-decoration: none; border: 1px solid var(--border); background: var(--bg-elev); color: var(--text);
      cursor: pointer; transition: transform 0.12s, background 0.15s, opacity 0.15s; white-space: nowrap;
    }
    .btn:hover { background: var(--bg-soft); }
    .btn:active { transform: scale(0.98); }
    .btn.primary { background: var(--accent); color: var(--accent-text); border-color: var(--accent); }
    .btn.primary:hover { opacity: 0.88; background: var(--accent); }
    .btn.ghost { background: transparent; }
    .btn.lg { height: 44px; padding: 0 22px; font-size: 14.5px; }
    .btn.sm { height: 32px; padding: 0 14px; font-size: 12.5px; }

    /* Hero */
    .hero { padding: 64px 0 40px; text-align: center; }
    .hero-badge {
      display: inline-flex; align-items: center; gap: 8px; padding: 5px 14px;
      border-radius: 999px; border: 1px solid var(--border); background: var(--bg-elev);
      font-size: 12.5px; color: var(--text-2); margin-bottom: 22px;
    }
    .hero-badge .dot { width: 7px; height: 7px; border-radius: 999px; background: #16a34a; }
    .hero h1 {
      margin: 0 auto 18px; max-width: 780px;
      font-size: clamp(32px, 5.4vw, 56px); line-height: 1.09; letter-spacing: -0.035em; font-weight: 760;
    }
    .hero-lead {
      margin: 0 auto 30px; max-width: 620px; font-size: clamp(15px, 1.9vw, 18px); color: var(--text-2);
    }
    .hero-cta { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; margin-bottom: 44px; }
    .hero-shot {
      position: relative; border-radius: 20px; overflow: hidden;
      border: 1px solid var(--border-soft); background: var(--bg-elev); box-shadow: var(--shadow-lg);
      max-width: 1020px; margin: 0 auto;
    }
    .hero-shot img { width: 100%; height: auto; display: block; cursor: zoom-in; }

    /* Features */
    .features {
      display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px;
      margin: 56px 0 12px;
    }
    .feat-card {
      background: var(--bg-elev); border: 1px solid var(--border); border-radius: 18px; padding: 20px;
    }
    .feat-icon {
      width: 34px; height: 34px; border-radius: 10px; background: var(--bg-soft);
      display: flex; align-items: center; justify-content: center; font-size: 16px; margin-bottom: 12px;
    }
    .feat-card h3 { margin: 0 0 6px; font-size: 15px; letter-spacing: -0.01em; }
    .feat-card p { margin: 0; font-size: 13px; color: var(--muted); }

    /* Section header */
    .section { padding: 68px 0 8px; }
    .section-head { text-align: center; max-width: 640px; margin: 0 auto 28px; }
    .eyebrow {
      display: inline-block; font-size: 12px; font-weight: 600; letter-spacing: 0.06em;
      text-transform: uppercase; color: var(--muted); margin-bottom: 8px;
    }
    .section-head h2 { margin: 0 0 10px; font-size: clamp(24px, 3.2vw, 34px); letter-spacing: -0.025em; }
    .section-head p { margin: 0; color: var(--text-2); font-size: 15px; }

    /* Interactive showcase tabs */
    .tabs {
      display: flex; flex-wrap: wrap; justify-content: center; gap: 6px;
      padding: 5px; border-radius: 999px; background: var(--bg-soft); border: 1px solid var(--border-soft);
      width: fit-content; max-width: 100%; margin: 0 auto 24px;
    }
    .tab {
      border: 0; background: transparent; color: var(--text-2); font-size: 13px; font-weight: 600;
      padding: 8px 15px; border-radius: 999px; cursor: pointer; transition: all 0.16s;
    }
    .tab:hover { color: var(--text); }
    .tab.active { background: var(--bg-elev); color: var(--text); box-shadow: 0 1px 4px rgba(0,0,0,0.08); }
    .stage { max-width: 1020px; margin: 0 auto; }
    .panel { display: none; margin: 0; animation: fadeUp 0.24s ease; }
    .panel.active { display: block; }
    @keyframes fadeUp { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
    .shot-frame {
      border-radius: 18px; overflow: hidden; border: 1px solid var(--border-soft);
      background: var(--bg-elev); box-shadow: var(--shadow-md);
    }
    .shot-frame img { width: 100%; height: auto; display: block; cursor: zoom-in; }
    .two-up { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    .panel figcaption { text-align: center; margin-top: 14px; font-size: 13.5px; color: var(--muted); }

    /* Mobile gallery */
    .phone-grid {
      display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 22px;
      max-width: 900px; margin: 0 auto;
    }
    .phone-card { margin: 0; text-align: center; }
    .phone-bezel {
      background: #141417; padding: 10px; border-radius: 34px;
      box-shadow: var(--shadow-lg); border: 1px solid rgba(255,255,255,0.12);
    }
    .phone-bezel img {
      width: 100%; aspect-ratio: 9 / 19.5; object-fit: cover; object-position: top;
      border-radius: 25px; display: block; cursor: zoom-in; background: #fff;
    }
    .phone-card figcaption { margin-top: 14px; display: flex; flex-direction: column; gap: 2px; }
    .phone-card figcaption strong { font-size: 14.5px; }
    .phone-card figcaption span { font-size: 12.5px; color: var(--muted); }

    /* Host deployment terminal */
    .host-box {
      background: var(--term-bg); color: var(--term-text); border-radius: 24px;
      padding: 32px; border: 1px solid rgba(255,255,255,0.08); box-shadow: var(--shadow-lg);
      display: grid; grid-template-columns: 1.05fr 1.15fr; gap: 28px; align-items: center;
    }
    .host-box h3 { margin: 0 0 8px; font-size: 24px; letter-spacing: -0.02em; }
    .host-box p { margin: 0 0 18px; color: var(--term-muted); font-size: 14px; }
    .host-feats { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 20px; }
    .host-tag {
      font-size: 12px; padding: 4px 10px; border-radius: 999px;
      background: rgba(255,255,255,0.08); color: #e4e4e7;
    }
    .host-box .btn.term-primary { background: #fff; color: #09090b; border-color: #fff; }
    .host-box .btn.term-ghost { background: transparent; color: #f4f4f5; border-color: rgba(255,255,255,0.22); }
    .host-box .btn.term-ghost:hover { background: rgba(255,255,255,0.1); }
    .term-panel {
      background: rgba(0,0,0,0.45); border: 1px solid rgba(255,255,255,0.12);
      border-radius: 16px; padding: 18px;
    }
    .term-top {
      display: flex; align-items: center; justify-content: space-between;
      margin-bottom: 12px; font-size: 12px; color: var(--term-muted);
    }
    .term-dots { display: flex; gap: 6px; }
    .term-dots span { width: 9px; height: 9px; border-radius: 999px; background: rgba(255,255,255,0.22); }
    .term-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
      font-size: 12.5px; line-height: 1.65; color: #f4f4f5;
      overflow-x: auto; white-space: pre-wrap; word-break: break-all; margin: 0;
    }
    .term-muted { color: #71717a; }
    .copy-btn {
      font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 999px;
      border: 1px solid rgba(255,255,255,0.2); background: rgba(255,255,255,0.08);
      color: #fff; cursor: pointer;
    }
    .copy-btn:hover { background: rgba(255,255,255,0.18); }

    /* Downloads grid */
    .dl-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    .dl-card {
      background: var(--bg-elev); border: 1px solid var(--border); border-radius: 20px; padding: 22px;
      display: flex; flex-direction: column;
    }
    .dl-card.featured { border-color: var(--text); }
    .dl-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
    .dl-title-wrap { display: flex; align-items: center; gap: 12px; }
    .os-badge {
      width: 44px; height: 44px; border-radius: 12px; background: var(--bg-soft); color: var(--text);
      font-size: 12px; font-weight: 700; display: flex; align-items: center; justify-content: center; flex-shrink: 0;
    }
    .os-badge.dark { background: var(--accent); color: var(--accent-text); }
    .dl-card h3 { margin: 0; font-size: 17px; letter-spacing: -0.015em; }
    .dl-sub { margin: 2px 0 0; font-size: 12.5px; color: var(--muted); }
    .pill-ver {
      padding: 4px 10px; border-radius: 999px; background: var(--bg-soft);
      font-size: 12px; font-weight: 600; white-space: nowrap;
    }
    .meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 14px; }
    .tag {
      padding: 3px 9px; border-radius: 999px; border: 1px solid var(--border-soft);
      font-size: 11.5px; color: var(--text-2); background: var(--bg);
    }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
    .sha-row {
      margin-top: 14px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      font-size: 11.5px; color: var(--muted);
    }
    .sha-label { font-weight: 600; }
    .sha-val {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px;
      padding: 2px 6px; border-radius: 6px; background: var(--bg-soft); color: var(--text-2);
    }
    .copy-mini {
      border: 1px solid var(--border); background: transparent; color: var(--text-2);
      font-size: 11px; padding: 2px 8px; border-radius: 999px; cursor: pointer;
    }
    .copy-mini:hover { background: var(--bg-soft); color: var(--text); }
    .delta-block { margin-top: 12px; border-top: 1px solid var(--border-soft); padding-top: 10px; font-size: 12.5px; }
    .delta-block summary { cursor: pointer; color: var(--text-2); font-weight: 600; user-select: none; }
    .table-wrap { overflow-x: auto; margin-top: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { text-align: left; padding: 7px 6px; border-bottom: 1px solid var(--border-soft); white-space: nowrap; }
    th { color: var(--muted); font-weight: 500; }
    tr:last-child td { border-bottom: 0; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .badge-save { padding: 1px 6px; border-radius: 999px; background: var(--bg-soft); font-weight: 600; font-size: 10.5px; margin-left: 4px; }
    .inline-link { color: var(--text); font-weight: 600; text-decoration: none; }
    .inline-link:hover { text-decoration: underline; }

    /* Release notes & feed config */
    .info-grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 16px; }
    .info-card {
      background: var(--bg-elev); border: 1px solid var(--border); border-radius: 20px; padding: 22px;
    }
    .info-card h3 { margin: 0 0 8px; font-size: 16px; }
    .info-card p { margin: 0; font-size: 13.5px; color: var(--text-2); }
    .notes-body { margin-top: 10px; font-size: 13.5px; color: var(--text-2); white-space: pre-wrap; line-height: 1.65; }
    .feed-row {
      margin-top: 12px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      padding: 10px 12px; border-radius: 12px; background: var(--bg-soft);
    }
    .feed-row code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; flex: 1; min-width: 180px; word-break: break-all; }
    .manifest-links { margin-top: 14px; display: flex; flex-wrap: wrap; gap: 6px; }
    .manifest-links a {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px;
      padding: 4px 9px; border-radius: 8px; background: var(--bg-soft); text-decoration: none; color: var(--text-2);
    }
    .manifest-links a:hover { color: var(--text); }

    .dl-offline-note { margin: 14px 0 0; font-size: 13px; color: var(--text-2); line-height: 1.6; }
    .pill-dev { background: rgba(245, 158, 11, 0.14); color: #b45309; }
    html[data-theme="dark"] .pill-dev { background: rgba(245, 158, 11, 0.2); color: #fbbf24; }
    .tag-warn { border-color: rgba(245, 158, 11, 0.35); background: rgba(245, 158, 11, 0.08); color: #b45309; }
    html[data-theme="dark"] .tag-warn { border-color: rgba(251, 191, 36, 0.35); background: rgba(245, 158, 11, 0.12); color: #fbbf24; }
    .host-offline-card {
      background: var(--bg-elev); border: 1px solid rgba(245, 158, 11, 0.38); border-radius: 24px;
      padding: 32px; box-shadow: var(--shadow-md); max-width: 820px; margin: 0 auto; text-align: center;
    }
    .host-offline-badge {
      display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 999px;
      background: rgba(245, 158, 11, 0.14); color: #b45309; font-size: 12px; font-weight: 700; margin-bottom: 14px;
    }
    html[data-theme="dark"] .host-offline-badge { background: rgba(245, 158, 11, 0.2); color: #fbbf24; }
    .host-offline-card h3 { margin: 0 0 10px; font-size: 24px; letter-spacing: -0.02em; }
    .host-offline-card p { margin: 0 auto; max-width: 640px; font-size: 14.5px; color: var(--text-2); line-height: 1.7; }

    /* Footer */
    footer {
      margin-top: 72px; border-top: 1px solid var(--border-soft); padding: 28px 0 44px;
      color: var(--muted); font-size: 13px;
    }
    .footer-inner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }

    /* Lightbox */
    .lightbox {
      position: fixed; inset: 0; z-index: 100; background: rgba(0, 0, 0, 0.86);
      backdrop-filter: blur(8px); display: none; flex-direction: column;
      align-items: center; justify-content: center; padding: 24px;
    }
    .lightbox.open { display: flex; }
    .lightbox img { max-width: min(94vw, 1360px); max-height: 82vh; border-radius: 14px; box-shadow: 0 24px 80px rgba(0,0,0,0.5); }
    .lightbox-cap { margin-top: 14px; color: #e4e4e7; font-size: 13.5px; text-align: center; max-width: 720px; }
    .lightbox-close {
      position: absolute; top: 18px; right: 20px; width: 38px; height: 38px; border-radius: 999px;
      border: 1px solid rgba(255,255,255,0.22); background: rgba(255,255,255,0.12);
      color: #fff; font-size: 20px; cursor: pointer; display: flex; align-items: center; justify-content: center;
    }

    @media (max-width: 900px) {
      .features { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .host-box { grid-template-columns: 1fr; }
      .dl-grid, .info-grid, .two-up { grid-template-columns: 1fr; }
      .phone-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
      .nav-links { display: none; }
    }
    @media (max-width: 600px) {
      .hero { padding: 40px 0 24px; }
      .features { grid-template-columns: 1fr; }
      .phone-grid { grid-template-columns: 1fr; max-width: 280px; }
      .host-box { padding: 22px; }
    }
  </style>
</head>
<body>
  <header class="nav">
    <div class="container nav-inner">
      <a class="brand" href="#">
        ${logoSrc ? `<img src="${escapeHtml(logoSrc)}" alt="RokBot Logo" />` : '<span class="brand-dot">R</span>'}
        <span>RokBot</span>
      </a>
      <nav class="nav-links" aria-label="主导航">
        ${hasSiteAssets ? '<a href="#showcase">界面预览</a><a href="#mobile">移动端</a>' : ''}
        <a href="#host">Host 服务端</a>
        <a href="#downloads">全平台下载</a>
        <a href="#changelog">更新日志</a>
      </nav>
      <div class="nav-right">
        <button type="button" class="icon-btn" id="theme-toggle" title="切换深浅色" aria-label="切换深浅色">◐</button>
        <a class="btn primary sm" href="#downloads">立即下载</a>
      </div>
    </div>
  </header>

  <main class="container">
    <section class="hero">
      <div class="hero-badge">
        <span class="dot"></span>
        <span>${escapeHtml(versionParts.join(' · ') || '全平台最新版本')}</span>
      </div>
      <h1>你的专属多智能体团队<br/>全平台原生直达</h1>
      <p class="hero-lead">${isHostOffline ? '覆盖 macOS、Windows、Linux、iOS、Android 与 Web 全平台客户端；新版 Host 仍在开发中，请继续使用旧版 Host。支持原生实时语音、交互式画布、MCP 连接器、桌面视觉操控与 RBDELTA1 增量热更新。' : '覆盖 macOS、Windows、Linux、iOS、Android、Web 与自托管 Host 服务端。原生实时语音、交互式画布、MCP 连接器、桌面视觉操控与 RBDELTA1 增量热更新。'}</p>
      <div class="hero-cta">
        <a class="btn primary lg" id="smart-cta" href="#downloads">下载客户端</a>
        <a class="btn lg" href="#host">${isHostOffline ? 'Host 服务端说明' : '部署 Host 服务端'}</a>
        <a class="btn ghost lg" href="#downloads">查看全部下载 ↓</a>
      </div>
      ${hasSiteAssets ? `<div class="hero-shot"><img src="${escapeHtml(asset('desktop-chat.png'))}" alt="RokBot 桌面端界面预览" class="zoomable" data-caption="RokBot 桌面端 — 三栏原生多智能体工作台" /></div>` : ''}
    </section>

    <section class="features" aria-label="核心特性">
      <div class="feat-card">
        <div class="feat-icon">✦</div>
        <h3>多 Bot 协作与实时语音</h3>
        <p>支持 Bot 间协作委派、协作记录回溯、群聊轮询与低延迟实时语音通话卡片。</p>
      </div>
      <div class="feat-card">
        <div class="feat-icon">▦</div>
        <h3>交互式画布与分享</h3>
        <p>沙盒实时渲染可视化看板、报告与微应用，支持仅自己可见或公开链接分享。</p>
      </div>
      <div class="feat-card">
        <div class="feat-icon">⌘</div>
        <h3>自托管 Host 内核</h3>
        <p>Node.js + SQLite 单机部署，OAuth 多模型热切换、MCP/CUA 驱动与插件扩展无需重启。</p>
      </div>
      <div class="feat-card">
        <div class="feat-icon">⚡</div>
        <h3>全球分发与增量更新</h3>
        <p>Cloudflare CDN + R2 全球加速、Range 断点续传与 RBDELTA1 差分补丁，小流量秒级升级。</p>
      </div>
    </section>

    ${showcaseSection}

    ${isHostOffline
      ? `<section class="section" id="host">
      <div class="section-head">
        <span class="eyebrow">Host 服务端说明</span>
        <h2>请使用旧版 Host</h2>
      </div>
      <div class="host-offline-card" role="status">
        <span class="host-offline-badge">开发中 · 暂已下线</span>
        <h3>请使用旧版 Host</h3>
        <p>请使用旧版 Host，新版 Host 还在开发中，已从更新页面暂时下线。当前全平台客户端（macOS、Windows、Linux、Android、iOS、Web）均兼容旧版 Host，请继续使用旧版 Host 服务端；待新版稳定后将重新开放下载。</p>
      </div>
    </section>`
      : `<section class="section" id="host">
      <div class="section-head">
        <span class="eyebrow">自托管服务端</span>
        <h2>一条命令部署你的 RokBot Host</h2>
        <p>所有对话、记忆、连接器密钥与用量数据均保存在你自己的机器上（SQLite WAL）。</p>
      </div>
      <div class="host-box">
        <div>
          <h3>RokBot Host v${escapeHtml(host?.version ?? host?.versionName ?? '0.1.2')}</h3>
          <p>独立打包服务端内核，${host?.includesWebUi ? '已内置 Web UI 与 Admin 管理控制台' : '支持挂载 Web UI 静态包'}。自动保留已有 <code>.data</code> 数据目录，支持热更新客户端版本源。</p>
          <div class="host-feats">
            <span class="host-tag">Node.js &gt;= 22</span>
            <span class="host-tag">SQLite WAL</span>
            <span class="host-tag">内置 Admin 后台</span>
            <span class="host-tag">SHA-256 校验</span>
          </div>
          <div class="actions">
            ${host ? `<a class="btn term-primary" href="${escapeHtml(host.downloadUrl || host.url)}"${hostFile ? ` download="${escapeHtml(hostFile)}"` : ''}>下载 Host 安装包</a>` : ''}
            <a class="btn term-ghost" href="${escapeHtml(domain)}/install-host.sh">查看安装脚本</a>
            <a class="btn term-ghost" href="${escapeHtml(domain)}/host.json">host.json</a>
          </div>
        </div>
        <div class="term-panel">
          <div class="term-top">
            <div class="term-dots"><span></span><span></span><span></span></div>
            <button type="button" class="copy-btn" data-copy="${escapeHtml(installCmd)}">复制命令</button>
          </div>
          <pre class="term-code"><span class="term-muted"># 一键安装或升级到最新 Host（默认目录 ~/.rokbot-host）</span>
${escapeHtml(installCmd)}

<span class="term-muted"># 启动服务端（内置 /web/ 工作台与 /admin/ 控制台）</span>
cd ~/.rokbot-host &amp;&amp; ./start.sh --port 18990 --host 0.0.0.0</pre>
        </div>
      </div>
    </section>`}

    <section class="section" id="downloads">
      <div class="section-head">
        <span class="eyebrow">全平台下载中心</span>
        <h2>选择你的设备与运行环境</h2>
        <p>所有安装包均带版本号命名、SHA-256 完整性校验，移动端与桌面端支持增量更新。</p>
      </div>
      <div class="dl-grid">
        ${macCard}
        ${winCard}
        ${linuxCard}
        ${androidCard}
        ${iosCard}
        ${webCard}
        ${hostCard}
      </div>
    </section>

    <section class="section" id="changelog">
      <div class="info-grid">
        <div class="info-card">
          <h3>最新更新说明</h3>
          <p>发布于 ${escapeHtml(publishedAt.slice(0, 19).replace('T', ' '))} UTC · 渠道 ${escapeHtml(channel)}</p>
          <div class="notes-body">${escapeHtml(releaseNotes || '持续优化跨端体验、稳定性与交互细节。')}</div>
        </div>
        <div class="info-card">
          <h3>Host 更新源配置</h3>
          <p>在「设置 → 关于与更新 → Host 更新后端」填写以下地址，保存后即时生效（无需重启 Host）：</p>
          <div class="feed-row">
            <code>${escapeHtml(domain)}</code>
            <button type="button" class="copy-mini" data-copy="${escapeHtml(domain)}">复制</button>
          </div>
          <div class="manifest-links">
            <a href="${escapeHtml(domain)}/android.json">android.json</a>
            <a href="${escapeHtml(domain)}/ios.json">ios.json</a>
            <a href="${escapeHtml(domain)}/mac.json">mac.json</a>
            <a href="${escapeHtml(domain)}/win.json">win.json</a>
            <a href="${escapeHtml(domain)}/linux.json">linux.json</a>
            ${isHostOffline ? '' : `<a href="${escapeHtml(domain)}/host.json">host.json</a>`}
            <a href="${escapeHtml(domain)}/web.json">web.json</a>
            <a href="${escapeHtml(domain)}/releases.json">releases.json</a>
          </div>
        </div>
      </div>
    </section>
  </main>

  <footer>
    <div class="container footer-inner">
      <span>© ${new Date(publishedAt).getUTCFullYear()} RokBot · 全平台原生多智能体工作台</span>
      <span>Cloudflare Edge CDN + R2 全球分发 · 支持 Range 断点续传与 RBDELTA1 差分更新</span>
    </div>
  </footer>

  <div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="高清截图预览">
    <button type="button" class="lightbox-close" id="lightbox-close" aria-label="关闭">×</button>
    <img id="lightbox-img" src="" alt="" />
    <div class="lightbox-cap" id="lightbox-cap"></div>
  </div>

  <script>
    (function () {
      var root = document.documentElement;
      var saved = null;
      try { saved = localStorage.getItem('rokbot_site_theme'); } catch (e) {}
      var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      root.setAttribute('data-theme', saved || (prefersDark ? 'dark' : 'light'));
      var themeBtn = document.getElementById('theme-toggle');
      if (themeBtn) {
        themeBtn.addEventListener('click', function () {
          var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
          root.setAttribute('data-theme', next);
          try { localStorage.setItem('rokbot_site_theme', next); } catch (e) {}
        });
      }

      // Smart OS-aware primary CTA
      var cta = document.getElementById('smart-cta');
      if (cta) {
        var ua = navigator.userAgent || '';
        var target = null;
        if (/Android/i.test(ua) && document.getElementById('dl-android')) {
          target = { href: '#dl-android', label: '下载 Android APK' };
        } else if (/iPhone|iPad|iPod/i.test(ua) && document.getElementById('dl-ios')) {
          target = { href: '#dl-ios', label: '下载 iOS IPA' };
        } else if (/Macintosh|Mac OS X/i.test(ua) && document.getElementById('dl-mac')) {
          target = { href: '#dl-mac', label: '下载 macOS DMG' };
        } else if (/Windows/i.test(ua) && document.getElementById('dl-win')) {
          target = { href: '#dl-win', label: '下载 Windows 版' };
        } else if (/Linux/i.test(ua) && !/Android/i.test(ua) && document.getElementById('dl-linux')) {
          target = { href: '#dl-linux', label: '下载 Linux 版' };
        }
        if (target) {
          cta.href = target.href;
          cta.textContent = target.label;
        }
      }

      // Showcase tabs
      var tabs = document.querySelectorAll('.tab');
      var panels = document.querySelectorAll('.panel');
      tabs.forEach(function (tab) {
        tab.addEventListener('click', function () {
          var key = tab.getAttribute('data-tab');
          tabs.forEach(function (t) { t.classList.toggle('active', t === tab); });
          panels.forEach(function (p) { p.classList.toggle('active', p.getAttribute('data-panel') === key); });
        });
      });

      // Copy buttons
      document.querySelectorAll('[data-copy]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var text = btn.getAttribute('data-copy') || '';
          var orig = btn.textContent;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
              btn.textContent = '已复制';
              setTimeout(function () { btn.textContent = orig; }, 1400);
            }).catch(function () {});
          }
        });
      });

      // Lightbox
      var lb = document.getElementById('lightbox');
      var lbImg = document.getElementById('lightbox-img');
      var lbCap = document.getElementById('lightbox-cap');
      var lbClose = document.getElementById('lightbox-close');
      function closeLb() {
        lb.classList.remove('open');
        lbImg.src = '';
      }
      document.querySelectorAll('.zoomable').forEach(function (img) {
        img.addEventListener('click', function () {
          lbImg.src = img.currentSrc || img.src;
          lbImg.alt = img.alt || '';
          lbCap.textContent = img.getAttribute('data-caption') || img.alt || '';
          lb.classList.add('open');
        });
      });
      if (lbClose) lbClose.addEventListener('click', closeLb);
      if (lb) lb.addEventListener('click', function (e) { if (e.target === lb) closeLb(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeLb(); });
    })();
  </script>
</body>
</html>
`;
}
