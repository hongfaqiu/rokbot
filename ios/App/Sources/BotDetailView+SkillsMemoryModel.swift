import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


struct BotSkillsSheet: View {
    @Bindable var vm: BotDetailViewModel
    @Environment(\.dismiss) private var dismiss
    @State private var showEditor = false
    @State private var editingSkill: JSONValue?
    @State private var deleteCandidate: JSONValue?

    var body: some View {
        NavigationStack {
            List {
                if vm.skills.isEmpty {
                    VStack(spacing: 14) {
                        ContentUnavailableView(L10n.t("暂无技能", "No skills"), systemImage: "wand.and.stars")
                        Button {
                            editingSkill = nil
                            showEditor = true
                        } label: {
                            Label(L10n.t("新建技能", "New Skill"), systemImage: "plus")
                                .font(.system(size: 15, weight: .semibold))
                        }
                        .buttonStyle(.borderedProminent)
                    }
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                } else {
                    ForEach(Array(vm.skills.enumerated()), id: \.offset) { _, skill in
                        let name = skill["name"]?.text ?? skill["id"]?.text ?? "Skill"
                        let summary = skill["summary"]?.text ?? skill["content"]?.text ?? ""
                        Button {
                            editingSkill = skill
                            showEditor = true
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(name).font(.headline)
                                if !summary.isEmpty {
                                    Text(summary).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                                }
                            }
                        }
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            if skill["id"]?.text != nil {
                                Button(role: .destructive) {
                                    deleteCandidate = skill
                                } label: {
                                    Label(L10n.t("删除", "Delete"), systemImage: "trash")
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle(L10n.t("技能", "Skills"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L10n.t("关闭", "Close")) { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        editingSkill = nil
                        showEditor = true
                    } label: {
                        Image(systemName: "plus")
                    }
                    .accessibilityLabel(L10n.t("新建技能", "New Skill"))
                }
            }
            .sheet(isPresented: $showEditor) {
                SkillEditorSheet(vm: vm, existing: editingSkill)
            }
            .confirmationDialog(
                L10n.t("删除技能？", "Delete skill?"),
                isPresented: Binding(get: { deleteCandidate != nil }, set: { if !$0 { deleteCandidate = nil } }),
                titleVisibility: .visible
            ) {
                Button(L10n.t("删除", "Delete"), role: .destructive) {
                    if let sid = deleteCandidate?["id"]?.text {
                        Task { await vm.deleteSkill(skillId: sid) }
                    }
                    deleteCandidate = nil
                }
                Button(L10n.t("取消", "Cancel"), role: .cancel) { deleteCandidate = nil }
            }
        }
    }
}

struct SkillEditorSheet: View {
    @Bindable var vm: BotDetailViewModel
    let existing: JSONValue?
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var content = ""
    @State private var revisions: [JSONValue] = []
    @State private var showDeleteConfirm = false

    var body: some View {
        NavigationStack {
            Form {
                TextField(L10n.t("技能名称", "Skill name"), text: $name)
                Section(L10n.t("技能指令", "Skill content")) {
                    TextEditor(text: $content).frame(minHeight: 160)
                }
                if let sid = existing?["id"]?.text {
                    Section {
                        Button(role: .destructive) {
                            showDeleteConfirm = true
                        } label: {
                            Label(L10n.t("删除技能", "Delete Skill"), systemImage: "trash")
                        }
                        .confirmationDialog(L10n.t("删除技能？", "Delete skill?"), isPresented: $showDeleteConfirm, titleVisibility: .visible) {
                            Button(L10n.t("删除", "Delete"), role: .destructive) {
                                Task {
                                    await vm.deleteSkill(skillId: sid)
                                    dismiss()
                                }
                            }
                            Button(L10n.t("取消", "Cancel"), role: .cancel) {}
                        }
                    }
                }
                if !revisions.isEmpty {
                    Section(L10n.t("历史版本", "Revisions")) {
                        ForEach(Array(revisions.enumerated()), id: \.offset) { _, rev in
                            let rid = rev["id"]?.text ?? ""
                            let ver = rev["version"]?.int ?? 1
                            HStack {
                                Text("v\(ver)")
                                Spacer()
                                Button(L10n.t("恢复", "Restore")) {
                                    if let sid = existing?["id"]?.text {
                                        Task {
                                            await vm.restoreSkillRevision(skillId: sid, revisionId: rid)
                                            dismiss()
                                        }
                                    }
                                }
                                .buttonStyle(.bordered)
                            }
                        }
                    }
                }
            }
            .navigationTitle(existing == nil ? L10n.t("新建技能", "New Skill") : L10n.t("编辑技能", "Edit Skill"))
            .navigationBarTitleDisplayMode(.inline)
            .task {
                if let existing {
                    name = existing["name"]?.text ?? ""
                    content = existing["content"]?.text ?? ""
                    if let sid = existing["id"]?.text {
                        revisions = await vm.loadSkillRevisions(skillId: sid)
                    }
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L10n.t("取消", "Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L10n.t("保存", "Save")) {
                        Task {
                            await vm.saveSkill(skillId: existing?["id"]?.text, name: name, content: content)
                            dismiss()
                        }
                    }
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
    }
}

struct LibraryFilesSheet: View {
    @Bindable var vm: BotDetailViewModel
    let http: RokBotHTTPClient
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var showImporter = false
    @State private var showPhotosPicker = false
    @State private var pickedPhoto: PhotosPickerItem? = nil
    @State private var isUploading = false
    @State private var fullscreenPreview: LibraryPreviewItem? = nil
    @State private var sheetPreview: LibraryPreviewItem? = nil
    @State private var pendingDeleteName: String? = nil

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            List {
                if vm.libraryFiles.isEmpty {
                    ContentUnavailableView(L10n.t("资料库为空", "Library empty"), systemImage: "folder")
                } else {
                    ForEach(Array(vm.libraryFiles.enumerated()), id: \.offset) { _, file in
                        let name = file["name"]?.text ?? "file"
                        let bytes = file["sizeBytes"]?.int ?? 0
                        let contentType = file["contentType"]?.text
                        let kind = LibraryFileRouter.previewKind(fileName: name, contentType: contentType)

                        Button {
                            RokBotHaptics.lightClick()
                            let item = LibraryPreviewItem(agentId: vm.agentId, file: file)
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
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L10n.t("关闭", "Close")) { dismiss() } }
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
                    }
                }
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
                        Task {
                            isUploading = true
                            defer { isUploading = false }
                            try? await vm.uploadFile(name: url.lastPathComponent, data: data)
                        }
                    }
                }
            }
            .fullScreenCover(item: $fullscreenPreview) { item in
                LibraryFilePreviewModal(item: item, http: http) {
                    fullscreenPreview = nil
                }
            }
            .sheet(item: $sheetPreview) { item in
                LibraryFilePreviewModal(item: item, http: http) {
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
                        Task { try? await vm.deleteFile(name: name) }
                    }
                }
                Button(L10n.t("取消", "Cancel"), role: .cancel) { pendingDeleteName = nil }
            } message: {
                if let name = pendingDeleteName {
                    Text(L10n.t("确定从资料库永久删除「\(name)」吗？", "Permanently delete \"\(name)\" from Library?"))
                }
            }
        }
    }

