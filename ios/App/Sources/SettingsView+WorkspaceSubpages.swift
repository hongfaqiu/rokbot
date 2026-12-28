import AVFoundation
import Charts
import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


struct ComputersSettingsView: View {
    @Bindable var vm: SettingsViewModel
    let session: AppSessionViewModel
    @State private var computerControlEnabled = true
    @State private var busyId: String?
    @State private var permBusyId: String?
    @State private var screenshotsById: [String: UIImage] = [:]
    @State private var previewImage: UIImage?

    private func permissionLabel(_ mode: String) -> String {
        switch mode {
        case "always": return L10n.t("始终允许", "Always")
        case "never": return L10n.t("从不允许", "Never")
        default: return L10n.t("每次询问", "Ask")
        }
    }

    private func decodeScreenshot(from res: JSONValue) -> UIImage? {
        let nested = res["data"]
        let b64Raw = res["screenshotBase64"]?.string ?? nested?["screenshotBase64"]?.string
        if let b64 = b64Raw, let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) {
            return UIImage(data: data)
        }
        let dataUrl = res["dataUrl"]?.string ?? nested?["dataUrl"]?.string
        if let url = dataUrl, let comma = url.firstIndex(of: ",") {
            let payload = String(url[url.index(after: comma)...])
            if let data = Data(base64Encoded: payload, options: .ignoreUnknownCharacters) {
                return UIImage(data: data)
            }
        }
        return nil
    }

    var body: some View {
        List {
            Section {
                Toggle(isOn: Binding(
                    get: { computerControlEnabled },
                    set: { next in
                        computerControlEnabled = next
                        Task {
                            do {
                                _ = try await session.http.setComputerControlEnabled(next)
                                session.showToast(next ? L10n.t("原生电脑控制已开启", "Computer control enabled") : L10n.t("原生电脑控制已暂停", "Computer control paused"))
                            } catch {
                                computerControlEnabled = !next
                                session.showToast(error.localizedDescription)
                            }
                        }
                    }
                )) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(L10n.t("原生电脑控制 (Native CUA v2)", "Native Computer Control (CUA v2)"))
                            .font(.headline)
                        Text(L10n.t("已内化为核心能力，不再作为插件存在", "Built-in core capability"))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            } header: {
                Text(L10n.t("全局开关", "Global Control"))
            }

            Section {
                if vm.computers.isEmpty {
                    ContentUnavailableView(L10n.t("暂无可用电脑", "No computers"), systemImage: "desktopcomputer")
                } else {
                    ForEach(Array(vm.computers.enumerated()), id: \.offset) { _, comp in
                        let id = comp["id"]?.text ?? ""
                        let label = comp["label"]?.text ?? id
                        let platform = comp["platform"]?.text ?? ""
                        let connected = comp["connected"]?.bool ?? false
                        let cuaReady = comp["cuaReady"]?.bool ?? false
                        let isBoxd = id == "boxd-primary" || id.hasPrefix("boxd")
                        let currentPerm = vm.hostSettings.localToolPermissionByMachineId[id]
                            ?? comp["localToolPermission"]?.text
                            ?? vm.hostSettings.localToolPermission
                        let isAdmin = (session.hostProfile?.user?.role ?? "").lowercased() == "admin"
                        let canEditPerm = isAdmin || (!isBoxd && id != "local-virtual" && id != "host-local")
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Circle()
                                    .fill(connected ? Color.green : Color.gray)
                                    .frame(width: 8, height: 8)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(label).font(.headline)
                                    Text("\(platform) · \(cuaReady ? L10n.t("CUA 就绪", "CUA Ready") : L10n.t("仅状态", "Status only"))")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Menu {
                                    ForEach(["ask", "always", "never"], id: \.self) { mode in
                                        Button {
                                            permBusyId = id
                                            Task {
                                                defer { permBusyId = nil }
                                                do {
                                                    try await vm.setComputerLocalToolPermission(computerId: id, mode: mode)
                                                    session.showToast(L10n.t("\(label) 执行权限已设为「\(permissionLabel(mode))」", "\(label) set to \(permissionLabel(mode))"))
                                                } catch {
                                                    session.showToast(error.localizedDescription)
                                                }
                                            }
                                        } label: {
                                            if mode == currentPerm {
                                                Label(permissionLabel(mode), systemImage: "checkmark")
                                            } else {
                                                Text(permissionLabel(mode))
                                            }
                                        }
                                    }
                                } label: {
                                    HStack(spacing: 4) {
                                        Text(permissionLabel(currentPerm))
                                        Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold))
                                    }
                                    .font(.caption.weight(.medium))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(Color.secondary.opacity(0.14))
                                    .clipShape(Capsule())
                                }
                                .disabled(!canEditPerm || permBusyId == id)
                            }
                            if connected && !isBoxd {
                                HStack(spacing: 8) {
                                    Button {
                                        busyId = id
                                        Task {
                                            defer { busyId = nil }
                                            do {
                                                let res = try await session.http.triggerCuaAction(
                                                    computerId: id,
                                                    action: [
                                                        "action": .string("computer_observe"),
                                                        "format": .string("jpeg"),
                                                        "quality": .number(80),
                                                    ]
                                                )
                                                if res["ok"]?.bool == false {
                                                    session.showToast(res["error"]?.text ?? L10n.t("截屏失败", "Screenshot failed"))
                                                    return
                                                }
                                                if let img = decodeScreenshot(from: res) {
                                                    screenshotsById[id] = img
                                                    session.showToast(L10n.t("已获取屏幕截图", "Screenshot captured"))
                                                } else {
                                                    session.showToast(L10n.t("未返回屏幕截图", "No screenshot returned"))
                                                }
                                            } catch {
                                                session.showToast(error.localizedDescription)
                                            }
                                        }
                                    } label: {
                                        Label(L10n.t("截屏", "Screenshot"), systemImage: "camera")
                                    }
                                    .buttonStyle(.bordered)
                                    .controlSize(.small)
                                    .disabled(busyId == id)

                                    Button(L10n.t("急停", "Stop"), role: .destructive) {
                                        busyId = id
                                        Task {
                                            defer { busyId = nil }
                                            do {
                                                _ = try await session.http.emergencyStopComputer(computerId: id, reason: "ios")
                                                session.showToast(L10n.t("已发送急停指令", "Emergency stop sent"))
                                                await vm.loadComputers()
                                            } catch {
                                                session.showToast(error.localizedDescription)
                                            }
                                        }
                                    }
                                    .buttonStyle(.bordered)
                                    .controlSize(.small)
                                    .disabled(busyId == id)
                                }
                            }
                            if let img = screenshotsById[id] {
                                VStack(alignment: .trailing, spacing: 4) {
                                    HStack {
                                        Text(L10n.t("屏幕截图", "Screenshot"))
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(.secondary)
                                        Spacer()
                                        Button {
                                            screenshotsById.removeValue(forKey: id)
                                        } label: {
                                            Image(systemName: "xmark.circle.fill")
                                                .foregroundStyle(.secondary)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                    Button {
                                        previewImage = img
                                    } label: {
                                        Image(uiImage: img)
                                            .resizable()
                                            .scaledToFit()
                                            .frame(maxHeight: 200)
                                            .frame(maxWidth: .infinity)
                                            .clipShape(RoundedRectangle(cornerRadius: 10))
                                    }
                                    .buttonStyle(.plain)
                                }
                                .padding(.top, 2)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
            } header: {
                Text(L10n.t("设备节点", "Desktop Nodes"))
            }
        }
        .navigationTitle(L10n.t("电脑与桌面控制", "Computers & Control"))
        .sheet(isPresented: Binding(get: { previewImage != nil }, set: { if !$0 { previewImage = nil } })) {
            if let img = previewImage {
                NavigationStack {
                    ScrollView([.horizontal, .vertical]) {
                        Image(uiImage: img)
                            .resizable()
                            .scaledToFit()
                            .frame(maxWidth: .infinity)
                            .padding()
                    }
                    .navigationTitle(L10n.t("屏幕截图", "Screenshot"))
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button(L10n.t("关闭", "Close")) { previewImage = nil }
                        }
                    }
                }
            }
        }
        .task {
            await vm.loadComputers()
            if let resp = try? await session.http.getComputers() {
                computerControlEnabled = resp["computerControlEnabled"]?.bool ?? resp["cuaPluginEnabled"]?.bool ?? true
            }
        }
    }
}

