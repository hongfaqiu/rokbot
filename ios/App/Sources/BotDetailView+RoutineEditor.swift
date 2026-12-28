import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


struct RoutineEditorSheet: View {
    @Bindable var vm: BotDetailViewModel
    let existing: JSONValue?
    var onCreated: ((JSONValue) -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var name = ""
    @State private var triggerType = "cron"
    @State private var cron = "0 9 * * *"
    @State private var visual = VisualCronState()
    @State private var advancedExpanded = false
    @State private var selectedTimeZone = TimeZone.current.identifier
    @State private var prompt = ""
    @State private var enabled = true
    @State private var isSaving = false

    private var isCronValid: Bool {
        triggerType != "cron" || RoutineScheduleFormatter.isValidCron(cron)
    }

    private var canSave: Bool {
        !name.trimmingCharacters(in: .whitespaces).isEmpty && !isSaving && isCronValid
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            Form {
                Section(L10n.t("基本信息", "Details")) {
                    TextField(L10n.t("任务名称", "Routine name"), text: $name)
                    Toggle(L10n.t("启用", "Enabled"), isOn: $enabled)
                        .toggleStyle(RokBotMonochromeToggleStyle())
                }

                Section(L10n.t("触发方式", "Trigger")) {
                    RokBotSegmentedTabs(
                        options: [
                            RokBotSegmentedTabOption(value: "cron", label: L10n.t("定时计划", "Schedule")),
                            RokBotSegmentedTabOption(value: "webhook", label: L10n.t("Webhook 触发", "Webhook Trigger")),
                            RokBotSegmentedTabOption(value: "event", label: L10n.t("事件", "Event")),
                            RokBotSegmentedTabOption(value: "manual", label: L10n.t("手动", "Manual")),
                        ],
                        selection: $triggerType,
                        accentColor: p.textPrimary,
                        isCompact: true
                    )
                }

                if triggerType == "cron" {
                    RoutineCronEditorSection(
                        cron: $cron,
                        visual: $visual,
                        selectedTimeZone: $selectedTimeZone,
                        advancedExpanded: $advancedExpanded,
                        palette: p
                    )
                } else {
                    triggerFallbackSection
                }

                Section(L10n.t("执行提示词", "Prompt")) {
                    TextEditor(text: $prompt).frame(minHeight: 110)
                }
            }
            .navigationTitle(existing == nil ? L10n.t("新建例行任务", "New Routine") : L10n.t("编辑例行任务", "Edit Routine"))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { loadInitialState() }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L10n.t("取消", "Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L10n.t("保存", "Save")) { save() }
                        .disabled(!canSave)
                }
            }
        }
    }

    @ViewBuilder
    private var triggerFallbackSection: some View {
        Section {
            if triggerType == "webhook" {
                Label(
                    L10n.t(
                        "创建后将立即打开详情页，显示专属 Webhook POST URL 与 Bearer 密钥。",
                        "Creates a dedicated Webhook POST URL and Bearer secret on the Routine Detail view."
                    ),
                    systemImage: "globe"
                )
                .font(.caption)
                .foregroundStyle(.secondary)
            } else if triggerType == "event" {
                Label(
                    L10n.t(
                        "事件触发任务保留原有事件配置；此处仅编辑名称、提示词与启用状态。",
                        "Event-triggered routines keep their existing event configuration; edit name, prompt and enabled state here."
                    ),
                    systemImage: "bolt.fill"
                )
                .font(.caption)
                .foregroundStyle(.secondary)
            } else {
                Label(
                    L10n.t(
                        "手动触发的例行任务可在详情页随时运行。",
                        "Manual routines can be run from the Routine Detail view at any time."
                    ),
                    systemImage: "hand.tap"
                )
                .font(.caption)
                .foregroundStyle(.secondary)
            }
        }
    }

    private func loadInitialState() {
        if let existing {
            name = existing["name"]?.text ?? ""
            triggerType = routineTriggerType(for: existing)
            let existingCron = existing["cron"]?.text ?? ""
            let initialCron = existingCron.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? "0 9 * * *"
                : existingCron
            cron = initialCron
            let parsedVisual = RoutineScheduleFormatter.parseCronToVisual(initialCron)
            visual = parsedVisual
            advancedExpanded = parsedVisual.frequency == .custom
            if let tz = routineTimeZoneId(for: existing), !tz.isEmpty {
                selectedTimeZone = tz
            }
            prompt = existing["prompt"]?.text ?? ""
            enabled = existing["enabled"]?.bool ?? true
        } else {
            let parsedVisual = RoutineScheduleFormatter.parseCronToVisual(cron)
            visual = parsedVisual
            advancedExpanded = parsedVisual.frequency == .custom
        }
    }

    private func save() {
        isSaving = true
        let trimmedCron = cron.trimmingCharacters(in: .whitespacesAndNewlines)
        let baseCron = trimmedCron.isEmpty ? "0 9 * * *" : trimmedCron
        let effectiveCron = triggerType == "cron"
            ? RoutineScheduleFormatter.normalizeMacro(baseCron)
            : ""
        let effectiveTimeZone = triggerType == "cron" ? selectedTimeZone : nil
        Task {
            defer { isSaving = false }
            if let id = existing?["id"]?.text {
                await vm.updateAutomation(
                    id: id,
                    name: name,
                    prompt: prompt,
                    cron: effectiveCron,
                    enabled: enabled,
                    triggerType: triggerType,
                    timeZone: effectiveTimeZone
                )
                dismiss()
            } else {
                let created = await vm.createAutomation(
                    name: name,
                    prompt: prompt,
                    cron: effectiveCron,
                    triggerType: triggerType,
                    enabled: enabled,
                    timeZone: effectiveTimeZone
                )
                dismiss()
                if let created {
                    onCreated?(created)
                }
            }
        }
    }
}

