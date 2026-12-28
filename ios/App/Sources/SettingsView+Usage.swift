import AVFoundation
import Charts
import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


// MARK: - Remaining Subpages (Usage, Models, Computers, Context, Library, Plugins, Proactive, Migrate, Connection, Updates, About)

struct UsageSettingsView: View {
    @Bindable var vm: SettingsViewModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        RokBotUsageContentView(
            session: nil,
            settingsVM: vm,
            initialAgentId: nil,
            onDismiss: { dismiss() }
        )
    }
}

struct RokBotUsageContentView: View {
    let session: AppSessionViewModel?
    let settingsVM: SettingsViewModel?
    let initialAgentId: String?
    let onDismiss: () -> Void

    @Environment(\.colorScheme) private var scheme
    @State private var range = "7d"
    @State private var scopeMode = "self"
    @State private var chartMode = "model"
    @State private var isLoading = true
    @State private var isExporting = false
    @State private var errorMessage: String?
    @State private var report: UsageReportState?
    @State private var selectedLabel: String?
    @State private var shareFileURL: URL?
    @State private var showShareSheet = false

    private var activeHTTP: RokBotHTTPClient? {
        session?.http
    }

    private var isMember: Bool {
        false
    }

    private var chartPalette: [Color] {
        scheme == .dark
            ? [Color(rokHex: "#4DA3FF"), Color(rokHex: "#4CD964"), Color(rokHex: "#FFB340"), Color(rokHex: "#C77DFF"), Color(rokHex: "#FF6961"), Color(rokHex: "#64D2FF")]
            : [Color(rokHex: "#0A84FF"), Color(rokHex: "#34C759"), Color(rokHex: "#FF9500"), Color(rokHex: "#AF52DE"), Color(rokHex: "#FF3B30"), Color(rokHex: "#5AC8FA")]
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let pageBg = scheme == .dark ? p.bgPaper : p.bgSidebar

        VStack(spacing: 0) {
            // Custom RokBot header matching Android UsageScreen
            HStack(spacing: 10) {
                CircleIconButton(systemName: "chevron.left", accessibilityLabel: L10n.t("返回", "Back")) {
                    onDismiss()
                }
                Text(L10n.t("用量统计", "Usage"))
                    .font(.system(size: 19, weight: .bold))
                    .foregroundStyle(p.textPrimary)
                Spacer()
                CircleIconButton(systemName: "arrow.down.to.line", accessibilityLabel: L10n.t("导出 CSV", "Export CSV")) {
                    Task { await exportCSV() }
                }
                .disabled(isExporting || report == nil)
                CircleIconButton(systemName: "arrow.clockwise", accessibilityLabel: L10n.t("刷新", "Refresh")) {
                    Task { await fetchUsage() }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .background(pageBg)

            // Pinned period tabs directly beneath top bar while scrolling
            RokBotSegmentedTabs(
                options: [
                    RokBotSegmentedTabOption(value: "today", label: L10n.t("今天", "Today")),
                    RokBotSegmentedTabOption(value: "7d", label: L10n.t("7天", "7d")),
                    RokBotSegmentedTabOption(value: "30d", label: L10n.t("30天", "30d")),
                    RokBotSegmentedTabOption(value: "all", label: L10n.t("全部", "All")),
                ],
                selection: $range,
                accentColor: p.textPrimary,
                isCompact: true
            )
            .padding(.horizontal, 16)
            .padding(.bottom, 10)
            .background(pageBg)
            .onChange(of: range) { _, _ in
                selectedLabel = nil
                Task { await fetchUsage() }
            }

            Rectangle().fill(p.borderSubtle).frame(height: 0.6)

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if !isMember && (report?.canViewAllUsers == true) {
                        HStack(spacing: 8) {
                            scopePill(key: "self", label: L10n.t("我的", "Mine"), palette: p)
                            scopePill(key: "all", label: L10n.t("全部用户", "All users"), palette: p)
                        }
                    }

                    if isLoading && report == nil {
                        HStack {
                            Spacer()
                            ProgressView().tint(p.textPrimary)
                            Spacer()
                        }
                        .padding(.vertical, 48)
                    } else if let errorMessage, report == nil {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(errorMessage)
                                .font(.system(size: 13))
                                .foregroundStyle(p.danger)
                            Button {
                                Task { await fetchUsage() }
                            } label: {
                                Text(L10n.t("重试", "Retry"))
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 8)
                                    .background(p.danger)
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.danger.opacity(0.10))
                        .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
                    } else {
                        let data = report ?? UsageReportState()

                        // 3 equal-width KPI cards matching Android UsageScreen
                        HStack(spacing: 8) {
                            kpiCard(
                                label: "Tokens",
                                value: formatCompactInt(data.tokens),
                                deltaPct: pctDelta(Double(data.tokens), data.prevTokens.map(Double.init)),
                                palette: p
                            )
                            kpiCard(
                                label: L10n.t("费用", "Cost"),
                                value: formatUsd(data.costUsd),
                                deltaPct: pctDelta(data.costUsd, data.prevCostUsd),
                                palette: p
                            )
                            kpiCard(
                                label: L10n.t("请求数", "Requests"),
                                value: formatCompactInt(data.requests),
                                deltaPct: pctDelta(Double(data.requests), data.prevRequests.map(Double.init)),
                                palette: p
                            )
                        }

                        // Chart mode tabs
                        RokBotSegmentedTabs(
                            options: [
                                RokBotSegmentedTabOption(value: "model", label: L10n.t("按模型", "By model")),
                                RokBotSegmentedTabOption(value: "kind", label: L10n.t("按类型", "By type")),
                                RokBotSegmentedTabOption(value: "requests", label: L10n.t("请求量", "Requests")),
                            ],
                            selection: $chartMode,
                            accentColor: p.textPrimary,
                            isCompact: true
                        )
                        .onChange(of: chartMode) { _, _ in selectedLabel = nil }

                        // Interactive stacked bar chart card
                        chartCard(data: data, palette: p)

                        // Breakdown card (model or kind)
                        let activeBreakdown = chartMode == "kind" ? data.kinds : data.models
                        if !activeBreakdown.isEmpty {
                            Text(chartMode == "kind" ? L10n.t("分类明细", "Breakdown by type") : L10n.t("模型明细", "Breakdown by model"))
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(p.textMuted)
                                .padding(.horizontal, 4)
                                .padding(.top, 4)

                            let maxVal = max(Int64(1), activeBreakdown.map(\.totalTokens).max() ?? 1)
                            RokBotCardGroup {
                                ForEach(Array(activeBreakdown.enumerated()), id: \.element.id) { idx, row in
                                    let dotColor = chartPalette[idx % chartPalette.count]
                                    VStack(spacing: 6) {
                                        HStack(spacing: 8) {
                                            Circle().fill(dotColor).frame(width: 9, height: 9)
                                            Text(row.label)
                                                .font(.system(size: 14, weight: .medium))
                                                .foregroundStyle(p.textPrimary)
                                                .lineLimit(1)
                                            Spacer(minLength: 6)
                                            Text("\(formatCompactInt(row.totalTokens)) tok · \(formatUsd(row.totalCostUsd))")
                                                .font(.system(size: 12))
                                                .foregroundStyle(p.textSecondary)
                                                .monospacedDigit()
                                        }
                                        GeometryReader { geo in
                                            let frac = max(0.02, min(1.0, Double(row.totalTokens) / Double(maxVal)))
                                            ZStack(alignment: .leading) {
                                                RoundedRectangle(cornerRadius: 3).fill(p.bgSurface2)
                                                RoundedRectangle(cornerRadius: 3)
                                                    .fill(dotColor)
                                                    .frame(width: geo.size.width * frac)
                                            }
                                        }
                                        .frame(height: 5)
                                    }
                                    .padding(.horizontal, 16)
                                    .padding(.vertical, 12)
                                    if idx < activeBreakdown.count - 1 { RokBotDivider() }
                                }
                            }
                        }

                        // By-Bot breakdown card
                        if !data.agents.isEmpty {
                            Text(L10n.t("按 Bot 统计", "By Bot"))
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(p.textMuted)
                                .padding(.horizontal, 4)
                                .padding(.top, 4)

                            RokBotCardGroup {
                                ForEach(Array(data.agents.enumerated()), id: \.element.id) { idx, bot in
                                    HStack(spacing: 10) {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(bot.agentName.isEmpty ? bot.agentId : bot.agentName)
                                                .font(.system(size: 14, weight: .medium))
                                                .foregroundStyle(p.textPrimary)
                                                .lineLimit(1)
                                            Text("\(formatCompactInt(bot.requests)) \(L10n.t("次请求", "requests"))")
                                                .font(.system(size: 12))
                                                .foregroundStyle(p.textMuted)
                                        }
                                        Spacer()
                                        VStack(alignment: .trailing, spacing: 2) {
                                            Text(formatCompactInt(bot.tokens))
                                                .font(.system(size: 14, weight: .semibold))
                                                .foregroundStyle(p.textPrimary)
                                                .monospacedDigit()
                                            Text(formatUsd(bot.costUsd))
                                                .font(.system(size: 12))
                                                .foregroundStyle(p.textSecondary)
                                                .monospacedDigit()
                                        }
                                    }
                                    .padding(.horizontal, 16)
                                    .padding(.vertical, 12)
                                    if idx < data.agents.count - 1 { RokBotDivider() }
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 36)
            }
        }
        .background(pageBg.ignoresSafeArea())
        .navigationBarHidden(true)
        .task(id: "\(range)|\(scopeMode)|\(initialAgentId ?? "")") {
            await fetchUsage()
        }
        .sheet(isPresented: $showShareSheet) {
            if let shareFileURL {
                UsageCSVShareSheet(url: shareFileURL)
            }
        }
    }

    private struct UsageCSVShareSheet: UIViewControllerRepresentable {
        let url: URL
        func makeUIViewController(context: Context) -> UIActivityViewController {
            UIActivityViewController(activityItems: [url], applicationActivities: nil)
        }
        func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
    }

    private func scopePill(key: String, label: String, palette p: RokBotPalette) -> some View {
        let selected = scopeMode == key
        return Button {
            if scopeMode != key {
                RokBotHaptics.tick()
                scopeMode = key
            }
        } label: {
            Text(label)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(selected ? p.bgPaper : p.textSecondary)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(selected ? p.textPrimary : p.bgPaper)
                .clipShape(Capsule())
                .overlay(Capsule().stroke(selected ? p.textPrimary : p.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private func kpiCard(label: String, value: String, deltaPct: Double?, palette p: RokBotPalette) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(p.textMuted)
                .lineLimit(1)
            Text(value)
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(p.textPrimary)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
                .monospacedDigit()
            if let deltaPct {
                let up = deltaPct >= 0
                let sign = up ? "+" : ""
                Text("\(sign)\(Int(deltaPct.rounded()))%")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(up ? p.textSecondary : p.success)
                    .monospacedDigit()
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous).stroke(p.border, lineWidth: 0.8))
    }

    private func chartCard(data: UsageReportState, palette p: RokBotPalette) -> some View {
        let selectedBucket = selectedLabel.flatMap { lbl in data.buckets.first { $0.label == lbl } }
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(
                    chartMode == "requests"
                        ? L10n.t("请求趋势", "Request trend")
                        : L10n.t("Token 分布", "Token trend")
                )
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(p.textPrimary)
                Spacer()
                if let b = selectedBucket {
                    Text("\(b.label) · \(chartMode == "requests" ? "\(b.totalRequests)" : formatCompactInt(b.totalTokens)) · \(formatUsd(b.totalCostUsd))")
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                        .foregroundStyle(p.textPrimary)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(p.bgSurface2)
                        .clipShape(Capsule())
                } else if !data.buckets.isEmpty {
                    Text(L10n.t("滑动图表查看明细", "Scrub chart to inspect"))
                        .font(.system(size: 11))
                        .foregroundStyle(p.textMuted)
                }
            }

            if data.buckets.isEmpty {
                Text(L10n.t("暂无明细数据", "No series data"))
                    .font(.caption)
                    .foregroundStyle(p.textSecondary)
                    .frame(height: 160)
                    .frame(maxWidth: .infinity)
            } else {
                Chart {
                    ForEach(data.buckets) { pt in
                        let val: Double = chartMode == "requests" ? Double(pt.totalRequests) : Double(pt.totalTokens)
                        let color = chartMode == "requests" ? chartPalette[1] : chartPalette[0]
                        BarMark(
                            x: .value("Time", pt.label),
                            y: .value("Value", val)
                        )
                        .foregroundStyle(selectedLabel == nil || selectedLabel == pt.label ? color : color.opacity(0.35))
                        .cornerRadius(3)
                    }
                    if let selectedLabel {
                        RuleMark(x: .value("Selected", selectedLabel))
                            .foregroundStyle(p.textMuted.opacity(0.45))
                            .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 3]))
                    }
                }
                .chartXSelection(value: $selectedLabel)
                .onChange(of: selectedLabel) { oldVal, newVal in
                    if newVal != nil && newVal != oldVal {
                        RokBotHaptics.tick()
                    }
                }
                .frame(height: 200)
            }
        }
        .padding(16)
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous).stroke(p.border, lineWidth: 0.8))
    }

    private func fetchUsage() async {
        isLoading = true
        errorMessage = nil
        do {
            if let settingsVM {
                report = try await settingsVM.fetchUsageReport(range: range, scope: scopeMode, agentId: initialAgentId)
            } else if let http = activeHTTP {
                do {
                    let json = try await http.getUsageReport(range: range, scope: scopeMode, agentId: initialAgentId)
                    report = UsageReportParser.parse(json, requestedScope: scopeMode, usedLegacyFallback: false)
                } catch let err as RokBotError where err.statusCode == 404 {
                    let legacy = try await http.getUsage(period: range)
                    report = UsageReportParser.parse(legacy, requestedScope: scopeMode, usedLegacyFallback: true)
                }
            }
        } catch {
            errorMessage = error.localizedDescription
        }
        isLoading = false
    }

    private func exportCSV() async {
        guard let report else { return }
        isExporting = true
        defer { isExporting = false }
        let csv: String
        if let http = activeHTTP, !report.usedLegacyFallback,
           let remote = try? await http.getUsageReportCSV(range: range, scope: scopeMode, agentId: initialAgentId),
           !remote.isEmpty {
            csv = remote
        } else {
            csv = report.toCSV()
        }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("rokbot-usage-\(range).csv")
        if (try? csv.write(to: url, atomically: true, encoding: .utf8)) != nil {
            shareFileURL = url
            showShareSheet = true
        }
    }

    private func pctDelta(_ current: Double, _ prev: Double?) -> Double? {
        guard let prev, prev > 0 else { return nil }
        let pct = ((current - prev) / prev) * 100.0
        return abs(pct) < 0.5 ? 0 : pct
    }

    private func formatCompactInt(_ v: Int64) -> String {
        let absVal = Double(abs(v))
        let val = Double(v)
        if L10n.isChinese {
            if absVal >= 100_000_000 {
                return "\(String(format: "%.2f", val / 100_000_000).replacingOccurrences(of: #"\.?0+$"#, with: "", options: .regularExpression))亿"
            }
            if absVal >= 10_000 {
                let s = absVal >= 1_000_000 ? String(format: "%.0f", val / 10_000) : String(format: "%.1f", val / 10_000).replacingOccurrences(of: ".0", with: "")
                return "\(s)万"
            }
            return "\(v)"
        }
        if absVal >= 1_000_000_000 {
            return "\(String(format: "%.2f", val / 1_000_000_000).replacingOccurrences(of: #"\.?0+$"#, with: "", options: .regularExpression))B"
        }
        if absVal >= 1_000_000 {
            return "\(String(format: "%.1f", val / 1_000_000).replacingOccurrences(of: #"\.0$"#, with: "", options: .regularExpression))M"
        }
        if absVal >= 1_000 {
            return "\(String(format: "%.1f", val / 1_000).replacingOccurrences(of: #"\.0$"#, with: "", options: .regularExpression))K"
        }
        return "\(v)"
    }

    private func formatUsd(_ v: Double) -> String {
        if v <= 0 { return "$0.00" }
        if v < 0.01 { return String(format: "$%.4f", v) }
        return String(format: "$%.2f", v)
    }
}

