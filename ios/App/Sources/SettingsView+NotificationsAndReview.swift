import AVFoundation
import Charts
import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


// MARK: - Notification Sounds (Play Notification Sound master toggle + Friendly Labels)

struct NotificationSoundsView: View {
    let session: AppSessionViewModel
    @Binding var notificationsEnabled: Bool
    @Binding var notificationFrequency: String
    @Binding var selectedSound: String
    @Binding var playSound: Bool

    @Environment(\.colorScheme) private var scheme
    @State private var player: AVAudioPlayer?
    @State private var playingSoundKey: String? = nil
    @State private var playIndicatorTask: Task<Void, Never>? = nil
    @State private var saving = false
    @State private var savingNotif = false
    @State private var savingFreq = false
    @State private var isSendingTestPush = false
    @State private var testPushStatus: (ok: Bool, message: String)? = nil
    @State private var errorMessage: String? = nil
    @State private var showCustomSoundImporter = false

    private let soundKeys = NotificationSoundCatalog.builtinIds

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let errorMessage {
                    Text(errorMessage)
                        .font(.system(size: 13))
                        .foregroundStyle(p.danger)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.danger.opacity(0.1))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }

                // System notification permission status & action
                RokBotCardGroup {
                    let authStatus = LocalNotificationManager.shared.authorizationStatus
                    HStack(spacing: 12) {
                        Image(systemName: authStatus == .authorized || authStatus == .provisional ? "bell.badge.fill" : "bell.slash")
                            .font(.system(size: 16))
                            .foregroundStyle(authStatus == .authorized || authStatus == .provisional ? p.success : p.warning)
                            .frame(width: 24)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(L10n.t("系统通知权限", "System Notification Permission"))
                                .font(.system(size: RokBotType.navRowSize))
                                .foregroundStyle(p.textPrimary)
                            Text(
                                authStatus == .authorized || authStatus == .provisional
                                    ? L10n.t("已授权接收横幅、声音与离线推送", "Authorized for banners, sound & push alerts")
                                    : L10n.t("未开启系统通知，将无法弹出离线/后台消息提醒", "Disabled in iOS Settings; tap to enable push alerts")
                            )
                            .font(.system(size: 12.5))
                            .foregroundStyle(p.textSecondary)
                        }
                        Spacer()
                        Button(
                            authStatus == .authorized || authStatus == .provisional
                                ? L10n.t("已开启", "Enabled")
                                : (authStatus == .denied ? L10n.t("去设置", "Settings") : L10n.t("开启权限", "Enable"))
                        ) {
                            RokBotHaptics.tick()
                            if authStatus == .denied {
                                LocalNotificationManager.shared.openSystemNotificationSettings()
                            } else {
                                Task { await LocalNotificationManager.shared.requestAuthorizationIfNeeded() }
                            }
                        }
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(authStatus == .authorized || authStatus == .provisional ? p.success : p.accentText)
                        .padding(.horizontal, 10)
                        .frame(height: 28)
                        .background(authStatus == .authorized || authStatus == .provisional ? p.success.opacity(0.14) : p.accent)
                        .clipShape(Capsule())
                        .buttonStyle(.plain)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                }
                .task {
                    await LocalNotificationManager.shared.refreshStatus()
                }

                // Notification Preferences
                Text(L10n.t("通知设置", "Notification Preferences"))
                    .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
                    .foregroundStyle(p.textSecondary)
                    .padding(.leading, 6)

                RokBotCardGroup {
                    HStack(spacing: 12) {
                        Image(systemName: "bell")
                            .font(.system(size: 16))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 22)
                        Text(L10n.t("启用通知", "Notifications"))
                            .font(.system(size: RokBotType.navRowSize))
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        Toggle("", isOn: Binding(
                            get: { notificationsEnabled },
                            set: { next in Task { await mutateNotifications(next) } }
                        ))
                        .labelsHidden()
                        .toggleStyle(RokBotMonochromeToggleStyle())
                        .disabled(savingNotif)
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: RokBotSize.rowMin)

                    RokBotDivider()

                    HStack(spacing: 12) {
                        Image(systemName: "line.3.horizontal.decrease")
                            .font(.system(size: 16))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 22)
                        RokBotDropdownSelect(
                            title: L10n.t("通知频率", "Frequency"),
                            selection: Binding(
                                get: { notificationFrequency },
                                set: { next in Task { await mutateNotificationFrequency(next) } }
                            ),
                            options: [
                                RokBotDropdownOption(value: "every-reply", label: L10n.t("每条回复", "Every reply")),
                                RokBotDropdownOption(value: "task-complete", label: L10n.t("仅任务完成", "Task complete only")),
                                RokBotDropdownOption(value: "attention-only", label: L10n.t("仅需处理", "Needs attention only")),
                            ]
                        )
                        .disabled(savingFreq)
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: RokBotSize.rowMin)
                }

                // Play Notification Sound Master Toggle
                RokBotCardGroup {
                    HStack(spacing: 12) {
                        Image(systemName: playSound ? "speaker.wave.2" : "speaker.slash")
                            .font(.system(size: 16))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 24)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(L10n.t("播放通知提示音", "Play Notification Sound"))
                                .font(.system(size: RokBotType.navRowSize))
                                .foregroundStyle(p.textPrimary)
                            Text(L10n.t("关闭后新消息通知将以静音方式送达", "Deliver notifications silently when turned off"))
                                .font(.system(size: 13))
                                .foregroundStyle(p.textSecondary)
                        }
                        Spacer()
                        Toggle("", isOn: Binding(
                            get: { playSound },
                            set: { next in Task { await updatePlaySound(next) } }
                        ))
                        .labelsHidden()
                        .toggleStyle(RokBotMonochromeToggleStyle())
                        .disabled(saving)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                }

                #if canImport(ActivityKit)
                RokBotCardGroup {
                    HStack(spacing: 12) {
                        Image(systemName: "capsule.inset.filled")
                            .font(.system(size: 16))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 24)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(L10n.t("灵动岛与实时活动", "Dynamic Island & Live Activities"))
                                .font(.system(size: RokBotType.navRowSize))
                                .foregroundStyle(p.textPrimary)
                            Text(
                                LiveActivityController.shared.systemActivitiesEnabled
                                    ? L10n.t("通话、长任务进度与待审批常驻灵动岛和锁屏", "Show calls, task progress & approvals on Dynamic Island")
                                    : L10n.t("系统设置中已关闭实时活动，请前往开启", "Live Activities are disabled in iOS Settings")
                            )
                            .font(.system(size: 13))
                            .foregroundStyle(
                                LiveActivityController.shared.systemActivitiesEnabled ? p.textSecondary : p.warning
                            )
                        }
                        Spacer()
                        Toggle("", isOn: Binding(
                            get: { LiveActivityController.shared.isEnabled },
                            set: { next in LiveActivityController.shared.setEnabled(next) }
                        ))
                        .labelsHidden()
                        .toggleStyle(RokBotMonochromeToggleStyle())
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    if !LiveActivityController.shared.systemActivitiesEnabled {
                        RokBotDivider()
                        Button {
                            if let url = URL(string: UIApplication.openSettingsURLString) {
                                UIApplication.shared.open(url)
                            }
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "gear")
                                    .font(.system(size: 13, weight: .semibold))
                                Text(L10n.t("前往系统设置开启实时活动", "Open iOS Settings for Live Activities"))
                                    .font(.system(size: 13, weight: .semibold))
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(p.textMuted)
                            }
                            .foregroundStyle(p.warning)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 10)
                        }
                        .buttonStyle(.plain)
                    }
                    #if DEBUG
                    RokBotDivider()
                    VStack(alignment: .leading, spacing: 8) {
                        Text(L10n.t("真机灵动岛预览（仅 Debug）", "Live Activity Preview (Debug)"))
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(p.textSecondary)
                        HStack(spacing: 8) {
                            ForEach(
                                [
                                    ("call", L10n.t("通话", "Call")),
                                    ("task", L10n.t("任务", "Task")),
                                    ("approval", L10n.t("审批", "Approval")),
                                    ("clear", L10n.t("清除", "Clear")),
                                ],
                                id: \.0
                            ) { mode, label in
                                Button {
                                    RokBotHaptics.tick()
                                    LiveActivityController.shared.triggerDebugPreview(mode: mode)
                                } label: {
                                    Text(label)
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(mode == "clear" ? p.textSecondary : p.textPrimary)
                                        .frame(maxWidth: .infinity)
                                        .padding(.vertical, 7)
                                        .background(p.bgSurface2, in: Capsule())
                                        .overlay(Capsule().stroke(p.border, lineWidth: 0.8))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        let statusText = LiveActivityController.shared.lastStatusMessage.isEmpty
                            ? L10n.t(
                                "当前活跃：\(LiveActivityController.shared.activeActivityCount) 个 · 点击后请上滑回桌面或锁屏查看",
                                "Active: \(LiveActivityController.shared.activeActivityCount) · Swipe Home or lock screen to view"
                            )
                            : LiveActivityController.shared.lastStatusMessage
                        Text(statusText)
                            .font(.system(size: 11))
                            .foregroundStyle(p.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    #endif
                }
                .onAppear { LiveActivityController.shared.refreshState() }
                #endif

                Text(L10n.t("提示音", "Sound"))
                    .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
                    .foregroundStyle(p.textSecondary)
                    .padding(.leading, 6)

                RokBotCardGroup {
                    ForEach(Array(soundKeys.enumerated()), id: \.element) { idx, key in
                        if idx > 0 { RokBotDivider() }
                        let isSelected = selectedSound == key
                        Button {
                            guard playSound else { return }
                            RokBotHaptics.tick()
                            playBundledSound(named: key)
                            Task { await updateSound(key) }
                        } label: {
                            HStack(spacing: 12) {
                                let isPlayingThis = playingSoundKey == key
                                Image(systemName: isPlayingThis ? "waveform" : "music.note")
                                    .font(.system(size: 15))
                                    .foregroundStyle(isPlayingThis ? p.accent : (playSound ? p.textPrimary : p.textMuted))
                                    .frame(width: 22)
                                Text(friendlySoundLabel(key))
                                    .font(.system(size: RokBotType.navRowSize))
                                    .foregroundStyle(playSound ? p.textPrimary : p.textMuted)
                                Spacer()
                                if isPlayingThis {
                                    Text(L10n.t("播放中", "Playing"))
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(p.accentText)
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 3)
                                        .background(p.accent)
                                        .clipShape(Capsule())
                                } else {
                                    Text(isSelected ? L10n.t("已选", "Selected") : L10n.t("试听", "Play"))
                                        .font(.system(size: 13))
                                        .foregroundStyle(p.textSecondary)
                                }
                                Image(systemName: isPlayingThis ? "speaker.wave.2.fill" : (isSelected ? "checkmark" : "play.fill"))
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(isPlayingThis ? p.accent : (isSelected ? p.accent : p.textMuted))
                            }
                            .padding(.horizontal, 16)
                            .frame(minHeight: RokBotSize.rowMin)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(!playSound || saving)
                        .opacity(playSound ? 1.0 : 0.45)
                    }
                }

                // Custom notification sound (WAV / MP3 / M4A / OGG / CAF / AIFF)
                RokBotCardGroup {
                    let customName = LocalNotificationManager.shared.customSoundName
                    let isCustomSelected = selectedSound == "custom" && customName != nil
                    let isPlayingCustom = playingSoundKey == "custom"
                    VStack(spacing: 0) {
                        HStack(spacing: 12) {
                            Image(systemName: isPlayingCustom ? "waveform" : "folder.badge.music")
                                .font(.system(size: 15))
                                .foregroundStyle(isPlayingCustom ? p.accent : (playSound ? p.textPrimary : p.textMuted))
                                .frame(width: 22)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(customName.map { "\(L10n.t("自定义", "Custom")): \($0)" } ?? L10n.t("自定义提示音", "Custom sound"))
                                    .font(.system(size: RokBotType.navRowSize))
                                    .foregroundStyle(playSound ? p.textPrimary : p.textMuted)
                                    .lineLimit(1)
                                Text(L10n.t("支持 WAV / MP3 / M4A / OGG / CAF", "WAV / MP3 / M4A / OGG / CAF"))
                                    .font(.system(size: 12))
                                    .foregroundStyle(p.textSecondary)
                            }
                            Spacer(minLength: 6)
                            Button(customName == nil ? L10n.t("选择音频", "Choose") : L10n.t("更换", "Change")) {
                                RokBotHaptics.tick()
                                showCustomSoundImporter = true
                            }
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                            .padding(.horizontal, 10)
                            .frame(height: 28)
                            .background(p.bgSurface2)
                            .clipShape(Capsule())
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .contentShape(Rectangle())
                        .onTapGesture {
                            guard playSound, customName != nil else { return }
                            RokBotHaptics.tick()
                            playCustomSound()
                            Task { await updateSound("custom") }
                        }

                        if customName != nil {
                            RokBotDivider()
                            HStack(spacing: 12) {
                                Button {
                                    guard playSound else { return }
                                    RokBotHaptics.tick()
                                    playCustomSound()
                                    Task { await updateSound("custom") }
                                } label: {
                                    HStack(spacing: 6) {
                                        Image(systemName: isPlayingCustom ? "speaker.wave.2.fill" : (isCustomSelected ? "checkmark" : "play.fill"))
                                            .font(.system(size: 12.5, weight: .semibold))
                                        Text(isCustomSelected ? L10n.t("已启用 · 试听", "Active · Preview") : L10n.t("启用并试听", "Use & Preview"))
                                            .font(.system(size: 13, weight: .medium))
                                    }
                                    .foregroundStyle(isCustomSelected ? p.accent : p.textPrimary)
                                }
                                .buttonStyle(.plain)
                                .disabled(!playSound)

                                Spacer()

                                Button {
                                    RokBotHaptics.tick()
                                    LocalNotificationManager.shared.clearCustomSound()
                                    selectedSound = LocalNotificationManager.shared.selectedSound
                                } label: {
                                    Text(L10n.t("移除", "Remove"))
                                        .font(.system(size: 13, weight: .medium))
                                        .foregroundStyle(p.danger)
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 16)
                            .frame(minHeight: 40)
                        }
                    }
                }
                .opacity(playSound ? 1.0 : 0.45)

                Text(L10n.t("推送测试", "Push test"))
                    .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
                    .foregroundStyle(p.textSecondary)
                    .padding(.leading, 6)

                RokBotCardGroup {
                    Button {
                        Task { await runTestPush() }
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "bell.badge")
                                .font(.system(size: 16))
                                .foregroundStyle(p.textPrimary)
                                .frame(width: 22)
                            Text(isSendingTestPush
                                 ? L10n.t("正在发送测试通知…", "Sending test notification…")
                                 : L10n.t("发送测试通知", "Send test notification"))
                                .font(.system(size: RokBotType.navRowSize))
                                .foregroundStyle(p.textPrimary)
                            Spacer()
                            if isSendingTestPush {
                                ProgressView()
                                    .scaleEffect(0.8)
                            } else if let status = testPushStatus {
                                Text(status.message)
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(status.ok ? p.success : p.danger)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 3)
                                    .background((status.ok ? p.success : p.danger).opacity(0.12))
                                    .clipShape(Capsule())
                            }
                        }
                        .padding(.horizontal, 16)
                        .frame(minHeight: RokBotSize.rowMin)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(isSendingTestPush)
                }
            }
            .padding(16)
        }
        .background(p.bgPaper.ignoresSafeArea())
        .navigationTitle(L10n.t("通知与音效", "Notifications & Sound"))
        .navigationBarTitleDisplayMode(.inline)
        .fileImporter(
            isPresented: $showCustomSoundImporter,
            allowedContentTypes: [.audio],
            allowsMultipleSelection: false
        ) { result in
            switch result {
            case .success(let urls):
                guard let url = urls.first else { return }
                Task {
                    saving = true
                    errorMessage = nil
                    defer { saving = false }
                    do {
                        _ = try await LocalNotificationManager.shared.importCustomSound(from: url)
                        selectedSound = LocalNotificationManager.shared.selectedSound
                        playCustomSound()
                        RokBotHaptics.confirm()
                    } catch {
                        RokBotHaptics.reject()
                        errorMessage = error.localizedDescription
                    }
                }
            case .failure(let error):
                errorMessage = error.localizedDescription
            }
        }
    }

    private func updatePlaySound(_ enabled: Bool) async {
        playSound = enabled
        LocalNotificationManager.shared.setPlaySound(enabled)
        saving = true
        errorMessage = nil
        defer { saving = false }
        // Best-effort sync to Host: Legacy Host rejects sound/playSound fields with 400, never revert local choice.
        _ = try? await session.http.updateNotificationSettings(playSound: enabled)
        RokBotHaptics.confirm()
    }

    private func updateSound(_ key: String) async {
        LocalNotificationManager.shared.setSelectedSound(key)
        selectedSound = LocalNotificationManager.shared.selectedSound
        saving = true
        errorMessage = nil
        defer { saving = false }
        if selectedSound != "custom" {
            _ = try? await session.http.updateNotificationSettings(sound: selectedSound)
        }
    }

    private func configurePreviewAudioSession() {
        let audioSession = AVAudioSession.sharedInstance()
        try? audioSession.setCategory(.ambient, options: [.mixWithOthers])
        try? audioSession.setActive(true)
    }

    private func playCustomSound() {
        guard let url = LocalNotificationManager.shared.customSoundURL else { return }
        playSoundFile(url: url, key: "custom")
    }

    private func playBundledSound(named name: String) {
        let normalized = NotificationSoundCatalog.normalize(name)
        guard let url = Bundle.main.url(forResource: normalized, withExtension: "wav") else { return }
        playSoundFile(url: url, key: normalized)
    }

    private func playSoundFile(url: URL, key: String) {
        playIndicatorTask?.cancel()
        playingSoundKey = key
        configurePreviewAudioSession()
        var durationSec: Double = 1.2
        if let audio = try? AVAudioPlayer(contentsOf: url) {
            audio.volume = 0.85
            player = audio
            if audio.duration > 0 { durationSec = max(0.8, audio.duration) }
            audio.play()
        }
        playIndicatorTask = Task {
            try? await Task.sleep(for: .seconds(durationSec))
            if !Task.isCancelled && playingSoundKey == key {
                playingSoundKey = nil
            }
        }
    }

    private func mutateNotifications(_ enabled: Bool) async {
        let prev = notificationsEnabled
        notificationsEnabled = enabled
        savingNotif = true
        errorMessage = nil
        defer { savingNotif = false }
        do {
            let updated = try await session.http.setHostSettings(["notifications": .object(["isEnabled": .bool(enabled)])])
            session.home.updateSettings(updated)
            notificationsEnabled = updated.notificationsEnabled
            RokBotHaptics.confirm()
        } catch {
            notificationsEnabled = prev
            RokBotHaptics.reject()
            errorMessage = error.localizedDescription
            session.showToast(L10n.t("更新通知开关失败：\(error.localizedDescription)", "Failed to update notifications: \(error.localizedDescription)"))
        }
    }

    private func mutateNotificationFrequency(_ freq: String) async {
        let prev = notificationFrequency
        notificationFrequency = freq
        savingFreq = true
        errorMessage = nil
        defer { savingFreq = false }
        do {
            let updated = try await session.http.updateNotificationSettings(frequency: freq)
            notificationFrequency = updated.frequency
            RokBotHaptics.confirm()
        } catch {
            notificationFrequency = prev
            RokBotHaptics.reject()
            errorMessage = error.localizedDescription
            session.showToast(L10n.t("更新通知频率失败：\(error.localizedDescription)", "Failed to update frequency: \(error.localizedDescription)"))
        }
    }

    private func runTestPush() async {
        guard !isSendingTestPush else { return }
        isSendingTestPush = true
        testPushStatus = nil
        defer { isSendingTestPush = false }
        do {
            let res = try await session.http.sendTestPush()
            let notifId = res["notificationId"]?.string ?? "test-\(Int(Date().timeIntervalSince1970))"
            await LocalNotificationManager.shared.requestAuthorizationIfNeeded()
            LocalNotificationManager.shared.deliverLocal(
                id: notifId,
                title: "Test Notification",
                body: L10n.t("来自 RokBot Host 的推送测试提醒", "Push delivery check from RokBot Host"),
                agentId: session.home.agents.first?.id ?? "main",
                type: "test"
            )
            RokBotHaptics.confirm()
            testPushStatus = (true, L10n.t("已发送 ✓", "Sent ✓"))
            session.showToast(L10n.t("测试通知已发送", "Test notification sent"))
        } catch {
            RokBotHaptics.reject()
            testPushStatus = (false, L10n.t("发送失败", "Failed"))
            errorMessage = error.localizedDescription
        }
    }
}

