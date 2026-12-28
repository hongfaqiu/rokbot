import AVFoundation
import Charts
import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


struct ConnectionSettingsView: View {
    @Bindable var session: AppSessionViewModel
    var onOpenDiagnostics: (() -> Void)? = nil
    let onRevoked: () -> Void
    @State private var showRevokeConfirm = false
    @State private var revokeError: String? = nil
    @State private var revoking = false
    @State private var showChangePassword = false

    var body: some View {
        Form {
            Section(L10n.t("连接状态", "Connection")) {
                LabeledContent("Host", value: session.hostProfile?.gatewayUrl ?? "-")
                LabeledContent(L10n.t("链路", "Route"), value: session.routeMode ?? "direct")
                LabeledContent(L10n.t("实时流", "Stream"), value: session.connectionState.rawValue)
                LabeledContent(L10n.t("设备 ID", "Device ID"), value: session.hostProfile?.deviceId ?? "-")
                if let onOpenDiagnostics {
                    Button {
                        RokBotHaptics.lightClick()
                        onOpenDiagnostics()
                    } label: {
                        Label(L10n.t("运行诊断", "Run Diagnostics"), systemImage: "waveform.path.ecg")
                    }
                }
            }
            Section(L10n.t("账号安全", "Security")) {
                Button(L10n.t("修改密码", "Change Password")) {
                    showChangePassword = true
                }
            }
            Section {
                Button(L10n.t("撤销本设备", "Revoke this device"), role: .destructive) {
                    showRevokeConfirm = true
                }
                .disabled(revoking)
            }
        }
        .navigationTitle(L10n.t("连接与设备", "Connection"))
        .sheet(isPresented: $showChangePassword) {
            ChangePasswordSheet(session: session)
        }
        .alert(L10n.t("撤销本设备？", "Revoke this device?"), isPresented: $showRevokeConfirm) {
            Button(L10n.t("撤销", "Revoke"), role: .destructive) {
                Task { await attemptRevoke() }
            }
            Button(L10n.t("取消", "Cancel"), role: .cancel) {}
        } message: {
            Text(L10n.t("将向 Host 申请立即注销设备令牌，注销后需重新登录。", "Requests the Host to invalidate this device token immediately. You'll need to sign in again."))
        }
        .alert(
            L10n.t("无法通知 Host 撤销设备", "Could not revoke on Host"),
            isPresented: Binding(get: { revokeError != nil }, set: { if !$0 { revokeError = nil } })
        ) {
            Button(L10n.t("重试", "Retry")) {
                revokeError = nil
                Task { await attemptRevoke() }
            }
            Button(L10n.t("仅清除本地", "Clear locally"), role: .destructive) {
                revokeError = nil
                Task {
                    await session.signOut(revokeOnHost: false)
                    onRevoked()
                }
            }
            Button(L10n.t("取消", "Cancel"), role: .cancel) { revokeError = nil }
        } message: {
            Text(revokeError ?? "")
        }
    }

    private func attemptRevoke() async {
        revoking = true
        defer { revoking = false }
        do {
            try await session.http.revokeThisDevice()
            await session.signOut(revokeOnHost: false)
            RokBotHaptics.confirm()
            onRevoked()
        } catch {
            RokBotHaptics.reject()
            revokeError = error.localizedDescription
        }
    }
}

struct UpdatesSettingsView: View {
    let session: AppSessionViewModel
    @Environment(\.openURL) private var openURL
    @Environment(\.colorScheme) private var colorScheme
    @State private var hostVersion = "-"
    @State private var latestManifest: AppUpdateManifest?
    @State private var isChecking = false
    @State private var statusText: String?

    @State private var hostCfg: HostUpdatesConfigModel?
    @State private var platformStatuses: [String: HostUpdatesPlatformStatusModel] = [:]
    @State private var canEditHostCfg = false
    @State private var upstreamUrlText = RokBotHTTPClient.defaultCloudflareUpdatesBase
    @State private var isSavingCfg = false
    @State private var isSyncing = false
    @State private var isPushing = false
    @State private var adminOverview: AdminUpdatesOverviewModel?
    @State private var isUpdatingHost = false
    @State private var isUpdatingWeb = false
    @State private var updatingComputerId: String? = nil

