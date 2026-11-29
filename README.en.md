<p align="center">
  <img src="assets/logo/rokbot-logo.svg" width="112" alt="RokBot" />
</p>

<h1 align="center">RokBot</h1>

<p align="center">
  A private AI assistant on your own server: your data stays local, you choose the models, and you can pick up where you left off on web, desktop or phone.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Noncommercial%201.0-f59e0b?style=flat-square" alt="License: RokBot Noncommercial License 1.0" /></a>
  <a href="docs/clients.en.md"><img src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20iOS%20%7C%20Android%20%7C%20Web-111827?style=flat-square" alt="Platforms: macOS, Windows, Linux, iOS, Android, Web" /></a>
  <a href="#quick-start"><img src="https://img.shields.io/badge/Deploy-Docker%20Compose-0ea5e9?style=flat-square" alt="Deploy: Docker Compose" /></a>
</p>

<p align="center">
  <a href="docs/media/rokbot-promo.mp4">
    <img src="docs/media/rokbot-promo-teaser.webp" width="800" alt="RokBot promo teaser: the Bot's computer, multi-device handoff, image generation, voice chat and model choice" />
  </a>
  <br />
  <sub><a href="docs/media/rokbot-promo.mp4">Watch the full promo video (80 seconds, with narration; in Chinese)</a></sub>
</p>

<!-- 用户可在 GitHub 网页编辑器中把 mp4 拖入此处，生成 user-attachments 链接后即可内嵌播放 -->

<p align="center">
  <a href="README.md">简体中文</a> ·
  <strong>English</strong> ·
  <a href="README.tr.md">Türkçe</a> ·
  <a href="#features">Features</a> ·
  <a href="#new-directions--roadmap">Roadmap</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#get-the-clients">Get the Clients</a> ·
  <a href="#how-rokbot-differs-from-upstream">Upstream Comparison</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="https://qun.qq.com/universal-share/share?ac=1&authKey=gORH354lqrMiX3k04g8qfJKAcWpikn%2Bn%2BFC2gFXSgbvjV2QpYHlCqdU%2F%2F7KKCPKi&busi_data=eyJncm91cENvZGUiOiI3NTA2NTYyODgiLCJ0b2tlbiI6IlQrSjYzME85UnM1THFvNDYwUWdqdnRwMUpoNjJiUjJwUkRLcUFzd1dQRlFndWpoNGNyQU9mc2dKb3R1YTZub0kiLCJ1aW4iOiI5NTEwNDI5MDUifQ%3D%3D&data=gfg-oBITsknPF-YGFRgYXqLusdSEzBcz82-x0usZYd87aXQUHN5MlGAuhy5Hknqk59wKpgzCjjygwwZsPLtpQA&svctype=4&tempid=h5_group_info">Community</a>
</p>

## Features

### <img src="docs/images/icons/server.svg" width="22" height="22" alt="" /> Self-hosting & Data

<img src="site/img/admin-models.webp" width="420" align="right" alt="Admin console Chat model page: providers, profiles and default route" />

- **Your data stays on your machine:** the Host and the execution desktop run in Docker on your server; chats, files, settings and API keys live on local volumes, and telemetry is off on every client.
- **Choose your own models:** works with OpenAI Chat Completions, OpenAI Responses and Anthropic Messages, so you decide which provider and model to use.
- **Per-scenario model routing:** input suggestions, context compaction, memory extraction, auto-review, sub-agents and routines can each use their own model and reasoning effort, and any single Bot can have its own model too.
- **Automatic fallback when the main model fails:** each route takes up to 8 fallback models; on error RokBot switches automatically, and never swaps models in the middle of a reply that has started streaming.
- **Migrate from Grok Bot:** read the local Grok Bot data in one click, or copy a migration prompt so Grok Bot exports its memories, skills and routines; review, then import, as often as you like without duplicates. See the [migration guide](docs/migrate-from-grokbot.md) (Chinese).
- **Paged admin console:** the admin console is split into Overview, Models, Usage, Clients, Devices, Bots, Account and System pages with left-hand navigation; each page loads only its own modules and the navigation folds into a menu on narrow screens.
- **No cloud account needed:** pair with a single-use 6-digit code, and reach the Host remotely through the built-in Tailcat network, Tailscale or an HTTPS reverse proxy.

