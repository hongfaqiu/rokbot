import AVFoundation
import Charts
import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


// MARK: - Native AccountProfileView & Shared ChangePasswordSheet

struct AccountProfileView: View {
    @Bindable var vm: SettingsViewModel
    let session: AppSessionViewModel
    let initialProfile: ProfileResponse?
    var onOpenConnection: (() -> Void)? = nil
    let onProfileUpdated: (ProfileResponse) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var displayName: String = ""
    @State private var avatarDataUrl: String? = nil
    @State private var username: String = ""
    @State private var role: String = ""
    @State private var hostName: String = ""

    @State private var uploadingAvatar = false
    @State private var savingName = false
    @State private var errorMessage: String? = nil

    @State private var showPhotoSheet = false
    @State private var showPhotoPicker = false
    @State private var pickerItem: PhotosPickerItem? = nil
    @State private var showCameraPicker = false
    @State private var pendingCropImage: UIImage? = nil
    @State private var showAdjustPhotoSheet = false
    @State private var showChangePassword = false

    private var hasAvatar: Bool {
        avatarDataUrl?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
    }

    private var effectiveAvatarLabel: String {
        if !displayName.isEmpty { return displayName }
        if !username.isEmpty { return username }
        return "RokBot"
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        VStack(spacing: 0) {
            // Header
            HStack(spacing: 12) {
                CircleIconButton(systemName: "chevron.left", accessibilityLabel: L10n.t("返回", "Back")) {
                    dismiss()
                }
                Text(L10n.t("账号与安全", "Account & Security"))
                    .font(.system(size: RokBotType.headerTitleSize, weight: RokBotType.headerTitleWeight))
                    .foregroundStyle(p.textPrimary)
                Spacer()
            }
            .padding(.horizontal, RokBotPad.headerHorizontal)
            .padding(.vertical, RokBotPad.headerVertical)

            ScrollView {
                VStack(spacing: 16) {
                    // Centered 88pt avatar with bottom-right pencil badge + upload spinner
                    Button {
                        RokBotHaptics.tick()
                        showPhotoSheet = true
                    } label: {
                        ZStack(alignment: .bottomTrailing) {
                            ZStack {
                                UserProfileAvatarView(
                                    name: effectiveAvatarLabel,
                                    dataUrl: avatarDataUrl,
                                    size: 88
                                )
                                if uploadingAvatar {
                                    Circle()
                                        .fill(Color.black.opacity(0.45))
                                        .frame(width: 88, height: 88)
                                    ProgressView().tint(.white)
                                }
                            }
                            Image(systemName: "pencil")
                                .font(.system(size: 13, weight: .bold))
                                .foregroundStyle(p.accentText)
                                .frame(width: 30, height: 30)
                                .background(Circle().fill(p.accent))
                                .overlay(Circle().stroke(p.bgPaper, lineWidth: 2))
                        }
                    }
                    .buttonStyle(.plain)
                    .disabled(uploadingAvatar)
                    .padding(.top, 10)
                    .accessibilityLabel(L10n.t("更换头像", "Change profile photo"))

                    Text(L10n.t("点击头像更换照片", "Tap avatar to change photo"))
                        .font(.system(size: 12.5))
                        .foregroundStyle(p.textSecondary)

                    // Identity metadata: @username + Admin/Member pill + Host
                    if !username.isEmpty || !role.isEmpty {
                        HStack(spacing: 8) {
                            if !username.isEmpty {
                                Text("@\(username)")
                                    .font(.system(size: 13.5, weight: .medium))
                                    .foregroundStyle(p.textSecondary)
                            }
                            if !role.isEmpty {
                                let isAdmin = role.lowercased() == "admin"
                                Text(isAdmin ? L10n.t("管理员", "Admin") : L10n.t("成员", "Member"))
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(p.textPrimary)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 3)
                                    .background(isAdmin ? p.accent.opacity(0.12) : p.bgSurface2)
                                    .clipShape(Capsule())
                                    .overlay(Capsule().stroke(p.border, lineWidth: 1))
                            }
                        }
                    }

                    if !hostName.isEmpty {
                        Text(hostName)
                            .font(.system(size: 12))
                            .foregroundStyle(p.textMuted)
                            .lineLimit(1)
                    }

                    if let errorMessage {
                        Text(errorMessage)
                            .font(.system(size: 13))
                            .foregroundStyle(p.danger)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .background(p.danger.opacity(0.1))
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }

                    // Display Name Card
                    VStack(alignment: .leading, spacing: 8) {
                        Text(L10n.t("显示名称", "Display Name"))
                            .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
                            .foregroundStyle(p.textSecondary)
                            .padding(.leading, 6)

                        RokBotCardGroup {
                            VStack(spacing: 12) {
                                TextField(
                                    L10n.t("输入显示名称", "Enter display name"),
                                    text: Binding(
                                        get: { displayName },
                                        set: { displayName = String($0.prefix(60)) }
                                    )
                                )
                                .font(.system(size: 15))
                                .foregroundStyle(p.textPrimary)
                                .disabled(savingName)
                                .padding(.horizontal, 14)
                                .frame(height: 46)
                                .background(p.bgSurface2)
                                .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.input, style: .continuous))

                                let canSave = !savingName && !displayName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                Button {
                                    Task { await saveDisplayName() }
                                } label: {
                                    HStack(spacing: 8) {
                                        if savingName {
                                            ProgressView().tint(p.accentText)
                                        }
                                        Text(savingName ? L10n.t("保存中…", "Saving…") : L10n.t("保存资料", "Save Profile"))
                                            .font(.system(size: 15, weight: .semibold))
                                            .foregroundStyle(canSave ? p.accentText : p.textMuted)
                                    }
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 46)
                                    .background(canSave ? p.accent : p.border)
                                    .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                                .disabled(!canSave)
                            }
                            .padding(14)
                        }
                    }

                    // Security / Change Password & Devices
                    VStack(alignment: .leading, spacing: 8) {
                        Text(L10n.t("安全与设备", "Security & Devices"))
                            .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
                            .foregroundStyle(p.textSecondary)
                            .padding(.leading, 6)

                        RokBotCardGroup {
                            Button {
                                RokBotHaptics.lightClick()
                                showChangePassword = true
                            } label: {
                                HStack(spacing: 12) {
                                    Image(systemName: "key")
                                        .font(.system(size: 16))
                                        .foregroundStyle(p.textPrimary)
                                        .frame(width: 24)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(L10n.t("修改密码", "Change Password"))
                                            .font(.system(size: RokBotType.navRowSize))
                                            .foregroundStyle(p.textPrimary)
                                        Text(L10n.t("修改当前账号的 Host 登录密码", "Update your Host account password"))
                                            .font(.system(size: 13))
                                            .foregroundStyle(p.textSecondary)
                                    }
                                    Spacer()
                                    ChevronGlyph()
                                }
                                .padding(.horizontal, 16)
                                .padding(.vertical, 12)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)

                            if let onOpenConnection {
                                RokBotDivider()

                                Button {
                                    RokBotHaptics.lightClick()
                                    onOpenConnection()
                                } label: {
                                    HStack(spacing: 12) {
                                        Image(systemName: "iphone")
                                            .font(.system(size: 16))
                                            .foregroundStyle(p.textPrimary)
                                            .frame(width: 24)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(L10n.t("已登录设备", "Signed-in Devices"))
                                                .font(.system(size: RokBotType.navRowSize))
                                                .foregroundStyle(p.textPrimary)
                                            Text(L10n.t("查看并管理当前账号下的设备会话", "Inspect and manage signed-in devices"))
                                                .font(.system(size: 13))
                                                .foregroundStyle(p.textSecondary)
                                        }
                                        Spacer()
                                        ChevronGlyph()
                                    }
                                    .padding(.horizontal, 16)
                                    .padding(.vertical, 12)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(p.bgPaper.ignoresSafeArea())
        .navigationBarBackButtonHidden(true)
        .enableInteractivePopGesture()
        .onAppear { populateInitial() }
        .task { await refreshProfile() }
        .photosPicker(isPresented: $showPhotoPicker, selection: $pickerItem, matching: .images)
        .onChange(of: pickerItem) { _, newItem in
            guard let newItem else { return }
            Task { await handlePickedPhoto(newItem) }
        }
        .sheet(isPresented: $showPhotoSheet) {
            changePhotoSheet(palette: p)
                .presentationDetents([.height(hasAvatar ? 310 : 255)])
                .presentationCornerRadius(RokBotRadius.sheet)
        }
        .sheet(isPresented: $showCameraPicker) {
            CameraCapturePicker(
                onPicked: { img in
                    showCameraPicker = false
                    pendingCropImage = img
                    showAdjustPhotoSheet = true
                },
                onCancel: { showCameraPicker = false }
            )
            .ignoresSafeArea()
        }
        .sheet(isPresented: $showAdjustPhotoSheet) {
            AdjustPhotoSheet(
                title: L10n.t("调整头像", "Adjust Photo"),
                initialImage: pendingCropImage,
                onConfirm: { pngBase64, _ in
                    pendingCropImage = nil
                    showAdjustPhotoSheet = false
                    Task { await uploadAvatar(pngBase64: pngBase64) }
                },
                onCancel: {
                    pendingCropImage = nil
                    showAdjustPhotoSheet = false
                }
            )
        }
        .sheet(isPresented: $showChangePassword) {
            ChangePasswordSheet(session: session)
        }
    }

    private func changePhotoSheet(palette p: RokBotPalette) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(L10n.t("更换头像", "Change profile photo"))
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(p.textPrimary)
                .padding(.top, 8)

            RokBotCardGroup {
                Button {
                    showPhotoSheet = false
                    if UIImagePickerController.isSourceTypeAvailable(.camera) {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                            showCameraPicker = true
                        }
                    } else {
                        RokBotHaptics.reject()
                        errorMessage = L10n.t("此设备没有可用相机，请从相册选择照片。", "No camera available on this device. Choose from Photos instead.")
                        session.showToast(L10n.t("此设备没有可用相机", "No camera available on this device"))
                    }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "camera")
                            .font(.system(size: 16))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 24)
                        Text(L10n.t("拍照", "Take photo"))
                            .font(.system(size: RokBotType.navRowSize))
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        ChevronGlyph()
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: RokBotSize.rowMin)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                RokBotDivider()

