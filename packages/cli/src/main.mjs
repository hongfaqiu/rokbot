import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HostAdminClient } from './lib/host-client.mjs';
import {
  compareSemver,
  dockerComposeDown,
  dockerComposeUp,
  downloadHostBundle,
  findNativeHostEntry,
  isManagedNativeHostEntry,
  logFile,
  probeHealthOnce,
  readNativeHostVersion,
  runNativeHostSubcommand,
  startNativeHost,
  stopNativeHost,
  tailFile,
  validateHostDownloadUrl,
} from './lib/host-runtime.mjs';
import { renderTerminalQr } from './lib/qr.mjs';
import {
  DEFAULT_BOX_IMAGE,
  DEFAULT_HOST_IMAGE,
  DEFAULT_IMAGE_REGISTRY,
  DEFAULT_NATIVE_PORT,
  DEFAULT_TZ,
  discoverLiveOrigin,
  envFilePath,
  renderDockerCompose,
  renderNativeEnv,
  resolveContext,
  resolveDockerImages,
  writeState,
} from './lib/state.mjs';
import {
  askHidden,
  capture,
  checkPortOpen,
  CliError,
  commandExists,
  err,
  fail,
  fmtBytes,
  isInteractive,
  openBrowser,
  out,
  parseFlags,
  parsePort,
  readStdinTrimmed,
  redactSecrets,
  writePrivateFile,
} from './lib/util.mjs';
import {
  cutoverFromDockerContainer,
  defaultTailcatDir,
  ensureTailcatBinary,
  getExternalTailcatStatus,
  installExternalTailcat,
  probeStunNat,
  probeTailcatLink,
  rotateExternalTailcatIdentity,
  startExternalTailcat,
  stopExternalTailcat,
  tailcatPaths,
  uninstallExternalTailcat,
  updateExternalTailcatConfig,
} from './tailcat/manager.mjs';
import { runTui } from './tui/app.mjs';
import { cmdMcp, MCP_HELP } from './mcp/manager.mjs';

const PKG_JSON_PATH = fileURLToPath(new URL('../package.json', import.meta.url));

export function cliVersion() {
  try {
    return JSON.parse(fs.readFileSync(PKG_JSON_PATH, 'utf8')).version || '0.2.0';
  } catch {
    return '0.2.0';
  }
}

export const CLI_UPGRADE_HINT = 'npm i -g rokbot@latest 或 npx rokbot@latest';

export const MAIN_HELP = `rokbot CLI v${cliVersion()} — RokBot 自部署 CLI、全屏终端 GUI (TUI) 与外部 Tailcat 管理工具

用法：
  rokbot                    在交互式终端中直接打开全屏 GUI (TUI)
  rokbot <命令> [选项]

界面与入口：
  ui | tui | gui            启动全屏终端图形界面（支持 8 大模块与终端二维码）
  web | open                在浏览器打开 Admin 控制台或 WebUI

生命周期：
  init                      初始化 native（免 Docker）/ docker / source 实例
  up                        启动 Host 服务
  down                      停止 Host 服务（保留数据）
  restart                   重启 Host 服务
  status [--json]           查看 CLI、Host、Box 与外部 Tailcat 状态
  logs [host|tailcat]       查看日志（支持 -f --tail N）
  update [all|host|box|cli] [--yes]  默认仅检查；加 --yes 自动更新 Host / Box（CLI 需 npm 手动更新）

配置与管理员：
  admin [status|setup|reset|setup-token] [--help]
  config [show|model|box|network]
  bot [list|model|fallbacks|box]

外部 Tailcat P2P 管理：
  tailcat status|init|install|start|stop|restart|link|qr|probe|nat|config|rotate|cutover|uninstall|logs

编程工具 MCP 桥接（Antigravity / Claude Code / Codex / Cursor / Windsurf / Gemini CLI / VS Code / OpenCode）：
  mcp status|install|uninstall|print-config|serve

诊断与版本：
  doctor [--json]           检查 Node、CLI、Host、Box、Docker、Tailcat 与端口
  version [--json]          汇总 CLI、Host、Web UI 与 Box 的独立版本

全局选项：
  --home <目录>             实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>               指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                显示帮助（可接子命令，如 rokbot admin --help）
  --version                 输出纯 CLI 版本号（兼容脚本；加 --json 输出 JSON）

部分命令支持：
  --json                    JSON 输出（支持 version/status/update/doctor/admin/config/bot/tailcat/mcp）`;

export const TAILCAT_HELP = `用法：rokbot tailcat <子命令> [选项]

管理宿主机外部 Tailcat P2P 节点、OS 自启服务与身份链接。

子命令：
  status                    查看外部 Tailcat 状态、托管方式、endpoints 与心跳
  install                   安装 runner.mjs、配置与 rokbot-tailcat 二进制
  start                     启动外部 Tailcat 节点
  stop                      停止外部 Tailcat 节点（--disable 可同时禁用自启）
  restart                   重启外部 Tailcat 节点
  link                      打印当前 tailcat:// 链接
  qr                        在终端渲染 Unicode 二维码与链接
  probe                     通过临时 forward 客户端端到端探测 /health
  nat                       多 STUN 服务器单 Socket 检测 EIM vs Symmetric NAT
  config                    修改 relay / derp-map / target / virtualPort 配置
  rotate                    轮换外部 Tailcat 身份与链接
  cutover                   从 Docker 容器迁移身份到宿主机外部节点（无损保链）
  uninstall                 卸载 OS 自启服务（默认保留身份密钥）
  logs                      查看脱敏日志

选项：
  --dir <目录>              外部 Tailcat 目录
  --binary <路径>           指定 rokbot-tailcat 二进制路径（install/start/restart/probe/cutover）
  --target <H:P>            本地转发目标地址（默认 127.0.0.1:18990）
  --port <端口>             Tailcat 虚拟端口（默认 8000）
  --relay <H:P>             指定 DERP relay 地址（install/config）
  --derp-map <URL>          指定自定义 DERP map URL（install/config）
  --release-tag <tag>       指定下载的 GitHub Release tag（install）
  --service                 注册 launchd/systemd 自启服务（install）
  --no-download             缺失二进制时不自动下载（install）
  --config-only             仅写入配置与 runner（install）
  --disable                 停止并禁用自启服务（stop）
  --purge                   卸载时同时清除身份密钥（uninstall）
  --container <名称>        指定源 Docker 容器名（cutover）
  -f, --follow              持续跟踪日志输出（logs）
  --tail <N>                显示最近 N 行日志（logs）
  --json                    以 JSON 格式输出结果
  --home <目录>             实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>               指定已运行的 Host 地址（cutover）
  -h, --help                显示帮助`;