    private var currentVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.34"
    }
    private var currentBuild: Int {
        Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "34") ?? 34
    }

    private var isTestFlightBuild: Bool {
        Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt"
    }

    var body: some View {
        Form {
            Section(L10n.t("iOS 客户端更新", "iOS App Update")) {
                LabeledContent(L10n.t("当前版本", "Current version"), value: "\(currentVersion) (\(currentBuild))")
                LabeledContent(L10n.t("Host 版本", "Host version"), value: hostVersion)
                if isTestFlightBuild {
                    Text(L10n.t("当前为 TestFlight 公测版，应用更新将通过 TestFlight 自动推送。", "You are running a TestFlight beta build. App updates are delivered via TestFlight."))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                } else {
                    if let m = latestManifest {
                        LabeledContent(
                            L10n.t("最新版本", "Latest version"),
                            value: "\(m.versionName)\(m.versionCode.map { " (\($0))" } ?? "")"
                        )
                        if let notes = m.localizedReleaseNotes(localeCode: session.effectiveLocaleCode), !notes.isEmpty {
                            let palette = RokBotPalette.forScheme(colorScheme)
                            VStack(alignment: .leading, spacing: 8) {
                                Text(L10n.t("更新内容", "What's New"))
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                MarkdownRenderer(
                                    text: AppUpdateManifest.normalizeReleaseNotesMarkdown(notes),
                                    textColor: palette.textPrimary,
                                    accentColor: palette.accent,
                                    surfaceColor: palette.bgSurface2,
                                    borderColor: palette.borderSubtle,
                                    compact: true
                                )
                            }
                            .padding(.vertical, 4)
                        }
                        if let targetStr = (m.provisioned ? m.itmsServicesUrl : nil) ?? m.downloadUrl,
                           let url = URL(string: targetStr) {
                            Button {
                                openURL(url)
                            } label: {
                                Label(
                                    m.provisioned
                                        ? L10n.t("OTA 一键安装", "Install OTA")
                                        : L10n.t("前往下载页面 / IPA", "Download IPA"),
                                    systemImage: "arrow.down.circle.fill"
                                )
                            }
                        }
                    }
                    Button {
                        Task { await checkNow() }
                    } label: {
                        HStack {
                            Text(L10n.t("检查更新", "Check for updates"))
                            Spacer()
                            if isChecking { ProgressView() }
                        }
                    }
                    .disabled(isChecking)
                    if let statusText {
                        Text(statusText)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
            }

            if session.isPaired && canEditHostCfg {
                if let ov = adminOverview {
                    Section(L10n.t("管理员远程更新中心", "Admin Remote Updates")) {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(L10n.t("Host 服务端", "Host Server"))
                                Text("v\(ov.host.currentVersion)\(ov.host.latestVersion.map { " → v\($0)" } ?? "")")
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button(isUpdatingHost ? L10n.t("更新中…", "Updating…") : L10n.t("无感更新 Host", "Update Host")) {
                                Task { await triggerHostUpdate() }
                            }
                            .font(.caption.weight(.semibold))
                            .disabled(isUpdatingHost || !ov.host.updateAvailable || ov.host.latestVersion == nil)
                        }

                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Web UI")
                                Text("v\(ov.web.currentVersion)\(ov.web.latestVersion.map { " → v\($0)" } ?? "")")
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button(isUpdatingWeb ? L10n.t("更新中…", "Updating…") : L10n.t("热更新 Web UI", "Update Web UI")) {
                                Task { await triggerWebUpdate() }
                            }
                            .font(.caption.weight(.semibold))
                            .disabled(isUpdatingWeb || !ov.web.updateAvailable || ov.web.latestVersion == nil)
                        }

                        ForEach(ov.computers) { pc in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(spacing: 6) {
                                        Circle()
                                            .fill(pc.online ? Color.green : Color.secondary.opacity(0.4))
                                            .frame(width: 7, height: 7)
                                        Text(pc.label)
                                    }
                                    Text("\(pc.platform.uppercased()) · \(pc.appVersion.map { "v\($0)" } ?? "-")\(pc.latestVersion.map { " → v\($0)" } ?? "")\(pc.updateState != "idle" && pc.updateState != "up_to_date" ? " · \(pc.updateState)" : "")")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button(updatingComputerId == pc.id ? L10n.t("下发中…", "Sending…") : L10n.t("更新并重启", "Update")) {
                                    Task { await triggerComputerUpdate(pc.id, targetVersion: pc.latestVersion) }
                                }
                                .font(.caption.weight(.semibold))
                                .disabled(
                                    updatingComputerId == pc.id
                                        || !pc.updateAvailable
                                        || pc.latestVersion == nil
                                        || ["downloading", "verifying", "installing"].contains(pc.updateState)
                                )
                            }
                        }
                    }
                }

                Section(L10n.t("Host 更新后端配置", "Host Update Backend")) {
                    ForEach(["android", "ios", "mac", "web"], id: \.self) { plat in
                        let st = platformStatuses[plat]
                        let label = plat == "android" ? "Android" : plat == "ios" ? "iOS" : plat == "mac" ? "macOS" : "Web"
                        let val = st?.versionName.map { "v\($0)\((st?.deltaCount ?? 0) > 0 ? " · \(st!.deltaCount)Δ" : "")" } ?? "—"
                        LabeledContent(label, value: val)
                    }

                    if canEditHostCfg, let cfg = hostCfg {
                        Toggle(L10n.t("启用更新服务", "Enable Updates"), isOn: Binding(
                            get: { cfg.enabled },
                            set: { hostCfg?.enabled = $0 }
                        ))
                        TextField(L10n.t("上游 CF 域名", "Upstream URL"), text: $upstreamUrlText)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                        RokBotDropdownSelect(
                            title: L10n.t("频道", "Channel"),
                            selection: Binding(
                                get: { cfg.track },
                                set: { hostCfg?.track = $0 }
                            ),
                            options: [
                                RokBotDropdownOption(value: "stable", label: "Stable"),
                                RokBotDropdownOption(value: "beta", label: "Beta"),
                            ]
                        )
                        Toggle(L10n.t("自动检测上游", "Auto-check"), isOn: Binding(
                            get: { cfg.autoCheckEnabled },
                            set: { hostCfg?.autoCheckEnabled = $0 }
                        ))
                        Toggle(L10n.t("发现新版自动推送", "Auto-push"), isOn: Binding(
                            get: { cfg.autoPushEnabled },
                            set: { hostCfg?.autoPushEnabled = $0 }
                        ))
                        Toggle(L10n.t("允许 Host 代理下载", "Proxy Download"), isOn: Binding(
                            get: { cfg.allowProxyDownload },
                            set: { hostCfg?.allowProxyDownload = $0 }
                        ))

                        Button(L10n.t("保存配置（热生效）", "Save Config (Live)")) {
                            Task { await saveConfig() }
                        }
                        .disabled(isSavingCfg)

                        Button(L10n.t("立即检测同步", "Sync Now")) {
                            Task { await syncNow() }
                        }
                        .disabled(isSyncing)

                        Button(L10n.t("推送更新通知给所有账号", "Push Update Alert")) {
                            Task { await pushAlert() }
                        }
                        .disabled(isPushing)
                    } else if let cfg = hostCfg {
                        LabeledContent(L10n.t("上游更新源", "Upstream"), value: cfg.upstreamBaseUrl)
                    }
                }
            }
        }
        .navigationTitle(L10n.t("更新", "Updates"))
        .task(id: session.updatesConfigRevision) {
            await loadInitial()
        }
    }

    private func loadInitial() async {
        if let st = try? await session.http.getHostStatus() {
            hostVersion = st["hostVersion"]?.text ?? "-"
        }
        if let cfgRes = try? await session.http.getUpdatesConfig() {
            canEditHostCfg = cfgRes.canEdit
            hostCfg = cfgRes.config
            platformStatuses = cfgRes.platforms
            upstreamUrlText = cfgRes.config.upstreamBaseUrl
            if cfgRes.canEdit {
                adminOverview = try? await session.http.getUpdatesOverview()
            }
        }
        latestManifest = session.availableAppUpdate
    }

    private func triggerHostUpdate() async {
        isUpdatingHost = true
        defer { isUpdatingHost = false }
        do {
            let res = try await session.http.applyHostUpdate()
            let v = res["version"]?.text ?? ""
            session.showToast(L10n.t("Host 已无感更新至 v\(v)，正在重启…", "Host updated to v\(v), restarting…"))
            adminOverview = try? await session.http.getUpdatesOverview()
        } catch {
            session.showToast(error.localizedDescription)
        }
    }

    private func triggerWebUpdate() async {
        isUpdatingWeb = true
        defer { isUpdatingWeb = false }
        do {
            let res = try await session.http.applyWebUpdate()
            let v = res["version"]?.text ?? ""
            session.showToast(L10n.t("Web UI 已热更新至 v\(v)", "Web UI updated to v\(v)"))
            adminOverview = try? await session.http.getUpdatesOverview()
        } catch {
            session.showToast(error.localizedDescription)
        }
    }

    private func triggerComputerUpdate(_ computerId: String, targetVersion: String?) async {
        updatingComputerId = computerId
        defer { updatingComputerId = nil }
        do {
            _ = try await session.http.applyComputerUpdate(computerId: computerId, targetVersion: targetVersion)
            session.showToast(L10n.t("已下发更新并自动重启指令", "Update & restart command sent"))
            adminOverview = try? await session.http.getUpdatesOverview()
        } catch {
            session.showToast(error.localizedDescription)
        }
    }

    private func checkNow() async {
        isChecking = true
        defer { isChecking = false }
        await session.checkAppUpdates(force: true)
        latestManifest = try? await session.http.getUpdatesManifest(platform: "ios", refresh: true)
        if let m = latestManifest, m.isNewerThan(currentVersion: currentVersion, currentBuild: currentBuild) {
            statusText = L10n.t("发现新版本 v\(m.versionName)", "Update available: v\(m.versionName)")
        } else {
            statusText = L10n.t("当前已是最新版本", "You're up to date")
        }
    }

    private func saveConfig() async {
        guard let cfg = hostCfg else { return }
        isSavingCfg = true
        defer { isSavingCfg = false }
        do {
            let res = try await session.http.updateUpdatesConfig([
                "enabled": .bool(cfg.enabled),
                "upstreamBaseUrl": .string(upstreamUrlText.trimmingCharacters(in: .whitespacesAndNewlines)),
                "track": .string(cfg.track),
                "autoCheckEnabled": .bool(cfg.autoCheckEnabled),
                "autoPushEnabled": .bool(cfg.autoPushEnabled),
                "allowProxyDownload": .bool(cfg.allowProxyDownload),
            ])
            hostCfg = res.config
            platformStatuses = res.platforms
            upstreamUrlText = res.config.upstreamBaseUrl
            session.showToast(L10n.t("更新配置已保存并热生效", "Update config saved live"))
        } catch {
            session.showToast(error.localizedDescription)
        }
    }

    private func syncNow() async {
        isSyncing = true
        defer { isSyncing = false }
        do {
            _ = try await session.http.syncUpdates(notify: false)
            if let res = try? await session.http.getUpdatesConfig() {
                platformStatuses = res.platforms
            }
            session.showToast(L10n.t("已同步最新更新清单", "Manifests synced"))
        } catch {
            session.showToast(error.localizedDescription)
        }
    }

    private func pushAlert() async {
        isPushing = true
        defer { isPushing = false }
        do {
            _ = try await session.http.notifyUpdates(platform: "all", force: true, locale: session.effectiveLocaleCode)
            session.showToast(L10n.t("已推送更新通知", "Update alert pushed"))
        } catch {
            session.showToast(error.localizedDescription)
        }
    }
}