<br clear="right" />

<table>
  <tr>
    <td align="center"><img src="docs/images/readme/android-migrate.webp" width="200" alt="Android client Migrate from Grok Bot page" /><br /><sub>Migrate from Grok Bot</sub></td>
  </tr>
</table>

### <img src="docs/images/icons/devices.svg" width="22" height="22" alt="" /> Every Platform

<img src="site/img/desktop-chat.webp" width="420" align="right" alt="Desktop chat window" />

- **Six platforms:** web, Mac, Windows, Linux (x64 / arm64), Android and iOS all connect to one Host, so a task you start on your computer can be followed on your phone.
- **Desktop auto-update:** desktop 1.3.3 checks for new versions through Client updates on your own Host and supports delta updates that only download what changed.
- **Android upgrades in place:** Android releases are all signed with the RokBot release key, so a new version installs over the old one without uninstalling.
- **Native Android client:** native screens plus system share, a native image viewer and multi-select batch saving to the gallery.

<br clear="right" />

### <img src="docs/images/icons/message.svg" width="22" height="22" alt="" /> Chat Experience

- **Input suggestions:** when the composer has focus, suggestions written from the current conversation appear above it and send with one tap; a blank chat shows only your quick phrases, which live on the Host and sync across clients. Turn the bar off entirely, or only the AI-generated part.
- **Inline completion:** gray ghost text suggests the rest of the sentence as you type; press Tab or the Right Arrow to accept. IME-aware, and it has its own switch.
- **Fast, and never from the wrong Bot:** suggestions are kept per Bot and prefetched after each Bot reply, so focus-to-suggestion time dropped from about 1960 ms to about 165 ms; a shimmer shows while they generate, and the settings sit at the top level of Settings.
- **Uploads without a size limit:** files between your computer and the Bot's workspace are streamed in chunks, with no per-file size limit by default.
- **Voice:** voice input and voice calls, with speech recognition and synthesis on services you configure.
- **Image generation:** image and video generation each take their own model, results come back as attachments, and you can batch-download several at once.

<table>
  <tr>
    <td align="center"><img src="docs/images/readme/android-suggestions.webp" width="200" alt="Android client input suggestions above the composer" /><br /><sub>Input suggestions</sub></td>
    <td align="center"><img src="site/img/android-image-generation.webp" width="200" alt="Android client chatting with a design Bot that generates images" /><br /><sub>Image generation</sub></td>
  </tr>
</table>

### <img src="docs/images/icons/canvas.svg" width="22" height="22" alt="" /> Canvas

- **Interactive pages from your Bots:** a Bot writes web pages, charts and small tools as canvases, hosted by your own Host with no official cloud involved.
- **Opens inside the app:** web, desktop, Android and iOS open canvases in the app itself.
- **Private by default, public on demand:** a new canvas is visible only to you; sharing creates a public link you can copy or regenerate, and unsharing kills the link at once.
- **Canvas list in Bot details:** see, open and manage every canvas a Bot has created from its details page.

### <img src="docs/images/icons/chart.svg" width="22" height="22" alt="" /> Usage Statistics

<img src="docs/images/readme/android-usage.webp" width="200" align="right" alt="Android client usage report" />

- **Every call recorded:** the Host records the model, Bot, duration and status of every model call.
- **On every client:** the admin console, desktop and web settings, Android and iOS all have a usage report with time ranges, filters, trends, breakdowns and per-request detail.
- **CSV export:** export the report as CSV; the API is described in [docs/usage-report.md](docs/usage-report.md) (Chinese).