                Button {
                    showPhotoSheet = false
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                        showPhotoPicker = true
                    }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "photo")
                            .font(.system(size: 16))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 24)
                        Text(L10n.t("从相册选择", "Choose from Photos"))
                            .font(.system(size: RokBotType.navRowSize))
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        ChevronGlyph()
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: RokBotSize.rowMin)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                if hasAvatar {
                    RokBotDivider()
                    Button {
                        showPhotoSheet = false
                        Task { await removeAvatar() }
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "trash")
                                .font(.system(size: 16))
                                .foregroundStyle(p.danger)
                                .frame(width: 24)
                            Text(L10n.t("移除头像", "Remove photo"))
                                .font(.system(size: RokBotType.navRowSize))
                                .foregroundStyle(p.danger)
                            Spacer()
                        }
                        .padding(.horizontal, 16)
                        .frame(minHeight: RokBotSize.rowMin)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }

            Button {
                showPhotoSheet = false
            } label: {
                Text(L10n.t("取消", "Cancel"))
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(p.textPrimary)
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
                    .background(p.bgCard)
                    .clipShape(Capsule())
                    .overlay(Capsule().stroke(p.border, lineWidth: 1))
            }
            .buttonStyle(.plain)

            Spacer()
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .background(p.bgPaper.ignoresSafeArea())
    }

    private func populateInitial() {
        displayName = initialProfile?.displayName.isEmpty == false ? (initialProfile?.displayName ?? "") : vm.profileName
        avatarDataUrl = initialProfile?.avatarDataUrl ?? vm.profileAvatarDataUrl ?? session.profileAvatarDataUrl
        username = initialProfile?.username ?? session.hostProfile?.user?.username ?? ""
        role = initialProfile?.role ?? session.hostProfile?.user?.role ?? ""
        hostName = initialProfile?.hostName ?? session.hostProfile?.gatewayUrl ?? ""
    }

    private func refreshProfile() async {
        if let fresh = try? await session.http.fetchProfile() {
            if !fresh.displayName.isEmpty { displayName = fresh.displayName }
            avatarDataUrl = fresh.avatarDataUrl
            if let u = fresh.username, !u.isEmpty { username = u }
            if let r = fresh.role, !r.isEmpty { role = r }
            if let h = fresh.hostName, !h.isEmpty { hostName = h }
            onProfileUpdated(fresh)
        }
    }

    private func handlePickedPhoto(_ item: PhotosPickerItem) async {
        defer { pickerItem = nil }
        errorMessage = nil
        guard let data = try? await item.loadTransferable(type: Data.self) else {
            errorMessage = L10n.t("无法打开此图片，请重新选择", "Couldn't open this photo. Choose another.")
            return
        }
        if data.count > AvatarCropMath.maxSourceBytes {
            errorMessage = L10n.t("请选择小于 25 MB 的图片", "Choose a photo under 25 MB.")
            return
        }
        guard let img = UIImage(data: data) else {
            errorMessage = L10n.t("无法解析此图片，请重新选择", "Couldn't open this photo. Choose another.")
            return
        }
        pendingCropImage = img
        showAdjustPhotoSheet = true
    }

    private func uploadAvatar(pngBase64: String) async {
        uploadingAvatar = true
        errorMessage = nil
        defer { uploadingAvatar = false }
        let dataUrl = "data:image/png;base64,\(pngBase64)"
        do {
            let trimmedName = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
            try await vm.updateProfile(
                displayName: trimmedName.isEmpty ? nil : trimmedName,
                avatarDataUrl: dataUrl,
                includeAvatarNull: false
            )
            avatarDataUrl = dataUrl
            let updated = ProfileResponse(
                displayName: vm.profileName,
                avatarDataUrl: vm.profileAvatarDataUrl,
                username: username,
                role: role,
                hostName: hostName
            )
            onProfileUpdated(updated)
            RokBotHaptics.confirm()
            session.showToast(L10n.t("头像已更新", "Profile photo updated"))
        } catch {
            RokBotHaptics.reject()
            errorMessage = L10n.t("上传头像失败：\(error.localizedDescription)", "Failed to upload photo: \(error.localizedDescription)")
        }
    }

    private func removeAvatar() async {
        uploadingAvatar = true
        errorMessage = nil
        defer { uploadingAvatar = false }
        do {
            try await vm.deleteProfileAvatar()
            avatarDataUrl = nil
            let updated = ProfileResponse(
                displayName: vm.profileName,
                avatarDataUrl: nil,
                username: username,
                role: role,
                hostName: hostName
            )
            onProfileUpdated(updated)
            RokBotHaptics.confirm()
            session.showToast(L10n.t("已移除头像", "Profile photo removed"))
        } catch {
            RokBotHaptics.reject()
            errorMessage = L10n.t("移除头像失败：\(error.localizedDescription)", "Failed to remove photo: \(error.localizedDescription)")
        }
    }

    private func saveDisplayName() async {
        let trimmed = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        savingName = true
        errorMessage = nil
        defer { savingName = false }
        do {
            try await vm.updateProfile(displayName: trimmed, avatarDataUrl: avatarDataUrl, includeAvatarNull: false)
            let updated = ProfileResponse(
                displayName: vm.profileName,
                avatarDataUrl: vm.profileAvatarDataUrl,
                username: username,
                role: role,
                hostName: hostName
            )
            onProfileUpdated(updated)
            RokBotHaptics.confirm()
            session.showToast(L10n.t("资料已保存", "Profile saved"))
        } catch {
            RokBotHaptics.reject()
            errorMessage = L10n.t("保存失败：\(error.localizedDescription)", "Save failed: \(error.localizedDescription)")
        }
    }
}

