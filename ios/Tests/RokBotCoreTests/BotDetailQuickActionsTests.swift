import Foundation
import Testing
@testable import RokBotCore

@Suite("BotDetailQuickActions Frecency & Persistence")
struct BotDetailQuickActionsTests {
    private func makeIsolatedDefaults() -> (UserDefaults, String) {
        let suite = "dev.rokbot.tests.quickactions.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return (defaults, suite)
    }

    @Test("Cold start returns exact default order for Bot and Group")
    func coldStartDefaults() {
        let (defaults, suite) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }

        #expect(
            BotDetailQuickActionStore.resolve(agentId: "bot-a", isGroup: false, defaults: defaults, nowMs: 1_000)
            == [.voice, .search, .mute, .pin, .computer]
        )
        #expect(
            BotDetailQuickActionStore.resolve(agentId: "grp-1", isGroup: true, defaults: defaults, nowMs: 1_000)
            == [.search, .mute, .pin]
        )
    }

    @Test("Recording detail features promotes frequent items ahead of defaults")
    func promotesFrequentFeatures() {
        let (defaults, suite) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }

        let t: Int64 = 1_700_000_000_000
        BotDetailQuickActionStore.recordAndResolve(agentId: "bot-a", isGroup: false, action: .memory, defaults: defaults, nowMs: t)
        BotDetailQuickActionStore.recordAndResolve(agentId: "bot-a", isGroup: false, action: .memory, defaults: defaults, nowMs: t + 1)
        BotDetailQuickActionStore.recordAndResolve(agentId: "bot-a", isGroup: false, action: .computer, defaults: defaults, nowMs: t + 2)
        let resolved = BotDetailQuickActionStore.recordAndResolve(agentId: "bot-a", isGroup: false, action: .skills, defaults: defaults, nowMs: t + 3)

        #expect(resolved[0] == .memory)
        #expect(resolved[1] == .skills)
        #expect(resolved[2] == .computer)
        #expect(resolved.contains(.voice))
        #expect(resolved.contains(.search))
        #expect(resolved.contains(.mute))
        #expect(resolved.contains(.pin))
    }

    @Test("Top 5 cap preserves essential fallbacks without unused computer")
    func topFiveCapAndFallbacks() {
        let (defaults, suite) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }

        let t: Int64 = 1_700_000_000_000
        let used: [BotDetailQuickActionId] = [.model, .usage, .context, .tasks, .memory, .skills, .routines]
        var resolved: [BotDetailQuickActionId] = []
        for (idx, action) in used.enumerated() {
            resolved = BotDetailQuickActionStore.recordAndResolve(agentId: "bot-a", isGroup: false, action: action, defaults: defaults, nowMs: t + Int64(idx))
            resolved = BotDetailQuickActionStore.recordAndResolve(agentId: "bot-a", isGroup: false, action: action, defaults: defaults, nowMs: t + Int64(idx) + 100)
        }
        let top5 = Set(resolved.prefix(5))
        #expect(top5.count == 5)
        #expect(top5.isSubset(of: Set(used)))
        #expect(resolved.contains(.voice))
        #expect(resolved.contains(.search))
        #expect(resolved.contains(.mute))
        #expect(resolved.contains(.pin))
        #expect(!resolved.contains(.computer))
    }

    @Test("Per-bot + global blend inherits global on new bot and favors bot-specific habits")
    func perBotAndGlobalBlend() {
        let t: Int64 = 1_700_000_000_000
        var state = BotDetailQuickActionUsageState()
        for i in 0..<3 {
            state = BotDetailQuickActionStore.recordUsage(state: state, agentId: "bot-a", actionKey: BotDetailQuickActionId.library.rawValue, nowMs: t + Int64(i))
        }
        let newBot = BotDetailQuickActionStore.resolveQuickActions(
            state: state,
            agentId: "bot-new",
            eligible: BotDetailQuickActionId.eligibleActions(isGroup: false),
            defaults: BotDetailQuickActionId.defaultActions(isGroup: false),
            essentialFallbacks: BotDetailQuickActionId.essentialFallbacks(isGroup: false),
            nowMs: t + 10
        )
        #expect(newBot.first == .library)

        for i in 0..<2 {
            state = BotDetailQuickActionStore.recordUsage(state: state, agentId: "bot-b", actionKey: BotDetailQuickActionId.routines.rawValue, nowMs: t + 20 + Int64(i))
        }
        let botB = BotDetailQuickActionStore.resolveQuickActions(
            state: state,
            agentId: "bot-b",
            eligible: BotDetailQuickActionId.eligibleActions(isGroup: false),
            defaults: BotDetailQuickActionId.defaultActions(isGroup: false),
            essentialFallbacks: BotDetailQuickActionId.essentialFallbacks(isGroup: false),
            nowMs: t + 30
        )
        #expect(botB.first == .routines)
    }

    @Test("14-day half-life decay lets recent usage overtake stale habits and guards clock skew")
    func halfLifeDecayAndClockSkew() {
        let dayMs: Int64 = 24 * 60 * 60 * 1000
        let t0: Int64 = 1_700_000_000_000
        var state = BotDetailQuickActionUsageState()
        for i in 0..<4 {
            state = BotDetailQuickActionStore.recordUsage(state: state, agentId: "bot-a", actionKey: BotDetailQuickActionId.usage.rawValue, nowMs: t0 + Int64(i))
        }
        let later = t0 + 42 * dayMs
        state = BotDetailQuickActionStore.recordUsage(state: state, agentId: "bot-a", actionKey: BotDetailQuickActionId.memory.rawValue, nowMs: later)

        let resolved = BotDetailQuickActionStore.resolveQuickActions(
            state: state,
            agentId: "bot-a",
            eligible: BotDetailQuickActionId.eligibleActions(isGroup: false),
            defaults: BotDetailQuickActionId.defaultActions(isGroup: false),
            essentialFallbacks: BotDetailQuickActionId.essentialFallbacks(isGroup: false),
            nowMs: later
        )
        #expect(resolved[0] == .memory)
        #expect(resolved[1] == .usage)

        let skewed = BotDetailQuickActionStore.effectiveScore(for: state.global[BotDetailQuickActionId.memory.rawValue], nowMs: later - 10_000)
        #expect(abs(skewed - 1.0) < 1e-6)
    }

    @Test("Persistence survives corrupt data and caps tracked agents at 64")
    func corruptPersistenceAndLRUCap() {
        let (defaults, suite) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }

        defaults.set(Data("{invalid-json".utf8), forKey: BotDetailQuickActionStore.storageKey)
        #expect(
            BotDetailQuickActionStore.resolve(agentId: "bot-a", isGroup: false, defaults: defaults, nowMs: 1_000)
            == BotDetailQuickActionId.defaultActions(isGroup: false)
        )

        var state = BotDetailQuickActionUsageState()
        for i in 0..<80 {
            state = BotDetailQuickActionStore.recordUsage(state: state, agentId: "bot-\(i)", actionKey: BotDetailQuickActionId.skills.rawValue, nowMs: 10_000 + Int64(i))
        }
        #expect(state.byAgent.count == BotDetailQuickActionStore.maxTrackedAgents)
        #expect(state.byAgent["bot-79"] != nil)
        #expect(state.byAgent["bot-0"] == nil)
    }
}