<br clear="right" />

### <img src="docs/images/icons/bot.svg" width="22" height="22" alt="" /> Bots That Manage Themselves

<img src="docs/images/readme/android-bot-detail.webp" width="200" align="right" alt="Android client Bot details with routines, library, the Bot's computer and instructions" />

- **Memory:** a Bot can update and recall its long-term memory on your own Host.
- **Routines:** a Bot can edit its own routines and check their run history.
- **Tracked tasks:** progress and results of tracked tasks show up in the conversation.
- **Profile edits:** a Bot can update its own profile.
- **Skill writing:** a Bot can write and update its own skills.
- **New Bots:** a Bot can create new agents directly.
- **Reasoning effort:** a Bot can adjust its own reasoning effort.
- **Forms in chat:** when a Bot needs more information, it pops up a form in the conversation for you to fill in.

<br clear="right" />

### <img src="docs/images/icons/users.svg" width="22" height="22" alt="" /> Group Chats

- **Multi-Bot group chats:** bring several Bots into one group to work together, up to 6 Bots per group.
- **Android group creation matches desktop:** Android now creates groups on a single page with a "To:" recipient bar, and names groups the same way desktop does.
- **Create while you pick:** you can create a new Bot right from the member picker and add it to the group.
- **Automatic rollback:** if group creation fails, completed steps are undone so no half-built group is left behind.

<table>
  <tr>
    <td align="center"><img src="docs/images/readme/android-chat-list.webp" width="200" alt="Android client chat list grouped into In progress and Read" /><br /><sub>Chat list grouped by status</sub></td>
    <td align="center"><img src="docs/images/readme/android-create-group.webp" width="200" alt="Android client Create group chat with the To: recipient bar" /><br /><sub>Create a group chat</sub></td>
  </tr>
</table>

### <img src="docs/images/icons/palette.svg" width="22" height="22" alt="" /> RokBot's Own Design

- **RokBot's own pickers and controls:** native system drop-downs on model routing pages are replaced by RokBot-style menus, shown as bottom sheets on Android.
- **Light and dark themes:** menus, bottom sheets and settings follow the system theme and the Chinese or English interface.
- **Animated avatars:** Bots use RokBot animated avatars by default, across 26 shapes, with an in-app style switcher.
- **Unified icons:** the desktop, in-app and About page icons all use the RokBot mark.

<table>
  <tr>
    <td align="center"><img src="docs/images/readme/android-settings.webp" width="200" alt="Android client Settings with RokBot top-level entries" /><br /><sub>Settings with RokBot entries</sub></td>
    <td align="center"><img src="site/img/android-models.webp" width="200" alt="Android client model settings page" /><br /><sub>Model settings</sub></td>
  </tr>
</table>

### <img src="docs/images/icons/monitor.svg" width="22" height="22" alt="" /> Remote Computer & Local Execution

<img src="site/img/desktop-live-vnc.webp" width="420" align="right" alt="Desktop client watching and taking over the Bot's computer live" />

- **The Bot's computer:** a built-in Linux desktop container where you can watch and take over the Bot live over VNC.
- **Remote execution node:** the built-in desktop can be swapped for a remote Linux machine under Execution environment in the admin console.
- **Work on your own computer:** a Bot can run commands and drive the GUI on a Mac, and run local commands on Windows.
- **No open ports:** clients connect out to the Host, so your computer never opens a port; sensitive actions go through auto-review and approval cards first.
- **Reading is not limited to a folder:** a Bot can read files, list folders and copy files to its own computer from anywhere on yours, except SSH/GPG keys, cloud and GitHub CLI credentials, keychains, browser passwords and cookies, credential files and RokBot's own sign-in data (also when reached through a symlink). Writing, deleting and copying files onto your computer still go through approval or auto-review first.

<br clear="right" />

### <img src="docs/images/icons/terminal.svg" width="22" height="22" alt="" /> rokbot CLI