export const INIT_HELP = `用法：rokbot init [选项]

初始化 native（免 Docker）/ docker / source 运行实例（不加 --start 时仅生成配置）。

选项：
  --mode <native|docker|source>   部署模式（默认 native）
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --listen <地址>                 Host 监听地址（native 默认 127.0.0.1，docker 默认 0.0.0.0）
  --port <端口>                   Host 监听端口（默认 ${DEFAULT_NATIVE_PORT}）
  --box-mode <模式>               Box 模式（native 默认 host，docker 默认 local）
  --public-url <URL>              对外访问地址
  --tz <时区>                     时区（默认 ${DEFAULT_TZ}）
  --download-host                 native 模式下自动下载 Host 独立包
  --image-registry <ghcr|dockerhub>  docker 模式镜像源（默认 ghcr，可选 dockerhub）
  --host-image <镜像>             docker 模式 Host 镜像（覆盖 --image-registry 默认值）
  --box-image <镜像>              docker 模式 Box 镜像（覆盖 --image-registry 默认值）
  --no-docker-sock                docker 模式不挂载 docker.sock
  --tailcat-public <目录>         挂载外部 Tailcat public 目录
  --start                         初始化完成后立即启动服务
  --dry-run                       仅打印计划配置，不写入磁盘
  -y, --yes                       跳过交互确认
  -h, --help                      显示帮助`;

export const ADMIN_HELP = `用法：rokbot admin <子命令> [选项]

管理首个管理员账号（离线操作，直接读写 Host 数据目录，不经 HTTP）。

子命令：
  status                          查看管理员初始化状态与 setup-token 状态
  setup                           离线初始化首个管理员（需 ROKBOT_ADMIN_PASSWORD 或 --password-stdin）
  reset                           离线重置管理员密码并清除所有管理员会话
  setup-token                     打印（或配合 --regenerate 重新生成）首启 setup token

选项：
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --data <目录>                   Host 数据目录（默认读取实例 .env 的 ROKBOT_DATA_DIR 或 <home>/data）
  --username <用户名>             管理员用户名（默认 admin）
  --display-name <名称>           管理员显示名（仅 setup 使用，默认 Admin）
  --password-stdin                从标准输入读取密码（拒绝明文 --password）
  --regenerate                    重新生成首启 setup token（仅 setup-token 使用）
  --json                          以 JSON 格式输出结果
  -h, --help                      显示帮助`;

export const VERSION_HELP = `用法：rokbot version [选项]

汇总展示 CLI（npm）、Host、Web UI 与 Box 的独立版本与可用更新状态。

选项：
  --offline                       离线模式，跳过 npm registry 与远端 Host 探测
  --json                          以 JSON 格式输出各组件版本信息
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>                     指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                      显示帮助`;

export const UP_HELP = `用法：rokbot up [选项]

启动 RokBot Host 服务（native 或 docker 模式）。

选项：
  --open                          启动后在浏览器打开 Admin 控制台（native 模式）
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>                     指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                      显示帮助`;

export const DOWN_HELP = `用法：rokbot down [选项]

停止 RokBot Host 服务（默认保留实例数据）。

选项：
  --remove                        停止并移除 Docker 容器（仅 docker 模式）
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>                     指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                      显示帮助`;

export const RESTART_HELP = `用法：rokbot restart [选项]

重启 RokBot Host 服务（native 或 docker 模式）。

选项：
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>                     指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                      显示帮助`;

export const STATUS_HELP = `用法：rokbot status [选项]

查看 CLI、Host、初始化状态与外部 Tailcat 运行状态。

选项：
  --qr                            在终端渲染 Admin 控制台访问二维码
  --json                          以 JSON 格式输出结果
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>                     指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                      显示帮助`;

export const LOGS_HELP = `用法：rokbot logs [host|tailcat] [选项]

查看 Host 或外部 Tailcat 日志输出。

参数：
  host                            查看 Host 运行日志（默认）
  tailcat                         查看外部 Tailcat 脱敏日志

选项：
  -f, --follow                    持续跟踪新增日志输出
  --tail <N>                      显示最近 N 行日志（默认 100，或 all）
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  -h, --help                      显示帮助`;

export const UPDATE_HELP = `用法：rokbot update [all|host|box|cli] [选项]

默认仅检查可用更新；传入 --yes 时执行云端 Host / Box 自动更新（CLI 需通过 npm 手动更新）。

参数：
  all                             检查或更新 Host 与 Box，并检查 CLI 版本（默认）
  host                            仅检查或更新 Host 服务
  box                             仅检查或更新 Box 镜像
  cli                             仅检查 CLI（npm）版本并给出手动升级命令

选项：
  --check                         仅检查可用更新，不执行升级（不传 --yes 时默认行为）
  -y, --yes                       确认执行 Host / Box 自动更新（CLI 需通过 npm 手动升级）
  --offline                       跳过 npm registry 联网检查，且不触发远端刷新
  --json                          以 JSON 格式输出结果
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>                     指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                      显示帮助`;

export const DOCTOR_HELP = `用法：rokbot doctor [选项]

检查 Node.js、CLI、Host 服务、Native 独立包、Docker 与外部 Tailcat 健康状态。

选项：
  --json                          以 JSON 格式输出诊断结果
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>                     指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                      显示帮助`;

export const CONFIG_HELP = `用法：rokbot config <子命令> [选项]

查看或修改 Host 运行配置（show / box --mode 在线生效，其余子命令委托本地 Host 离线执行）。

子命令：
  show                            查看脱敏后的模型路由、Box 与网络配置摘要
  model                           添加或更新模型 Provider 与默认路由（离线）
  box                             配置 Box 运行模式与桌面端点（可在线 --mode 或离线配置）
  network                         配置时区、Public URL 与本地工具权限（离线）

选项：
  --mode <none|host|remote>       设置 Box 运行模式
  --data <目录>                   Host 数据目录（离线子命令使用）
  --json                          以 JSON 格式输出结果
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>                     指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                      显示帮助`;

export const BOT_HELP = `用法：rokbot bot <子命令> [参数] [选项]

查看或调整各 Bot 的主备模型路由与 Box 绑定。

子命令：
  list                            列出所有 Bot 及其主备模型配置
  model <botId>                   修改指定 Bot 的主模型或备用模型链
  fallbacks <botId>               修改指定 Bot 的备用模型列表
  box <botId>                     绑定指定 Bot 使用的 Box 实例

选项：
  --primary <profileId>           主模型 Profile ID（model / fallbacks）
  --fallbacks <id1,id2,...>       逗号分隔的备用模型 Profile ID（最多 12 个）
  --box <boxId|default|host|none> 绑定的 Box 目标（box 子命令必填）
  --json                          以 JSON 格式输出结果
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>                     指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                      显示帮助`;

export const UI_HELP = `用法：rokbot ui|tui|gui [选项]

启动全屏终端图形界面 (TUI)，支持 8 大交互模块与终端二维码。

选项：
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>                     指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                      显示帮助`;

export const WEB_HELP = `用法：rokbot web|open [选项]

在系统默认浏览器中打开 RokBot Admin 控制台。

选项：
  --home <目录>                   实例目录（默认 ~/rokbot，或 ROKBOT_HOME）
  --url <URL>                     指定已运行的 Host 地址（默认自动探测 18990）
  -h, --help                      显示帮助`;

export const SUBCOMMAND_HELP = {
  init: INIT_HELP,
  tailcat: TAILCAT_HELP,
  mcp: MCP_HELP,
  admin: ADMIN_HELP,
  version: VERSION_HELP,
  up: UP_HELP,
  down: DOWN_HELP,
  restart: RESTART_HELP,
  status: STATUS_HELP,
  logs: LOGS_HELP,
  update: UPDATE_HELP,
  doctor: DOCTOR_HELP,
  config: CONFIG_HELP,
  bot: BOT_HELP,
  ui: UI_HELP,
  tui: UI_HELP,
  gui: UI_HELP,
  web: WEB_HELP,
  open: WEB_HELP,
};