struct AboutSettingsView: View {
    let session: AppSessionViewModel
    var onReplayOnboarding: (() -> Void)? = nil

    var body: some View {
        Form {
            Section {
                LabeledContent(L10n.t("应用", "App"), value: "RokBot (iOS)")
                LabeledContent("Bundle ID", value: "dev.rokbot.app")
                LabeledContent(L10n.t("版本", "Version"), value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.0")
                LabeledContent(L10n.t("架构", "Architecture"), value: "Native Swift 6 + SwiftUI")
            }

            if session.isPaired {
                Section {
                    Button {
                        RokBotHaptics.lightClick()
                        onReplayOnboarding?()
                        session.replayOnboarding()
                    } label: {
                        Label(L10n.t("重新查看新手引导", "Replay Onboarding Tour"), systemImage: "sparkles.rectangle.stack")
                    }
                }
            }
        }
        .navigationTitle(L10n.t("关于", "About"))
    }
}

// MARK: - DiagnosticsSettingsView (4-Category Network Diagnostics & Speedtest)

struct DiagnosticsSettingsView: View {
    @Bindable var session: AppSessionViewModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var report: NetworkDiagnosticsReport? = nil
    @State private var diagRunning = false
    @State private var speedtest: SpeedtestReport? = nil
    @State private var speedRunning = false