    private func uploadPickedPhoto(_ item: PhotosPickerItem) async {
        isUploading = true
        defer { isUploading = false }
        guard let data = try? await item.loadTransferable(type: Data.self) else { return }
        let ext = item.supportedContentTypes.first?.preferredFilenameExtension ?? "jpg"
        let name = "media-\(Int(Date().timeIntervalSince1970)).\(ext)"
        try? await vm.uploadFile(name: name, data: data)
    }
}

struct BotMemorySheet: View {
    @Bindable var vm: BotDetailViewModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var draftContent: String = ""
    @State private var didHydrate = false
    @State private var savedBanner = false
    @State private var itemTab: String = "active"

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let activeItems = vm.memoryDocument.items.filter { $0.status == "active" }
        let archivedItems = vm.memoryDocument.items.filter { $0.status == "archived" || $0.status == "superseded" }
        let visibleItems = itemTab == "active" ? activeItems : archivedItems
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let err = vm.memoryError {
                        Text(err)
                            .font(.system(size: 13))
                            .foregroundStyle(p.danger)
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(p.danger.opacity(0.1))
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }

                    if savedBanner {
                        HStack(spacing: 8) {
                            Image(systemName: "checkmark.circle.fill")
                                .foregroundStyle(p.success)
                            Text(L10n.t("记忆已保存", "Memory saved"))
                                .font(.system(size: 13.5, weight: .semibold))
                                .foregroundStyle(p.textPrimary)
                            Spacer()
                        }
                        .padding(12)
                        .background(p.success.opacity(0.12))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .transition(.opacity)
                    }