struct GlobalContextSettingsView: View {
    @Bindable var vm: SettingsViewModel
    let session: AppSessionViewModel
    @State private var inspectingAgent: (id: String, name: String)?

    var body: some View {
        List(Array(vm.contextOverview.enumerated()), id: \.offset) { _, item in
            let aid = item["agentId"]?.text ?? ""
            let name = session.home.agent(for: aid)?.name ?? aid
            let used = max(0, item["usedTokens"]?.int ?? 0)
            let win = max(0, item["contextWindowTokens"]?.int ?? 0)
            let ratio: Double = win > 0 ? min(1.0, max(0.0, Double(used) / Double(win))) : 0
            let aggObj = item["aggregate"]?.object
            let wCount = aggObj?["workerCount"]?.int ?? (item["workers"]?.array?.count ?? 0)
            let maxWPct = aggObj?["maxWorkerUsagePercent"]?.double ?? 0
            let overallRatio = max(ratio, min(1.0, max(0.0, maxWPct / 100.0)))
            Button {
                RokBotHaptics.lightClick()
                inspectingAgent = (aid, name)
            } label: {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text(name).font(.headline).foregroundStyle(.primary)
                        Spacer()
                        Text(win > 0
                             ? "\(ContextWindowFormatting.formatTokens(Int64(used))) / \(ContextWindowFormatting.formatTokens(Int64(win))) (\(Int((ratio * 100).rounded()))%)"
                             : "\(ContextWindowFormatting.formatTokens(Int64(used))) tok")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    if wCount > 0 {
                        Text(L10n.t("+\(wCount) 子线程 · 最高 \(Int(maxWPct.rounded()))%", "+\(wCount) workers · max \(Int(maxWPct.rounded()))%"))
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(overallRatio >= 0.9 ? Color.red : (overallRatio >= 0.75 ? Color.orange : Color.secondary))
                    }
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.secondary.opacity(0.18)).frame(height: 5)
                            if ratio > 0 {
                                Capsule().fill(overallRatio >= 0.9 ? Color.red : (overallRatio >= 0.75 ? Color.orange : Color.primary))
                                    .frame(width: max(4, geo.size.width * ratio), height: 5)
                            }
                        }
                    }
                    .frame(height: 5)
                }
                .padding(.vertical, 4)
            }
            .buttonStyle(.plain)
        }
        .navigationTitle(L10n.t("上下文", "Context"))
        .sheet(isPresented: Binding(get: { inspectingAgent != nil }, set: { if !$0 { inspectingAgent = nil } })) {
            if let target = inspectingAgent {
                ContextInspectorView(agentId: target.id, agentName: target.name, session: session)
            }
        }
        .task { await vm.loadContextOverview() }
    }
}