struct ChangePasswordSheet: View {
    let session: AppSessionViewModel
    var onSuccess: (() -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var confirmPassword = ""
    @State private var revokeOtherDevices = false
    @State private var showCurrent = false
    @State private var showNew = false
    @State private var showConfirm = false
    @State private var submitting = false
    @State private var errorText: String? = nil

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    passwordField(
                        label: L10n.t("当前密码", "Current Password"),
                        text: $currentPassword,
                        revealed: $showCurrent,
                        palette: p
                    )
                    passwordField(
                        label: L10n.t("新密码（至少 8 位）", "New Password (min 8 chars)"),
                        text: Binding(
                            get: { newPassword },
                            set: { newPassword = String($0.prefix(128)); errorText = nil }
                        ),
                        revealed: $showNew,
                        palette: p
                    )
                    passwordField(
                        label: L10n.t("确认新密码", "Confirm New Password"),
                        text: Binding(
                            get: { confirmPassword },
                            set: { confirmPassword = String($0.prefix(128)); errorText = nil }
                        ),
                        revealed: $showConfirm,
                        palette: p
                    )

                    RokBotCardGroup {
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(L10n.t("同时下线其他设备", "Sign out other devices"))
                                    .font(.system(size: 15, weight: .medium))
                                    .foregroundStyle(p.textPrimary)
                                Text(L10n.t("撤销其他已配对设备的会话令牌", "Revoke sessions on all other devices"))
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(p.textMuted)
                            }
                            Spacer()
                            Toggle("", isOn: $revokeOtherDevices)
                                .labelsHidden()
                                .toggleStyle(RokBotMonochromeToggleStyle())
                                .disabled(submitting)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                    }