                    if !vm.memoryDocument.readOnly {
                        RokBotCardGroup {
                            Toggle(
                                L10n.t("自动从对话提炼记忆", "Auto-extract from chats"),
                                isOn: Binding(
                                    get: { vm.memoryDocument.learnEnabled },
                                    set: { next in Task { await vm.toggleMemoryLearnEnabled(next) } }
                                )
                            )
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            RokBotDivider()
                            HStack {
                                Text(L10n.t("全局记忆权限", "Shared memory"))
                                    .font(.system(size: 13.5))
                                    .foregroundStyle(p.textPrimary)
                                Spacer()
                                Picker(
                                    "",
                                    selection: Binding(
                                        get: { vm.memoryDocument.policy?.sharedMemoryAccess ?? "read_write" },
                                        set: { next in Task { await vm.updateMemoryPolicy(sharedMemoryAccess: next) } }
                                    )
                                ) {
                                    Text(L10n.t("读写", "Read & Write")).tag("read_write")
                                    Text(L10n.t("只读", "Read-only")).tag("read_only")
                                    Text(L10n.t("停用", "Disabled")).tag("disabled")
                                }
                                .pickerStyle(.menu)
                            }
                            .padding(.horizontal, 14)
                            .padding(.vertical, 8)
                            if let extKind = vm.memoryDocument.externalProviderKind, !extKind.isEmpty, extKind != "none" {
                                RokBotDivider()
                                Toggle(
                                    L10n.t("外部插件 (\(vm.memoryDocument.externalProviderLabel ?? extKind))", "Provider (\(vm.memoryDocument.externalProviderLabel ?? extKind))"),
                                    isOn: Binding(
                                        get: { vm.memoryDocument.policy?.externalProviderEnabled ?? true },
                                        set: { next in Task { await vm.updateMemoryPolicy(externalProviderEnabled: next) } }
                                    )
                                )
                                .padding(.horizontal, 14)
                                .padding(.vertical, 10)
                            }
                            if let used = vm.memoryDocument.usedChars, let budget = vm.memoryDocument.budgetChars, budget > 0 {
                                RokBotDivider()
                                HStack {
                                    Text(L10n.t("记忆容量", "Budget"))
                                        .font(.system(size: 12))
                                        .foregroundStyle(p.textMuted)
                                    Spacer()
                                    Text("\(used) / \(budget) chars")
                                        .font(.system(size: 12, design: .monospaced))
                                        .foregroundStyle((vm.memoryDocument.usagePct ?? 0) >= 85 ? p.warning : p.textSecondary)
                                }
                                .padding(.horizontal, 14)
                                .padding(.vertical, 8)
                            }
                            RokBotDivider()
                            HStack(spacing: 10) {
                                Button {
                                    RokBotHaptics.lightClick()
                                    Task { await vm.extractMemoryNow() }
                                } label: {
                                    Label(L10n.t("立即提炼", "Extract Now"), systemImage: "sparkles")
                                        .font(.system(size: 13, weight: .medium))
                                        .foregroundStyle(p.textPrimary)
                                        .frame(maxWidth: .infinity)
                                        .padding(.vertical, 8)
                                        .background(p.bgSurface2)
                                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                }
                                .buttonStyle(.plain)
                                .disabled(vm.isLoadingMemory)

                                Button {
                                    RokBotHaptics.lightClick()
                                    Task { await vm.runMemoryDream() }
                                } label: {
                                    Label(L10n.t("整理记忆", "Auto Dream"), systemImage: "brain.head.profile")
                                        .font(.system(size: 13, weight: .medium))
                                        .foregroundStyle(p.textPrimary)
                                        .frame(maxWidth: .infinity)
                                        .padding(.vertical, 8)
                                        .background(p.bgSurface2)
                                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                }
                                .buttonStyle(.plain)
                                .disabled(vm.isLoadingMemory)
                            }
                            .padding(12)
                        }
                    }

                    if !vm.memoryDocument.items.isEmpty {
                        RokBotSegmentedTabs(
                            options: [
                                RokBotSegmentedTabOption(value: "active", label: L10n.t("活跃 (\(activeItems.count))", "Active (\(activeItems.count))")),
                                RokBotSegmentedTabOption(value: "archived", label: L10n.t("归档 (\(archivedItems.count))", "Archive (\(archivedItems.count))")),
                            ],
                            selection: $itemTab,
                            isCompact: true
                        )

                        if !visibleItems.isEmpty {
                            RokBotCardGroup {
                                ForEach(Array(visibleItems.enumerated()), id: \.element.id) { idx, entry in
                                    if idx > 0 { RokBotDivider() }
                                    HStack(alignment: .top, spacing: 10) {
                                        VStack(alignment: .leading, spacing: 4) {
                                            HStack(spacing: 6) {
                                                Text(entry.category.uppercased())
                                                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                                                    .foregroundStyle(p.textSecondary)
                                                if entry.pinned {
                                                    Image(systemName: "pin.fill")
                                                        .font(.system(size: 10))
                                                        .foregroundStyle(p.textPrimary)
                                                }
                                                if entry.status == "superseded" {
                                                    Text(L10n.t("已替代", "Superseded"))
                                                        .font(.system(size: 10))
                                                        .foregroundStyle(p.textMuted)
                                                }
                                            }
                                            Text(entry.content)
                                                .font(.system(size: 14))
                                                .foregroundStyle(p.textPrimary)
                                        }
                                        Spacer(minLength: 4)
                                        if !vm.memoryDocument.readOnly {
                                            HStack(spacing: 2) {
                                                if itemTab == "active" {
                                                    Button {
                                                        Task { await vm.toggleMemoryItemPin(entry) }
                                                    } label: {
                                                        Image(systemName: entry.pinned ? "pin.slash" : "pin")
                                                            .font(.system(size: 13))
                                                            .foregroundStyle(p.textSecondary)
                                                            .frame(width: 28, height: 28)
                                                    }
                                                    .buttonStyle(.plain)
                                                    Button {
                                                        Task { await vm.setMemoryItemStatus(entry, status: "archived") }
                                                    } label: {
                                                        Image(systemName: "archivebox")
                                                            .font(.system(size: 13))
                                                            .foregroundStyle(p.textSecondary)
                                                            .frame(width: 28, height: 28)
                                                    }
                                                    .buttonStyle(.plain)
                                                } else {
                                                    Button {
                                                        Task { await vm.setMemoryItemStatus(entry, status: "active") }
                                                    } label: {
                                                        Image(systemName: "arrow.uturn.backward")
                                                            .font(.system(size: 13))
                                                            .foregroundStyle(p.textSecondary)
                                                            .frame(width: 28, height: 28)
                                                    }
                                                    .buttonStyle(.plain)
                                                }
                                                Button {
                                                    Task { await vm.deleteMemoryItem(entry) }
                                                } label: {
                                                    Image(systemName: "trash")
                                                        .font(.system(size: 13))
                                                        .foregroundStyle(p.danger)
                                                        .frame(width: 28, height: 28)
                                                }
                                                .buttonStyle(.plain)
                                            }
                                        }
                                    }
                                    .padding(12)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }
                            }
                        }
                    }