function hasHelpFlag(argv = []) {
  for (const token of argv) {
    if (token === '--') break;
    if (token === '-h' || token === '--help') return true;
  }
  return false;
}

export function stripCliContextFlags(argv = []) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--') {
      out.push(...argv.slice(i));
      break;
    }
    if (token === '--home' || token === '--url') {
      i += 1;
      continue;
    }
    if (token.startsWith('--home=') || token.startsWith('--url=')) {
      continue;
    }
    out.push(token);
  }
  return out;
}

async function makeClient(values) {
  const ctx = resolveContext({ homeFlag: values.home, urlFlag: values.url });
  if (!values.url && !ctx.state?.url) {
    const live = await discoverLiveOrigin(ctx.origin);
    if (live) ctx.origin = live.origin;
  }
  const client = new HostAdminClient({
    origin: ctx.origin,
    home: ctx.home,
    passwordProvider: async () => (isInteractive() ? await askHidden(`输入 ${ctx.origin} admin 密码`) : ''),
  });
  return { ctx, client };
}

async function cmdInit(argv) {
  if (hasHelpFlag(argv)) {
    out(INIT_HELP);
    return 0;
  }
  const { values } = parseFlags(argv, {
    mode: { type: 'string' },
    'box-mode': { type: 'string' },
    listen: { type: 'string' },
    port: { type: 'string' },
    'public-url': { type: 'string' },
    tz: { type: 'string' },
    'download-host': { type: 'boolean' },
    'image-registry': { type: 'string' },
    'host-image': { type: 'string' },
    'box-image': { type: 'string' },
    'no-docker-sock': { type: 'boolean' },
    'tailcat-public': { type: 'string' },
    start: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    yes: { type: 'boolean' },
  });
  const ctx = resolveContext({ homeFlag: values.home, urlFlag: values.url });
  const mode = (values.mode || 'native').toLowerCase();
  if (!['native', 'docker', 'source'].includes(mode)) fail(`不支持的 --mode: ${mode}`, 2);
  let resolvedImages;
  try {
    resolvedImages = resolveDockerImages({
      imageRegistry: values['image-registry'] || DEFAULT_IMAGE_REGISTRY,
      hostImage: values['host-image'],
      boxImage: values['box-image'],
    });
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e), 2);
  }
  const port = parsePort(values.port, '--port') || DEFAULT_NATIVE_PORT;
  const listen = values.listen || (mode === 'docker' ? '0.0.0.0' : '127.0.0.1');
  const boxMode = values['box-mode'] || (mode === 'docker' ? 'local' : 'host');
  const tz = values.tz || DEFAULT_TZ;
  const publicUrl = values['public-url'] || `http://${listen === '0.0.0.0' ? '127.0.0.1' : listen}:${port}`;

  if (values['dry-run']) {
    out(
      JSON.stringify(
        {
          dryRun: true,
          home: ctx.home,
          mode,
          port,
          listen,
          publicUrl,
          boxMode,
          tz,
          downloadHost: Boolean(values['download-host']),
          ...(mode === 'docker'
            ? {
                imageRegistry: resolvedImages.imageRegistry,
                hostImage: resolvedImages.hostImage,
                boxImage: resolvedImages.boxImage,
              }
            : {}),
        },
        null,
        2,
      ),
    );
    return 0;
  }

  if (mode === 'native') {
    const envContent = renderNativeEnv({
      listen,
      port,
      publicUrl,
      boxMode,
      tz,
      tailcatExternalDir: values['tailcat-public'] || '',
    });
    writePrivateFile(envFilePath(ctx.home), envContent);
    const foundHost = findNativeHostEntry(ctx.home, ctx.state);
    let hostEntry = foundHost?.entry || null;
    let hostEntrySource = foundHost?.source || null;
    if (values['download-host'] || !hostEntry) {
      if (values['download-host']) {
        const dl = await downloadHostBundle(ctx.home, { onProgress: (m) => out(`[init] ${m}`) });
        hostEntry = dl.entry;
        hostEntrySource = 'instance';
        out(`[init] 已下载 Host v${dl.version} (${fmtBytes(dl.size)})`);
      }
    }
    const persistHostEntry =
      hostEntry && !isManagedNativeHostEntry(ctx.home, { entry: hostEntry, source: hostEntrySource })
        ? hostEntry
        : null;
    const nextState = {
      mode: 'native',
      port,
      listen,
      publicUrl,
      boxMode,
      ...(persistHostEntry ? { hostEntry: persistHostEntry } : {}),
    };
    writeState(ctx.home, nextState);
    out(`[init] 已初始化 native 实例：${ctx.home}`);
    if (values.start) {
      const r = await startNativeHost(ctx.home, nextState, { onProgress: (m) => out(`[init] ${m}`) });
      out(`[up] Host 运行中：${r.origin}/admin/ (PID ${r.pid})`);
    }
    return 0;
  }

  if (mode === 'docker') {
    const compose = renderDockerCompose({
      port,
      publicUrl,
      tz,
      imageRegistry: resolvedImages.imageRegistry,
      hostImage: resolvedImages.hostImage || DEFAULT_HOST_IMAGE,
      boxImage: resolvedImages.boxImage || DEFAULT_BOX_IMAGE,
      withDockerSock: !values['no-docker-sock'],
      tailcatPublicDir: values['tailcat-public'] || '',
    });
    writePrivateFile(path.join(ctx.home, 'docker-compose.yml'), compose);
    if (!fs.existsSync(envFilePath(ctx.home))) {
      writePrivateFile(envFilePath(ctx.home), `BOXD_TOKEN=${crypto.randomBytes(24).toString('hex')}\n`);
    }
    writeState(ctx.home, { mode: 'docker', port, publicUrl, imageRegistry: resolvedImages.imageRegistry });
    out(`[init] 已生成 Docker Compose 配置（镜像源: ${resolvedImages.imageRegistry}）：${path.join(ctx.home, 'docker-compose.yml')}`);
    if (values.start) {
      const res = dockerComposeUp(ctx.home);
      if (res.status !== 0) fail(res.stderr || res.stdout || 'docker compose up 失败');
      out(`[up] Docker 服务已启动：${publicUrl}/admin/`);
    }
    return 0;
  }

  out(`[init] source 模式请执行：pnpm install && pnpm --filter @rokbot/host build && rokbot up --home ${ctx.home}`);
  writeState(ctx.home, { mode: 'source', port, publicUrl, boxMode });
  return 0;
}

function resolveNpmRegistryUrl(env = process.env) {
  const raw = env.ROKBOT_NPM_REGISTRY_URL?.trim() || 'https://registry.npmjs.org';
  return validateHostDownloadUrl(raw, { label: 'npm registry 地址' }).replace(/\/+$/, '');
}

/**
 * Best-effort check of the latest published `rokbot` npm version.
 * Never throws and never claims CLI is up-to-date when offline or unreachable.
 */
