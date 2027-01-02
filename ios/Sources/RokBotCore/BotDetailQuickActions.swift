import Foundation

public enum BotDetailQuickActionId: String, Codable, Sendable, Hashable, CaseIterable, Identifiable {
    case voice
    case search
    case mute
    case pin
    case computer
    case model
    case usage
    case context
    case tasks
    case proactive
    case library
    case routines
    case instructions
    case memory
    case skills
    case tools
    case vault
    case appearance
    case compact
    case members

    public var id: String { rawValue }

    /// In-place toggles stay anchored under the user's thumb when tapped from the top pill bar
    /// so tapping again to undo does not jump to a different slot.
    public var isInPlaceToggle: Bool {
        self == .mute || self == .pin
    }

    public static func eligibleActions(isGroup: Bool) -> [BotDetailQuickActionId] {
        if isGroup {
            return [
                .search,
                .mute,
                .pin,
                .members,
                .context,
                .tasks,
                .library,
                .routines,
                .instructions,
                .compact,
            ]
        }
        return allCases.filter { $0 != .members }
    }

    public static func defaultActions(isGroup: Bool) -> [BotDetailQuickActionId] {
        if isGroup {
            return [.search, .mute, .pin]
        }
        return [.voice, .search, .mute, .pin, .computer]
    }

    public static func essentialFallbacks(isGroup: Bool) -> [BotDetailQuickActionId] {
        if isGroup {
            return [.search, .mute, .pin]
        }
        return [.voice, .search, .mute, .pin]
    }
}

public struct BotDetailActionUsageRecord: Codable, Sendable, Equatable {
    public var decayedCount: Double
    public var totalCount: Int
    public var lastUsedAtMs: Int64

    public init(decayedCount: Double = 0, totalCount: Int = 0, lastUsedAtMs: Int64 = 0) {
        self.decayedCount = decayedCount
        self.totalCount = totalCount
        self.lastUsedAtMs = lastUsedAtMs
    }
}

public struct BotDetailQuickActionUsageState: Codable, Sendable, Equatable {
    public var global: [String: BotDetailActionUsageRecord]
    public var byAgent: [String: [String: BotDetailActionUsageRecord]]

    public init(
        global: [String: BotDetailActionUsageRecord] = [:],
        byAgent: [String: [String: BotDetailActionUsageRecord]] = [:]
    ) {
        self.global = global
        self.byAgent = byAgent
    }
}

public enum BotDetailQuickActionStore {
    public static let storageKey = "rokbot_bot_detail_quick_actions_v1"
    public static let halfLifeMs: Double = 14.0 * 24.0 * 60.0 * 60.0 * 1000.0
    public static let globalWeight: Double = 0.35
    public static let minActiveScore: Double = 0.05
    public static let maxPromoted: Int = 5
    public static let maxTrackedAgents: Int = 64
    public static let pruneMaxAgeMs: Int64 = 90 * 24 * 60 * 60 * 1000
    public static let pruneMinScore: Double = 0.01
    private static let scoreEpsilon: Double = 1e-6

    public static func nowMs() -> Int64 {
        Int64((Date().timeIntervalSince1970 * 1000.0).rounded())
    }

    public static func effectiveScore(for record: BotDetailActionUsageRecord?, nowMs: Int64) -> Double {
        guard let record, record.decayedCount.isFinite, record.decayedCount > 0 else {
            return 0
        }
        let elapsedMs = max(Int64(0), nowMs - record.lastUsedAtMs)
        let factor = pow(0.5, Double(elapsedMs) / halfLifeMs)
        return record.decayedCount * factor
    }

    private static func pruneMap(
        _ map: [String: BotDetailActionUsageRecord],
        nowMs: Int64
    ) -> [String: BotDetailActionUsageRecord] {
        guard !map.isEmpty else { return [:] }
        var out: [String: BotDetailActionUsageRecord] = [:]
        out.reserveCapacity(map.count)
        for (key, record) in map {
            let score = effectiveScore(for: record, nowMs: nowMs)
            let isStale = (nowMs - record.lastUsedAtMs) > pruneMaxAgeMs && score < pruneMinScore
            if !isStale, record.decayedCount.isFinite, record.decayedCount > 0 {
                out[key] = record
            }
        }
        return out
    }

    private static func bumpEntry(
        in map: [String: BotDetailActionUsageRecord],
        actionKey: String,
        nowMs: Int64
    ) -> [String: BotDetailActionUsageRecord] {
        var next = pruneMap(map, nowMs: nowMs)
        let prev = next[actionKey]
        let decayed = effectiveScore(for: prev, nowMs: nowMs) + 1.0
        let total = (prev?.totalCount ?? 0) + 1
        next[actionKey] = BotDetailActionUsageRecord(
            decayedCount: decayed,
            totalCount: total,
            lastUsedAtMs: nowMs
        )
        return next
    }

    public static func recordUsage(
        state: BotDetailQuickActionUsageState,
        agentId: String,
        actionKey: String,
        nowMs: Int64 = BotDetailQuickActionStore.nowMs()
    ) -> BotDetailQuickActionUsageState {
        let nextGlobal = bumpEntry(in: state.global, actionKey: actionKey, nowMs: nowMs)
        let cleanAgentId = agentId.trimmingCharacters(in: .whitespacesAndNewlines)

        var nextByAgent: [String: [String: BotDetailActionUsageRecord]] = [:]
        for (id, entries) in state.byAgent {
            let pruned = pruneMap(entries, nowMs: nowMs)
            if !pruned.isEmpty {
                nextByAgent[id] = pruned
            }
        }

        if !cleanAgentId.isEmpty {
            nextByAgent[cleanAgentId] = bumpEntry(
                in: nextByAgent[cleanAgentId] ?? [:],
                actionKey: actionKey,
                nowMs: nowMs
            )
        }

        if nextByAgent.count > maxTrackedAgents {
            let sorted = nextByAgent.sorted { lhs, rhs in
                let lhsMax = lhs.value.values.map(\.lastUsedAtMs).max() ?? 0
                let rhsMax = rhs.value.values.map(\.lastUsedAtMs).max() ?? 0
                return lhsMax > rhsMax
            }
            nextByAgent = Dictionary(uniqueKeysWithValues: sorted.prefix(maxTrackedAgents).map { ($0.key, $0.value) })
        }

        return BotDetailQuickActionUsageState(global: nextGlobal, byAgent: nextByAgent)
    }