                    Text(L10n.t("长期记忆内容", "Long-term Memory"))
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(p.textSecondary)
                        .padding(.leading, 4)

                    ZStack(alignment: .topLeading) {
                        RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous)
                            .fill(p.bgCard)
                        if vm.isLoadingMemory && !didHydrate {
                            ProgressView()
                                .frame(maxWidth: .infinity, minHeight: 200)
                        } else {
                            if draftContent.isEmpty {
                                Text(L10n.t("记录该 Bot 应长期记住的事实、偏好与上下文…", "Add persistent facts, preferences, and context for this Bot…"))
                                    .font(.system(size: 14))
                                    .foregroundStyle(p.textMuted)
                                    .padding(14)
                                    .allowsHitTesting(false)
                            }
                            TextEditor(text: $draftContent)
                                .font(.system(size: 14.5))
                                .foregroundStyle(p.textPrimary)
                                .scrollContentBackground(.hidden)
                                .padding(10)
                                .frame(minHeight: 220)
                                .disabled(vm.memoryDocument.readOnly || vm.isSavingMemory)
                        }
                    }
                    .overlay(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous).stroke(p.border, lineWidth: 1))
                }
                .padding(16)
            }
            .background(p.bgSidebar.ignoresSafeArea())
            .navigationTitle(L10n.t("Bot 记忆", "Bot Memory"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if vm.isSavingMemory {
                        ProgressView()
                    } else {
                        Button(L10n.t("保存", "Save")) {
                            Task {
                                do {
                                    try await vm.saveMemory(content: draftContent)
                                    RokBotHaptics.confirm()
                                    withAnimation { savedBanner = true }
                                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) {
                                        withAnimation { savedBanner = false }
                                    }
                                } catch {
                                    RokBotHaptics.reject()
                                }
                            }
                        }
                        .disabled(vm.isLoadingMemory || vm.memoryDocument.readOnly)
                    }
                }
            }
            .task {
                await vm.loadMemory()
                draftContent = vm.memoryDocument.content
                didHydrate = true
            }
        }
    }
}