export async function checkCliNpmUpdate({
  currentVersion = cliVersion(),
  offline = false,
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = 2_000,
} = {}) {
  const envOffline = ['1', 'true', 'yes'].includes(String(env.ROKBOT_CLI_OFFLINE || '').trim().toLowerCase());
  const baseResult = {
    package: 'rokbot',
    currentVersion,
    latestVersion: null,
    updateAvailable: null,
    checkStatus: offline || envOffline ? 'offline' : 'unavailable',
    upgradeHint: CLI_UPGRADE_HINT,
  };
  if (offline || envOffline) {
    return baseResult;
  }
  let registryBase;
  try {
    registryBase = resolveNpmRegistryUrl(env);
  } catch {
    return baseResult;
  }
  try {
    const res = await fetchImpl(`${registryBase}/rokbot/latest`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return baseResult;
    const data = await res.json().catch(() => null);
    const latest = typeof data?.version === 'string' ? data.version.trim().replace(/^v/i, '') : '';
    if (!latest) return baseResult;
    const cmp = compareSemver(latest, currentVersion);
    if (cmp === null) return baseResult;
    return {
      package: 'rokbot',
      currentVersion,
      latestVersion: latest,
      updateAvailable: cmp > 0,
      checkStatus: 'checked',
      upgradeHint: CLI_UPGRADE_HINT,
    };
  } catch {
    return baseResult;
  }
}

function readInstalledHostVersion(home, state) {
  const found = findNativeHostEntry(home, state);
  return found?.entry ? readNativeHostVersion(found.entry) : null;
}

function formatCliUpdateLine(cli) {
  if (cli.checkStatus === 'checked') {
    const tag = cli.updateAvailable ? `[可升级：请运行 ${cli.upgradeHint}]` : '[已最新]';
    return `CLI:    v${cli.currentVersion} → v${cli.latestVersion} ${tag}`;
  }
  const reason = cli.checkStatus === 'offline' ? '离线未检查' : '无法获取 npm 最新版';
  return `CLI:    v${cli.currentVersion} → ${reason} [未检查；不代表已最新，升级命令：${cli.upgradeHint}]`;
}

function formatComponentUpdateLine(label, info, emptyCur = '?') {
  const cur = info?.currentVersion ? `v${info.currentVersion}` : emptyCur;
  const latest = info?.latestVersion ? `v${info.latestVersion}` : '未知';
  const tag = !info?.latestVersion ? '[未检查]' : info?.updateAvailable ? '[可升级]' : '[已最新]';
  return `${label.padEnd(7)} ${cur} → ${latest} ${tag}`;
}

function formatBoxUpdateLine(box) {
  if (!box) return 'Box:    - [未启用或宿主机模式]';
  return `Box:    ${box.currentImage || '-'} ${box.updateAvailable ? `[可更新: ${box.updateReason || '有新镜像'}]` : '[已最新]'}`;
}

async function cmdVersion(argv) {
  const { values, positionals } = parseFlags(argv, {
    json: { type: 'boolean' },
    offline: { type: 'boolean' },
  });
  if (positionals.length > 0) {
    fail(`多余参数：${positionals.join(' ')}（运行 rokbot version --help 查看帮助）`, 2);
  }
  const offline = Boolean(values.offline);
  const ctx = resolveContext({ homeFlag: values.home, urlFlag: values.url });
  const cliVer = cliVersion();
  const installedHostVersion = readInstalledHostVersion(ctx.home, ctx.state);

  let effectiveOrigin = ctx.origin;
  let health = null;
  let status = null;
  let overview = null;

  if (!offline) {
    if (!values.url && !ctx.state?.url) {
      const live = await discoverLiveOrigin(ctx.origin);
      if (live) effectiveOrigin = live.origin;
    }
    const client = new HostAdminClient({ origin: effectiveOrigin, home: ctx.home });
    health = await client.health(1_500);
    if (health?.ok) {
      status = await client.status().catch(() => null);
      const sess = await client.session().catch(() => null);
      if (sess?.authenticated) {
        overview = await client.getUpdatesOverview(false).catch(() => null);
      }
    }
  }

  const cliInfo = await checkCliNpmUpdate({ currentVersion: cliVer, offline });
  const hostLiveVer = status?.hostVersion || health?.fullVersion || health?.version || null;
  const hostLatest = overview?.host?.latestVersion || null;
  const hostCmp = hostLiveVer && hostLatest ? compareSemver(hostLatest, hostLiveVer.replace(/-native$/i, '')) : null;
  const boxMode = ctx.env?.ROKBOT_BOX_MODE || ctx.state?.boxMode || null;

  const report = {
    ok: true,
    independentVersioning: true,
    offline,
    cli: cliInfo,
    host: {
      reachable: Boolean(health?.ok),
      origin: effectiveOrigin,
      version: hostLiveVer,
      installedVersion: installedHostVersion,
      latestVersion: hostLatest,
      updateAvailable: overview?.host?.updateAvailable ?? (hostCmp !== null ? hostCmp > 0 : null),
    },
    web: {
      version: overview?.web?.currentVersion || null,
      latestVersion: overview?.web?.latestVersion || null,
      updateAvailable: overview?.web?.updateAvailable ?? null,
    },
    box: {
      mode: boxMode,
      currentImage: overview?.box?.currentImage || null,
      latestImage: overview?.box?.latestImage || null,
      updateAvailable: overview?.box?.updateAvailable ?? null,
    },
  };

  if (values.json) {
    out(JSON.stringify(report, null, 2));
    return 0;
  }

  const cliSuffix =
    cliInfo.checkStatus === 'checked'
      ? `(npm latest: v${cliInfo.latestVersion} ${cliInfo.updateAvailable ? `[可升级: ${cliInfo.upgradeHint}]` : '[已最新]'})`
      : cliInfo.checkStatus === 'offline'
        ? '(离线模式，未检查 npm latest；不代表已最新)'
        : '(未联网检查 npm latest；不代表已最新)';

  const hostLine = report.host.reachable
    ? `v${hostLiveVer || '?'}  在线 (${effectiveOrigin}${hostLatest ? `, latest: v${hostLatest} ${report.host.updateAvailable ? '[可升级]' : '[已最新]'}` : ''})`
    : `${offline ? '离线未探测' : '不可达'} (${effectiveOrigin}${installedHostVersion ? `，本地已安装 v${installedHostVersion}` : ''})`;

  const webLine = report.web.version
    ? `v${report.web.version}${report.web.latestVersion ? `  (latest: v${report.web.latestVersion} ${report.web.updateAvailable ? '[可升级]' : '[已最新]'})` : ''}`
    : `—  (${offline ? '离线模式' : report.host.reachable ? '需管理员登录后查看；可运行 rokbot update --check' : 'Host 不可达'})`;

  const boxParts = [];
  if (report.box.currentImage) boxParts.push(report.box.currentImage);
  if (report.box.mode) boxParts.push(`box-mode=${report.box.mode}`);
  const boxLine = boxParts.length ? boxParts.join('  ') : '—';

  out(
    `CLI     v${cliInfo.currentVersion}  ${cliSuffix}`,
    `Host    ${hostLine}`,
    `Web UI  ${webLine}`,
    `Box     ${boxLine}`,
    '说明：CLI (npm) 与 Host / Web UI / Box (updates) 使用独立版本通道，版本号不要求一致。',
  );
  return 0;
}

async function cmdStatus(argv) {
  const { values } = parseFlags(argv, { json: { type: 'boolean' }, qr: { type: 'boolean' } });
  const { ctx, client } = await makeClient(values);
  const cliVer = cliVersion();
  const installedHostVersion = readInstalledHostVersion(ctx.home, ctx.state);
  const health = await client.health();
  const status = health?.ok ? await client.status().catch(() => null) : null;
  const tailcat = getExternalTailcatStatus();
  const report = {
    ok: Boolean(health?.ok),
    origin: ctx.origin,
    home: ctx.home,
    mode: ctx.mode,
    cliVersion: cliVer,
    health,
    hostVersion: status?.hostVersion || health?.fullVersion || health?.version || null,
    installedHostVersion,
    initialized: status?.initialized ?? health?.initialized ?? null,
    tailcat: {
      installed: tailcat.installed,
      state: tailcat.state,
      serviceMode: tailcat.serviceMode,
      target: tailcat.target,
      hasLink: tailcat.hasLink,
      endpointsCount: tailcat.endpoints.length,
    },
  };
  if (values.json) {
    out(JSON.stringify(report, null, 2));
    return 0;
  }
  out(
    `RokBot CLI:   v${cliVer} (npm 独立版本)`,
    `RokBot Host:  ${report.ok ? `ONLINE (host v${report.hostVersion || '?'})` : `OFFLINE${installedHostVersion ? ` (本地已安装 v${installedHostVersion})` : ''}`}  [${ctx.origin}]`,
    `初始化状态:   ${report.initialized === true ? '已完成' : report.initialized === false ? '待初始化' : '未知'}`,
    `外部 Tailcat: ${tailcat.state} (${tailcat.serviceMode}, target=${tailcat.target})`,
    `管理控制台:   ${ctx.origin}/admin/`,
  );
  if (values.qr) {
    out('', renderTerminalQr(`${ctx.origin}/admin/`));
  }
  return 0;
}

async function cmdTailcat(argv) {
  const sub = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'status';
  const rest = argv[0] && !argv[0].startsWith('-') ? argv.slice(1) : argv;
  if (sub === 'help' || rest.includes('-h') || rest.includes('--help')) {
    out(TAILCAT_HELP);
    return 0;
  }
  const { values } = parseFlags(rest, {
    dir: { type: 'string' },
    binary: { type: 'string' },
    target: { type: 'string' },
    port: { type: 'string' },
    relay: { type: 'string' },
    'derp-map': { type: 'string' },
    'no-download': { type: 'boolean' },
    'config-only': { type: 'boolean' },
    'release-tag': { type: 'string' },
    service: { type: 'boolean' },
    disable: { type: 'boolean' },
    purge: { type: 'boolean' },
    container: { type: 'string' },
    follow: { type: 'boolean' },
    tail: { type: 'string' },
    json: { type: 'boolean' },
  });
  const dir = values.dir ? path.resolve(values.dir) : defaultTailcatDir();

  if (sub === 'status') {
    const st = getExternalTailcatStatus(dir);
    if (values.json) {
      out(JSON.stringify(st, null, 2));
    } else {
      out(
        `外部 Tailcat: ${st.state} (${st.serviceMode})`,
        `目录:        ${st.dir}`,
        `Public 目录: ${st.publicDir}`,
        `二进制:      ${st.binaryPath || '(未找到)'}`,
        `转发目标:    ${st.target} (虚拟端口 ${st.virtualPort})`,
        `心跳时间:    ${st.updatedAt || '-'} (${st.fresh ? 'fresh' : 'stale'})`,
        ...(st.endpoints.length ? [`Endpoints:   ${st.endpoints.slice(0, 6).join(', ')}`] : []),
        ...(st.error ? [`错误:        ${st.error}`] : []),
        ...(!st.binaryAvailable
          ? [
              '提示:        未检测到 rokbot-tailcat 二进制，请运行 `rokbot tailcat install` 自动下载，或通过 `--binary <路径>` 指定。',
            ]
          : []),
      );
    }
    return 0;
  }
  if (sub === 'init' || sub === 'install') {
    const shouldDownload = !values['no-download'] && !values['config-only'] && !values.binary;
    const ensured = await ensureTailcatBinary({
      dir,
      binaryPath: values.binary,
      download: shouldDownload,
      releaseTag: values['release-tag'],
      onProgress: values.json ? undefined : (m) => out(`[tailcat] ${m}`),
    });
    const res = {
      ...installExternalTailcat({
        dir,
        binaryPath: ensured.binaryPath || values.binary,
        target: values.target,
        port: values.port ? Number(values.port) : undefined,
        relay: values.relay,
        derpMapURL: values['derp-map'],
        installService: Boolean(values.service),
      }),
      downloaded: ensured.downloaded,
      downloadError: ensured.downloadError,
    };
    if (values.json) {
      out(JSON.stringify(res, null, 2));
      return res.ok || values['config-only'] ? 0 : 1;
    }
    if (!res.ok) {
      err(`[tailcat] ${res.warning}`);
      if (res.downloadError) err(`[tailcat] 自动下载未成功：${res.downloadError}`);
      if (res.serviceSkippedReason === 'missing-binary') {
        err('[tailcat] 已跳过注册 launchd/systemd 自启服务（避免引用不存在的二进制路径）。');
      }
      for (const step of res.nextSteps || []) {
        err(`  - ${step}`);
      }
      return values['config-only'] ? 0 : 1;
    }
    out(
      `[tailcat] 已安装到 ${res.dir}${res.serviceInstalled ? ` (service=${res.serviceInstalled})` : ''}`,
      `[tailcat] 二进制: ${res.binaryPath}${res.downloaded ? ' (已自动下载并校验)' : ''}`,
      `[tailcat] Docker 挂载只读目录：${res.publicDir}:/tailcat-public:ro`,
    );
    return 0;
  }
  if (sub === 'start') {
    const st = await startExternalTailcat({ dir, binaryPath: values.binary });
    out(values.json ? JSON.stringify(st, null, 2) : `[tailcat] 状态: ${st.state} (pid=${st.pid || '-'})`);
    return 0;
  }
  if (sub === 'stop') {
    const st = await stopExternalTailcat({ dir, disable: Boolean(values.disable) });
    out(values.json ? JSON.stringify(st, null, 2) : `[tailcat] 已停止 (${st.state})`);
    return 0;
  }
  if (sub === 'restart') {
    await stopExternalTailcat({ dir });
    const st = await startExternalTailcat({ dir, binaryPath: values.binary });
    out(values.json ? JSON.stringify(st, null, 2) : `[tailcat] 已重启 (${st.state})`);
    return 0;
  }
  if (sub === 'link') {
    const st = getExternalTailcatStatus(dir);
    if (!st.link) fail('外部 Tailcat 尚未生成链接（请先启动并等待 ready）');
    out(st.link);
    return 0;
  }
  if (sub === 'qr') {
    const st = getExternalTailcatStatus(dir);
    if (!st.link) fail('外部 Tailcat 尚未生成链接');
    out(renderTerminalQr(st.link, { margin: 1 }), '', st.link);
    return 0;
  }
  if (sub === 'probe') {
    const st = getExternalTailcatStatus(dir);
    const bin = values.binary || st.binaryPath;
    if (!bin || !st.link) fail('probe 需要可用的 rokbot-tailcat 二进制和有效 link');
    const r = await probeTailcatLink({ binaryPath: bin, link: st.link });
    out(values.json ? JSON.stringify(r, null, 2) : `[tailcat] Probe OK: path=${r.path} latency=${r.latencyMs}ms version=${r.hostVersion || '-'}`);
    return 0;
  }
  if (sub === 'nat') {
    const r = await probeStunNat();
    if (values.json) out(JSON.stringify(r, null, 2));
    else {
      out(`NAT 类型: ${r.natType}`, `P2P 打洞友好: ${r.holePunchFriendly ? 'YES' : 'NO'}`);
      for (const item of r.results) out(`  - ${item.server} -> ${item.mapped || 'timeout'}`);
    }
    return 0;
  }
  if (sub === 'config') {
    const cfg = await updateExternalTailcatConfig({
      dir,
      relay: values.relay,
      derpMapURL: values['derp-map'],
      target: values.target,
      port: values.port ? Number(values.port) : undefined,
    });
    out(values.json ? JSON.stringify(cfg, null, 2) : `[tailcat] 配置已更新 (target=${cfg.target}, relay=${cfg.relay || 'default'})`);
    return 0;
  }
  if (sub === 'rotate') {
    const st = await rotateExternalTailcatIdentity({ dir });
    out(values.json ? JSON.stringify(st, null, 2) : `[tailcat] 已轮换身份并重启 (${st.state})`);
    return 0;
  }
  if (sub === 'cutover') {
    const { client } = await makeClient(values);
    await client.ensureAuthenticated().catch(() => null);
    const st = await cutoverFromDockerContainer({
      container: values.container || 'rokbot-host-native',
      dir,
      hostClient: client,
      binaryPath: values.binary,
    });
    out(values.json ? JSON.stringify(st, null, 2) : `[tailcat] 已无损切换至宿主机外部节点 (${st.state})`);
    return 0;
  }
  if (sub === 'uninstall') {
    const r = uninstallExternalTailcat({ dir, keepIdentity: !values.purge });
    out(values.json ? JSON.stringify(r, null, 2) : `[tailcat] 已卸载服务 (keepIdentity=${r.keepIdentity})`);
    return 0;
  }
  if (sub === 'logs') {
    const p = tailcatPaths(dir);
    await tailFile(p.logFile, { tail: values.tail || 100, follow: Boolean(values.follow) });
    return 0;
  }
  fail(`未知 tailcat 子命令: ${sub}（运行 rokbot tailcat --help 查看帮助）`, 2);
}

const UPDATE_SCOPE_INFO = {
  autoApplicable: ['host', 'box'],
  manualOnly: ['cli'],
  note: `rokbot update --yes 仅自动更新 Host / Box（默认不带 --yes 仅检查），CLI 需通过 ${CLI_UPGRADE_HINT} 手动更新`,
};

function resolveApplicableUpdates(target, ov) {
  const host = (target === 'host' || target === 'all') && Boolean(ov.host?.updateAvailable);
  const box = (target === 'box' || target === 'all') && Boolean(ov.box?.updateAvailable && ov.box?.canAutoApply);
  const components = [];
  if (host) components.push('Host');
  if (box) components.push('Box');
  const applyCommand = target === 'all' ? 'rokbot update --yes' : `rokbot update ${target} --yes`;
  return { host, box, components, applyCommand };
}

async function cmdUpdate(argv) {
  const target = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'all';
  const rest = argv[0] && !argv[0].startsWith('-') ? argv.slice(1) : argv;
  if (!['all', 'host', 'box', 'cli'].includes(target)) {
    fail(`未知 update 目标：${target}（支持 all|host|box|cli）`, 2);
  }
  const { values } = parseFlags(rest, {
    check: { type: 'boolean' },
    yes: { type: 'boolean' },
    json: { type: 'boolean' },
    offline: { type: 'boolean' },
  });
  const offline = Boolean(values.offline);
  const cli = await checkCliNpmUpdate({ currentVersion: cliVersion(), offline });

  if (target === 'cli') {
    if (values.json) {
      out(JSON.stringify({ ok: true, target, offline, cli, scope: UPDATE_SCOPE_INFO }, null, 2));
      return 0;
    }
    out(formatCliUpdateLine(cli));
    if (values.yes) {
      out(`[update] CLI 为 npm 分发包，不支持原地自更新；请运行：${cli.upgradeHint}`);
    } else {
      out(`更新范围：${UPDATE_SCOPE_INFO.note}`);
    }
    return 0;
  }

  const { ctx, client } = await makeClient(values);
  const health = offline ? null : await client.health(2_000);
  if (!health?.ok) {
    const installedHostVersion = readInstalledHostVersion(ctx.home, ctx.state);
    const reason = offline
      ? '离线模式下无法执行云端 Host / Box 更新检查'
      : `Host 不可达（${ctx.origin}），无法检查或应用 Host / Box 更新`;
    if (values.json) {
      out(
        JSON.stringify(
          {
            ok: false,
            target,
            offline,
            hostReachable: false,
            origin: ctx.origin,
            installedHostVersion,
            error: reason,
            cli,
            scope: UPDATE_SCOPE_INFO,
          },
          null,
          2,
        ),
      );
      return 1;
    }
    out(
      formatCliUpdateLine(cli),
      `Host:   ${offline ? '离线未检查' : '不可达'} (${ctx.origin}${installedHostVersion ? `，本地已安装 v${installedHostVersion}` : ''}) [未检查]`,
    );
    fail(reason, 1);
  }

  await client.ensureAuthenticated();
  const ov = await client.getUpdatesOverview(true);
  if (values.check || !values.yes) {
    if (values.json) {
      out(JSON.stringify({ ...ov, target, cli, scope: UPDATE_SCOPE_INFO }, null, 2));
    } else {
      out(
        formatCliUpdateLine(cli),
        formatComponentUpdateLine('Host:', ov.host),
        ...(ov.web ? [formatComponentUpdateLine('Web UI:', ov.web, '-')] : []),
        formatBoxUpdateLine(ov.box),
        `更新范围：${UPDATE_SCOPE_INFO.note}`,
      );
      if (ov.host?.updateAvailable && ov.host?.releaseNotes) out('', ov.host.releaseNotes);
      if (!values.check) {
        const applicable = resolveApplicableUpdates(target, ov);
        if (applicable.components.length > 0) {
          out(
            '',
            `[update] 以上仅为检查结果，尚未执行升级；如需应用 ${applicable.components.join(' / ')} 更新，请运行：${applicable.applyCommand}`,
          );
        }
      }
    }
    return 0;
  }

  const applicable = resolveApplicableUpdates(target, ov);
  const results = {};
  if (applicable.host) {
    results.host = await client.applyHostUpdate();
  }
  if (applicable.box) {
    results.box = await client.applyBoxUpdate();
  }
  const applied = Object.keys(results);
  if (values.json) {
    out(JSON.stringify({ ok: true, target, ...results, applied, cli, scope: UPDATE_SCOPE_INFO }, null, 2));
    return 0;
  }
  out(
    applied.length ? `[update] Host / Box 完成：${applied.join(', ')}` : '[update] Host / Box 暂无可用更新',
    formatCliUpdateLine(cli),
  );
  return 0;
}

async function cmdDoctor(argv) {
  const { values } = parseFlags(argv, { json: { type: 'boolean' } });
  const { ctx, client } = await makeClient(values);
  const cliVer = cliVersion();
  const nodeMajor = Number(process.versions.node.split('.')[0] || 0);
  const health = await client.health();
  const tc = getExternalTailcatStatus();
  const entry = findNativeHostEntry(ctx.home, ctx.state);
  const dockerOk = commandExists('docker');
  const u = new URL(ctx.origin);
  const portOpen = await checkPortOpen(u.hostname, Number(u.port || (u.protocol === 'https:' ? 443 : 80)));

  const checks = {
    cli: { ok: true, version: cliVer },
    node: { ok: nodeMajor >= 20, version: process.version, required: '>=20' },
    host: { ok: Boolean(health?.ok), origin: ctx.origin, version: health?.fullVersion || health?.version || null, portOpen },
    nativeBundle: { ok: Boolean(entry), entry: entry?.entry || null },
    docker: { ok: dockerOk, available: dockerOk },
    tailcat: { ok: tc.state === 'ready' || tc.binaryAvailable, state: tc.state, serviceMode: tc.serviceMode, binaryPath: tc.binaryPath },
  };
  const overallOk = checks.node.ok && (checks.host.ok || checks.nativeBundle.ok || checks.docker.ok);
  if (values.json) {
    out(JSON.stringify({ ok: overallOk, home: ctx.home, checks }, null, 2));
  } else {
    out(
      `[doctor] RokBot CLI:    OK v${checks.cli.version} (npm 独立版本)`,
      `[doctor] Node.js:       ${checks.node.ok ? 'OK' : 'FAIL'} (${process.version})`,
      `[doctor] Host 服务:     ${checks.host.ok ? `OK v${checks.host.version}` : 'OFFLINE'} (${ctx.origin})`,
      `[doctor] Native 独立包: ${checks.nativeBundle.ok ? `OK (${checks.nativeBundle.entry})` : '未安装'}`,
      `[doctor] Docker CLI:    ${checks.docker.ok ? 'OK' : '未安装'}`,
      `[doctor] 外部 Tailcat:  ${checks.tailcat.state} (${checks.tailcat.serviceMode}, bin=${checks.tailcat.binaryPath || 'none'})`,
    );
  }
  return overallOk ? 0 : 1;
}

async function cmdConfig(argv) {
  const { values } = parseFlags(argv, { json: { type: 'boolean' }, mode: { type: 'string' }, doctor: { type: 'boolean' } });
  const cleanArgv = stripCliContextFlags(argv);
  const sub = cleanArgv[0] && !cleanArgv[0].startsWith('-') ? cleanArgv[0] : 'show';
  const rest = cleanArgv[0] && !cleanArgv[0].startsWith('-') ? cleanArgv.slice(1) : cleanArgv;
  const { ctx, client } = await makeClient(values);

  if (sub === 'show') {
    await client.ensureAuthenticated();
    const [model, box, net] = await Promise.all([
      client.getModelConfig(),
      client.getBoxConfig(),
      client.getNetwork().catch(() => null),
    ]);
    const payload = {
      origin: ctx.origin,
      defaultRoute: model.config?.defaultRoute,
      providersCount: model.config?.providers?.length || 0,
      boxMode: box.mode || box.config?.mode,
      tailcat: net,
    };
    out(JSON.stringify(payload, null, 2));
    return 0;
  }
  if (sub === 'box' && values.mode) {
    await client.ensureAuthenticated();
    const res = await client.saveBoxConfig({ mode: values.mode });
    out(values.json ? JSON.stringify(res, null, 2) : `[config] Box 模式已切换为 ${values.mode}`);
    return 0;
  }
  // Delegate offline native subcommands when applicable
  const needsStdin = !process.stdin.isTTY && rest.some((arg) => /stdin/i.test(arg));
  const res = runNativeHostSubcommand(ctx.home, ctx.state || {}, ['config', sub, ...rest], {
    input: needsStdin ? readStdinTrimmed() : undefined,
  });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  return res.status;
}

async function cmdBot(argv) {
  const sub = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'list';
  const rest = argv[0] && !argv[0].startsWith('-') ? argv.slice(1) : argv;
  const { values, positionals } = parseFlags(rest, {
    json: { type: 'boolean' },
    primary: { type: 'string' },
    fallbacks: { type: 'string' },
    box: { type: 'string' },
  });
  const { client } = await makeClient(values);
  await client.ensureAuthenticated();

  if (sub === 'list') {
    const [ag, mc] = await Promise.all([client.listAgents(), client.getModelConfig()]);
    const routes = mc.config?.botRoutes || {};
    const items = (ag.agents || []).filter((a) => !a.isGroup).map((a) => ({
      id: a.id,
      name: a.name,
      primary: routes[a.id]?.profileId || '(default)',
      fallbacks: routes[a.id]?.fallbacks || [],
    }));
    if (values.json) out(JSON.stringify({ ok: true, bots: items }, null, 2));
    else for (const b of items) out(`• ${b.name} (${b.id})  主=${b.primary}  次选=${b.fallbacks.length}`);
    return 0;
  }
  if (sub === 'fallbacks' || sub === 'model') {
    const botId = positionals[0];
    if (!botId) fail('请指定 Bot ID：rokbot bot fallbacks <botId> --fallbacks id1,id2', 2);
    const mc = await client.getModelConfig();
    const cfg = structuredClone(mc.config);
    cfg.botRoutes = cfg.botRoutes || {};
    const cur = cfg.botRoutes[botId] || { profileId: cfg.defaultRoute?.profileId, effort: 'default', fallbacks: [] };
    if (values.primary) cur.profileId = values.primary;
    if (values.fallbacks !== undefined) {
      cur.fallbacks = values.fallbacks
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12)
        .map((profileId, order) => ({ profileId, effort: 'default', order }));
    }
    cfg.botRoutes[botId] = cur;
    await client.saveModelConfig(cfg);
    out(values.json ? JSON.stringify({ ok: true, botId, route: cur }, null, 2) : `[bot] 已更新 ${botId}: 主=${cur.profileId} 次选=${cur.fallbacks.length}`);
    return 0;
  }
  if (sub === 'box') {
    const botId = positionals[0];
    if (!botId || !values.box) fail('用法：rokbot bot box <botId> --box <boxId|default|host|none>', 2);
    const r = await client.setBotBoxBinding(botId, values.box);
    out(JSON.stringify(r, null, 2));
    return 0;
  }
  fail(`未知 bot 子命令：${sub}`, 2);
}