                    if let errorText {
                        Text(errorText)
                            .font(.system(size: 13))
                            .foregroundStyle(p.danger)
                            .padding(.horizontal, 4)
                    }

                    Button {
                        Task { await submit() }
                    } label: {
                        HStack(spacing: 8) {
                            if submitting {
                                ProgressView().tint(p.accentText)
                            }
                            Text(submitting ? L10n.t("提交中…", "Saving…") : L10n.t("确认修改", "Update"))
                                .font(.system(size: 15.5, weight: .semibold))
                                .foregroundStyle(p.accentText)
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 48)
                        .background(p.accent)
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(submitting)
                    .padding(.top, 4)
                }
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(p.bgSidebar.ignoresSafeArea())
            .navigationTitle(L10n.t("修改密码", "Change Password"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("取消", "Cancel")) { dismiss() }
                        .disabled(submitting)
                }
            }
        }
    }

    private func passwordField(
        label: String,
        text: Binding<String>,
        revealed: Binding<Bool>,
        palette p: RokBotPalette
    ) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(p.textSecondary)
                .padding(.leading, 4)
            HStack(spacing: 8) {
                Image(systemName: "lock")
                    .font(.system(size: 14))
                    .foregroundStyle(p.textMuted)
                Group {
                    if revealed.wrappedValue {
                        TextField("••••••••", text: text)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    } else {
                        SecureField("••••••••", text: text)
                    }
                }
                .font(.system(size: 15))
                .foregroundStyle(p.textPrimary)
                .disabled(submitting)

                Button {
                    revealed.wrappedValue.toggle()
                } label: {
                    Image(systemName: revealed.wrappedValue ? "eye.slash" : "eye")
                        .font(.system(size: 14))
                        .foregroundStyle(p.textMuted)
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 14)
            .frame(height: 46)
            .background(p.bgCard)
            .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.input, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: RokBotRadius.input, style: .continuous).stroke(p.border, lineWidth: 1))
        }
    }

    private func submit() async {
        guard !submitting else { return }
        if currentPassword.isEmpty {
            errorText = L10n.t("请输入当前密码", "Please enter your current password")
            RokBotHaptics.reject()
            return
        }
        if newPassword.count < 8 {
            errorText = L10n.t("新密码至少需要 8 位字符", "New password must be at least 8 characters")
            RokBotHaptics.reject()
            return
        }
        if newPassword.count > 128 {
            errorText = L10n.t("新密码不能超过 128 位字符", "New password must be at most 128 characters")
            RokBotHaptics.reject()
            return
        }
        if newPassword != confirmPassword {
            errorText = L10n.t("两次输入的新密码不一致", "New passwords do not match")
            RokBotHaptics.reject()
            return
        }
        if newPassword == currentPassword {
            errorText = L10n.t("新密码不能与当前密码相同", "New password must be different from current password")
            RokBotHaptics.reject()
            return
        }

        submitting = true
        errorText = nil
        defer { submitting = false }

        do {
            let res = try await session.http.changePassword(
                currentPassword: currentPassword,
                newPassword: newPassword,
                revokeOtherDevices: revokeOtherDevices
            )
            RokBotHaptics.confirm()
            if revokeOtherDevices && res.revokedDevicesCount > 0 {
                session.showToast(L10n.t(
                    "密码已修改，已下线 \(res.revokedDevicesCount) 台其他设备",
                    "Password updated (\(res.revokedDevicesCount) other device(s) signed out)"
                ))
            } else {
                session.showToast(L10n.t("密码已修改", "Password updated"))
            }
            onSuccess?()
            dismiss()
        } catch {
            RokBotHaptics.reject()
            if let rokErr = error as? RokBotError, let code = rokErr.statusCode {
                switch code {
                case 401:
                    errorText = L10n.t("当前密码不正确", "Current password is incorrect")
                case 429:
                    errorText = L10n.t("尝试过于频繁，请稍后再试", "Too many attempts. Please try again later.")
                default:
                    errorText = error.localizedDescription
                }
            } else {
                errorText = error.localizedDescription
            }
        }
    }
}