- **One command for operations:** `rokbot` covers deployment, admin setup, environment checks, update and rollback, and local packing. It needs only Node.js 20+ and has no third-party dependencies.
- **Run it directly:** `npx rokbot --help` and `npx rokbot doctor`, or install it with `npm i -g rokbot` and use `rokbot init`, `rokbot up` and `rokbot update`.
- **Updates you can undo:** each update backs up first and records a rollback point, so `rokbot rollback` takes you back; see the [CLI guide](docs/cli.md) (Chinese).

See [docs/features.en.md](docs/features.en.md) for the full feature guide, [Screenshots](docs/screenshots.en.md) for more screens, and the [2026-11-27 release notes](docs/releases/2026-11-27.md) (Chinese) for recent changes.

## New Directions & Roadmap

<img src="docs/images/icons/map.svg" width="22" height="22" alt="" /> The following features are in development or planned and **are not available yet**:

| Feature | Description | Status |
| --- | --- | --- |
| iOS feature parity | The iOS client catches up on inline completion, in-app canvas and sharing, and other new features | In development |

## Quick Start

<img src="docs/images/icons/rocket.svg" width="22" height="22" alt="" /> On a Linux (amd64; see the ARM note below) or macOS server with Docker (Engine 26.0+ and Compose v2.26+), deploy from source: Host and the execution desktop are built on your own machine, with no prebuilt images involved:

```bash
git clone https://github.com/hongfaqiu/rokbot.git rokbot-src
cd rokbot-src/host
python3 deploy.py doctor    # check Docker, Compose version, architecture and desktop compatibility
python3 deploy.py init      # write ~/rokbot/.env; listens on 127.0.0.1:18080 only by default
python3 deploy.py up        # build and start the Host and the execution desktop
python3 deploy.py setup-key # print the one-time setup key
```

The first build downloads the original files from their official public sources and verifies them strictly. It needs Python 3.9+ (`deploy.py` was tested on 3.9, which is what macOS ships; 3.10+ is recommended), Docker Engine 26.0+, Compose v2.26+, and a fair amount of free disk space (used by build caches and images; the exact size depends on the machine), and the first build takes longer than later updates. Network access to the original file sources is needed during the build; after that everything runs locally.

On architecture: on Linux the Host runs on both amd64 and arm64, and the upstream Cursor official image behind the execution desktop is amd64 only; macOS supports Apple Silicon, but the execution desktop runs as emulated amd64 there and is slower than native (`deploy.py doctor` reports that case as `emulated-amd64`). On an ARM64 machine or Apple Silicon, read the next section first.

**ARM machines (Apple Silicon / ARM64 servers)**

Host runs natively on arm64; the execution desktop (`box`) is built on the upstream Cursor official image (`public.ecr.aws/k0i0n2g5/cursorenvironments/universal`), which is amd64 only, so the commands above stop at the architecture check unless amd64 support is prepared first, and the desktop never starts. There are two ways out:

- **Emulate on the same machine (simplest, experimental)**: on Linux, install `qemu-user-static binfmt-support` and run `sudo update-binfmts --enable qemu-x86_64`; on Apple Silicon, enable Rosetta. Then run `python3 deploy.py doctor` as above: it is ready only when `desktop` reports `emulated-amd64`, after which run `init` and `up`. This path is marked experimental; the actual speed depends on the workload, and heavy desktop work is noticeably slower.
- **Split deployment (more reliable)**: let the ARM machine run only the Host, adding `--host-only` to both `doctor` and `init` (`python3 deploy.py --host-only doctor`, `python3 deploy.py --host-only init`), then `python3 deploy.py up`. Put the execution desktop on a separate amd64 Linux machine: follow "Separate execution computer" in [`host/README.md`](host/README.md) to deploy the execution node, then open the node configuration in the admin page, enter the node address and key, and enable it. Until the node is enabled, the admin page opens and the containers may look healthy, but the chat core does not start.

