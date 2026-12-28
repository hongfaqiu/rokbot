import AVFoundation
import AVKit
import ImageIO
import Photos
import PhotosUI
import QuickLook
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


struct InteractiveFormCard: View {
    let entryId: String
    let form: NormalisedForm
    let raw: JSONValue
    @Bindable var vm: ChatViewModel
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    let onRespondWidget: (String) async -> Bool
    let onDismiss: () async -> Bool
    let onSubmitForm: ([String: String]) async -> Bool

    @Environment(\.botTint) private var botTint
    @State private var fieldValues: [String: String] = [:]
    @State private var multiFieldSelections: [String: [String]] = [:]
    @State private var stepIndex: Int = 0
    @State private var stepSelections: [Int: [String]] = [:]
    @State private var stepCustomInputs: [Int: String] = [:]
    @State private var settledBrowseIndex: Int = 0
    @State private var isSettledExpanded: Bool = false
    @State private var isSubmitting = false
    @State private var validationError: String?

    private var accentColor: Color {
        botTint.enabled ? botTint.strong : p.blueAccent
    }

    private var onAccentColor: Color {
        botTint.enabled ? botTint.onSolid : p.accentText
    }

    private var inlineError: String? {
        vm.formErrorByEntryId[entryId]
    }

    private struct StepOptionItem: Identifiable {
        let id: String
        let label: String
        let value: String
        let description: String?
    }

    private struct StepSpec {
        let prompt: String
        let helpText: String?
        let options: [StepOptionItem]
        let multiSelect: Bool
        let allowCustom: Bool
    }

    private var wireContainer: JSONValue? {
        if let msg = raw["message"] {
            return form.formType == "widget" ? (msg["widget"] ?? msg) : (msg["form"] ?? msg)
        }
        return raw
    }

    private var steps: [StepSpec]? {
        if form.steps.count >= 2 {
            return form.steps.map { st in
                StepSpec(
                    prompt: st.prompt,
                    helpText: st.helpText,
                    options: st.options.map { StepOptionItem(id: $0.id, label: $0.label, value: $0.value, description: $0.description) },
                    multiSelect: st.multiSelect,
                    allowCustom: st.allowCustom
                )
            }
        }
        guard let arr = wireContainer?["steps"]?.array, arr.count >= 2 else { return nil }
        return arr.enumerated().map { sIdx, item in
            let prompt = item["prompt"]?.text ?? item["title"]?.text ?? ""
            let rawOpts: [JSONValue] = item["options"]?.array ?? []
            let opts: [StepOptionItem] = rawOpts.enumerated().compactMap { oIdx, o in
                if let str = o.string {
                    return StepOptionItem(id: "\(sIdx)-\(oIdx)-\(str)", label: str, value: str, description: nil)
                }
                let lbl = o["label"]?.text ?? o["title"]?.text ?? o["value"]?.text
                let val = o["value"]?.text ?? o["id"]?.text ?? lbl
                guard let lbl, let val else { return nil }
                return StepOptionItem(id: o["id"]?.text ?? "\(sIdx)-\(oIdx)-\(val)", label: lbl, value: val, description: o["description"]?.text)
            }
            return StepSpec(
                prompt: prompt,
                helpText: item["helpText"]?.text,
                options: opts,
                multiSelect: item["multiSelect"]?.bool ?? false,
                allowCustom: item["allowCustom"]?.bool ?? false
            )
        }
    }

    private var rootMultiSelect: Bool {
        form.multiSelect || (wireContainer?["multiSelect"]?.bool ?? raw["multiSelect"]?.bool ?? false)
    }

    private var rootAllowCustom: Bool {
        form.allowCustom || (wireContainer?["allowCustom"]?.bool ?? raw["allowCustom"]?.bool ?? false)
    }

    private func fieldMetadata(for field: FormFieldDescriptor, index: Int) -> JSONValue? {
        guard let arr = wireContainer?["fields"]?.array else { return nil }
        return arr.first(where: { ($0["id"]?.text ?? $0["name"]?.text) == field.id }) ?? (arr.indices.contains(index) ? arr[index] : nil)
    }

    private func syncDraftToStore() {
        vm.formDrafts[entryId] = FormDraftState(
            stepIndex: stepIndex,
            stepSelections: stepSelections,
            stepCustomInputs: stepCustomInputs,
            fieldValues: fieldValues,
            multiFieldSelections: multiFieldSelections
        )
    }