struct GlobalLibrarySettingsView: View {
    let session: AppSessionViewModel
    @Environment(\.colorScheme) private var scheme
    @State private var selectedAgentId: String = ""
    @State private var files: [JSONValue] = []
    @State private var isLoading = false
    @State private var isUploading = false
    @State private var showImporter = false
    @State private var showPhotosPicker = false
    @State private var pickedPhoto: PhotosPickerItem? = nil
    @State private var fullscreenPreview: LibraryPreviewItem? = nil
    @State private var sheetPreview: LibraryPreviewItem? = nil
    @State private var pendingDeleteName: String? = nil

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        List {
            if !session.home.agents.isEmpty {
                RokBotDropdownSelect(
                    title: "Bot",
                    selection: $selectedAgentId,
                    options: session.home.agents.map { RokBotDropdownOption(value: $0.id, label: $0.name) }
                )
                .onChange(of: selectedAgentId) { _, next in
                    Task { await reloadFiles(for: next) }
                }
            }

            if isLoading && files.isEmpty {
                HStack {
                    Spacer()
                    ProgressView()
                    Spacer()
                }
            } else if files.isEmpty {
                ContentUnavailableView(
                    L10n.t("资料库为空", "Library empty"),
                    systemImage: "folder",
                    description: Text(L10n.t("点击右上角 + 上传文件或照片", "Tap + to upload files or photos"))
                )
            } else {
                ForEach(Array(files.enumerated()), id: \.offset) { _, f in
                    let name = f["name"]?.text ?? "file"
                    let bytes = f["sizeBytes"]?.int ?? 0
                    let contentType = f["contentType"]?.text
                    let kind = LibraryFileRouter.previewKind(fileName: name, contentType: contentType)

                    Button {
                        RokBotHaptics.lightClick()
                        let item = LibraryPreviewItem(agentId: selectedAgentId, file: f)
                        switch kind {
                        case .image, .video:
                            fullscreenPreview = item
                        case .audio, .document:
                            sheetPreview = item
                        }
                    } label: {
                        HStack(spacing: 12) {
                            FileKindIcon(filename: name, mimeType: contentType)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(name)
                                    .font(.body)
                                    .foregroundStyle(p.textPrimary)
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                Text(ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file))
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(p.textSecondary)
                            }
                            Spacer()
                            ChevronGlyph()
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .swipeActions {
                        Button(L10n.t("删除", "Delete"), role: .destructive) {
                            pendingDeleteName = name
                        }
                    }
                }
            }
        }
        .navigationTitle(L10n.t("资料库", "Library"))
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if isUploading {
                    ProgressView()
                } else {
                    Menu {
                        Button { showImporter = true } label: {
                            Label(L10n.t("选择文件", "Choose File"), systemImage: "doc.badge.plus")
                        }
                        Button { showPhotosPicker = true } label: {
                            Label(L10n.t("从相册上传", "Upload from Photos"), systemImage: "photo.on.rectangle")
                        }
                    } label: {
                        Image(systemName: "plus")
                    }
                    .disabled(selectedAgentId.isEmpty)
                }
            }
        }
        .task {
            if selectedAgentId.isEmpty, let first = session.home.agents.first {
                selectedAgentId = first.id
                await reloadFiles(for: first.id)
            }
        }
        .refreshable {
            await reloadFiles(for: selectedAgentId)
        }
        .photosPicker(isPresented: $showPhotosPicker, selection: $pickedPhoto, matching: .any(of: [.images, .videos]))
        .onChange(of: pickedPhoto) { _, item in
            guard let item else { return }
            pickedPhoto = nil
            Task { await uploadPickedPhoto(item) }
        }
        .fileImporter(isPresented: $showImporter, allowedContentTypes: [.item]) { res in
            if case .success(let url) = res {
                let ok = url.startAccessingSecurityScopedResource()
                defer { if ok { url.stopAccessingSecurityScopedResource() } }
                if let data = try? Data(contentsOf: url) {
                    Task { await uploadData(name: url.lastPathComponent, data: data) }
                }
            }
        }
        .fullScreenCover(item: $fullscreenPreview) { item in
            LibraryFilePreviewModal(item: item, http: session.http) {
                fullscreenPreview = nil
            }
        }
        .sheet(item: $sheetPreview) { item in
            LibraryFilePreviewModal(item: item, http: session.http) {
                sheetPreview = nil
            }
        }
        .alert(
            L10n.t("删除文件？", "Delete file?"),
            isPresented: Binding(get: { pendingDeleteName != nil }, set: { if !$0 { pendingDeleteName = nil } })
        ) {
            Button(L10n.t("删除", "Delete"), role: .destructive) {
                if let name = pendingDeleteName {
                    pendingDeleteName = nil
                    Task { await deleteFile(name: name) }
                }
            }
            Button(L10n.t("取消", "Cancel"), role: .cancel) { pendingDeleteName = nil }
        } message: {
            if let name = pendingDeleteName {
                Text(L10n.t("确定从资料库永久删除「\(name)」吗？", "Permanently delete \"\(name)\" from Library?"))
            }
        }
    }

    private func reloadFiles(for agentId: String) async {
        guard !agentId.isEmpty else { return }
        isLoading = true
        defer { isLoading = false }
        files = (try? await session.http.listLibraryFiles(agentId: agentId)) ?? []
    }

    private func uploadPickedPhoto(_ item: PhotosPickerItem) async {
        guard let data = try? await item.loadTransferable(type: Data.self) else { return }
        let ext = item.supportedContentTypes.first?.preferredFilenameExtension ?? "jpg"
        await uploadData(name: "media-\(Int(Date().timeIntervalSince1970)).\(ext)", data: data)
    }

    private func uploadData(name: String, data: Data) async {
        guard !selectedAgentId.isEmpty else { return }
        isUploading = true
        defer { isUploading = false }
        do {
            _ = try await session.http.uploadLibraryFile(agentId: selectedAgentId, fileName: name, contentType: nil, data: data)
            RokBotHaptics.confirm()
            session.showToast(L10n.t("已上传 \(name)", "Uploaded \(name)"))
            await reloadFiles(for: selectedAgentId)
        } catch {
            RokBotHaptics.reject()
            session.showToast(error.localizedDescription)
        }
    }

    private func deleteFile(name: String) async {
        guard !selectedAgentId.isEmpty else { return }
        do {
            try await session.http.deleteLibraryFile(agentId: selectedAgentId, name: name)
            files.removeAll { $0["name"]?.text == name }
            RokBotHaptics.confirm()
            session.showToast(L10n.t("已删除 \(name)", "Deleted \(name)"))
        } catch {
            RokBotHaptics.reject()
            session.showToast(error.localizedDescription)
        }
    }
}

