# RokBot AI Agent 部署与运维执行引导

[English](AGENT_DEPLOY.en.md) · [简体中文 README](../README.md) · [进阶源码构建与分机手册](AI-INSTALL.md) · [兼容与重命名说明](REBRAND_COMPAT.md)

> **适用对象**：协助用户部署、升级、配置模型或发布四端增量更新的 AI Coding Agent（如 Claude Code、Cursor、Antigravity、Codex 等）。  
> **执行原则**：按步骤逐项校验、绝不猜测或打印凭据、绝不覆盖已有生产容器或数据卷；只有完成「真实模型对话连通」后才算交付成功，不可仅凭容器 `healthy` 判定完成。

---

## 0. 安全护栏（必须遵守）

1. **禁止触碰已有生产实例**：动手前先执行 `docker ps -a`，若机器上已存在正在运行的旧实例（例如 `rokbot-host-1` 或已有 `/data` 卷），**禁止**未经用户明确同意执行 `down -v`、`rm -f` 或覆盖其 `.env`。测试演练必须使用独立目录、独立 Compose 项目名与独立端口。
2. **绝不泄露或提交敏感信息**：
   - 严禁将 `.env`、`.admin-password`、`/data/setup-key`、`/data/model.env`、API Key、Bearer Token 或私钥内容写入 Git 仓库、日志或对话截图。
   - 读取密钥类文件时应通过管道/变量就地消费或提示用户在 Web/App 界面输入，避免 `cat` 明文回显到公开日志。
3. **禁止只更新客户端时重建 Host**：若用户已部署好 Host、仅需构建或发布新版客户端，跳过第 2 节全部服务器部署命令。

---

## 1. 环境前置检查（Preflight）

在目标宿主机执行以下只读检查，确认依赖与端口状态：

```bash
set -eu
uname -a
docker --version
docker compose version
df -h .
docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
```

| 检查项 | 最低要求 | 推荐配置 |
| --- | --- | --- |
| Docker & Compose | Docker Engine + Compose v2（支持 `up --wait`） | 最新稳定版 |
| CPU / 内存 / 磁盘 | 2 核 / 4 GB / 30 GB 可用 | 4 核 / 8 GB / 50 GB+ |
| 架构说明 | `x86_64` 原生；`arm64` 宿主机需开启 `linux/amd64` binfmt/QEMU 或 Rosetta（用于运行 `box`） | `x86_64` 或带 Rosetta 的 Apple Silicon |
| 端口冲突 | 检查 `18080`（或自定义 `ROKBOT_PUBLIC_PORT`）未被占用 | 若已占用，修改 `.env` 中的 `ROKBOT_PUBLIC_PORT` |

在开始部署前，向用户一次确认清楚以下 4 项信息（若上下文已明确则直接沿用）：
1. **部署模式**：默认用源码模式（本机从源码构建镜像）。镜像模式只在用户已经有 Host 和 box 两个镜像时使用（本仓库不发布镜像）；否则按源码模式执行。
2. **网络访问**：仅本机回环（`127.0.0.1`）、局域网（`0.0.0.0`），还是公网 HTTPS 域名（`ROKBOT_PUBLIC_URL`，iOS OTA 安装必需）？
3. **代理**：构建期间能否访问官方原版文件来源（`HTTP_PROXY` / `HTTPS_PROXY`）；不要向用户索取或要求任何镜像仓库登录。
4. **客户端范围**：需要同步配置/发布哪些端（Android / iOS / macOS / Windows / Web）？

---

## 2. 部署路径选择

### 路径 A：源码模式构建部署（推荐，任何有仓库访问权的人都能跑）

不需要任何预构建镜像，也不需要登录镜像仓库：从源码构建 Host 和执行桌面。首次构建会从官方公开来源下载原版文件并严格校验，需要 Python 3.10+、Docker Compose v2 和较多可用磁盘空间。