    public static func resolveQuickActions(
        state: BotDetailQuickActionUsageState,
        agentId: String,
        eligible: [BotDetailQuickActionId],
        defaults: [BotDetailQuickActionId],
        essentialFallbacks: [BotDetailQuickActionId],
        nowMs: Int64 = BotDetailQuickActionStore.nowMs(),
        maxPromoted: Int = BotDetailQuickActionStore.maxPromoted
    ) -> [BotDetailQuickActionId] {
        let cleanAgentId = agentId.trimmingCharacters(in: .whitespacesAndNewlines)
        let botMap = cleanAgentId.isEmpty ? [:] : (state.byAgent[cleanAgentId] ?? [:])

        var defaultIndex: [BotDetailQuickActionId: Int] = [:]
        for (idx, action) in defaults.enumerated() {
            defaultIndex[action] = idx
        }
        var eligibleIndex: [BotDetailQuickActionId: Int] = [:]
        for (idx, action) in eligible.enumerated() {
            eligibleIndex[action] = idx
        }

        struct ScoredAction {
            let action: BotDetailQuickActionId
            let score: Double
            let latestMs: Int64
            let defaultRank: Int
            let eligibleRank: Int
        }

        var used: [ScoredAction] = []
        used.reserveCapacity(eligible.count)

        for action in eligible {
            let botEntry = botMap[action.rawValue]
            let globalEntry = state.global[action.rawValue]
            let botScore = effectiveScore(for: botEntry, nowMs: nowMs)
            let globalScore = effectiveScore(for: globalEntry, nowMs: nowMs)
            let combined = botScore + globalWeight * globalScore
            if combined >= minActiveScore {
                let latestMs = max(botEntry?.lastUsedAtMs ?? 0, globalEntry?.lastUsedAtMs ?? 0)
                used.append(
                    ScoredAction(
                        action: action,
                        score: combined,
                        latestMs: latestMs,
                        defaultRank: defaultIndex[action] ?? Int.max,
                        eligibleRank: eligibleIndex[action] ?? Int.max
                    )
                )
            }
        }

        used.sort { a, b in
            let diff = b.score - a.score
            if abs(diff) > scoreEpsilon {
                return diff < 0
            }
            if a.latestMs != b.latestMs {
                return a.latestMs > b.latestMs
            }
            if a.defaultRank != b.defaultRank {
                return a.defaultRank < b.defaultRank
            }
            return a.eligibleRank < b.eligibleRank
        }

        var result: [BotDetailQuickActionId] = []
        var seen: Set<BotDetailQuickActionId> = []
        for item in used.prefix(maxPromoted) {
            if seen.insert(item.action).inserted {
                result.append(item.action)
            }
        }
        if result.count < defaults.count {
            for action in defaults where seen.insert(action).inserted {
                result.append(action)
            }
        }
        for action in essentialFallbacks where seen.insert(action).inserted {
            result.append(action)
        }
        return result
    }

    public static func load(defaults: UserDefaults = .standard) -> BotDetailQuickActionUsageState {
        guard let data = defaults.data(forKey: storageKey) else {
            return BotDetailQuickActionUsageState()
        }
        do {
            return try JSONDecoder().decode(BotDetailQuickActionUsageState.self, from: data)
        } catch {
            return BotDetailQuickActionUsageState()
        }
    }

    public static func save(_ state: BotDetailQuickActionUsageState, defaults: UserDefaults = .standard) {
        if let data = try? JSONEncoder().encode(state) {
            defaults.set(data, forKey: storageKey)
        }
    }

    public static func resolve(
        agentId: String,
        isGroup: Bool,
        defaults: UserDefaults = .standard,
        nowMs: Int64 = BotDetailQuickActionStore.nowMs()
    ) -> [BotDetailQuickActionId] {
        let state = load(defaults: defaults)
        return resolveQuickActions(
            state: state,
            agentId: agentId,
            eligible: BotDetailQuickActionId.eligibleActions(isGroup: isGroup),
            defaults: BotDetailQuickActionId.defaultActions(isGroup: isGroup),
            essentialFallbacks: BotDetailQuickActionId.essentialFallbacks(isGroup: isGroup),
            nowMs: nowMs
        )
    }

    @discardableResult
    public static func recordAndResolve(
        agentId: String,
        isGroup: Bool,
        action: BotDetailQuickActionId,
        defaults: UserDefaults = .standard,
        nowMs: Int64 = BotDetailQuickActionStore.nowMs()
    ) -> [BotDetailQuickActionId] {
        let next = recordUsage(
            state: load(defaults: defaults),
            agentId: agentId,
            actionKey: action.rawValue,
            nowMs: nowMs
        )
        save(next, defaults: defaults)
        return resolveQuickActions(
            state: next,
            agentId: agentId,
            eligible: BotDetailQuickActionId.eligibleActions(isGroup: isGroup),
            defaults: BotDetailQuickActionId.defaultActions(isGroup: isGroup),
            essentialFallbacks: BotDetailQuickActionId.essentialFallbacks(isGroup: isGroup),
            nowMs: nowMs
        )
    }
}