    private func restoreDraftIfPresent() {
        guard let draft = vm.formDrafts[entryId] else { return }
        stepIndex = draft.stepIndex
        stepSelections = draft.stepSelections
        stepCustomInputs = draft.stepCustomInputs
        fieldValues = draft.fieldValues
        multiFieldSelections = draft.multiFieldSelections
    }

    private func matchedKeycapLetters(for valueText: String?, in options: [FormOptionDescriptor]) -> [String] {
        guard let valueText, !valueText.isEmpty else { return [] }
        let parts = valueText
            .components(separatedBy: CharacterSet(charactersIn: "\n,"))
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        var letters: [String] = []
        var seen = Set<String>()
        for part in parts {
            if let idx = options.firstIndex(where: { $0.value == part || $0.label == part }) {
                let letter = String(UnicodeScalar(65 + (idx % 26))!)
                if seen.insert(letter).inserted {
                    letters.append(letter)
                }
            }
        }
        if letters.isEmpty {
            let clean = valueText.trimmingCharacters(in: .whitespacesAndNewlines)
            if let idx = options.firstIndex(where: { $0.value == clean || $0.label == clean }) {
                letters.append(String(UnicodeScalar(65 + (idx % 26))!))
            }
        }
        return letters
    }

    var body: some View {
        Group {
            if form.resolved {
                resolvedReceiptView
                    .transition(.opacity.combined(with: .scale(scale: 0.97)))
            } else {
                activeFormView
                    .transition(.opacity)
            }
        }
        .clipped()
        .animation(.easeOut(duration: 0.26), value: form.resolved)
        .animation(.spring(response: 0.30, dampingFraction: 0.82), value: stepIndex)
        .animation(.spring(response: 0.28, dampingFraction: 0.82), value: isSettledExpanded)
        .onAppear { restoreDraftIfPresent() }
    }

    private var resolvedReceiptView: some View {
        let summary = form.dismissed
            ? L10n.t("已跳过", "Dismissed")
            : (form.valueText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
                ? form.valueText!
                : L10n.t("已提交", "Submitted"))
        let titleText = form.title?.isEmpty == false ? form.title! : (form.prompt.isEmpty ? L10n.t("已回答", "Answered") : form.prompt)
        let keycapLetters = form.dismissed ? [] : matchedKeycapLetters(for: form.valueText, in: form.options)
        let settledSteps = steps
        let settledSections: [(prompt: String, answer: String)] = {
            guard let settledSteps else { return [] }
            let blocks = summary.components(separatedBy: "\n\n")
            return settledSteps.enumerated().map { idx, st in
                if blocks.indices.contains(idx) {
                    let lines = blocks[idx].components(separatedBy: "\n")
                    let ans = lines.dropFirst().joined(separator: "\n")
                    return (st.prompt, ans.isEmpty ? blocks[idx] : ans)
                }
                return (st.prompt, "—")
            }
        }()

        return VStack(alignment: .leading, spacing: 8) {
            Button {
                if !settledSections.isEmpty {
                    RokBotHaptics.tick()
                    withAnimation(.spring(response: 0.28, dampingFraction: 0.82)) {
                        isSettledExpanded.toggle()
                    }
                }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: form.dismissed ? "minus.circle.fill" : "checkmark.circle.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(form.dismissed ? p.textMuted : p.success)

                    if !keycapLetters.isEmpty {
                        HStack(spacing: 4) {
                            ForEach(keycapLetters, id: \.self) { letter in
                                Text(letter)
                                    .font(.system(size: 11.5, weight: .bold, design: .rounded))
                                    .foregroundStyle(onAccentColor)
                                    .frame(width: 22, height: 22)
                                    .background(accentColor)
                                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                            }
                        }
                    }

                    Text(titleText)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)

                    Text("· \(summary.replacingOccurrences(of: "\n", with: " "))")
                        .font(.system(size: 12.5))
                        .foregroundStyle(p.textSecondary)
                        .lineLimit(1)

                    if !settledSections.isEmpty {
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.down")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(p.textMuted)
                            .rotationEffect(.degrees(isSettledExpanded ? 180 : 0))
                    }
                }
            }
            .buttonStyle(.plain)