```bash
mkdir -p "$HOME/rokbot" && cd "$HOME/rokbot"
gh repo clone hongfaqiu/rokbot src < /dev/null   # 没有 gh 时：git clone https://github.com/hongfaqiu/rokbot.git src
cd src/host
python3 deploy.py doctor < /dev/null
python3 deploy.py init < /dev/null     # 只写一次 ~/rokbot/.env
python3 deploy.py up < /dev/null       # 构建并启动 Host 和执行桌面
python3 deploy.py status < /dev/null
python3 deploy.py setup-key < /dev/null
```

参数（`--listen`、`--public-url`、`--web-port`、`--home`、`--project`、`--host-only`）与用例见 [docs/AI-INSTALL.md](AI-INSTALL.md)。也可以用 `npx rokbot init --mode source` 一步完成 clone 和配置。`src/` 目录下只支持 `python3 host/deploy.py doctor`，`init`、`up` 要在 `host/` 目录运行。

#### A1. 可选：已有镜像的镜像模式

本仓库不发布容器镜像，`docker-compose.images.yml` 和 `.env.images.example` 里的 `ROKBOT_HOST_IMAGE` / `ROKBOT_BOX_IMAGE` 都是空的，`install-images.sh` 遇到空值会直接报错。所以只有用户手上已有这两个镜像（自己 `build-docker.py` 构建、`docker load` 导入，或别人提供）时才走这一步；地址必须由用户给出，不要猜测或编造。流程是克隆仓库后用 `--local` 让脚本复制 Compose 和 `.env` 模板，再填两个镜像地址：

```bash
mkdir -p "$HOME/rokbot" && cd "$HOME/rokbot"
gh repo clone hongfaqiu/rokbot src < /dev/null   # 没有 gh 时：git clone https://github.com/hongfaqiu/rokbot.git src
bash src/host/release/install-images.sh --local --prepare-only
```

按需编辑生成的 `.env`（权限 `0600`），常用核心字段：

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `ROKBOT_LISTEN_ADDRESS` | `127.0.0.1` | 宿主机监听网卡；局域网或反代访问改为 `0.0.0.0` |
| `ROKBOT_PUBLIC_PORT` | `18080` | 映射到容器 `8000` 的对外端口 |
| `ROKBOT_PUBLIC_URL` | 空 | 公网/局域网完整源地址（如 `https://bot.example.com`），iOS `itms-services` 必需 |
| `ROKBOT_HOST_IMAGE` | 空（必须填写） | 多架构 Host 镜像（`amd64` + `arm64`），仅在镜像模式使用；源码模式不用设置 |
| `ROKBOT_BOX_IMAGE` | 空（必须填写） | 沙盒执行镜像（`linux/amd64`），仅在镜像模式使用；源码模式不用设置 |
| `ROKBOT_BOX_TOKEN` | `local` | 内置 box 保持 `local`；分机执行节点设强随机密钥 |
| `ROKBOT_ALLOW_DEVICE_MODEL_CONFIG` | `1` | `1` 允许已配对客户端直接在 App 内配置与测试模型 |
| `ROKBOT_UPDATE_DIR` | `/data/updates` | 四端签名安装包与增量补丁的持久化存储目录 |
| `ROKBOT_DEFAULT_MACHINE_ID` | 空 | 多台桌面电脑接入时固定 ExternalShell 默认执行机器 |

编辑完成后启动并等待健康检查：

```bash
bash src/host/release/install-images.sh --local
```

#### A2. 使用已克隆的仓库 / 离线环境参数

| 场景 | 命令 |
| --- | --- |
| 使用本地克隆里的模板而不是远程下载 | `bash install-images.sh --local` |
| 仅生成并校验 Compose + `.env`，不启动容器 | `bash install-images.sh --prepare-only` |
| 镜像已通过 `docker load` 导入本地，禁止联网拉取 | `bash install-images.sh --offline` |
| 镜像已存在本机，跳过 `docker compose pull` | `bash install-images.sh --pull-never` |
| 自定义模板下载基地址 | `ROKBOT_DOWNLOAD_BASE="https://mirror.example.com/rokbot/release" bash install-images.sh` |