Full steps are in [docs/AI-INSTALL.md](docs/AI-INSTALL.md) and [docs/faq.md](docs/faq.md).

Open `http://127.0.0.1:18080/admin`, use the setup key to set an admin password, then add a model service under Chat model and make it the default route. The web client lives at `http://127.0.0.1:18081/web/`, but its interface bundle is not part of the default build: generate one with [`web/README.md`](web/README.md) and upload it under Web in the admin console (or pass `--web-bundle` to `deploy.py up` to build it into the image), otherwise the page opens empty. For LAN or remote access, pass `--public-url` (and `--listen` if needed) to `init`; see the [deployment guide](docs/deployment.md) and the [AI install manual](docs/AI-INSTALL.md).

You can also use the `rokbot` CLI, which clones the repository for you and calls the same `host/deploy.py`:

```bash
npx rokbot doctor                        # check Node, Docker, ports, disk and certificates
npx rokbot init --mode source            # wizard: source mode, writes the config
npx rokbot up                            # start the Host and the execution desktop
npx rokbot admin                         # set the admin password for the first time
```

Or install it with `npm i -g rokbot`, or run `bash scripts/install-cli.sh` from a source checkout; see the [CLI guide](docs/cli.md) (Chinese). Prebuilt images are also available (access must be requested from the author); this does not affect the source-mode steps above. Coming from Grok Bot? After deploying, follow [Migrate from Grok Bot](docs/migrate-from-grokbot.md) (Chinese) to bring over your Bots, memories and skills.

## Get the Clients

<img src="docs/images/icons/download.svg" width="22" height="22" alt="" /> This repository does not distribute installers. Patch the official installers yourself following [Getting the Clients](docs/clients.en.md), or download them from Client updates on a deployed Host, then pair with a 6-digit code from the admin console.

