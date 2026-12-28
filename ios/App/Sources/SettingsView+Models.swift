import AVFoundation
import Charts
import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


struct ModelsSettingsView: View {
    @Bindable var vm: SettingsViewModel
    let session: AppSessionViewModel
    @Environment(\.colorScheme) private var scheme
    @State private var isLoading = false
    @State private var isTesting = false
    @State private var isReloading = false
    @State private var isSwitchingRoute = false
    @State private var testOutput: String?
    @State private var statusBanner: String?
    @State private var error: String?
    @State private var modelSearch = ""
    @State private var modelScope: HostModelFilterScope = .all
    @State private var expandedProviderIds: Set<String> = []
    @State private var favoriteModels: Set<String> = HostModelPickerCore.loadFavorites()
    @State private var catalogByProvider: [String: [HostModelCatalogItem]] = [:]
    @State private var showDefaultPicker = false
    @State private var scenariosExpanded = false
    @State private var activeScenario: (key: String, zh: String, en: String)? = nil
    @State private var botModelsExpanded = false
    @State private var activeBotPicker: AgentSummary? = nil
    @State private var activeBotVoicePicker: AgentSummary? = nil

    private let scenarioList: [(key: String, zh: String, en: String)] = [
        ("suggestions", "输入建议", "Suggestions"),
        ("summarization", "对话摘要", "Summarization"),
        ("memoryExtraction", "记忆提取", "Memory Extraction"),
        ("autoReview", "自动审核", "Auto Review"),
        ("subagent", "子代理", "Subagent"),
        ("automation", "自动化任务", "Automation"),
        ("voiceCall", "语音通话", "Voice Call"),
    ]

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let summary = vm.modelSummary {
                    summaryContent(summary: summary, palette: p)
                } else if isLoading {
                    RokBotCardGroup {
                        HStack {
                            Spacer()
                            ProgressView()
                                .padding(.vertical, 24)
                            Spacer()
                        }
                    }
                } else {
                    RokBotCardGroup {
                        VStack(spacing: 10) {
                            Text(L10n.t("无法加载模型摘要", "Could not load model summary"))
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(p.textSecondary)
                            Button(L10n.t("重试", "Retry")) {
                                Task { await load() }
                            }
                            .buttonStyle(.bordered)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 20)
                    }
                }