export async function main(argv = process.argv.slice(2)) {
  const first = argv[0];
  const rest = argv.slice(1);
  try {
    if (!first) {
      if (isInteractive()) return await runTui();
      out(MAIN_HELP);
      return 0;
    }
    if (first === '--version') {
      const { values, positionals } = parseFlags(rest, { json: { type: 'boolean' } });
      if (positionals.length > 0) {
        fail(`多余参数：${positionals.join(' ')}（运行 rokbot --help 查看帮助）`, 2);
      }
      const ver = cliVersion();
      if (values.json) {
        out(
          JSON.stringify(
            {
              ok: true,
              name: 'rokbot',
              version: ver,
              cliVersion: ver,
              independentVersioning: true,
            },
            null,
            2,
          ),
        );
      } else {
        out(ver);
      }
      return 0;
    }
    if (first === 'version') {
      if (hasHelpFlag(rest) || rest[0] === 'help') {
        out(VERSION_HELP);
        return 0;
      }
      return await cmdVersion(rest);
    }
    if (first === '-h' || first === '--help' || first === 'help') {
      const cleanRest = stripCliContextFlags(rest);
      if (cleanRest.length === 0) {
        out(MAIN_HELP);
        return 0;
      }
      const target = cleanRest[0];
      if (!Object.hasOwn(SUBCOMMAND_HELP, target)) {
        fail(`未知命令或参数：${cleanRest.join(' ')}（运行 rokbot --help 查看帮助）`, 2);
      }
      if (cleanRest.length > 1) {
        fail(`多余参数：${cleanRest.slice(1).join(' ')}（运行 rokbot ${target} --help 查看帮助）`, 2);
      }
      out(SUBCOMMAND_HELP[target]);
      return 0;
    }
    if (first !== 'tailcat' && first !== 'mcp' && Object.hasOwn(SUBCOMMAND_HELP, first) && (hasHelpFlag(rest) || rest[0] === 'help')) {
      out(SUBCOMMAND_HELP[first]);
      return 0;
    }
    if (first === 'ui' || first === 'tui' || first === 'gui') {
      const { values } = parseFlags(rest);
      return await runTui({ homeFlag: values.home, urlFlag: values.url });
    }
    if (first === 'web' || first === 'open') {
      const { values } = parseFlags(rest);
      const { ctx } = await makeClient(values);
      openBrowser(`${ctx.origin}/admin/`);
      out(`${ctx.origin}/admin/`);
      return 0;
    }
    if (first === 'init') return await cmdInit(rest);
    if (first === 'status') return await cmdStatus(rest);
    if (first === 'tailcat') return await cmdTailcat(rest);
    if (first === 'mcp') {
      return await cmdMcp(rest, {
        parseFlags,
        out,
        err,
        fail,
        resolveOrigin: async (vals) => {
          const ctx = resolveContext({ homeFlag: vals.home, urlFlag: vals.url });
          if (!vals.url && !ctx.state?.url) {
            const live = await discoverLiveOrigin(ctx.origin);
            if (live) ctx.origin = live.origin;
          }
          return ctx.origin;
        },
      });
    }
    if (first === 'update') return await cmdUpdate(rest);
    if (first === 'doctor') return await cmdDoctor(rest);
    if (first === 'config') return await cmdConfig(rest);
    if (first === 'bot') return await cmdBot(rest);
    if (first === 'up') {
      const { values } = parseFlags(rest, { open: { type: 'boolean' } });
      const ctx = resolveContext({ homeFlag: values.home, urlFlag: values.url });
      if (ctx.mode === 'docker') {
        const res = dockerComposeUp(ctx.home);
        if (res.status !== 0) fail(res.stderr || res.stdout || 'docker compose up 失败');
        out(`[up] Docker 服务已启动：${ctx.origin}/admin/`);
      } else {
        const r = await startNativeHost(ctx.home, ctx.state || {}, { onProgress: (m) => out(`[up] ${m}`) });
        if (r.alreadyRunning && !r.pid) {
          out(`[up] Host 已在运行：${r.origin}/admin/（未找到有效 host.pid，可能由自更新或外部方式启动）`);
        } else {
          out(`[up] Host 已运行：${r.origin}/admin/ (PID ${r.pid})`);
        }
        if (values.open) openBrowser(`${r.origin}/admin/`);
      }
      return 0;
    }
    if (first === 'down') {
      const { values } = parseFlags(rest, { remove: { type: 'boolean' } });
      const ctx = resolveContext({ homeFlag: values.home, urlFlag: values.url });
      if (ctx.mode === 'docker') {
        const res = dockerComposeDown(ctx.home, { remove: Boolean(values.remove) });
        if (res.status !== 0) fail(res.stderr || res.stdout || 'docker compose down 失败');
        out('[down] Docker 服务已停止');
      } else {
        const r = await stopNativeHost(ctx.home);
        out(r.stopped ? `[down] Host 已停止 (PID ${r.pid})` : '[down] Host 未在运行');
      }
      return 0;
    }
    if (first === 'restart') {
      const { values } = parseFlags(rest);
      const ctx = resolveContext({ homeFlag: values.home, urlFlag: values.url });
      if (ctx.mode === 'docker') {
        const downRes = dockerComposeDown(ctx.home);
        if (downRes.status !== 0) fail(downRes.stderr || downRes.stdout || 'docker compose stop 失败');
        const upRes = dockerComposeUp(ctx.home);
        if (upRes.status !== 0) fail(upRes.stderr || upRes.stdout || 'docker compose up 失败');
        out(`[restart] Docker 服务已重启：${ctx.origin}/admin/`);
      } else {
        const prevHealth = await probeHealthOnce(ctx.origin, { timeoutMs: 800 });
        const prevBootId = prevHealth?.bootId || null;
        await stopNativeHost(ctx.home);
        const stillAlive = await probeHealthOnce(ctx.origin, { timeoutMs: 800 });
        if (stillAlive && (!prevBootId || !stillAlive.bootId || stillAlive.bootId === prevBootId)) {
          fail(
            `旧 Host 进程仍在监听 ${ctx.origin}（host.pid 已过期或缺失），未执行重启。请先手动停止现有 Host 进程后再运行 \`rokbot up\`。`,
          );
        }
        const r = await startNativeHost(ctx.home, ctx.state || {}, { onProgress: (m) => out(`[restart] ${m}`) });
        if (r.alreadyRunning || (prevBootId && r.health?.bootId && r.health.bootId === prevBootId)) {
          fail(
            `未能完成重启：${ctx.origin} 上的原 Host 实例仍在运行（bootId 未变化），请先手动停止现有 Host 进程后再运行 \`rokbot up\`。`,
          );
        }
        out(`[restart] Host 已重启：${r.origin}/admin/ (PID ${r.pid})`);
      }
      return 0;
    }
    if (first === 'logs') {
      const target = rest[0] && !rest[0].startsWith('-') ? rest[0] : 'host';
      const args = rest[0] && !rest[0].startsWith('-') ? rest.slice(1) : rest;
      const { values } = parseFlags(args, { follow: { type: 'boolean' }, tail: { type: 'string' } });
      if (target === 'tailcat') {
        await tailFile(tailcatPaths().logFile, { tail: values.tail || 100, follow: Boolean(values.follow) });
      } else {
        const ctx = resolveContext({ homeFlag: values.home, urlFlag: values.url });
        await tailFile(logFile(ctx.home), { tail: values.tail || 100, follow: Boolean(values.follow) });
      }
      return 0;
    }
    if (first === 'admin') {
      const { values } = parseFlags(rest);
      const ctx = resolveContext({ homeFlag: values.home, urlFlag: values.url });
      const forwarded = stripCliContextFlags(rest);
      const res = runNativeHostSubcommand(ctx.home, ctx.state || {}, ['admin', ...forwarded]);
      if (res.stdout) process.stdout.write(redactSecrets(res.stdout));
      if (res.stderr) process.stderr.write(redactSecrets(res.stderr));
      return res.status;
    }
    fail(`未知命令：${first}（运行 rokbot --help 查看帮助）`, 2);
  } catch (error) {
    if (error instanceof CliError) {
      err(`错误：${error.message}`);
      return error.exitCode;
    }
    err(`错误：${error?.message || error}`);
    return 1;
  }
}