    private var appVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.0"
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                CircleIconButton(systemName: "chevron.left", accessibilityLabel: L10n.t("返回", "Back")) {
                    dismiss()
                }
                Text(L10n.t("运行诊断", "Run Diagnostics"))
                    .font(.system(size: RokBotType.headerTitleSize, weight: RokBotType.headerTitleWeight))
                    .foregroundStyle(p.textPrimary)
                Spacer()
            }
            .padding(.horizontal, RokBotPad.headerHorizontal)
            .padding(.vertical, RokBotPad.headerVertical)

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    // 1. Overview card
                    RokBotCardGroup {
                        diagKvRow("Host", value: session.hostProfile?.gatewayUrl ?? "—", monospace: false, palette: p)
                        RokBotDivider()
                        diagKvRow(L10n.t("连接路由", "Route"), value: report?.route ?? session.routeMode ?? "direct", palette: p)
                        RokBotDivider()
                        diagKvRow(L10n.t("实时事件流", "SSE Stream"), value: session.connectionState.rawValue, palette: p)
                        RokBotDivider()
                        diagKvRow(L10n.t("设备 ID", "Device ID"), value: session.hostProfile?.deviceId ?? "—", palette: p)
                        RokBotDivider()
                        diagKvRow(
                            L10n.t("客户端 / Host 版本", "App / Host"),
                            value: "v\(appVersion) / \(report?.hostVersion ?? "—")",
                            palette: p
                        )
                    }

