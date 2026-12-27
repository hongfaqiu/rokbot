import XCTest
@testable import RokBotCore

final class UsageAndMultiContextParityTests: XCTestCase {
    func testUsageSceneLabelsIncludeWorkerDecisionAndSidecar() {
        XCTAssertEqual(UsageFormatting.sceneLabel("subagent", isZh: true), "工作子线程")
        XCTAssertEqual(UsageFormatting.sceneLabel("subagent", isZh: false), "Worker")
        XCTAssertEqual(UsageFormatting.sceneLabel("decision", isZh: true), "智能决策")
        XCTAssertEqual(UsageFormatting.sceneLabel("classifier", isZh: false), "Decision")
        XCTAssertEqual(UsageFormatting.sceneLabel("sidecar", isZh: true), "旁路快回复")
        XCTAssertEqual(UsageFormatting.sceneLabel("sidecar", isZh: false), "Quick Sidecar")
        XCTAssertEqual(UsageFormatting.sceneLabel("review", isZh: true), "自动审查")
    }

    func testContextWindowParserParsesLegacyBloatWorkersAndV2Fallbacks() {
        let payload: JSONValue = .object([
            "agentId": .string("bot-1"),
            "usedTokens": .number(42000),
            "contextWindowTokens": .number(128000),
            "remainingTokens": .number(86000),
            "usagePercent": .number(33),
            "promptCache": .object([
                "cacheReadTokens": .number(30000),
                "cacheWriteTokens": .number(1000),
                "hitRatio": .number(0.714)
            ]),
            "breakdown": .object([
                "system": .number(4000),
                "tools": .number(2000),
                "conversation": .number(8000),
                "toolResults": .number(28000)
            ]),
            "compaction": .object([
                "lastCompactedAtMs": .number(1700000000000),
                "thresholdTokens": .number(96000)
            ]),
            "legacyToolBloat": .object([
                "toolEntries": .number(48),
                "totalEntries": .number(100),
                "toolTokens": .number(28000),
                "conversationTokens": .number(8000),
                "toolSharePercent": .number(78),
                "recommendSlim": .bool(true)
            ]),
            "stickyWorkerId": .string("sub-1"),
            "workers": .array([
                .object([
                    "subagentId": .string("sub-1"),
                    "subagentType": .string("generalPurpose"),
                    "status": .string("done"),
                    "isSticky": .bool(true),
                    "model": .string("codex/gpt-6.3-astra"),
                    "usedTokens": .number(15000),
                    "contextWindowTokens": .number(200000),
                    "remainingTokens": .number(185000),
                    "usagePercent": .number(8),
                    "stepsCompleted": .number(4),
                    "promptPreview": .string("Refactor auth"),
                    "promptCache": .object([
                        "hitRatio": .number(0.82),
                        "cacheReadTokens": .number(12300)
                    ])
                ])
            ])
        ])

        let snap = ContextWindowParser.parse(payload)
        XCTAssertTrue(snap.promptCache.supported)
        XCTAssertEqual(snap.promptCache.hitRatePercent, 71.4, accuracy: 0.2)
        XCTAssertEqual(snap.breakdown.systemTokens, 4000)
        XCTAssertEqual(snap.breakdown.toolResultsTokens, 28000)
        XCTAssertEqual(snap.compaction.lastCompactedAt, 1700000000000)
        XCTAssertEqual(snap.legacyToolBloat?.toolEntries, 48)
        XCTAssertEqual(snap.legacyToolBloat?.recommendSlim, true)
        XCTAssertEqual(snap.stickyWorkerId, "sub-1")
        XCTAssertEqual(snap.workers.count, 1)
        XCTAssertEqual(snap.workers[0].model, "codex/gpt-6.3-astra")
        XCTAssertTrue(snap.workers[0].isSticky)
        XCTAssertEqual(snap.workers[0].cacheHitRatio, 0.82, accuracy: 0.01)
    }
}