struct PluginsSettingsView: View {
    @Bindable var vm: SettingsViewModel

    var body: some View {
        List {
            ForEach(Array(vm.pluginsByMachine.enumerated()), id: \.offset) { _, machine in
                let mid = machine["machineId"]?.text
                let host = machine["hostname"]?.text ?? "Host"
                let plugins = machine["plugins"]?.array ?? []
                Section(host) {
                    ForEach(Array(plugins.enumerated()), id: \.offset) { _, pl in
                        let pid = pl["id"]?.text ?? ""
                        let enabled = pl["enabled"]?.bool ?? false
                        Toggle(isOn: Binding(get: { enabled }, set: { val in
                            Task { await vm.togglePlugin(machineId: mid, pluginId: pid, enabled: val) }
                        })) {
                            VStack(alignment: .leading) {
                                Text(pl["name"]?.text ?? pid)
                                if let desc = pl["description"]?.text {
                                    Text(desc).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                        .toggleStyle(RokBotMonochromeToggleStyle())
                    }
                }
            }

            if !vm.marketplaceItems.isEmpty {
                Section(L10n.t("插件市场", "Marketplace")) {
                    ForEach(Array(vm.marketplaceItems.enumerated()), id: \.offset) { _, item in
                        let pid = item["id"]?.text ?? ""
                        HStack {
                            VStack(alignment: .leading) {
                                Text(item["name"]?.text ?? pid)
                                if let desc = item["description"]?.text {
                                    Text(desc).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            Spacer()
                            Button(L10n.t("安装", "Install")) {
                                Task { await vm.installPlugin(pluginId: pid) }
                            }
                            .buttonStyle(.bordered)
                        }
                    }
                }
            }
        }
        .navigationTitle(L10n.t("插件", "Plugins"))
        .task { await vm.loadPlugins() }
    }
}

struct ProactiveSettingsView: View {
    let session: AppSessionViewModel
    @State private var enabled = false
    @State private var saving = false
    @State private var errorMessage: String? = nil

    var body: some View {
        Form {
            if let errorMessage {
                Text(errorMessage).foregroundStyle(.red).font(.caption)
            }
            Toggle(L10n.t("启用主动互动", "Enable proactive interaction"), isOn: Binding(
                get: { enabled },
                set: { val in
                    let prev = enabled
                    enabled = val
                    saving = true
                    errorMessage = nil
                    Task {
                        defer { saving = false }
                        do {
                            _ = try await session.http.sendJSON("PUT", path: "/local/proactive/settings", body: .object(["enabled": .bool(val)]))
                            RokBotHaptics.confirm()
                        } catch {
                            enabled = prev
                            RokBotHaptics.reject()
                            errorMessage = error.localizedDescription
                        }
                    }
                }
            ))
            .toggleStyle(RokBotMonochromeToggleStyle())
            .disabled(saving)
        }
        .navigationTitle(L10n.t("主动互动", "Proactive"))
        .task {
            if let res = try? await session.http.getJSON("/local/proactive/settings") {
                enabled = res["enabled"]?.bool ?? false
            }
        }
    }
}

struct MigrateSettingsView: View {
    let session: AppSessionViewModel
    @State private var statusText = ""

    var body: some View {
        List {
            Text(statusText.isEmpty ? L10n.t("在 Host 管理后台生成导入包后，可在此同步记忆。", "Import memory packages from your Host.") : statusText)
                .font(.subheadline)
        }
        .navigationTitle(L10n.t("导入记忆", "Import memory"))
        .task {
            if let res = try? await session.http.getJSON("/local/migrate"),
               let data = try? res.encoded(),
               let s = String(data: data, encoding: .utf8) {
                statusText = s
            }
        }
    }
}