                if let error {
                    Text(error)
                        .font(.system(size: 13))
                        .foregroundStyle(p.danger)
                        .padding(.horizontal, 6)
                }
            }
            .padding(16)
        }
        .background(p.bgPaper.ignoresSafeArea())
        .navigationTitle(L10n.t("模型", "Models"))
        .task {
            await load()
            for prov in vm.configuredProviders where catalogByProvider[prov.id] == nil {
                let items = await vm.fetchCatalogModels(providerId: prov.id)
                if !items.isEmpty { catalogByProvider[prov.id] = items }
            }
        }
        .sheet(isPresented: $showDefaultPicker) {
            if let summary = vm.modelSummary {
                let defProf = summary.profile(for: summary.defaultRoute?.profileId)
                HostModelPickerSheet(
                    title: L10n.t("选择默认模型", "Select Default Model"),
                    profiles: summary.profiles,
                    providers: vm.configuredProviders,
                    catalogByProvider: catalogByProvider,
                    selectedProfileId: summary.defaultRoute?.profileId,
                    defaultProfileId: summary.defaultRoute?.profileId,
                    allowInherit: false,
                    showEffort: (defProf?.supportedEfforts.count ?? 0) > 1,
                    activeEffort: summary.defaultRoute?.effort ?? "default",
                    supportedEfforts: defProf?.supportedEfforts ?? [],
                    onSelectProfile: { pid, effort in
                        guard let pid, !pid.isEmpty else { return false }
                        switchDefaultRoute(profileId: pid, effort: effort)
                        return true
                    },
                    onSelectEffort: { effort in
                        if let pid = summary.defaultRoute?.profileId {
                            switchDefaultRoute(profileId: pid, effort: effort)
                        }
                    },
                    onEnableCustomModel: vm.configuredProviders.isEmpty ? nil : { pvId, mdId, disp, ctx in
                        if let newPid = try? await vm.enableCustomModelProfile(providerId: pvId, modelId: mdId, displayName: disp, contextWindowTokens: ctx) {
                            switchDefaultRoute(profileId: newPid, effort: "default")
                            showDefaultPicker = false
                        }
                    },
                    onRefresh: { await load() }
                )
            }
        }
        .sheet(item: Binding(
            get: { activeScenario.map { ScenarioSheetItem(key: $0.key, zh: $0.zh, en: $0.en) } },
            set: { item in activeScenario = item.map { ($0.key, $0.zh, $0.en) } }
        )) { sc in
            if let summary = vm.modelSummary {
                HostModelPickerSheet(
                    title: L10n.t("选择「\(sc.zh)」模型", "Model for \(sc.en)"),
                    profiles: summary.profiles,
                    providers: vm.configuredProviders,
                    catalogByProvider: catalogByProvider,
                    selectedProfileId: vm.scenarioRoutes[sc.key]?.profileId,
                    defaultProfileId: summary.defaultRoute?.profileId,
                    allowInherit: true,
                    inheritTitle: sc.key == "voiceCall" ? L10n.t("跟随 Bot 模型", "Follow Bot model") : nil,
                    onSelectProfile: { pid, _ in
                        do {
                            try await vm.setScenarioModelRoute(scenarioKey: sc.key, profileId: pid)
                            RokBotHaptics.confirm()
                            return true
                        } catch {
                            RokBotHaptics.reject()
                            self.error = error.localizedDescription
                            return false
                        }
                    },
                    onRefresh: { await load() }
                )
            }
        }
        .sheet(item: $activeBotPicker) { bot in
            if let summary = vm.modelSummary {
                let eff = summary.effectiveRoute(forAgent: bot.id)
                let prof = summary.profile(for: eff.route?.profileId)
                HostModelPickerSheet(
                    title: L10n.t("选择模型", "Select Model"),
                    subtitleTag: bot.name,
                    profiles: summary.profiles,
                    providers: vm.configuredProviders,
                    catalogByProvider: catalogByProvider,
                    selectedProfileId: summary.botRoutes[bot.id]?.profileId,
                    defaultProfileId: summary.defaultRoute?.profileId,
                    allowInherit: true,
                    showEffort: (prof?.supportedEfforts.count ?? 0) > 1,
                    activeEffort: eff.route?.effort ?? "default",
                    supportedEfforts: prof?.supportedEfforts ?? [],
                    onSelectProfile: { pid, effort in
                        do {
                            _ = try await session.switchBotModelRoute(agentId: bot.id, profileId: pid, effort: pid == nil ? nil : effort)
                            RokBotHaptics.confirm()
                            return true
                        } catch {
                            RokBotHaptics.reject()
                            self.error = error.localizedDescription
                            return false
                        }
                    },
                    onSelectEffort: { effort in
                        if let pid = eff.route?.profileId {
                            _ = try? await session.switchBotModelRoute(agentId: bot.id, profileId: pid, effort: effort)
                        }
                    },
                    onRefresh: { await load() }
                )
            }
        }
        .sheet(item: $activeBotVoicePicker) { bot in
            if let summary = vm.modelSummary {
                let globalVoicePid = summary.voiceCallRoute?.profileId ?? vm.scenarioRoutes["voiceCall"]?.profileId
                let hasGlobalVoice = !(globalVoicePid ?? "").isEmpty
                HostModelPickerSheet(
                    title: L10n.t("语音通话模型", "Voice Call Model"),
                    subtitleTag: bot.name,
                    profiles: summary.profiles,
                    providers: vm.configuredProviders,
                    catalogByProvider: catalogByProvider,
                    selectedProfileId: summary.botVoiceRoutes[bot.id]?.profileId,
                    defaultProfileId: summary.botRoutes[bot.id]?.profileId ?? globalVoicePid ?? summary.defaultRoute?.profileId,
                    allowInherit: true,
                    inheritTitle: hasGlobalVoice
                        ? L10n.t("跟随全局通话模型", "Follow global voice model")
                        : L10n.t("跟随 Bot 模型", "Follow Bot model"),
                    showEffort: false,
                    onSelectProfile: { pid, _ in
                        do {
                            _ = try await session.switchBotVoiceModelRoute(agentId: bot.id, profileId: pid)
                            statusBanner = pid == nil
                                ? L10n.t("已恢复跟随 Bot/全局通话模型", "Voice call model reset to inherit")
                                : L10n.t("已更新语音通话模型，下一句生效", "Voice call model updated for next turn")
                            RokBotHaptics.confirm()
                            return true
                        } catch {
                            RokBotHaptics.reject()
                            self.error = error.localizedDescription
                            return false
                        }
                    },
                    onRefresh: { await load() }
                )
            }
        }
    }

    private struct ScenarioSheetItem: Identifiable {
        var id: String { key }
        let key: String
        let zh: String
        let en: String
    }

    @ViewBuilder
    private func summaryContent(summary: ModelSummaryResponse, palette p: RokBotPalette) -> some View {
        let canEdit = summary.canEditDefaultRoute
        let defaultRoute = summary.defaultRoute
        let defaultProfileId = defaultRoute?.profileId
        let activeEffort = defaultRoute?.effort ?? "default"
        let fallbackCount = defaultRoute?.fallbacks.count ?? 0
        let activeProfile = summary.profile(for: defaultProfileId) ?? summary.profiles.first
        let builtModels = HostModelPickerCore.buildGroups(
            profiles: summary.profiles,
            providers: vm.configuredProviders,
            scope: modelScope,
            query: modelSearch,
            favorites: favoriteModels,
            includeCatalog: false
        )
        let groups = builtModels.groups
        let providerMetaById: [String: HostModelProviderInfo] = Dictionary(
            uniqueKeysWithValues: vm.configuredProviders.map { ($0.id, $0) }
        )
        let filterProviders: [HostModelProviderInfo] = {
            var seen = Set<String>()
            var out: [HostModelProviderInfo] = []
            for pr in vm.configuredProviders where seen.insert(pr.id).inserted {
                out.append(pr)
            }
            for g in summary.groupedProfiles() where seen.insert(g.providerId).inserted {
                out.append(HostModelProviderInfo(id: g.providerId, name: g.providerName))
            }
            return out
        }()
        let favCount = summary.profiles.filter { prof in
            let pid = prof.providerId.isEmpty ? "default" : prof.providerId
            return favoriteModels.contains(HostModelPickerCore.favoriteKey(providerId: pid, model: prof.model))
        }.count
        let canToggleAll = modelSearch.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && modelScope == .all && !groups.isEmpty
        let allExpanded = canToggleAll && groups.allSatisfy { expandedProviderIds.contains($0.providerId) }

        if !canEdit {
            RokBotCardGroup {
                HStack(spacing: 10) {
                    Image(systemName: "info.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(p.textPrimary)
                    Text(L10n.t(
                        "Host 默认路由仅管理员可更改，但你仍可在 Bot 详情设置中随时切换当前助手的模型。",
                        "Host default route is managed by admins. You can still switch any bot's model inside Bot Settings."
                    ))
                    .font(.system(size: 13))
                    .foregroundStyle(p.textSecondary)
                }
                .padding(14)
            }
        }

        heroModelCard(
            activeProfile: activeProfile,
            defaultProfileId: defaultProfileId,
            activeEffort: activeEffort,
            fallbackCount: fallbackCount,
            canEdit: canEdit,
            providerMetaById: providerMetaById,
            palette: p
        )

        if let statusBanner {
            Text(statusBanner)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(p.success)
                .padding(.horizontal, 6)
        }

        availableModelsHeader(
            totalCount: summary.profiles.count,
            canToggleAll: canToggleAll,
            allExpanded: allExpanded,
            groupIds: groups.map(\.providerId),
            palette: p
        )

        searchAndFilterBar(filterProviders: filterProviders, favCount: favCount, palette: p)

        if groups.isEmpty {
            RokBotCardGroup {
                Text(modelScope == .favorites
                     ? L10n.t("暂无收藏模型，点击右侧星标收藏", "No favorite models yet")
                     : L10n.t("无匹配模型", "No matching models"))
                    .font(.system(size: 14))
                    .foregroundStyle(p.textSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
            }
        } else {
            ForEach(groups) { group in
                providerAccordionCard(
                    group: group,
                    provMeta: providerMetaById[group.providerId],
                    defaultProfileId: defaultProfileId,
                    activeEffort: activeEffort,
                    canEdit: canEdit,
                    palette: p
                )
            }
        }

        if canEdit && !vm.configuredProviders.isEmpty {
            scenarioRoutesCard(summary: summary, palette: p)
        }

        let bots = session.home.agents.filter { !$0.isGroup }
        if !bots.isEmpty {
            perBotModelsCard(summary: summary, bots: bots, palette: p)
        }

        Text(L10n.t(
            "免费 / 本地模型预设与 API Key 请在 Host 管理后台（/admin/）中配置。",
            "Free / local model presets and API keys are configured in Host Admin (/admin/)."
        ))
        .font(.system(size: 12))
        .foregroundStyle(p.textMuted)
        .padding(.horizontal, 6)
    }

    @ViewBuilder
    private func heroModelCard(
        activeProfile: ModelSummaryProfile?,
        defaultProfileId: String?,
        activeEffort: String,
        fallbackCount: Int,
        canEdit: Bool,
        providerMetaById: [String: HostModelProviderInfo],
        palette p: RokBotPalette
    ) -> some View {
        RokBotCardGroup {
            VStack(alignment: .leading, spacing: 12) {
                if let activeProfile {
                    let activeProvider = providerMetaById[activeProfile.providerId]
                    let activeProvName = activeProvider?.name ?? activeProfile.providerName
                    let activeBrandKey = HostModelPickerCore.resolveProfileBrandKey(
                        model: activeProfile.model,
                        profileName: activeProfile.name,
                        providerName: activeProvName,
                        providerBaseUrl: activeProvider?.baseUrl ?? "",
                        oauthProviderId: activeProvider?.oauthProviderId ?? ""
                    )
                    let activeCtx = HostModelPickerCore.formatShortContext(activeProfile.contextWindowTokens)
                    let activeDisplayName = HostModelPickerCore.displayModelName(
                        profileName: activeProfile.name,
                        model: activeProfile.model,
                        providerName: activeProvName
                    )

                    HStack(alignment: .center, spacing: 12) {
                        ModelBrandIcon(
                            brandKey: activeBrandKey,
                            fallbackLabel: activeDisplayName,
                            size: 46,
                            framed: true
                        )

                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                Text(L10n.t("当前默认模型", "Active Default"))
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(p.textMuted)
                                HStack(spacing: 4) {
                                    Circle()
                                        .fill(p.success)
                                        .frame(width: 5, height: 5)
                                    Text(L10n.t("已就绪", "Active"))
                                        .font(.system(size: 10.5, weight: .semibold))
                                        .foregroundStyle(p.success)
                                }
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(p.success.opacity(0.14))
                                .clipShape(Capsule())
                                if let activeCtx, !activeCtx.isEmpty {
                                    Text(activeCtx)
                                        .font(.system(size: 10, weight: .medium))
                                        .foregroundStyle(p.textSecondary)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(p.bgSurface2)
                                        .clipShape(Capsule())
                                }
                                if activeProfile.authType == "oauth" || activeProfile.authType == "api-key" {
                                    Text(activeProfile.oauthDisplayBadge)
                                        .font(.system(size: 10, weight: .bold))
                                        .foregroundStyle(activeProfile.isOAuthExpiredOrError ? Color.orange : (activeProfile.authType == "oauth" ? p.success : p.textMuted))
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(activeProfile.isOAuthExpiredOrError ? Color.orange.opacity(0.12) : (activeProfile.authType == "oauth" ? p.success.opacity(0.12) : p.bgSurface2))
                                        .clipShape(Capsule())
                                        .lineLimit(1)
                                }
                            }
                            Text(activeDisplayName)
                                .font(.system(size: 17.5, weight: .bold))
                                .foregroundStyle(p.textPrimary)
                                .lineLimit(1)
                            Text(activeProvName.isEmpty ? activeProfile.model : "\(activeProvName) · \(activeProfile.model)")
                                .font(.system(size: 12, design: .monospaced))
                                .foregroundStyle(p.textSecondary)
                                .lineLimit(1)
                            if activeProfile.isOAuthExpiredOrError && canEdit {
                                HStack(spacing: 6) {
                                    Text(L10n.t("已过期", "Expired"))
                                        .font(.system(size: 10, weight: .bold))
                                        .foregroundStyle(p.danger)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(p.danger.opacity(0.14))
                                        .clipShape(Capsule())
                                    refreshOAuthButton(for: activeProfile, palette: p)
                                }
                                .padding(.top, 2)
                            }
                            if fallbackCount > 0 {
                                Text(L10n.t("\(fallbackCount) 个回退", "\(fallbackCount) fallbacks"))
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(p.textMuted)
                            }
                        }
                        Spacer(minLength: 0)
                    }

                    if canEdit {
                        heroActionRow(defaultProfileId: defaultProfileId, palette: p)
                    }

                    if canEdit, activeProfile.supportedEfforts.count > 1, let pid = defaultProfileId {
                        RokBotDivider()
                        heroEffortStrip(
                            profileId: pid,
                            efforts: activeProfile.supportedEfforts,
                            activeEffort: activeEffort,
                            palette: p
                        )
                    }

                    if let testOutput {
                        HStack(spacing: 7) {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 13.5))
                                .foregroundStyle(p.success)
                            Text(testOutput)
                                .font(.system(size: 12))
                                .foregroundStyle(p.success)
                                .lineLimit(2)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .background(p.success.opacity(0.11))
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                } else {
                    Text(L10n.t("未设置默认模型", "No default model configured"))
                        .font(.system(size: 14))
                        .foregroundStyle(p.textSecondary)
                }
            }
            .padding(16)
        }
    }

    @ViewBuilder
    private func heroActionRow(defaultProfileId: String?, palette p: RokBotPalette) -> some View {
        HStack(spacing: 8) {
            Button {
                RokBotHaptics.tick()
                showDefaultPicker = true
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "arrow.left.arrow.right")
                        .font(.system(size: 12.5, weight: .semibold))
                    Text(L10n.t("切换模型", "Switch Model"))
                        .font(.system(size: 13, weight: .semibold))
                }
                .foregroundStyle(p.accentText)
                .frame(maxWidth: .infinity)
                .frame(height: 38)
                .background(p.accent)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            .buttonStyle(.plain)

            Button {
                guard !isTesting else { return }
                isTesting = true
                testOutput = nil
                error = nil
                Task {
                    defer { isTesting = false }
                    do {
                        testOutput = try await vm.testModel(profileId: defaultProfileId)
                        RokBotHaptics.confirm()
                    } catch {
                        RokBotHaptics.reject()
                        self.error = error.localizedDescription
                    }
                }
            } label: {
                HStack(spacing: 5) {
                    if isTesting {
                        ProgressView().scaleEffect(0.72)
                    } else {
                        Image(systemName: "bolt.fill")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    Text(isTesting ? L10n.t("测试中…", "Testing…") : L10n.t("测试连通", "Test"))
                        .font(.system(size: 13, weight: .medium))
                }
                .foregroundStyle(p.textPrimary)
                .padding(.horizontal, 14)
                .frame(height: 38)
                .background(p.bgSurface2)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.border, lineWidth: 0.75))
            }
            .buttonStyle(.plain)
            .disabled(isTesting)

            Button {
                guard !isReloading else { return }
                isReloading = true
                error = nil
                Task {
                    defer { isReloading = false }
                    do {
                        try await vm.forceModelReload()
                        statusBanner = L10n.t("已重载模型配置", "Model config reloaded")
                        RokBotHaptics.confirm()
                    } catch {
                        RokBotHaptics.reject()
                        self.error = error.localizedDescription
                    }
                }
            } label: {
                Group {
                    if isReloading {
                        ProgressView().scaleEffect(0.72)
                    } else {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 13, weight: .semibold))
                    }
                }
                .foregroundStyle(p.textSecondary)
                .frame(width: 38, height: 38)
                .background(p.bgSurface2)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.border, lineWidth: 0.75))
            }
            .buttonStyle(.plain)
            .disabled(isReloading)
            .accessibilityLabel(L10n.t("重载", "Reload"))
        }
    }

    @ViewBuilder
    private func heroEffortStrip(
        profileId pid: String,
        efforts: [String],
        activeEffort: String,
        palette p: RokBotPalette
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(L10n.t("推理强度", "Reasoning effort"))
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(p.textSecondary)
                Spacer()
                Text(ModelSummaryProfile.effortLabel(activeEffort))
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(p.textMuted)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 3) {
                    ForEach(efforts, id: \.self) { effort in
                        let selected = activeEffort == effort
                        Button {
                            RokBotHaptics.tick()
                            switchDefaultRoute(profileId: pid, effort: effort)
                        } label: {
                            Text(ModelSummaryProfile.effortLabel(effort))
                                .font(.system(size: 12, weight: selected ? .semibold : .medium))
                                .foregroundStyle(selected ? p.textPrimary : p.textMuted)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(selected ? p.bgCard : Color.clear)
                                .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                                        .stroke(selected ? p.border.opacity(0.7) : Color.clear, lineWidth: 0.6)
                                )
                        }
                        .buttonStyle(.plain)
                        .disabled(isSwitchingRoute)
                    }
                }
                .padding(3)
            }
            .background(p.bgSurface2)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }

    @ViewBuilder
    private func availableModelsHeader(
        totalCount: Int,
        canToggleAll: Bool,
        allExpanded: Bool,
        groupIds: [String],
        palette p: RokBotPalette
    ) -> some View {
        HStack(spacing: 8) {
            Text(L10n.t("可用模型", "Available Models"))
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(p.textSecondary)
            Text("\(totalCount)")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(p.textMuted)
                .padding(.horizontal, 7)
                .padding(.vertical, 1.5)
                .background(p.bgSurface2)
                .clipShape(Capsule())
            Spacer()
            if canToggleAll {
                Button {
                    RokBotHaptics.tick()
                    withAnimation(.easeInOut(duration: 0.2)) {
                        expandedProviderIds = allExpanded ? [] : Set(groupIds)
                    }
                } label: {
                    Text(allExpanded ? L10n.t("收起全部", "Collapse all") : L10n.t("展开全部", "Expand all"))
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(p.textSecondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 4)
        .padding(.top, 2)
    }

    @ViewBuilder
    private func searchAndFilterBar(
        filterProviders: [HostModelProviderInfo],
        favCount: Int,
        palette p: RokBotPalette
    ) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 14))
                .foregroundStyle(p.textMuted)
            TextField(L10n.t("筛选，或输入任意模型 ID...", "Filter, or enter any model ID..."), text: $modelSearch)
                .font(.system(size: 13.5))
                .foregroundStyle(p.textPrimary)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            if !modelSearch.isEmpty {
                Button { modelSearch = "" } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(p.textMuted)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 13)
        .frame(height: 42)
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(p.border, lineWidth: 0.75))

        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                let allActive = modelScope == .all
                Button {
                    RokBotHaptics.tick()
                    modelScope = .all
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "square.grid.2x2").font(.system(size: 12))
                        Text(L10n.t("全部", "All")).font(.system(size: 12, weight: allActive ? .semibold : .medium))
                    }
                    .foregroundStyle(allActive ? p.accentText : p.textSecondary)
                    .padding(.horizontal, 11)
                    .frame(height: 34)
                    .background(allActive ? p.accent : p.bgCard)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(allActive ? Color.clear : p.border, lineWidth: 0.75)
                    )
                }
                .buttonStyle(.plain)

                let favActive = modelScope == .favorites
                Button {
                    RokBotHaptics.tick()
                    modelScope = .favorites
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: favActive ? "star.fill" : "star").font(.system(size: 12))
                        Text(favCount > 0 ? "\(L10n.t("收藏", "Favorites")) \(favCount)" : L10n.t("收藏", "Favorites"))
                            .font(.system(size: 12, weight: favActive ? .semibold : .medium))
                    }
                    .foregroundStyle(favActive ? p.accentText : p.textSecondary)
                    .padding(.horizontal, 11)
                    .frame(height: 34)
                    .background(favActive ? p.accent : p.bgCard)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(favActive ? Color.clear : p.border, lineWidth: 0.75)
                    )
                }
                .buttonStyle(.plain)

                if !filterProviders.isEmpty {
                    Rectangle()
                        .fill(p.border)
                        .frame(width: 1, height: 18)
                        .padding(.horizontal, 2)
                }

                ForEach(filterProviders) { pr in
                    let active = modelScope == .provider(pr.id)
                    Button {
                        RokBotHaptics.tick()
                        modelScope = active ? .all : .provider(pr.id)
                    } label: {
                        HStack(spacing: 6) {
                            ModelBrandIcon(
                                brandKey: HostModelPickerCore.resolveModelBrandKey(
                                    name: pr.name,
                                    baseUrl: pr.baseUrl,
                                    extra: pr.oauthProviderId
                                ),
                                fallbackLabel: pr.name,
                                size: 15,
                                framed: false,
                                isProviderFallback: true
                            )
                            Text(pr.name)
                                .font(.system(size: 12, weight: active ? .semibold : .medium))
                                .foregroundStyle(active ? p.textPrimary : p.textSecondary)
                                .lineLimit(1)
                                .frame(maxWidth: 108, alignment: .leading)
                        }
                        .padding(.horizontal, 10)
                        .frame(height: 34)
                        .background(p.bgCard)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .stroke(active ? p.accent : p.border, lineWidth: active ? 1.2 : 0.75)
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    @ViewBuilder
    private func providerAccordionCard(
        group: HostModelPickerGroup,
        provMeta: HostModelProviderInfo?,
        defaultProfileId: String?,
        activeEffort: String,
        canEdit: Bool,
        palette p: RokBotPalette
    ) -> some View {
        let provOAuthId = provMeta?.oauthProviderId ?? ""
        let provBrandKey = HostModelPickerCore.resolveModelBrandKey(
            name: group.providerName,
            baseUrl: group.providerBaseUrl,
            extra: provOAuthId
        )
        let isExpanded = HostModelPickerCore.isProviderGroupExpanded(
            providerId: group.providerId,
            expandedProviderIds: expandedProviderIds,
            scope: modelScope,
            searchQuery: modelSearch
        )
        let lockedOpen = !modelSearch.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || modelScope != .all
        let activeInGroup = group.profiles.first(where: { $0.id == defaultProfileId })
        let sampleProf = group.profiles.first
        let isGroupOAuth = sampleProf?.isOAuth == true
        let hasExpiredInGroup = group.profiles.contains(where: { $0.isOAuthExpiredOrError })

        RokBotCardGroup {
            VStack(spacing: 0) {
                Button {
                    guard !lockedOpen else { return }
                    RokBotHaptics.tick()
                    withAnimation(.easeInOut(duration: 0.22)) {
                        if expandedProviderIds.contains(group.providerId) {
                            expandedProviderIds.remove(group.providerId)
                        } else {
                            expandedProviderIds.insert(group.providerId)
                        }
                    }
                } label: {
                    HStack(spacing: 10) {
                        ModelBrandIcon(
                            brandKey: provBrandKey,
                            fallbackLabel: group.providerName,
                            size: 32,
                            framed: true,
                            isProviderFallback: true
                        )
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(group.providerName)
                                    .font(.system(size: 14.5, weight: .semibold))
                                    .foregroundStyle(p.textPrimary)
                                    .lineLimit(1)
                                Text("\(group.profiles.count)")
                                    .font(.system(size: 10.5, weight: .medium))
                                    .foregroundStyle(p.textMuted)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 1)
                                    .background(p.bgSurface2)
                                    .clipShape(Capsule())
                            }
                            HStack(spacing: 6) {
                                Text(L10n.t("\(group.profiles.count) 个模型", "\(group.profiles.count) models"))
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(p.textMuted)
                                if let activeInGroup {
                                    let activeDisp = HostModelPickerCore.displayModelName(
                                        profileName: activeInGroup.name,
                                        model: activeInGroup.model,
                                        providerName: group.providerName
                                    )
                                    HStack(spacing: 4) {
                                        Circle()
                                            .fill(p.success)
                                            .frame(width: 5, height: 5)
                                        Text(L10n.t("当前: \(activeDisp)", "Active: \(activeDisp)"))
                                            .font(.system(size: 11, weight: .medium))
                                            .foregroundStyle(p.success)
                                            .lineLimit(1)
                                    }
                                }
                            }
                        }
                        Spacer(minLength: 4)
                        if isGroupOAuth || hasExpiredInGroup, let sampleProf {
                            Text(hasExpiredInGroup ? L10n.t("已过期", "Expired") : sampleProf.oauthDisplayBadge)
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(hasExpiredInGroup ? Color.orange : p.success)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background((hasExpiredInGroup ? Color.orange : p.success).opacity(0.14))
                                .clipShape(Capsule())
                                .lineLimit(1)
                        }
                        if !lockedOpen {
                            Image(systemName: "chevron.down")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(p.textMuted)
                                .rotationEffect(.degrees(isExpanded ? 180 : 0))
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                if isExpanded {
                    ForEach(group.profiles) { prof in
                        RokBotDivider()
                        providerModelRow(
                            prof: prof,
                            group: group,
                            provOAuthId: provOAuthId,
                            isSelected: defaultProfileId == prof.id,
                            activeEffort: activeEffort,
                            canEdit: canEdit,
                            palette: p
                        )
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func providerModelRow(
        prof: ModelSummaryProfile,
        group: HostModelPickerGroup,
        provOAuthId: String,
        isSelected: Bool,
        activeEffort: String,
        canEdit: Bool,
        palette p: RokBotPalette
    ) -> some View {
        let disp = HostModelPickerCore.displayModelName(profileName: prof.name, model: prof.model, providerName: group.providerName)
        let ctxLabel = HostModelPickerCore.formatShortContext(prof.contextWindowTokens)
        let fk = HostModelPickerCore.favoriteKey(providerId: group.providerId, model: prof.model)
        let isFav = favoriteModels.contains(fk)
        let itemBrandKey = HostModelPickerCore.resolveProfileBrandKey(
            model: prof.model,
            profileName: prof.name,
            providerName: group.providerName,
            providerBaseUrl: group.providerBaseUrl,
            oauthProviderId: provOAuthId
        )
        let activeRowBg = scheme == .dark ? Color(rokHex: "#818CF8").opacity(0.14) : Color(rokHex: "#4F46E5").opacity(0.06)
        let activeBarColor = scheme == .dark ? Color(rokHex: "#818CF8") : Color(rokHex: "#4F46E5")

        ZStack(alignment: .leading) {
            if isSelected {
                RoundedRectangle(cornerRadius: 2, style: .continuous)
                    .fill(activeBarColor)
                    .frame(width: 3, height: 32)
            }
            HStack(spacing: 10) {
                Button {
                    guard canEdit, !isSwitchingRoute else { return }
                    RokBotHaptics.tick()
                    let nextEffort = isSelected ? activeEffort : "default"
                    switchDefaultRoute(profileId: prof.id, effort: nextEffort)
                } label: {
                    HStack(spacing: 10) {
                        ModelBrandIcon(
                            brandKey: itemBrandKey,
                            fallbackLabel: disp,
                            size: 30,
                            framed: true
                        )
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(disp)
                                    .font(.system(size: 14, weight: isSelected ? .semibold : .medium))
                                    .foregroundStyle(p.textPrimary)
                                    .lineLimit(1)
                                if isSelected {
                                    Text(L10n.t("默认", "Default"))
                                        .font(.system(size: 10, weight: .semibold))
                                        .foregroundStyle(p.success)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 1.5)
                                        .background(p.success.opacity(0.14))
                                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                }
                                if let ctxLabel, !ctxLabel.isEmpty {
                                    Text(ctxLabel)
                                        .font(.system(size: 10, weight: .medium))
                                        .foregroundStyle(p.textSecondary)
                                        .padding(.horizontal, 5)
                                        .padding(.vertical, 1.5)
                                        .background(p.bgSurface2)
                                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                }
                                if prof.isOAuth {
                                    Text(prof.oauthDisplayBadge)
                                        .font(.system(size: 10, weight: .medium))
                                        .foregroundStyle(prof.isOAuthExpiredOrError ? Color.orange : p.success)
                                        .padding(.horizontal, 5)
                                        .padding(.vertical, 1.5)
                                        .background((prof.isOAuthExpiredOrError ? Color.orange : p.success).opacity(0.14))
                                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                        .lineLimit(1)
                                }
                            }
                            Text(prof.model)
                                .font(.system(size: 11.5, design: .monospaced))
                                .foregroundStyle(p.textMuted)
                                .lineLimit(1)
                        }
                        Spacer(minLength: 4)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!canEdit || isSwitchingRoute)

                if canEdit && prof.isOAuthExpiredOrError {
                    refreshOAuthButton(for: prof, palette: p)
                }
                Button {
                    RokBotHaptics.tick()
                    favoriteModels = HostModelPickerCore.toggleFavorite(fk)
                } label: {
                    Image(systemName: isFav ? "star.fill" : "star")
                        .font(.system(size: 14))
                        .foregroundStyle(isFav ? Color(rokHex: "#F59E0B") : p.textMuted.opacity(0.5))
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
            }
            .padding(.leading, 14)
            .padding(.trailing, 8)
            .padding(.vertical, 10)
        }
        .background(isSelected ? activeRowBg : Color.clear)
    }

    @ViewBuilder
    private func scenarioRoutesCard(summary: ModelSummaryResponse, palette p: RokBotPalette) -> some View {
        let customScenarioCount = scenarioList.filter { !(vm.scenarioRoutes[$0.key]?.profileId ?? "").isEmpty }.count
        RokBotCardGroup {
            VStack(spacing: 0) {
                Button {
                    RokBotHaptics.tick()
                    withAnimation(.easeInOut(duration: 0.2)) { scenariosExpanded.toggle() }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "slider.horizontal.3")
                            .font(.system(size: 14.5, weight: .semibold))
                            .foregroundStyle(p.textSecondary)
                        Text(L10n.t("场景专属路由", "Scenario Routes"))
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        Text(customScenarioCount > 0
                             ? L10n.t("\(customScenarioCount) 项自定义", "\(customScenarioCount) custom")
                             : L10n.t("全部沿用默认", "All default"))
                            .font(.system(size: 11))
                            .foregroundStyle(p.textMuted)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(p.bgSurface2)
                            .clipShape(Capsule())
                        Image(systemName: scenariosExpanded ? "chevron.up" : "chevron.down")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(p.textMuted)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 13)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if scenariosExpanded {
                    ForEach(scenarioList, id: \.key) { sc in
                        RokBotDivider()
                        let curPid = vm.scenarioRoutes[sc.key]?.profileId
                        let curProf = summary.profile(for: curPid)
                        Button {
                            RokBotHaptics.tick()
                            activeScenario = sc
                        } label: {
                            HStack {
                                Text(L10n.t(sc.zh, sc.en))
                                    .font(.system(size: 14))
                                    .foregroundStyle(p.textPrimary)
                                Spacer()
                                Text(curProf?.name ?? (sc.key == "voiceCall" ? L10n.t("跟随 Bot 模型", "Follow Bot model") : L10n.t("沿用默认路由", "Follow default route")))
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(p.textMuted)
                                    .lineLimit(1)
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(p.textMuted)
                            }
                            .padding(.horizontal, 14)
                            .padding(.vertical, 11)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func perBotModelsCard(
        summary: ModelSummaryResponse,
        bots: [AgentSummary],
        palette p: RokBotPalette
    ) -> some View {
        let overrideCount = bots.filter {
            !(summary.botRoutes[$0.id]?.profileId ?? "").isEmpty ||
            !(summary.botVoiceRoutes[$0.id]?.profileId ?? "").isEmpty
        }.count
        let globalVoicePid = summary.voiceCallRoute?.profileId ?? vm.scenarioRoutes["voiceCall"]?.profileId
        let hasGlobalVoice = !(globalVoicePid ?? "").isEmpty
        RokBotCardGroup {
            VStack(spacing: 0) {
                Button {
                    RokBotHaptics.tick()
                    withAnimation(.easeInOut(duration: 0.2)) { botModelsExpanded.toggle() }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "cpu")
                            .font(.system(size: 14.5, weight: .semibold))
                            .foregroundStyle(p.textSecondary)
                        Text(L10n.t("Bot 专属模型", "Per-Bot Models"))
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        Text(overrideCount > 0
                             ? L10n.t("\(overrideCount) 个专属", "\(overrideCount) custom")
                             : L10n.t("全部跟随默认", "All default"))
                            .font(.system(size: 11))
                            .foregroundStyle(p.textMuted)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(p.bgSurface2)
                            .clipShape(Capsule())
                        Image(systemName: botModelsExpanded ? "chevron.up" : "chevron.down")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(p.textMuted)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 13)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if botModelsExpanded {
                    ForEach(bots) { bot in
                        RokBotDivider()
                        let route = summary.botRoutes[bot.id]
                        let prof = summary.profile(for: route?.profileId)
                        Button {
                            RokBotHaptics.tick()
                            activeBotPicker = bot
                        } label: {
                            HStack(spacing: 10) {
                                AgentAvatarView(agent: bot, size: 28, globalStyle: session.globalAvatarStyle, http: session.http)
                                Text(bot.name)
                                    .font(.system(size: 14))
                                    .foregroundStyle(p.textPrimary)
                                    .lineLimit(1)
                                Spacer()
                                Text(prof?.name ?? L10n.t("沿用默认路由", "Follow default route"))
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(p.textMuted)
                                    .lineLimit(1)
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(p.textMuted)
                            }
                                .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                        }
                        .buttonStyle(.plain)

                        let voiceRoute = summary.botVoiceRoutes[bot.id]
                        let voiceProf = summary.profile(for: voiceRoute?.profileId)
                        Button {
                            RokBotHaptics.tick()
                            activeBotVoicePicker = bot
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "phone.fill")
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(p.textMuted)
                                Text(L10n.t("语音通话模型", "Voice call model"))
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(p.textSecondary)
                                Spacer()
                                Text(voiceProf?.name ?? (hasGlobalVoice ? L10n.t("跟随全局通话模型", "Follow global voice model") : L10n.t("跟随 Bot 模型", "Follow Bot model")))
                                    .font(.system(size: 12))
                                    .foregroundStyle(voiceProf != nil ? p.textPrimary : p.textMuted)
                                    .lineLimit(1)
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 10, weight: .semibold))
                                    .foregroundStyle(p.textMuted)
                            }
                            .padding(.leading, 52)
                            .padding(.trailing, 14)
                            .padding(.top, 2)
                            .padding(.bottom, 10)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func switchDefaultRoute(profileId: String, effort: String) {
        guard !isSwitchingRoute else { return }
        isSwitchingRoute = true
        error = nil
        statusBanner = nil
        Task {
            defer { isSwitchingRoute = false }
            do {
                _ = try await vm.setDefaultModelRoute(profileId: profileId, effort: effort)
                statusBanner = L10n.t("已更新默认模型路由", "Default model route updated")
                RokBotHaptics.confirm()
            } catch {
                RokBotHaptics.reject()
                self.error = error.localizedDescription
            }
        }
    }

    @ViewBuilder
    private func refreshOAuthButton(for prof: ModelSummaryProfile, palette p: RokBotPalette) -> some View {
        let isRefreshing = vm.refreshingOAuthProfileIds.contains(prof.id)
        Button {
            RokBotHaptics.tick()
            triggerOAuthRefresh(for: prof)
        } label: {
            HStack(spacing: 4) {
                if isRefreshing {
                    ProgressView()
                        .controlSize(.mini)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 10.5, weight: .semibold))
                }
                Text(L10n.t("刷新", "Refresh"))
                    .font(.system(size: 11, weight: .semibold))
            }
            .foregroundStyle(p.textPrimary)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(p.bgSurface2)
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(isRefreshing || isSwitchingRoute)
    }

    private func triggerOAuthRefresh(for prof: ModelSummaryProfile) {
        guard !vm.refreshingOAuthProfileIds.contains(prof.id) else { return }
        error = nil
        statusBanner = nil
        Task {
            do {
                _ = try await vm.refreshModelOAuth(profileId: prof.id, providerId: prof.providerId)
                statusBanner = L10n.t("OAuth 凭证已刷新 · \(prof.name)", "OAuth refreshed · \(prof.name)")
                RokBotHaptics.confirm()
            } catch {
                RokBotHaptics.reject()
                self.error = error.localizedDescription
            }
        }
    }

    private func load() async {
        isLoading = true
        error = nil
        defer { isLoading = false }
        do {
            try await vm.loadModels()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