                    // 2. Actions
                    HStack(spacing: 10) {
                        Button {
                            RokBotHaptics.lightClick()
                            Task { await runDiagnostics() }
                        } label: {
                            HStack(spacing: 6) {
                                if diagRunning {
                                    ProgressView().scaleEffect(0.75).tint(p.accentText)
                                } else {
                                    Image(systemName: "bolt.fill").font(.system(size: 13))
                                }
                                Text(diagRunning ? L10n.t("诊断中…", "Running…") : L10n.t("四维网络诊断", "Run Diagnostics"))
                                    .font(.system(size: 13.5, weight: .semibold))
                            }
                            .foregroundStyle(p.accentText)
                            .frame(maxWidth: .infinity)
                            .frame(height: 42)
                            .background(diagRunning ? p.accent.opacity(0.6) : p.accent)
                            .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(diagRunning)

                        Button {
                            RokBotHaptics.lightClick()
                            Task { await runSpeedtest() }
                        } label: {
                            HStack(spacing: 6) {
                                if speedRunning {
                                    ProgressView().scaleEffect(0.75).tint(p.textPrimary)
                                } else {
                                    Image(systemName: "speedometer").font(.system(size: 13))
                                }
                                Text(speedRunning ? L10n.t("测速中…", "Testing…") : L10n.t("延迟与测速", "Speedtest"))
                                    .font(.system(size: 13.5, weight: .semibold))
                            }
                            .foregroundStyle(p.textPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 42)
                            .background(p.bgCard)
                            .clipShape(Capsule())
                            .overlay(Capsule().stroke(p.border, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .disabled(speedRunning)
                    }

                    if report != nil {
                        Button {
                            copyReport()
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "doc.on.doc").font(.system(size: 13))
                                Text(L10n.t("复制诊断报告（已脱敏）", "Copy Redacted Report"))
                                    .font(.system(size: 13.5, weight: .semibold))
                            }
                            .foregroundStyle(p.textPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 40)
                            .background(p.bgCard)
                            .clipShape(Capsule())
                            .overlay(Capsule().stroke(p.border, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }

                    // 3. Recovery hint when API probe fails
                    if let rep = report, !rep.api.ok {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 8) {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .foregroundStyle(p.danger)
                                Text(L10n.t("连接排查建议", "Troubleshooting Hint"))
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(p.textPrimary)
                            }
                            Text(hintText(for: rep))
                                .font(.system(size: 12.5))
                                .foregroundStyle(p.textSecondary)
                            Button {
                                RokBotHaptics.lightClick()
                                session.reconnectNow()
                            } label: {
                                Text(session.isManualReconnecting ? L10n.t("重连中…", "Retrying…") : L10n.t("重试连接", "Retry"))
                                    .font(.system(size: 13, weight: .bold))
                                    .foregroundStyle(p.danger)
                            }
                            .buttonStyle(.plain)
                            .disabled(session.isManualReconnecting)
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.danger.opacity(scheme == .dark ? 0.16 : 0.08))
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(p.danger.opacity(0.32), lineWidth: 1))
                    }

                    // 4. 4-Category Diagnostic Report
                    if let rep = report {
                        Text(L10n.t("四维网络诊断结果", "4-Category Diagnostics"))
                            .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
                            .foregroundStyle(p.textSecondary)
                            .padding(.leading, 6)

                        VStack(spacing: 8) {
                            diagCategoryCard("API", result: rep.api, palette: p)
                            diagCategoryCard("SSE", result: rep.sse, palette: p)
                            diagCategoryCard("Voice WS", result: rep.voiceWs, palette: p)
                            diagCategoryCard(
                                "Latency",
                                result: DiagnosticCategoryResult(
                                    ok: rep.latency.ok,
                                    status: nil,
                                    latencyMs: rep.latency.latencyMs,
                                    detail: rep.latency.detail
                                ),
                                palette: p
                            )
                        }
                    }

                    // 5. Speedtest results
                    if let st = speedtest {
                        Text(L10n.t("测速结果", "Speedtest"))
                            .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
                            .foregroundStyle(p.textSecondary)
                            .padding(.leading, 6)

                        if st.ok {
                            HStack(spacing: 8) {
                                speedTile(L10n.t("延迟", "Ping"), value: "\(st.rttMs) ms", palette: p)
                                speedTile(L10n.t("下载", "Download"), value: st.downloadMbps.map { "\($0) Mbps" } ?? "—", palette: p)
                                speedTile(L10n.t("上传", "Upload"), value: st.uploadMbps.map { "\($0) Mbps" } ?? "—", palette: p)
                            }
                            .padding(12)
                            .background(p.bgCard)
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(p.border, lineWidth: 1))
                        } else {
                            Text(L10n.t("测速失败：\(st.error ?? "不可达")", "Speedtest failed: \(st.error ?? "unreachable")"))
                                .font(.system(size: 13))
                                .foregroundStyle(p.danger)
                                .padding(14)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(p.bgCard)
                                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(p.border, lineWidth: 1))
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
            }
        }
        .background((scheme == .dark ? p.bgPaper : p.bgSidebar).ignoresSafeArea())
        .navigationBarBackButtonHidden(true)
        .enableInteractivePopGesture()
        .task {
            if report == nil {
                await runDiagnostics()
            }
        }
    }

    private func runDiagnostics() async {
        guard !diagRunning else { return }
        diagRunning = true
        let rep = await RokBotNetworkDiagnostics.run(
            http: session.http,
            sseState: session.connectionState,
            routeMode: session.routeMode
        )
        report = rep
        diagRunning = false
        if rep.ok { RokBotHaptics.confirm() } else { RokBotHaptics.reject() }
    }

    private func runSpeedtest() async {
        guard !speedRunning else { return }
        speedRunning = true
        let res = await RokBotNetworkDiagnostics.runSpeedtest(http: session.http)
        speedtest = res
        speedRunning = false
        if res.ok {
            RokBotHaptics.confirm()
        } else {
            RokBotHaptics.reject()
            session.showToast(L10n.t("测速失败：\(res.error ?? "不可达")", "Speedtest failed: \(res.error ?? "unreachable")"))
        }
    }

    private func copyReport() {
        guard let current = report else { return }
        let text = RokBotNetworkDiagnostics.formatReportText(
            current,
            speedtest: speedtest,
            appVersion: appVersion,
            deviceId: session.hostProfile?.deviceId
        )
        #if canImport(UIKit)
        UIPasteboard.general.string = text
        #endif
        RokBotHaptics.confirm()
        session.showToast(L10n.t("已复制诊断报告", "Diagnostics report copied"))
    }

    private func hintText(for rep: NetworkDiagnosticsReport) -> String {
        if rep.api.status == 401 || rep.api.status == 403 {
            return L10n.t(
                "服务器可达，但设备登录凭证已失效（HTTP \(rep.api.status ?? 401)）。请重新登录配对。",
                "Host is reachable, but this device session was rejected (HTTP \(rep.api.status ?? 401)). Please sign in again."
            )
        }
        return L10n.t(
            "当前无法访问 Host。请检查本机网络、Host 服务状态、中继服务器，以及代理或防火墙设置。",
            "Unable to reach Host. Check device network, Host status, relay server, or proxy/firewall settings."
        )
    }

    private func diagKvRow(_ label: String, value: String, monospace: Bool = true, palette p: RokBotPalette) -> some View {
        HStack {
            Text(label)
                .font(.system(size: 13.5))
                .foregroundStyle(p.textSecondary)
            Spacer(minLength: 12)
            Text(value)
                .font(monospace ? .system(size: 12.5, weight: .medium, design: .monospaced) : .system(size: 13, weight: .medium))
                .foregroundStyle(p.textPrimary)
                .lineLimit(1)
                .truncationMode(.middle)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    private func diagCategoryCard(_ label: String, result: DiagnosticCategoryResult, palette p: RokBotPalette) -> some View {
        let tone = result.ok ? p.success : p.danger
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(label)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(p.textPrimary)
                Spacer()
                Text("\(result.ok ? "OK" : "FAIL") · \(result.latencyMs)ms")
                    .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(tone)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 3)
                    .background(tone.opacity(0.14))
                    .clipShape(Capsule())
            }
            Text(RokBotNetworkDiagnostics.redact(result.detail))
                .font(.system(size: 12.5))
                .foregroundStyle(p.textSecondary)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(p.border, lineWidth: 1))
    }

    private func speedTile(_ label: String, value: String, palette p: RokBotPalette) -> some View {
        VStack(spacing: 3) {
            Text(label)
                .font(.system(size: 11))
                .foregroundStyle(p.textMuted)
            Text(value)
                .font(.system(size: 13, weight: .semibold, design: .monospaced))
                .foregroundStyle(p.textPrimary)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .padding(.horizontal, 6)
        .background(p.bgSurface2)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