struct RoutineCronEditorSection: View {
    @Binding var cron: String
    @Binding var visual: VisualCronState
    @Binding var selectedTimeZone: String
    @Binding var advancedExpanded: Bool
    let palette: RokBotPalette

    private static let weekdayOrder = [1, 2, 3, 4, 5, 6, 0]

    private var cronValid: Bool {
        RoutineScheduleFormatter.isValidCron(cron)
    }

    var body: some View {
        Section(L10n.t("执行计划", "Schedule")) {
            previewRow
            frequencyPicker
            frequencyControls
            advancedCronSection
            timeZonePicker
        }
    }

    @ViewBuilder
    private var previewRow: some View {
        if cronValid {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "clock")
                    .foregroundStyle(palette.accent)
                Text(
                    L10n.t(
                        "将在：\(RoutineScheduleFormatter.describeCron(cron, isChinese: true)) 执行",
                        "Runs: \(RoutineScheduleFormatter.describeCron(cron, isChinese: false))"
                    )
                )
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(palette.textPrimary)
            }
            .padding(.vertical, 4)
        } else {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(palette.danger)
                Text(L10n.t("Cron 表达式无效", "Invalid cron expression"))
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(palette.danger)
            }
            .padding(.vertical, 4)
        }
    }

    private var frequencyPicker: some View {
        Picker(L10n.t("重复频率", "Frequency"), selection: frequencyBinding) {
            ForEach(VisualCronFrequency.allCases, id: \.self) { frequency in
                Text(routineFrequencyLabel(frequency)).tag(frequency)
            }
        }
        .pickerStyle(.menu)
    }

    @ViewBuilder
    private var frequencyControls: some View {
        switch visual.frequency {
        case .hourly:
            minutePicker
        case .daily:
            timePickerRow
        case .weekdays:
            timePickerRow
        case .weekly:
            weeklyDayPicker
            timePickerRow
        case .monthly:
            dayOfMonthPicker
            timePickerRow
        case .interval:
            intervalUnitPicker
            intervalStepPicker
        case .custom:
            Text(
                L10n.t(
                    "复杂表达式请在下方 Cron 输入框中编辑，原表达式会被完整保留。",
                    "Edit complex expressions in the Cron field below; the original value is preserved."
                )
            )
            .font(.system(size: 12))
            .foregroundStyle(palette.textMuted)
        }
    }

    private var minutePicker: some View {
        Picker(L10n.t("每小时的第几分钟", "Minute of hour"), selection: minuteBinding) {
            ForEach(0..<60, id: \.self) { minute in
                Text(String(format: ":%02d", minute)).tag(minute)
            }
        }
        .pickerStyle(.menu)
    }

    private var dayOfMonthPicker: some View {
        Picker(L10n.t("每月第几日", "Day of month"), selection: dayOfMonthBinding) {
            ForEach(1...31, id: \.self) { day in
                Text(L10n.t("\(day) 日", "Day \(day)")).tag(day)
            }
        }
        .pickerStyle(.menu)
    }

    private var weeklyDayPicker: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L10n.t("每周重复日期（可多选）", "Days of week (multi-select)"))
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(palette.textSecondary)
            HStack(spacing: 4) {
                ForEach(Self.weekdayOrder, id: \.self) { day in
                    weekdayButton(day)
                }
            }
        }
        .padding(.vertical, 2)
    }

    private func weekdayButton(_ day: Int) -> some View {
        let selectedDay = visual.weekdays.contains(day)
        return Button {
            toggleWeekday(day)
        } label: {
            Text(routineWeekdayShortLabel(day))
                .font(.system(size: 12, weight: selectedDay ? .semibold : .regular))
                .foregroundStyle(selectedDay ? palette.accentText : palette.textPrimary)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 9)
                .background(selectedDay ? palette.accent : palette.bgSurface2)
                .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
    }

    private var timePickerRow: some View {
        DatePicker(
            L10n.t("执行时间", "Time"),
            selection: timeDateBinding,
            displayedComponents: .hourAndMinute
        )
        .environment(\.calendar, routineGregorianCalendar())
    }

    private var intervalUnitPicker: some View {
        Picker(L10n.t("间隔单位", "Interval unit"), selection: intervalUnitBinding) {
            Text(L10n.t("分钟", "Minutes")).tag(VisualIntervalUnit.minute)
            Text(L10n.t("小时", "Hours")).tag(VisualIntervalUnit.hour)
        }
        .pickerStyle(.segmented)
    }

    private var intervalStepPicker: some View {
        Picker(L10n.t("间隔步长", "Interval step"), selection: intervalValueBinding) {
            ForEach(1...intervalMaxValue, id: \.self) { value in
                Text(intervalStepLabel(value)).tag(value)
            }
        }
        .pickerStyle(.menu)
    }

    @ViewBuilder
    private var advancedCronSection: some View {
        DisclosureGroup(isExpanded: advancedBinding) {
            TextField("0 9 * * *", text: cronTextBinding)
                .font(.system(size: 14, design: .monospaced))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
        } label: {
            Text(
                L10n.t(
                    "高级：Cron 表达式（\(cron)）",
                    "Advanced: Cron expression (\(cron))"
                )
            )
            .font(.system(size: 13))
            .foregroundStyle(palette.textSecondary)
            .lineLimit(1)
            .truncationMode(.middle)
        }
    }

    private var timeZonePicker: some View {
        Picker(L10n.t("执行时区", "Time Zone"), selection: timeZoneBinding) {
            ForEach(timeZoneOptions, id: \.self) { zone in
                Text(timeZoneDisplayName(zone)).tag(zone)
            }
        }
        .pickerStyle(.menu)
    }

    private var frequencyBinding: Binding<VisualCronFrequency> {
        Binding(
            get: { visual.frequency },
            set: { next in selectFrequency(next) }
        )
    }

    private var minuteBinding: Binding<Int> {
        Binding(
            get: { min(59, max(0, visual.minute)) },
            set: { value in
                var next = visual
                next.minute = min(59, max(0, value))
                applyVisual(next)
            }
        )
    }

    private var dayOfMonthBinding: Binding<Int> {
        Binding(
            get: { min(31, max(1, visual.dayOfMonth)) },
            set: { value in
                var next = visual
                next.dayOfMonth = min(31, max(1, value))
                applyVisual(next)
            }
        )
    }

    private var timeDateBinding: Binding<Date> {
        Binding(
            get: { routineTimeDate(hour: visual.hour, minute: visual.minute) },
            set: { value in
                let hm = routineHourMinute(from: value)
                var next = visual
                next.hour = hm.hour
                next.minute = hm.minute
                applyVisual(next)
            }
        )
    }

    private var intervalMaxValue: Int {
        visual.intervalUnit == .hour ? 23 : 59
    }

    private var intervalUnitBinding: Binding<VisualIntervalUnit> {
        Binding(
            get: { visual.intervalUnit },
            set: { unit in
                var next = visual
                next.intervalUnit = unit
                let maxValue = unit == .hour ? 23 : 59
                next.intervalValue = min(maxValue, max(1, next.intervalValue))
                RokBotHaptics.tick()
                applyVisual(next)
            }
        )
    }

    private var intervalValueBinding: Binding<Int> {
        Binding(
            get: { min(intervalMaxValue, max(1, visual.intervalValue)) },
            set: { value in
                var next = visual
                next.intervalValue = min(intervalMaxValue, max(1, value))
                RokBotHaptics.tick()
                applyVisual(next)
            }
        )
    }

    private var advancedBinding: Binding<Bool> {
        Binding(
            get: { advancedExpanded || visual.frequency == .custom },
            set: { expanded in advancedExpanded = expanded }
        )
    }

    private var cronTextBinding: Binding<String> {
        Binding(
            get: { cron },
            set: { next in handleCronInput(next) }
        )
    }

    private var timeZoneBinding: Binding<String> {
        Binding(
            get: { selectedTimeZone.isEmpty ? TimeZone.current.identifier : selectedTimeZone },
            set: { next in
                RokBotHaptics.tick()
                selectedTimeZone = next
            }
        )
    }

    private var timeZoneOptions: [String] {
        let device = TimeZone.current.identifier
        var values = [device]
        if !selectedTimeZone.isEmpty {
            values.append(selectedTimeZone)
        }
        values.append(contentsOf: routineCommonTimeZones)
        var seen = Set<String>()
        return values.filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    private func timeZoneDisplayName(_ zone: String) -> String {
        if zone == TimeZone.current.identifier {
            return "\(zone) (\(L10n.t("本机", "Device")))"
        }
        return zone
    }

    private func intervalStepLabel(_ value: Int) -> String {
        if visual.intervalUnit == .hour {
            return L10n.t("\(value) 小时", "\(value) hours")
        }
        return L10n.t("\(value) 分钟", "\(value) minutes")
    }

    private func selectFrequency(_ frequency: VisualCronFrequency) {
        RokBotHaptics.tick()
        if frequency == .custom {
            var next = visual
            next.frequency = .custom
            next.customCron = cron
            visual = next
            advancedExpanded = true
            return
        }
        var next = visual
        next.frequency = frequency
        switch frequency {
        case .weekly:
            if next.weekdays.isEmpty {
                next.weekdays = [1]
            }
        case .monthly:
            next.dayOfMonth = min(31, max(1, next.dayOfMonth))
        case .interval:
            next.minute = 0
            let maxValue = next.intervalUnit == .hour ? 23 : 59
            next.intervalValue = min(maxValue, max(1, next.intervalValue))
        default:
            break
        }
        applyVisual(next)
        advancedExpanded = false
    }

    private func applyVisual(_ next: VisualCronState) {
        visual = next
        cron = RoutineScheduleFormatter.buildCronFromVisual(next)
    }

    private func handleCronInput(_ next: String) {
        cron = next
        let parsed = RoutineScheduleFormatter.parseCronToVisual(next)
        visual = parsed
        if parsed.frequency == .custom {
            advancedExpanded = true
        }
    }

    private func toggleWeekday(_ day: Int) {
        var next = visual
        let current = Set(next.weekdays)
        var updated = current
        if current.contains(day) {
            if current.count > 1 {
                updated.remove(day)
            }
        } else {
            updated.insert(day)
        }
        next.weekdays = updated.filter { $0 >= 0 && $0 <= 6 }.sorted()
        RokBotHaptics.tick()
        applyVisual(next)
    }
}