### 路径 B：二次开发或离线构建

二次开发直接改源码后用 `host/deploy.py up` 或 `update` 重建即可。离线环境可以预先保存原版 `sand-host-bundle-7891cb0.tgz` 与 `sand-box-7891cb0` 镜像，用 `--host-archive` / `--box-archive` 跳过下载，详见 [docs/AI-INSTALL.md](AI-INSTALL.md) 与 [host/README.md](../host/README.md)。

---

## 3. 首次初始化、健康校验与配对

启动完成后，按顺序校验以下端点（将 `PORT` 替换为 `.env` 中的 `ROKBOT_PUBLIC_PORT`，默认 `18080`）：

```bash
cd "$HOME/rokbot"
PORT="${ROKBOT_PUBLIC_PORT:-18080}"
# 1. 容器状态；镜像模式再看健康状态应为 Up (healthy)
python3 src/host/deploy.py status < /dev/null
docker compose --env-file .env -f docker-compose.images.yml ps   # 仅镜像模式
# 2. 外层服务健康
curl -fsS "http://127.0.0.1:${PORT}/healthz"
# 3. 公开状态（返回 brand: "RokBot"、initialized、needsModel）
curl -fsS "http://127.0.0.1:${PORT}/connect/status"
```

首次初始化流程：
1. 获取一次性初始化密钥（仅引导用户使用，**不要粘贴到工单或提交到仓库**）：
   ```bash
   cd src/host && python3 deploy.py setup-key < /dev/null
   ```
2. 引导用户在浏览器打开 `http://127.0.0.1:${PORT}/admin`，输入初始化密钥并设定管理员密码。
3. 在管理后台「设备与通知」生成 6 位配对码（或直接使用管理员密码），在 Android / iOS / macOS / Windows / Web 客户端中完成配对。
4. 配对完成后，客户端调用 `GET /local/status` 将返回 `initialized`、`needsModel`、`canConfigureModel`、`hostVersion`（`7891cb0`）与 `defaultMachineId`。

---

## 4. 模型配置与热重载验收（支持 App 内与 API）

RokBot 支持**直接在客户端 App 内配置模型**（Android `ModelsActivity`、iOS `RBModels`、macOS/Windows/Web 设置与 `needsModel` 引导横幅），也支持通过已配对设备 Token 调用以下接口：

| 端点 | 方法 | 作用 |
| --- | --- | --- |
| `/local/model` | `GET` | 读取脱敏后的当前模型路由配置与热重载状态（`apiKey` 永不明文返回，仅返回 `hasApiKey`） |
| `/local/model` | `PUT` | 写入 `/data/model.env` 并触发 `HostSupervisor` 自动热重载，返回 `reload.status`（`applied`） |
| `/local/model/catalog` | `POST` | 探测上游 `/models`（OpenAI）或 `/v1/models`（Anthropic）返回可用模型列表 |
| `/local/model/test` | `POST` | 发送一次真实预检请求（`Reply with OK.`），返回 `latencyMs` 与实际回复 |

> [!IMPORTANT]
> 验收标准：必须确认 `PUT /local/model` 返回 `reload.status: "applied"`、`POST /local/model/test` 返回 `ok: true`，且在客户端发送真实消息能够收到流式回复，才算部署验收通过。

---

## 5. 发布四端签名安装包与增量自动更新

这是「从自己部署的 Host 获取客户端」的方式：安装包由管理员按各平台 README 自行构建，仓库不提供。由管理员提前打包并签名好 Android（`.apk`）、iOS（`.ipa`）、macOS（`.dmg`/`.zip`/`.asar`）或 Windows（`.exe`/`.zip`/`.asar`）产物，通过自托管 Host 发布，终端用户即可在 App 内一键增量更新：