            // Browsable settled stepper for resolved multi-step forms
            if isSettledExpanded && !settledSections.isEmpty {
                let idx = min(max(0, settledBrowseIndex), settledSections.count - 1)
                let cur = settledSections[idx]
                let stepOpts: [FormOptionDescriptor] = settledSteps?[idx].options.map {
                    FormOptionDescriptor(id: $0.id, label: $0.label, value: $0.value, description: $0.description)
                } ?? []
                let stepKeycaps = matchedKeycapLetters(for: cur.answer, in: stepOpts)

                VStack(alignment: .leading, spacing: 8) {
                    RokBotDivider()
                    HStack {
                        Text(cur.prompt)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        HStack(spacing: 8) {
                            Button {
                                RokBotHaptics.tick()
                                settledBrowseIndex = max(0, idx - 1)
                            } label: {
                                Image(systemName: "chevron.left")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(idx > 0 ? p.textPrimary : p.textMuted.opacity(0.4))
                            }
                            .buttonStyle(.plain)
                            .disabled(idx == 0)

                            Text("\(idx + 1) / \(settledSections.count)")
                                .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                                .monospacedDigit()
                                .foregroundStyle(p.textSecondary)

                            Button {
                                RokBotHaptics.tick()
                                settledBrowseIndex = min(settledSections.count - 1, idx + 1)
                            } label: {
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(idx < settledSections.count - 1 ? p.textPrimary : p.textMuted.opacity(0.4))
                            }
                            .buttonStyle(.plain)
                            .disabled(idx >= settledSections.count - 1)
                        }
                    }

                    HStack(spacing: 8) {
                        if !stepKeycaps.isEmpty {
                            HStack(spacing: 4) {
                                ForEach(stepKeycaps, id: \.self) { letter in
                                    Text(letter)
                                        .font(.system(size: 11, weight: .bold, design: .rounded))
                                        .foregroundStyle(onAccentColor)
                                        .frame(width: 20, height: 20)
                                        .background(accentColor)
                                        .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                                }
                            }
                        }
                        Text(cur.answer)
                            .font(.system(size: 13.5))
                            .foregroundStyle(p.textSecondary)
                    }
                }
                .padding(.top, 2)
            }
        }
        .padding(.horizontal, 13)
        .padding(.vertical, 9)
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(p.border, lineWidth: 1)
        )
    }

    private var activeFormView: some View {
        let activeSteps = steps
        let activeIdx = activeSteps.map { min(stepIndex, $0.count - 1) } ?? 0
        let currentStep = activeSteps?[activeIdx] ?? StepSpec(
            prompt: form.prompt,
            helpText: form.helpText,
            options: form.options.map { StepOptionItem(id: $0.id, label: $0.label, value: $0.value, description: $0.description) },
            multiSelect: rootMultiSelect,
            allowCustom: rootAllowCustom || (form.fields.isEmpty && form.options.isEmpty)
        )
        let isWidgetCard = form.fields.isEmpty && (form.formType == "widget" || !currentStep.options.isEmpty || activeSteps != nil)
        let selectedValues = stepSelections[activeIdx] ?? []
        let customText = stepCustomInputs[activeIdx] ?? ""

        return VStack(alignment: .leading, spacing: 12) {
            // Header
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 3) {
                    if let title = form.title, !title.isEmpty {
                        Text(title)
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(p.textPrimary)
                    }
                    let heading = form.prompt.isEmpty ? (form.title == nil ? L10n.t("请确认", "Question") : "") : form.prompt
                    if !heading.isEmpty && (activeSteps == nil || heading != currentStep.prompt) {
                        Text(heading)
                            .font(.system(size: form.title == nil ? 16 : 14.5, weight: form.title == nil ? .bold : .medium))
                            .foregroundStyle(p.textPrimary)
                    }
                    if let desc = form.description ?? currentStep.helpText, !desc.isEmpty {
                        Text(desc)
                            .font(.system(size: 13))
                            .foregroundStyle(p.textSecondary)
                    }
                }

                Spacer(minLength: 4)

                Button {
                    RokBotHaptics.tick()
                    isSubmitting = true
                    Task {
                        let ok = await onDismiss()
                        if !ok { isSubmitting = false }
                    }
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(p.textMuted)
                        .frame(width: 26, height: 26)
                        .background(p.bgSurface2)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .disabled(isSubmitting)
            }

            // Widget / Choice Cards
            if isWidgetCard {
                if let activeSteps {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(currentStep.prompt)
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(p.textPrimary)
                            Spacer()
                            Text("\(activeIdx + 1) / \(activeSteps.count)")
                                .font(.system(size: 12, weight: .semibold, design: .monospaced))
                                .monospacedDigit()
                                .foregroundStyle(p.textMuted)
                        }
                        if activeSteps.count > 1 {
                            StepDots(count: activeSteps.count, currentIndex: activeIdx, accentColor: accentColor, palette: p)
                        }
                    }
                }

                if !currentStep.options.isEmpty {
                    VStack(spacing: 4) {
                        ForEach(Array(currentStep.options.enumerated()), id: \.element.id) { idx, opt in
                            let letter = String(UnicodeScalar(65 + (idx % 26))!)
                            let isSelected = currentStep.multiSelect && selectedValues.contains(opt.value)
                            Button {
                                RokBotHaptics.tick()
                                validationError = nil
                                if currentStep.multiSelect {
                                    var list = selectedValues
                                    if let pos = list.firstIndex(of: opt.value) {
                                        list.remove(at: pos)
                                    } else {
                                        list.append(opt.value)
                                    }
                                    withAnimation(.spring(response: 0.28, dampingFraction: 0.8)) {
                                        stepSelections[activeIdx] = list
                                    }
                                    syncDraftToStore()
                                } else {
                                    commitWidgetStep(answers: [opt.value], steps: activeSteps, activeIdx: activeIdx)
                                }
                            } label: {
                                HStack(alignment: .top, spacing: 12) {
                                    Text(letter)
                                        .font(.system(size: 12.5, weight: .medium, design: .rounded))
                                        .foregroundStyle(isSelected ? onAccentColor : p.textMuted)
                                        .frame(width: 26, height: 26)
                                        .background(isSelected ? accentColor : p.bgSurface2.opacity(0.72))
                                        .clipShape(Circle())
                                        .overlay(
                                            Circle()
                                                .stroke(isSelected ? accentColor : p.borderSubtle, lineWidth: 0.8)
                                        )

                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(opt.label)
                                            .font(.system(size: 15.5, weight: isSelected ? .medium : .regular))
                                            .foregroundStyle(p.textPrimary)
                                            .multilineTextAlignment(.leading)
                                        if let desc = opt.description, !desc.isEmpty {
                                            Text(desc)
                                                .font(.system(size: 12.5))
                                                .foregroundStyle(p.textSecondary)
                                        }
                                    }

                                    Spacer(minLength: 4)

                                    if isSelected {
                                        Image(systemName: "checkmark.circle.fill")
                                            .font(.system(size: 16))
                                            .foregroundStyle(accentColor)
                                            .padding(.top, 4)
                                    }
                                }
                                .padding(.horizontal, 4)
                                .padding(.vertical, 6)
                                .background(isSelected ? accentColor.opacity(0.10) : Color.clear)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                            .buttonStyle(InteractiveFormOptionPressStyle())
                            .disabled(isSubmitting)
                        }
                    }
                }

                if currentStep.allowCustom {
                    TextField(
                        L10n.t("输入回答…", "Type your reply…"),
                        text: Binding(
                            get: { stepCustomInputs[activeIdx] ?? "" },
                            set: {
                                validationError = nil
                                stepCustomInputs[activeIdx] = $0
                                syncDraftToStore()
                            }
                        )
                    )
                    .font(.system(size: 14.5))
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(p.bgSurface2)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.border, lineWidth: 0.8))
                }

                // Per-step Back / Submit footer (Skip is in the top-right × button)
                let showBackBtn = activeSteps != nil && activeIdx > 0
                let showSubmitBtn = currentStep.allowCustom || currentStep.multiSelect
                let hasAnswers = !selectedValues.isEmpty || !customText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                if showBackBtn || showSubmitBtn {
                HStack(spacing: 8) {
                    if showBackBtn {
                        Button {
                            RokBotHaptics.tick()
                            validationError = nil
                            withAnimation(.spring(response: 0.28, dampingFraction: 0.82)) {
                                stepIndex = max(0, activeIdx - 1)
                            }
                            syncDraftToStore()
                        } label: {
                            Text(L10n.t("上一步", "Back"))
                                .font(.system(size: 13.5, weight: .medium))
                                .foregroundStyle(p.textPrimary)
                                .padding(.horizontal, 14)
                                .frame(height: 36)
                                .background(p.bgSurface2)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }

                    Spacer()

                    if showSubmitBtn {
                        Button {
                            if let hint = ChatViewModel.validateWidgetAnswers(
                                selectedValues: selectedValues,
                                customInput: customText
                            ) {
                                RokBotHaptics.reject()
                                withAnimation(.spring(response: 0.25, dampingFraction: 0.85)) {
                                    validationError = hint
                                }
                                return
                            }
                            validationError = nil
                            var parts: [String] = currentStep.multiSelect ? selectedValues : []
                            let trimmedCustom = customText.trimmingCharacters(in: .whitespacesAndNewlines)
                            if !trimmedCustom.isEmpty { parts.append(trimmedCustom) }
                            commitWidgetStep(answers: parts, steps: activeSteps, activeIdx: activeIdx)
                        } label: {
                            Text(activeSteps != nil && activeIdx < (activeSteps?.count ?? 1) - 1
                                 ? L10n.t("下一步", "Next")
                                 : L10n.t("提交", "Submit"))
                                .font(.system(size: 14, weight: .bold))
                                .foregroundStyle(onAccentColor)
                                .padding(.horizontal, 18)
                                .frame(height: 36)
                                .background(hasAnswers ? accentColor : p.textMuted.opacity(0.4))
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(isSubmitting)
                    }
                }
                }
            }

            // Structured Multi-Field Form
            if !form.fields.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(Array(form.fields.enumerated()), id: \.element.id) { fIdx, f in
                        let meta = fieldMetadata(for: f, index: fIdx)
                        let placeholder = meta?["placeholder"]?.text ?? f.label
                        let fieldType = f.type.lowercased()

                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 3) {
                                Text(f.label)
                                    .font(.system(size: 12.5, weight: .semibold))
                                    .foregroundStyle(p.textSecondary)
                                if f.required {
                                    Text("*")
                                        .font(.system(size: 12.5, weight: .bold))
                                        .foregroundStyle(p.danger)
                                }
                            }

                            if fieldType == "boolean" || fieldType == "switch" || fieldType == "toggle" {
                                RokBotSwitch(
                                    label: placeholder == f.label ? L10n.t("启用", "Enable") : placeholder,
                                    isOn: Binding(
                                        get: {
                                            let rawVal = (fieldValues[f.id] ?? meta?["defaultValue"]?.text ?? "false").lowercased()
                                            return rawVal == "true" || rawVal == "1" || rawVal == "yes"
                                        },
                                        set: {
                                            validationError = nil
                                            fieldValues[f.id] = $0 ? "true" : "false"
                                            syncDraftToStore()
                                        }
                                    )
                                )
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                .background(p.bgSurface2)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            } else if fieldType == "slider" || fieldType == "range" || (fieldType == "number" && (meta?["min"]?.double != nil || meta?["max"]?.double != nil)) {
                                let minVal = meta?["min"]?.double ?? 0
                                let maxVal = meta?["max"]?.double ?? 100
                                let stepVal = meta?["step"]?.double ?? 1
                                let curDouble = Double(fieldValues[f.id] ?? meta?["defaultValue"]?.text ?? "") ?? minVal

                                VStack(spacing: 6) {
                                    HStack {
                                        Slider(
                                            value: Binding(
                                                get: { min(max(curDouble, minVal), maxVal) },
                                                set: { newVal in
                                                    validationError = nil
                                                    let snapped = stepVal > 0 ? (newVal / stepVal).rounded() * stepVal : newVal
                                                    fieldValues[f.id] = stepVal >= 1 ? String(Int(snapped.rounded())) : String(format: "%.2f", snapped)
                                                    syncDraftToStore()
                                                }
                                            ),
                                            in: minVal...maxVal
                                        )
                                        .tint(accentColor)

                                        Text(fieldValues[f.id] ?? (stepVal >= 1 ? "\(Int(curDouble))" : String(format: "%.1f", curDouble)))
                                            .font(.system(size: 13, weight: .semibold, design: .monospaced))
                                            .monospacedDigit()
                                            .foregroundStyle(p.textPrimary)
                                            .frame(minWidth: 42, alignment: .trailing)
                                    }
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 8)
                                    .background(p.bgSurface2)
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                }
                            } else if (fieldType == "select" || fieldType == "multiselect") && !f.options.isEmpty {
                                let isMulti = fieldType == "multiselect"
                                VStack(spacing: 6) {
                                    ForEach(Array(f.options.enumerated()), id: \.offset) { oIdx, optLabel in
                                        let letter = String(UnicodeScalar(65 + (oIdx % 26))!)
                                        let selected: Bool = isMulti
                                            ? (multiFieldSelections[f.id] ?? []).contains(optLabel)
                                            : (fieldValues[f.id] == optLabel)
                                        Button {
                                            RokBotHaptics.tick()
                                            validationError = nil
                                            if isMulti {
                                                var list = multiFieldSelections[f.id] ?? []
                                                if let pos = list.firstIndex(of: optLabel) { list.remove(at: pos) } else { list.append(optLabel) }
                                                multiFieldSelections[f.id] = list
                                                fieldValues[f.id] = list.joined(separator: ", ")
                                            } else {
                                                fieldValues[f.id] = optLabel
                                            }
                                            syncDraftToStore()
                                        } label: {
                                            HStack(spacing: 10) {
                                                Text(letter)
                                                    .font(.system(size: 11.5, weight: .bold, design: .rounded))
                                                    .foregroundStyle(selected ? onAccentColor : p.textSecondary)
                                                    .frame(width: 24, height: 24)
                                                    .background(selected ? accentColor : p.bgCard)
                                                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                                Text(optLabel)
                                                    .font(.system(size: 14, weight: .medium))
                                                    .foregroundStyle(p.textPrimary)
                                                Spacer()
                                                if selected {
                                                    Image(systemName: "checkmark")
                                                        .font(.system(size: 12, weight: .bold))
                                                        .foregroundStyle(accentColor)
                                                }
                                            }
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 8)
                                            .background(selected ? accentColor.opacity(0.10) : p.bgSurface2)
                                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                            .overlay(
                                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                                    .stroke(selected ? accentColor.opacity(0.6) : Color.clear, lineWidth: 1)
                                            )
                                        }
                                        .buttonStyle(InteractiveFormOptionPressStyle())
                                    }
                                }
                            } else if fieldType == "textarea" {
                                TextField(
                                    placeholder,
                                    text: Binding(
                                        get: { fieldValues[f.id] ?? "" },
                                        set: {
                                            validationError = nil
                                            fieldValues[f.id] = $0
                                            syncDraftToStore()
                                        }
                                    ),
                                    axis: .vertical
                                )
                                .lineLimit(3...6)
                                .font(.system(size: 14.5))
                                .padding(10)
                                .background(p.bgSurface2)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.border, lineWidth: 0.8))
                            } else if fieldType == "secret" || fieldType == "password" {
                                SecureField(
                                    placeholder,
                                    text: Binding(
                                        get: { fieldValues[f.id] ?? "" },
                                        set: {
                                            validationError = nil
                                            fieldValues[f.id] = $0
                                            syncDraftToStore()
                                        }
                                    )
                                )
                                .font(.system(size: 14.5))
                                .padding(10)
                                .background(p.bgSurface2)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.border, lineWidth: 0.8))
                            } else {
                                TextField(
                                    placeholder,
                                    text: Binding(
                                        get: { fieldValues[f.id] ?? "" },
                                        set: {
                                            validationError = nil
                                            fieldValues[f.id] = $0
                                            syncDraftToStore()
                                        }
                                    )
                                )
                                .keyboardType(fieldType == "number" ? .decimalPad : .default)
                                .font(.system(size: 14.5))
                                .padding(10)
                                .background(p.bgSurface2)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.border, lineWidth: 0.8))
                            }
                        }
                    }

                    HStack(spacing: 10) {
                        Spacer()
                        Button {
                            RokBotHaptics.tick()
                            validationError = nil
                            isSubmitting = true
                            Task {
                                let ok = await onDismiss()
                                if !ok { isSubmitting = false }
                            }
                        } label: {
                            Text(L10n.t("跳过", "Skip"))
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(p.textSecondary)
                                .padding(.horizontal, 16)
                                .frame(height: 38)
                                .background(p.bgSurface2)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(isSubmitting)

                        Button {
                            submitStructuredForm()
                        } label: {
                            Text(L10n.t("提交", "Submit"))
                                .font(.system(size: 14, weight: .bold))
                                .foregroundStyle(onAccentColor)
                                .padding(.horizontal, 20)
                                .frame(height: 38)
                                .background(canSubmitStructuredForm ? accentColor : p.textMuted.opacity(0.4))
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(isSubmitting)
                    }
                    .padding(.top, 2)
                }
            }

            PrivacyNote(palette: p)

            if let validationError, !validationError.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.circle.fill")
                        .font(.system(size: 12.5))
                        .foregroundStyle(Color.orange)
                    Text(validationError)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Color.orange)
                    Spacer()
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(Color.orange.opacity(0.10))
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            // Inline error & "Try again" retry
            if let inlineError, !inlineError.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 12.5))
                        .foregroundStyle(p.danger)
                    Text(inlineError)
                        .font(.system(size: 12.5))
                        .foregroundStyle(p.danger)
                        .lineLimit(2)
                    Spacer()
                    Button(L10n.t("重试", "Try again")) {
                        RokBotHaptics.lightClick()
                        if !form.fields.isEmpty {
                            submitStructuredForm()
                        } else if let activeSteps {
                            let merged = activeSteps.enumerated().map { idx, st in
                                let promptLine = st.prompt.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
                                let ans = (stepSelections[idx] ?? []).joined(separator: "\n")
                                return "\(promptLine)\n\(ans)"
                            }.joined(separator: "\n\n")
                            isSubmitting = true
                            Task {
                                let ok = await onRespondWidget(merged)
                                if !ok { isSubmitting = false }
                            }
                        } else {
                            let fallbackAns = (stepSelections[0] ?? []).joined(separator: "\n")
                            if !fallbackAns.isEmpty {
                                isSubmitting = true
                                Task {
                                    let ok = await onRespondWidget(fallbackAns)
                                    if !ok { isSubmitting = false }
                                }
                            }
                        }
                    }
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(p.blueAccent)
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(p.danger.opacity(0.10))
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
        }
        .padding(16)
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous).stroke(p.border, lineWidth: 1))
        .shadow(color: p.isDark ? .clear : p.shadowAmbient, radius: 5, y: 2)
    }

    private func submitStructuredForm() {
        var finalVals = fieldValues
        for (fIdx, f) in form.fields.enumerated() {
            let t = f.type.lowercased()
            if (t == "boolean" || t == "switch" || t == "toggle") && finalVals[f.id] == nil {
                finalVals[f.id] = fieldMetadata(for: f, index: fIdx)?["defaultValue"]?.text ?? "false"
            }
        }
        if let hint = ChatViewModel.validateRequiredFormFields(form.fields, values: finalVals) {
            RokBotHaptics.reject()
            withAnimation(.spring(response: 0.25, dampingFraction: 0.85)) {
                validationError = hint
            }
            return
        }
        validationError = nil
        RokBotHaptics.confirm()
        isSubmitting = true
        Task {
            let ok = await onSubmitForm(finalVals)
            if !ok { isSubmitting = false }
        }
    }

    private var canSubmitStructuredForm: Bool {
        for f in form.fields where f.required {
            let t = f.type.lowercased()
            if t == "boolean" || t == "switch" || t == "toggle" { continue }
            let val = (fieldValues[f.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if val.isEmpty { return false }
        }
        return true
    }

    private func commitWidgetStep(answers: [String], steps: [StepSpec]?, activeIdx: Int) {
        validationError = nil
        let cleaned = answers.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        guard !cleaned.isEmpty else { return }
        var nextMap = stepSelections
        nextMap[activeIdx] = cleaned
        stepSelections = nextMap
        syncDraftToStore()

        guard let steps else {
            RokBotHaptics.confirm()
            isSubmitting = true
            Task {
                let ok = await onRespondWidget(cleaned.joined(separator: "\n"))
                if !ok { isSubmitting = false }
            }
            return
        }
        if activeIdx < steps.count - 1 {
            withAnimation(.spring(response: 0.30, dampingFraction: 0.82)) {
                stepIndex = activeIdx + 1
            }
            syncDraftToStore()
            return
        }
        let merged = steps.enumerated().map { idx, st in
            let promptLine = st.prompt.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
            let ans = (nextMap[idx] ?? []).joined(separator: "\n")
            return "\(promptLine)\n\(ans)"
        }.joined(separator: "\n\n")
        RokBotHaptics.confirm()
        isSubmitting = true
        Task {
            let ok = await onRespondWidget(merged)
            if !ok { isSubmitting = false }
        }
    }
}