internal struct HostModelPickerSheet: View {
    let title: String
    var subtitleTag: String? = nil
    let profiles: [ModelSummaryProfile]
    var providers: [HostModelProviderInfo] = []
    var catalogByProvider: [String: [HostModelCatalogItem]] = [:]
    let selectedProfileId: String?
    let defaultProfileId: String?
    var allowInherit: Bool = true
    var inheritTitle: String? = nil
    var inheritSubtitle: String? = nil
    var showEffort: Bool = false
    var activeEffort: String = "default"
    var supportedEfforts: [String] = []
    var isBusy: Bool = false
    let onSelectProfile: (String?, String) async -> Bool
    var onSelectEffort: ((String) async -> Void)? = nil
    var onEnableCustomModel: ((String, String, String, Int) async -> Void)? = nil
    var onRefresh: (() async -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var searchQuery = ""
    @State private var activeScope: HostModelFilterScope = .all
    @State private var favorites: Set<String> = HostModelPickerCore.loadFavorites()
    @State private var isWorking = false
    @State private var enablingKey: String? = nil

    private var indigoFg: Color { scheme == .dark ? Color(rokHex: "#A5B4FC") : Color(rokHex: "#4F46E5") }
    private var indigoBg: Color { scheme == .dark ? Color(rokHex: "#818CF8").opacity(0.20) : Color(rokHex: "#4F46E5").opacity(0.11) }
    private var rowSelBg: Color { scheme == .dark ? Color(rokHex: "#818CF8").opacity(0.16) : Color(rokHex: "#4F46E5").opacity(0.09) }

    private var railProviders: [HostModelProviderInfo] {
        var seen = Set<String>()
        var out: [HostModelProviderInfo] = []
        for pr in providers where seen.insert(pr.id).inserted {
            out.append(pr)
        }
        for prof in profiles {
            let pid = prof.providerId.isEmpty ? "default" : prof.providerId
            if seen.insert(pid).inserted {
                out.append(HostModelProviderInfo(id: pid, name: prof.providerName.isEmpty ? pid : prof.providerName))
            }
        }
        return out
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let built = HostModelPickerCore.buildGroups(
            profiles: profiles,
            providers: providers,
            catalogByProvider: catalogByProvider,
            scope: activeScope,
            query: searchQuery,
            favorites: favorites,
            includeCatalog: onEnableCustomModel != nil
        )
        let rawQuery = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        let targetCustomProv: HostModelProviderInfo? = {
            guard onEnableCustomModel != nil, !railProviders.isEmpty else { return nil }
            if case .provider(let pid) = activeScope {
                return railProviders.first(where: { $0.id == pid })
            }
            return railProviders.first(where: { !$0.baseUrl.hasPrefix("demo://") }) ?? railProviders.first
        }()
        let showCustomAdd = HostModelPickerCore.shouldOfferCustomModel(
            query: rawQuery,
            exactMatch: built.exactMatch,
            canAddCustom: targetCustomProv != nil
        )
        let defaultProfile = defaultProfileId.flatMap { did in profiles.first(where: { $0.id == did }) }
        let useVerticalRail = sizeClass == .regular

        VStack(spacing: 0) {
            // Header
            HStack(spacing: 8) {
                Text(title)
                    .font(.system(size: 16.5, weight: .bold))
                    .foregroundStyle(p.textPrimary)
                if let subtitleTag, !subtitleTag.isEmpty {
                    Text("· \(subtitleTag)")
                        .font(.system(size: 13))
                        .foregroundStyle(p.textMuted)
                        .lineLimit(1)
                }
                Spacer()
                if let onRefresh {
                    Button {
                        RokBotHaptics.tick()
                        Task { await onRefresh() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(p.textSecondary)
                            .frame(width: 32, height: 32)
                    }
                    .buttonStyle(.plain)
                }
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(p.textMuted)
                        .frame(width: 30, height: 30)
                        .background(p.bgSurface2)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.top, 14)
            .padding(.bottom, 8)

            // Search bar (Host placeholder)
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 14))
                    .foregroundStyle(p.textMuted)
                TextField(
                    onEnableCustomModel != nil
                        ? L10n.t("筛选，或输入任意模型 ID...", "Filter, or enter any model ID...")
                        : L10n.t("筛选模型或服务商...", "Filter models or providers..."),
                    text: $searchQuery
                )
                .font(.system(size: 14))
                .foregroundStyle(p.textPrimary)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                if !searchQuery.isEmpty {
                    Button {
                        searchQuery = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 15))
                            .foregroundStyle(p.textMuted)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 14)
            .frame(height: 40)
            RokBotDivider()

            // Responsive Body: horizontal provider bar on iPhone, vertical 48pt rail on iPad
            if useVerticalRail {
                HStack(spacing: 0) {
                    ScrollView {
                        VStack(spacing: 5) {
                            scopeButton(scope: .all, icon: "square.grid.2x2", label: nil, palette: p)
                            scopeButton(scope: .favorites, icon: activeScope == .favorites ? "star.fill" : "star", label: nil, palette: p)
                            if !railProviders.isEmpty {
                                RokBotDivider().frame(width: 24).padding(.vertical, 2)
                            }
                            ForEach(railProviders) { prov in
                                providerScopeButton(prov: prov, showLabel: false, palette: p)
                            }
                        }
                        .padding(.vertical, 8)
                    }
                    .frame(width: 50)
                    Rectangle().fill(p.border.opacity(0.6)).frame(width: 0.5)
                    modelListScroll(
                        groups: built.groups,
                        defaultProfile: defaultProfile,
                        showCustomAdd: showCustomAdd,
                        customTarget: targetCustomProv,
                        rawQuery: rawQuery,
                        palette: p
                    )
                }
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        scopeButton(scope: .all, icon: "square.grid.2x2", label: L10n.t("全部", "All"), palette: p)
                        scopeButton(scope: .favorites, icon: activeScope == .favorites ? "star.fill" : "star", label: L10n.t("收藏", "Favorites"), palette: p)
                        if !railProviders.isEmpty {
                            Rectangle().fill(p.border).frame(width: 1, height: 18).padding(.horizontal, 2)
                        }
                        ForEach(railProviders) { prov in
                            providerScopeButton(prov: prov, showLabel: true, palette: p)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                }
                RokBotDivider()
                modelListScroll(
                    groups: built.groups,
                    defaultProfile: defaultProfile,
                    showCustomAdd: showCustomAdd,
                    customTarget: targetCustomProv,
                    rawQuery: rawQuery,
                    palette: p
                )
            }

            // Optional Reasoning Effort Footer
            if showEffort && supportedEfforts.count > 1, let onSelectEffort {
                RokBotDivider()
                HStack(spacing: 8) {
                    Text(L10n.t("推理强度", "Effort"))
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(p.textMuted)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(supportedEfforts, id: \.self) { effort in
                                let selected = activeEffort == effort
                                Button {
                                    RokBotHaptics.tick()
                                    Task {
                                        isWorking = true
                                        defer { isWorking = false }
                                        await onSelectEffort(effort)
                                    }
                                } label: {
                                    Text(ModelSummaryProfile.effortLabel(effort))
                                        .font(.system(size: 12, weight: selected ? .semibold : .medium))
                                        .foregroundStyle(selected ? p.accentText : p.textPrimary)
                                        .padding(.horizontal, 11)
                                        .padding(.vertical, 6)
                                        .background(selected ? p.accent : p.bgSurface2)
                                        .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                                .disabled(isWorking || isBusy)
                            }
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
            }
        }
        .background(p.bgCard.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private func scopeButton(scope: HostModelFilterScope, icon: String, label: String?, palette p: RokBotPalette) -> some View {
        let active = activeScope == scope
        return Button {
            RokBotHaptics.tick()
            activeScope = scope
        } label: {
            HStack(spacing: 5) {
                Image(systemName: icon)
                    .font(.system(size: 13.5, weight: .semibold))
                if let label {
                    Text(label)
                        .font(.system(size: 12.5, weight: active ? .semibold : .medium))
                        .lineLimit(1)
                }
            }
            .foregroundStyle(active ? indigoFg : p.textSecondary)
            .padding(.horizontal, label != nil ? 10 : 0)
            .frame(width: label == nil ? 36 : nil, height: 34)
            .background(active ? indigoBg : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    private func providerScopeButton(prov: HostModelProviderInfo, showLabel: Bool, palette p: RokBotPalette) -> some View {
        let active = activeScope == .provider(prov.id)
        return Button {
            RokBotHaptics.tick()
            activeScope = .provider(prov.id)
        } label: {
            HStack(spacing: 5) {
                ModelBrandIcon(
                    brandKey: HostModelPickerCore.resolveModelBrandKey(name: prov.name, baseUrl: prov.baseUrl, extra: prov.oauthProviderId),
                    fallbackLabel: prov.name,
                    size: 15,
                    framed: false,
                    isProviderFallback: true
                )
                if showLabel {
                    Text(prov.name)
                        .font(.system(size: 12.5, weight: active ? .semibold : .medium))
                        .foregroundStyle(active ? indigoFg : p.textSecondary)
                        .lineLimit(1)
                        .frame(maxWidth: 96, alignment: .leading)
                }
            }
            .padding(.horizontal, showLabel ? 9 : 0)
            .frame(width: showLabel ? nil : 36, height: 34)
            .background(active ? indigoBg : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func modelListScroll(
        groups: [HostModelPickerGroup],
        defaultProfile: ModelSummaryProfile?,
        showCustomAdd: Bool,
        customTarget: HostModelProviderInfo?,
        rawQuery: String,
        palette p: RokBotPalette
    ) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 2) {
                if allowInherit && rawQuery.isEmpty && activeScope == .all {
                    let selected = (selectedProfileId ?? "").isEmpty
                    Button {
                        RokBotHaptics.tick()
                        Task {
                            isWorking = true
                            defer { isWorking = false }
                            if await onSelectProfile(nil, "default") {
                                dismiss()
                            }
                        }
                    } label: {
                        HStack(spacing: 8) {
                            Text(inheritTitle ?? L10n.t("沿用默认路由", "Follow default route"))
                                .font(.system(size: 13.5, weight: .medium))
                                .foregroundStyle(p.textSecondary)
                            Text(
                                inheritSubtitle ?? defaultProfile.map {
                                    "\(HostModelPickerCore.displayModelName(profileName: $0.name, model: $0.model, providerName: $0.providerName)) · \($0.model)"
                                } ?? L10n.t("自动继承当前主模型", "Inherit primary model")
                            )
                            .font(.system(size: 11.5, design: .monospaced))
                            .foregroundStyle(p.textMuted)
                            .lineLimit(1)
                            Spacer()
                            if selected {
                                Image(systemName: "checkmark")
                                    .font(.system(size: 12.5, weight: .bold))
                                    .foregroundStyle(indigoFg)
                            }
                        }
                        .padding(.horizontal, 10)
                        .frame(minHeight: 46)
                        .background(selected ? rowSelBg : Color.clear)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .disabled(isWorking || isBusy)
                }

                if groups.isEmpty && !showCustomAdd {
                    Text(
                        activeScope == .favorites
                            ? L10n.t("暂无收藏模型，点击右侧星标收藏", "No favorite models yet")
                            : L10n.t("无匹配模型", "No matching models")
                    )
                    .font(.system(size: 13))
                    .foregroundStyle(p.textMuted)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 28)
                } else {
                    ForEach(groups) { group in
                        HStack(spacing: 7) {
                            ModelBrandIcon(
                                brandKey: HostModelPickerCore.resolveModelBrandKey(name: group.providerName, baseUrl: group.providerBaseUrl),
                                fallbackLabel: group.providerName,
                                size: 20,
                                framed: true,
                                isProviderFallback: true
                            )
                            Text(group.providerName)
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(p.textMuted)
                        }
                        .padding(.horizontal, 10)
                        .padding(.top, 8)
                        .padding(.bottom, 2)

                        ForEach(group.profiles) { prof in
                            let selected = selectedProfileId == prof.id
                            let isDef = defaultProfileId == prof.id
                            let disp = HostModelPickerCore.displayModelName(profileName: prof.name, model: prof.model, providerName: group.providerName)
                            let badge = isDef
                                ? L10n.t("默认", "Default")
                                : (prof.isOAuth ? prof.oauthDisplayBadge : HostModelPickerCore.formatShortContext(prof.contextWindowTokens))
                            let fk = HostModelPickerCore.favoriteKey(providerId: group.providerId, model: prof.model)
                            let isFav = favorites.contains(fk)
                            let nextEff = selected ? activeEffort : "default"

                            HStack(spacing: 6) {
                                Button {
                                    RokBotHaptics.tick()
                                    Task {
                                        isWorking = true
                                        defer { isWorking = false }
                                        if await onSelectProfile(prof.id, nextEff) {
                                            dismiss()
                                        }
                                    }
                                } label: {
                                    HStack(spacing: 9) {
                                        ModelBrandIcon(
                                            brandKey: HostModelPickerCore.resolveProfileBrandKey(
                                                model: prof.model,
                                                profileName: prof.name,
                                                providerName: group.providerName,
                                                providerBaseUrl: group.providerBaseUrl
                                            ),
                                            fallbackLabel: disp,
                                            size: 28,
                                            framed: true
                                        )
                                        VStack(alignment: .leading, spacing: 2) {
                                            HStack(spacing: 5) {
                                                Text(disp)
                                                    .font(.system(size: 14, weight: selected ? .semibold : .medium))
                                                    .foregroundStyle(p.textPrimary)
                                                    .lineLimit(1)
                                                if let badge, !badge.isEmpty {
                                                    Text(badge)
                                                        .font(.system(size: 10, weight: .medium))
                                                        .foregroundStyle(prof.isOAuthExpiredOrError ? p.danger : indigoFg)
                                                        .padding(.horizontal, 5)
                                                        .padding(.vertical, 1.5)
                                                        .background(prof.isOAuthExpiredOrError ? p.danger.opacity(0.14) : indigoBg)
                                                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                                        .lineLimit(1)
                                                }
                                            }
                                            Text(prof.model)
                                                .font(.system(size: 11, design: .monospaced))
                                                .foregroundStyle(p.textMuted)
                                                .lineLimit(1)
                                        }
                                        Spacer(minLength: 2)
                                    }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .disabled(isWorking || isBusy)

                                Button {
                                    RokBotHaptics.tick()
                                    favorites = HostModelPickerCore.toggleFavorite(fk)
                                } label: {
                                    Image(systemName: isFav ? "star.fill" : "star")
                                        .font(.system(size: 14))
                                        .foregroundStyle(isFav ? Color(rokHex: "#F59E0B") : p.textMuted.opacity(0.5))
                                        .frame(width: 34, height: 34)
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.leading, 10)
                            .padding(.trailing, 4)
                            .frame(minHeight: 48)
                            .background(selected ? rowSelBg : Color.clear)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }

                        ForEach(group.catalogModels) { item in
                            let fk = HostModelPickerCore.favoriteKey(providerId: group.providerId, model: item.id)
                            let isFav = favorites.contains(fk)
                            let busyThis = enablingKey == fk
                            HStack(spacing: 6) {
                                Button {
                                    guard let onEnableCustomModel, enablingKey == nil else { return }
                                    RokBotHaptics.tick()
                                    enablingKey = fk
                                    Task {
                                        defer { enablingKey = nil }
                                        await onEnableCustomModel(group.providerId, item.id, item.displayName, item.contextWindowTokens)
                                    }
                                } label: {
                                    HStack(spacing: 9) {
                                        ModelBrandIcon(
                                            brandKey: HostModelPickerCore.resolveProfileBrandKey(
                                                model: item.id,
                                                profileName: item.displayName,
                                                providerName: group.providerName,
                                                providerBaseUrl: group.providerBaseUrl
                                            ),
                                            fallbackLabel: item.displayName,
                                            size: 28,
                                            framed: true
                                        )
                                        VStack(alignment: .leading, spacing: 2) {
                                            HStack(spacing: 5) {
                                                Text(item.displayName)
                                                    .font(.system(size: 14, weight: .medium))
                                                    .foregroundStyle(p.textPrimary)
                                                    .lineLimit(1)
                                                Text(busyThis ? "…" : L10n.t("+ 启用", "+ Add"))
                                                    .font(.system(size: 10, weight: .medium))
                                                    .foregroundStyle(indigoFg)
                                                    .padding(.horizontal, 5)
                                                    .padding(.vertical, 1.5)
                                                    .background(indigoBg)
                                                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                            }
                                            Text(item.id)
                                                .font(.system(size: 11, design: .monospaced))
                                                .foregroundStyle(p.textMuted)
                                                .lineLimit(1)
                                        }
                                        Spacer(minLength: 2)
                                    }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .disabled(isWorking || isBusy || enablingKey != nil)

                                Button {
                                    RokBotHaptics.tick()
                                    favorites = HostModelPickerCore.toggleFavorite(fk)
                                } label: {
                                    Image(systemName: isFav ? "star.fill" : "star")
                                        .font(.system(size: 14))
                                        .foregroundStyle(isFav ? Color(rokHex: "#F59E0B") : p.textMuted.opacity(0.5))
                                        .frame(width: 34, height: 34)
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.leading, 10)
                            .padding(.trailing, 4)
                            .frame(minHeight: 48)
                        }
                    }
                }

                if showCustomAdd, let customTarget, let onEnableCustomModel {
                    Text(L10n.t("自定义模型 ID", "Custom model ID"))
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(p.textMuted)
                        .padding(.horizontal, 10)
                        .padding(.top, 10)
                        .padding(.bottom, 2)
                    Button {
                        RokBotHaptics.tick()
                        let fk = HostModelPickerCore.favoriteKey(providerId: customTarget.id, model: rawQuery)
                        enablingKey = fk
                        Task {
                            defer { enablingKey = nil }
                            await onEnableCustomModel(customTarget.id, rawQuery, rawQuery, 128_000)
                        }
                    } label: {
                        HStack(spacing: 8) {
                            Text(L10n.t("+ 添加", "+ Use"))
                                .font(.system(size: 10.5, weight: .medium))
                                .foregroundStyle(indigoFg)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(indigoBg)
                                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                            VStack(alignment: .leading, spacing: 1) {
                                Text(L10n.t("使用自定义模型 ID: \"\(rawQuery)\"", "Use custom model ID: \"\(rawQuery)\""))
                                    .font(.system(size: 13.5, weight: .medium))
                                    .foregroundStyle(p.textPrimary)
                                    .lineLimit(1)
                                Text(customTarget.name)
                                    .font(.system(size: 11))
                                    .foregroundStyle(p.textMuted)
                            }
                            Spacer()
                        }
                        .padding(.horizontal, 10)
                        .frame(minHeight: 48)
                    }
                    .buttonStyle(.plain)
                    .disabled(isWorking || isBusy || enablingKey != nil)
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
        }
    }
}

struct BotModelPickerSheet: View {
    @Bindable var vm: BotDetailViewModel

    var body: some View {
        let summary = vm.modelSummary
        let effective: (route: ModelRoute?, isCustom: Bool) = summary?.effectiveRoute(forAgent: vm.agentId) ?? (route: nil, isCustom: false)
        let activeProfile = summary?.profile(for: effective.route?.profileId)
        let fallbackProfiles = vm.availableProfiles.map {
            ModelSummaryProfile(id: $0.id, name: $0.name, providerId: "default", providerName: L10n.t("默认服务", "Default"), model: $0.id)
        }

        HostModelPickerSheet(
            title: L10n.t("选择模型", "Select Model"),
            profiles: summary?.profiles ?? fallbackProfiles,
            selectedProfileId: vm.modelProfileId,
            defaultProfileId: summary?.defaultRoute?.profileId,
            allowInherit: true,
            inheritTitle: L10n.t("沿用默认路由", "Follow default route"),
            showEffort: (activeProfile?.supportedEfforts.count ?? 0) > 1,
            activeEffort: effective.route?.effort ?? "default",
            supportedEfforts: activeProfile?.supportedEfforts ?? [],
            onSelectProfile: { profId, effort in
                if let result = try? await vm.setBotModelRoute(profileId: profId, effort: profId == nil ? nil : effort) {
                    return !result.isNextTurn
                }
                return false
            },
            onSelectEffort: { effort in
                if let pid = effective.route?.profileId {
                    _ = try? await vm.setBotModelRoute(profileId: pid, effort: effort)
                }
            }
        )
    }
}

struct GroupMembersSheet: View {
    @Bindable var vm: BotDetailViewModel
    let session: AppSessionViewModel
    let allBots: [AgentSummary]
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var selected: [String] = []

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            List(allBots) { bot in
                let active = selected.contains(bot.id)
                Button {
                    if active {
                        if selected.count > 1 { selected.removeAll { $0 == bot.id } }
                    } else if selected.count < 6 {
                        selected.append(bot.id)
                    }
                } label: {
                    HStack(spacing: 10) {
                        AgentAvatarView(
                            agent: bot,
                            size: 28,
                            globalStyle: session.globalAvatarStyle,
                            http: session.http
                        )
                        Text(bot.name)
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        if active {
                            Image(systemName: "checkmark.circle.fill")
                                .foregroundStyle(p.accent)
                        }
                    }
                }
            }
            .navigationTitle(L10n.t("群聊成员 (最多 6 个)", "Members (max 6)"))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { selected = vm.agent?.memberIds ?? [] }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L10n.t("取消", "Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L10n.t("保存", "Save")) {
                        Task {
                            try? await vm.updateGroupMembers(selected)
                            dismiss()
                        }
                    }
                }
            }
        }
    }
}

struct AvatarHeroPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.94 : 1.0)
            .animation(.spring(response: 0.26, dampingFraction: 0.6), value: configuration.isPressed)
    }
}
