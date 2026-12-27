package dev.rokbot.nativeapp;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

public class UsageAndMultiContextParityTest {
    @Test
    public void usageKindLabelsIncludeWorkerDecisionAndSidecar() {
        assertEquals("工作子线程", UsageReport.kindLabel("subagent", true));
        assertEquals("Workers", UsageReport.kindLabel("subagent", false));
        assertEquals("智能决策", UsageReport.kindLabel("decision", true));
        assertEquals("Decision", UsageReport.kindLabel("decision", false));
        assertEquals("旁路快回复", UsageReport.kindLabel("sidecar", true));
        assertEquals("Quick Sidecar", UsageReport.kindLabel("sidecar", false));
        assertEquals("语音", UsageReport.kindLabel("voice", true));
    }

    @Test
    public void parseSnapshotReadsLegacyBloatWorkersAndV2Fallbacks() throws Exception {
        JSONObject root = new JSONObject()
                .put("agentId", "bot-1")
                .put("usedTokens", 42000)
                .put("contextWindowTokens", 128000)
                .put("remainingTokens", 86000)
                .put("usagePercent", 33)
                .put("promptCache", new JSONObject()
                        .put("cacheReadTokens", 30000)
                        .put("cacheWriteTokens", 1000)
                        .put("hitRatio", 0.714))
                .put("breakdown", new JSONObject()
                        .put("system", 4000)
                        .put("tools", 2000)
                        .put("conversation", 8000)
                        .put("toolResults", 28000))
                .put("compaction", new JSONObject()
                        .put("lastCompactedAtMs", 1700000000000L)
                        .put("thresholdTokens", 96000))
                .put("legacyToolBloat", new JSONObject()
                        .put("toolEntries", 48)
                        .put("totalEntries", 100)
                        .put("toolTokens", 28000)
                        .put("conversationTokens", 8000)
                        .put("toolSharePercent", 78)
                        .put("recommendSlim", true))
                .put("stickyWorkerId", "sub-1")
                .put("workers", new JSONArray().put(new JSONObject()
                        .put("subagentId", "sub-1")
                        .put("subagentType", "generalPurpose")
                        .put("status", "done")
                        .put("isSticky", true)
                        .put("model", "codex/gpt-6.3-astra")
                        .put("usedTokens", 15000)
                        .put("contextWindowTokens", 200000)
                        .put("remainingTokens", 185000)
                        .put("usagePercent", 8)
                        .put("stepsCompleted", 4)
                        .put("promptPreview", "Refactor auth")
                        .put("promptCache", new JSONObject()
                                .put("hitRatio", 0.82)
                                .put("cacheReadTokens", 12300))));

        BotContextModel.ContextSnapshot snap = BotContextModel.parseSnapshot(root);
        assertNotNull(snap);
        assertTrue(snap.promptCache.supported);
        assertEquals(71.4, snap.promptCache.hitRatePercent, 0.2);
        assertEquals(4000L, snap.breakdown.systemTokens);
        assertEquals(28000L, snap.breakdown.toolResultsTokens);
        assertEquals(1700000000000L, snap.compaction.lastCompactedAt);
        assertNotNull(snap.legacyToolBloat);
        assertEquals(48, snap.legacyToolBloat.toolEntries);
        assertTrue(snap.legacyToolBloat.recommendSlim);
        assertEquals("sub-1", snap.stickyWorkerId);
        assertEquals(1, snap.workers.size());
        assertEquals("codex/gpt-6.3-astra", snap.workers.get(0).model);
        assertTrue(snap.workers.get(0).isSticky);
        assertEquals(0.82, snap.workers.get(0).cacheHitRatio, 0.01);
    }
}