1. **后台界面发布（推荐）**：登录 `/admin` → 左侧「客户端更新」→ 选择目标平台（`Android` / `iOS` / `macOS` / `Windows`）→ 上传签名包 → 勾选「基于旧版本生成增量补丁」（自动生成 Android `RBDELTA1` 或桌面 `RBD1` 增量，并对桌面清单做 ECDSA P-256 签名）→ 点击「发布更新」。
2. **API 自动化发布**（需管理员 Cookie + `x-rokbot-csrf: 1`）：
   - 上传产物：`POST /admin/api/updates/upload`
   - 发布并生成增量：`POST /admin/api/updates/publish`
   - 查看清单与签名公钥：`GET /admin/api/updates`
   - 删除旧版本：`DELETE /admin/api/updates/:platform/:releaseId`
3. **客户端拉取校验端点**（需已配对设备 Bearer Token）：
   - `GET /local/updates/android.json`（`rokbot-android-native-update/v1`，含 `certificateSha256` 与 `RBDELTA1` 增量）
   - `GET /local/updates/macos.json` / `GET /local/updates/windows.json`（`rokbot-desktop-update/v1`，含 `ecdsa-p256-sha256` 签名与 `RBD1` ASAR 增量）
   - `GET /local/updates/ios.json`（`rokbot-ios-update/v1`，返回带令牌的 `itms-services`、`altstore.json` 与 `.ipa` 下载入口）
   - iOS 外部免 Header OTA 端点：`GET /updates/ios/:token/manifest.plist`、`GET /updates/ios/:token/altstore.json`、`GET /updates/ios/:token/:filename`（需配置 HTTPS `ROKBOT_PUBLIC_URL`）

---

## 6. 自动化回归校验（仓库内执行）

若 Agent 正在本仓库中协助维护或升级，可在提交前运行黑盒端到端测试套件：

```bash
# 1. 自包含框架 + 仓库规则校验（199 项）
node tests/e2e/runner.mjs --tier all --repo-check

# 2. 针对隔离测试 Host 实例的实时全量验证（切勿指向生产实例）
ROKBOT_E2E_HOST_URL=http://127.0.0.1:18082 \
ROKBOT_E2E_ADMIN_PASSWORD="<isolated-test-admin-password>" \
  node tests/e2e/runner.mjs --tier all --mode live --repo-check
```

---

## 7. 常见故障快速定位

| 现象 | 原因 | 处理方式 |
| --- | --- | --- |
| 源码模式首次构建下载失败 | 无法访问官方原版文件来源，或 Shell 的 `HTTP_PROXY` 未传递给 Docker daemon | 在 Docker daemon 配置代理，或用 `--host-archive` / `--box-archive` 传入手边的原版文件；本地缓存的原版文件覆盖说明见 [host/README.md](../host/README.md) |
| ARM64 宿主机启动 `box` 较慢或报错 | `box` 为 `linux/amd64` 镜像，缺少 binfmt/QEMU 或 Rosetta | 启用 Rosetta（macOS Docker Desktop）或安装 `qemu-user-static` + `binfmt-support`（Linux） |
| 首次配置模型后沙盒工具未立刻就绪 | 冷启动 `box:1337` 需要初始化桌面与扩展；Host 已改为后台退避重试（`2s→30s`），不再阻塞模型热重载 | 等待 `box-doctor` 通过后重试工具调用；可用 `docker logs <box-container>` 查看状态 |
| iOS OTA `itms-services` 无法安装 | `ROKBOT_PUBLIC_URL` 未配置为受信任 HTTPS 域名，或 `.ipa` 签名证书不受设备信任 | 配置有效 HTTPS 反向代理与 `ROKBOT_PUBLIC_URL`，或改用 AltStore / SideStore / IPA 分享安装 |
| 容器高负载偶发 `unhealthy` | 同机多容器抢占 CPU/内存导致健康检查超时 | 新版镜像已将 `HEALTHCHECK` 超时加固至 `15s`；检查宿主机负载并确保 `box` 内存充足（建议 ≥ 3–4 GB） |