// MARK: - Auto Review Settings View

struct AutoReviewSettingsView: View {
    @Bindable var vm: SettingsViewModel
    let session: AppSessionViewModel
    @Binding var autoReviewEnabled: Bool
    @Binding var localToolPermission: String
    @Binding var highRiskCommandApprovalEnabled: Bool
    let isAdminRole: Bool

    @Environment(\.colorScheme) private var scheme
    @State private var savingAutoReview = false
    @State private var savingToolPerm = false
    @State private var savingHighRiskApproval = false
    @State private var errorMessage: String? = nil

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let errorMessage {
                    Text(errorMessage)
                        .font(.system(size: 13))
                        .foregroundStyle(p.danger)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.danger.opacity(0.1))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }

                Text(L10n.t("审查与权限", "Review & Permissions"))
                    .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
                    .foregroundStyle(p.textSecondary)
                    .padding(.leading, 6)

                RokBotCardGroup {
                    HStack(spacing: 12) {
                        Image(systemName: "checkmark.shield")
                            .font(.system(size: 16))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 22)
                        Text(L10n.t("自动审查", "Auto review"))
                            .font(.system(size: RokBotType.navRowSize))
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        Toggle("", isOn: Binding(
                            get: { autoReviewEnabled },
                            set: { next in Task { await mutateAutoReview(next) } }
                        ))
                        .labelsHidden()
                        .toggleStyle(RokBotMonochromeToggleStyle())
                        .disabled(savingAutoReview)
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: RokBotSize.rowMin)

                    RokBotDivider()

                    HStack(spacing: 12) {
                        Image(systemName: "slider.horizontal.3")
                            .font(.system(size: 16))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 22)
                        RokBotDropdownSelect(
                            title: L10n.t("本地工具权限", "Local tool permission"),
                            selection: Binding(
                                get: { localToolPermission },
                                set: { next in Task { await mutateToolPermission(next) } }
                            ),
                            options: [
                                RokBotDropdownOption(value: "ask", label: L10n.t("始终询问", "Ask")),
                                RokBotDropdownOption(value: "always", label: L10n.t("始终允许", "Always")),
                                RokBotDropdownOption(value: "never", label: L10n.t("从不", "Never")),
                            ]
                        )
                        .disabled(savingToolPerm)
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: RokBotSize.rowMin)

                    if isAdminRole {
                        RokBotDivider()

                        HStack(spacing: 12) {
                            Image(systemName: "exclamationmark.shield")
                                .font(.system(size: 16))
                                .foregroundStyle(p.textPrimary)
                                .frame(width: 22)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(L10n.t("高危命令二次审批", "High-risk command approval"))
                                    .font(.system(size: RokBotType.navRowSize))
                                    .foregroundStyle(p.textPrimary)
                                Text(L10n.t("仅管理员 · 拦截 rm -rf、sudo 等高危命令", "Admin only · Confirm rm -rf, sudo & high-risk shells"))
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(p.textMuted)
                            }
                            Spacer()
                            Toggle("", isOn: Binding(
                                get: { highRiskCommandApprovalEnabled },
                                set: { next in Task { await mutateHighRiskCommandApproval(next) } }
                            ))
                            .labelsHidden()
                            .toggleStyle(RokBotMonochromeToggleStyle())
                            .disabled(savingHighRiskApproval)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .frame(minHeight: RokBotSize.rowMin)
                    }
                }
            }
            .padding(16)
        }
        .background(p.bgPaper.ignoresSafeArea())
        .navigationTitle(L10n.t("自动审查", "Auto Review"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func mutateAutoReview(_ enabled: Bool) async {
        let prev = autoReviewEnabled
        autoReviewEnabled = enabled
        savingAutoReview = true
        errorMessage = nil
        defer { savingAutoReview = false }
        do {
            var autoObj = vm.hostSettings.raw["autoReviewInstructions"]?.object ?? [:]
            autoObj["isEnabled"] = .bool(enabled)
            let updated = try await session.http.setHostSettings(["autoReviewInstructions": .object(autoObj)])
            session.home.updateSettings(updated)
            autoReviewEnabled = updated.autoReviewEnabled
            RokBotHaptics.confirm()
        } catch {
            autoReviewEnabled = prev
            RokBotHaptics.reject()
            let msg = L10n.t("更新自动审查失败：\(error.localizedDescription)", "Failed to update auto review: \(error.localizedDescription)")
            errorMessage = msg
            session.showToast(msg)
        }
    }

    private func mutateToolPermission(_ mode: String) async {
        let prev = localToolPermission
        localToolPermission = mode
        savingToolPerm = true
        errorMessage = nil
        defer { savingToolPerm = false }
        do {
            let updated = try await session.http.setHostSettings(["localToolPermission": .string(mode)])
            session.home.updateSettings(updated)
            localToolPermission = updated.localToolPermission
            RokBotHaptics.confirm()
        } catch {
            localToolPermission = prev
            RokBotHaptics.reject()
            let msg = L10n.t("更新权限失败：\(error.localizedDescription)", "Failed to update tool permission: \(error.localizedDescription)")
            errorMessage = msg
            session.showToast(msg)
        }
    }

    private func mutateHighRiskCommandApproval(_ enabled: Bool) async {
        let prev = highRiskCommandApprovalEnabled
        highRiskCommandApprovalEnabled = enabled
        savingHighRiskApproval = true
        errorMessage = nil
        defer { savingHighRiskApproval = false }
        do {
            let updated = try await session.http.setHostSettings(["highRiskCommandApprovalEnabled": .bool(enabled)])
            session.home.updateSettings(updated)
            highRiskCommandApprovalEnabled = updated.highRiskCommandApprovalEnabled
            RokBotHaptics.confirm()
        } catch {
            highRiskCommandApprovalEnabled = prev
            RokBotHaptics.reject()
            let msg = L10n.t("更新高危命令审批失败：\(error.localizedDescription)", "Failed to update high-risk command approval: \(error.localizedDescription)")
            errorMessage = msg
            session.showToast(msg)
        }
    }
}