Patching (including `rokbot pack`) needs the original official installer, which you supply yourself: the original Android package can be obtained from [APKPure](https://apkpure.com/grok-bot/ai.x.grok.bot), and the original iOS package (IPA) from [IPA Filezone](https://ipafilezone.com/app/x-corp/grok-bot/6794501026).

## How RokBot Differs from Upstream

<img src="docs/images/icons/compare.svg" width="22" height="22" alt="" /> RokBot is derived from the upstream open-source projects [ProkBot](https://gitee.com/ahaduoduoduo/ProkBot) and [ferretgeek/prokbot-plus](https://github.com/ferretgeek/prokbot-plus) (see [NOTICE](NOTICE)).

| Area | Official app | ProkBot | prokbot-plus | RokBot |
| --- | --- | --- | --- | --- |
| Hosting & data | Official cloud | Self-hosted Docker | Self-hosted, with ARM64 and backup/restore | Self-hosted with source build or your own images |
| Model routing | Official models only | Bring your own model | Per-Bot routes and fallbacks | 6 scenario routes, up to 8 fallbacks each |
| Clients | Official apps | macOS, iOS | Adds Windows and web | Six platforms, adds Linux and native Android |
| Chat & Bots | Official cloud features | Core chat and cloud desktop | App catalog, webhooks, usage stats | Input suggestions and completion, local canvas, usage reports, self-managing Bots, native group creation |
| Privacy | Official account and telemetry | Telemetry off | Telemetry off | Telemetry off everywhere, write-only API keys |

## Documentation

<img src="docs/images/icons/book.svg" width="22" height="22" alt="" />

| Document | Contents |
| --- | --- |
| [docs/features.en.md](docs/features.en.md) | Full feature guide |
| [docs/screenshots.en.md](docs/screenshots.en.md) | Android, desktop and admin console screenshots |
| [docs/cli.md](docs/cli.md) | rokbot CLI: deployment, admin, checks, update and rollback, packing (Chinese) |
| [docs/migrate-from-grokbot.md](docs/migrate-from-grokbot.md) | Migrating Bots, memories, skills, routines and chats from Grok Bot (Chinese) |
| [docs/usage-report.md](docs/usage-report.md) | Usage report API and screen structure (Chinese) |
| [docs/deployment.en.md](docs/deployment.en.md) | Deployment steps, script flags, initialization and model setup |
| [docs/clients.en.md](docs/clients.en.md) | Supported versions, per-platform build commands and Host distribution |
| [docs/architecture-overview.en.md](docs/architecture-overview.en.md) | Architecture overview |
| [docs/faq.en.md](docs/faq.en.md) | FAQ and distribution/compliance notes |
| [docs/releases/2026-11-27.md](docs/releases/2026-11-27.md) | 2026-11-27 release notes (Chinese) |
| [docs/AGENT_DEPLOY.en.md](docs/AGENT_DEPLOY.en.md) | Deployment runbook for AI coding agents |
| [docs/AI-INSTALL.en.md](docs/AI-INSTALL.en.md) | `host/deploy.py` deployment, operations and backup/restore |
| [docs/ARCHITECTURE.en.md](docs/ARCHITECTURE.en.md) | Full technical architecture and directory layout |
| [docs/PATCHING_WORKFLOW.en.md](docs/PATCHING_WORKFLOW.en.md) | Patch baselines and maintenance workflow |
| [docs/REBRAND_COMPAT.md](docs/REBRAND_COMPAT.md) | Rename registry and migration from older setups |
| [tests/e2e/README.md](tests/e2e/README.md) | How to run the end-to-end tests |
| [SECURITY.md](SECURITY.md) | Vulnerability reporting and deployment security advice |

## Community

The RokBot community group is a Chinese-language QQ group; feel free to ask there first if you run into problems.

Group number: **750656288**

Join link: [Join the rokbot community group](https://qun.qq.com/universal-share/share?ac=1&authKey=gORH354lqrMiX3k04g8qfJKAcWpikn%2Bn%2BFC2gFXSgbvjV2QpYHlCqdU%2F%2F7KKCPKi&busi_data=eyJncm91cENvZGUiOiI3NTA2NTYyODgiLCJ0b2tlbiI6IlQrSjYzME85UnM1THFvNDYwUWdqdnRwMUpoNjJiUjJwUkRLcUFzd1dQRlFndWpoNGNyQU9mc2dKb3R1YTZub0kiLCJ1aW4iOiI5NTEwNDI5MDUifQ%3D%3D&data=gfg-oBITsknPF-YGFRgYXqLusdSEzBcz82-x0usZYd87aXQUHN5MlGAuhy5Hknqk59wKpgzCjjygwwZsPLtpQA&svctype=4&tempid=h5_group_info)

## License

<img src="docs/images/icons/scale.svg" width="22" height="22" alt="" /> RokBot is licensed under the [RokBot Noncommercial License 1.0](LICENSE): personal use, self-hosting, study, modification and noncommercial redistribution are permitted, and all commercial use is prohibited. Portions derived from ProkBot also remain under the [ProkBot Noncommercial License 1.0](LICENSES/ProkBot-Noncommercial-1.0.txt). See [NOTICE](NOTICE) for derivation and third-party notices, and [docs/faq.en.md](docs/faq.en.md#distribution--compliance) for compliance notes.

## Acknowledgements

RokBot builds on [ProkBot](https://gitee.com/ahaduoduoduo/ProkBot) and [ferretgeek/prokbot-plus](https://github.com/ferretgeek/prokbot-plus), and drew on `rakazo`'s work on self-hosted deployment. Our thanks to all of them. Friends: [LINUX DO](https://linux.do).

## Disclaimer

RokBot is an independent open-source project and is not affiliated with or endorsed by xAI, official Grok Bot, or Cursor / Anysphere; Grok, Grok Bot and related names and marks belong to their respective owners. Please report security issues privately via [SECURITY.md](SECURITY.md).
