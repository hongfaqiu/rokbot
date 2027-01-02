package dev.rokbot.app

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import dev.rokbot.app.ui.detail.BotDetailQuickActionFrecency
import dev.rokbot.app.ui.detail.BotDetailQuickActionId
import dev.rokbot.app.ui.detail.BotDetailQuickActionStore
import dev.rokbot.app.ui.detail.BotDetailQuickActionUsageState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BotDetailQuickActionsTest {

    private lateinit var context: Context
    private val prefsName = "test_bot_detail_quick_actions"

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.getSharedPreferences(prefsName, Context.MODE_PRIVATE).edit().clear().commit()
    }

    @Test
    fun coldStart_returnsExactDefaultOrderForBotAndGroup() {
        val prefs = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
        assertEquals(
            listOf(
                BotDetailQuickActionId.VOICE,
                BotDetailQuickActionId.SEARCH,
                BotDetailQuickActionId.MUTE,
                BotDetailQuickActionId.PIN,
                BotDetailQuickActionId.COMPUTER
            ),
            BotDetailQuickActionStore.resolve(prefs, "bot-a", isGroup = false, nowMs = 1_000L)
        )
        assertEquals(
            listOf(
                BotDetailQuickActionId.SEARCH,
                BotDetailQuickActionId.MUTE,
                BotDetailQuickActionId.PIN
            ),
            BotDetailQuickActionStore.resolve(prefs, "grp-1", isGroup = true, nowMs = 1_000L)
        )
    }

    @Test
    fun recordingDetailFeatures_promotesFrequentItemsAheadOfDefaults() {
        val prefs = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
        val t = 1_700_000_000_000L
        BotDetailQuickActionStore.recordAndResolve(prefs, "bot-a", false, BotDetailQuickActionId.MEMORY, t)
        BotDetailQuickActionStore.recordAndResolve(prefs, "bot-a", false, BotDetailQuickActionId.MEMORY, t + 1)
        BotDetailQuickActionStore.recordAndResolve(prefs, "bot-a", false, BotDetailQuickActionId.COMPUTER, t + 2)
        val resolved = BotDetailQuickActionStore.recordAndResolve(
            prefs, "bot-a", false, BotDetailQuickActionId.SKILLS, t + 3
        )

        assertEquals(BotDetailQuickActionId.MEMORY, resolved[0])
        assertEquals(BotDetailQuickActionId.SKILLS, resolved[1])
        assertEquals(BotDetailQuickActionId.COMPUTER, resolved[2])
        assertTrue(resolved.containsAll(listOf(
            BotDetailQuickActionId.VOICE,
            BotDetailQuickActionId.SEARCH,
            BotDetailQuickActionId.MUTE,
            BotDetailQuickActionId.PIN
        )))
    }

    @Test
    fun topFiveCap_keepsEssentialFallbacksReachableWithoutUnusedComputer() {
        val prefs = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
        val t = 1_700_000_000_000L
        val used = listOf(
            BotDetailQuickActionId.MODEL,
            BotDetailQuickActionId.USAGE,
            BotDetailQuickActionId.CONTEXT,
            BotDetailQuickActionId.TASKS,
            BotDetailQuickActionId.MEMORY,
            BotDetailQuickActionId.SKILLS,
            BotDetailQuickActionId.ROUTINES
        )
        var resolved: List<BotDetailQuickActionId> = emptyList()
        used.forEachIndexed { idx, action ->
            resolved = BotDetailQuickActionStore.recordAndResolve(prefs, "bot-a", false, action, t + idx)
            resolved = BotDetailQuickActionStore.recordAndResolve(prefs, "bot-a", false, action, t + idx + 100)
        }
        val top5 = resolved.take(5).toSet()
        assertEquals(5, top5.size)
        assertTrue(top5.all { it in used })
        assertTrue(resolved.contains(BotDetailQuickActionId.VOICE))
        assertTrue(resolved.contains(BotDetailQuickActionId.SEARCH))
        assertTrue(resolved.contains(BotDetailQuickActionId.MUTE))
        assertTrue(resolved.contains(BotDetailQuickActionId.PIN))
        assertFalse(resolved.contains(BotDetailQuickActionId.COMPUTER))
    }

    @Test
    fun perBotAndGlobalBlend_inheritsGlobalForNewBotAndPrefersBotSpecificHabits() {
        val t = 1_700_000_000_000L
        var state = BotDetailQuickActionUsageState()
        repeat(3) { i ->
            state = BotDetailQuickActionFrecency.recordUsage(state, "bot-a", BotDetailQuickActionId.LIBRARY.wireKey, t + i)
        }
        // New bot inherits global favorite
        val newBotResolved = BotDetailQuickActionFrecency.resolveQuickActions(
            state = state,
            agentId = "bot-new",
            eligible = BotDetailQuickActionId.eligibleActions(false),
            defaults = BotDetailQuickActionId.defaultActions(false),
            essentialFallbacks = BotDetailQuickActionId.essentialFallbacks(false),
            nowMs = t + 10
        )
        assertEquals(BotDetailQuickActionId.LIBRARY, newBotResolved.first())

        // Heavy bot-specific usage beats global-only habit
        repeat(2) { i ->
            state = BotDetailQuickActionFrecency.recordUsage(state, "bot-b", BotDetailQuickActionId.ROUTINES.wireKey, t + 20 + i)
        }
        val botBResolved = BotDetailQuickActionFrecency.resolveQuickActions(
            state = state,
            agentId = "bot-b",
            eligible = BotDetailQuickActionId.eligibleActions(false),
            defaults = BotDetailQuickActionId.defaultActions(false),
            essentialFallbacks = BotDetailQuickActionId.essentialFallbacks(false),
            nowMs = t + 30
        )
        assertEquals(BotDetailQuickActionId.ROUTINES, botBResolved.first())
    }

    @Test
    fun halfLifeDecay_recentUsageOvertakesStaleHabitAndGuardsClockSkew() {
        val dayMs = 24L * 60L * 60L * 1000L
        val t0 = 1_700_000_000_000L
        var state = BotDetailQuickActionUsageState()
        repeat(4) { i ->
            state = BotDetailQuickActionFrecency.recordUsage(state, "bot-a", BotDetailQuickActionId.USAGE.wireKey, t0 + i)
        }
        val later = t0 + 42L * dayMs // 3 half-lives -> decayed ~ 0.5
        state = BotDetailQuickActionFrecency.recordUsage(state, "bot-a", BotDetailQuickActionId.MEMORY.wireKey, later)

        val resolved = BotDetailQuickActionFrecency.resolveQuickActions(
            state = state,
            agentId = "bot-a",
            eligible = BotDetailQuickActionId.eligibleActions(false),
            defaults = BotDetailQuickActionId.defaultActions(false),
            essentialFallbacks = BotDetailQuickActionId.essentialFallbacks(false),
            nowMs = later
        )
        assertEquals(BotDetailQuickActionId.MEMORY, resolved[0])
        assertEquals(BotDetailQuickActionId.USAGE, resolved[1])

        // Clock skewed backwards should not throw or inflate score past decayedCount
        val skewedScore = BotDetailQuickActionFrecency.effectiveScore(state.global[BotDetailQuickActionId.MEMORY.wireKey], later - 10_000L)
        assertEquals(1.0, skewedScore, 1e-6)
    }

    @Test
    fun persistence_handlesCorruptJsonUnknownFieldsAndCapsTrackedAgents() {
        val prefs = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
        prefs.edit().putString(BotDetailQuickActionStore.KEY_USAGE, "{not-valid-json").commit()
        assertEquals(
            BotDetailQuickActionId.defaultActions(false),
            BotDetailQuickActionStore.resolve(prefs, "bot-a", false, 1_000L)
        )

        val unknownJson = """{"global":{"memory":{"decayedCount":2.0,"totalCount":2,"lastUsedAtMs":1000,"extraField":true}},"byAgent":{},"futureField":123}"""
        prefs.edit().putString(BotDetailQuickActionStore.KEY_USAGE, unknownJson).commit()
        assertEquals(
            BotDetailQuickActionId.MEMORY,
            BotDetailQuickActionStore.resolve(prefs, "bot-a", false, 1_000L).first()
        )

        var state = BotDetailQuickActionUsageState()
        for (i in 0 until 80) {
            state = BotDetailQuickActionFrecency.recordUsage(state, "bot-$i", BotDetailQuickActionId.SKILLS.wireKey, 10_000L + i)
        }
        assertEquals(BotDetailQuickActionFrecency.MAX_TRACKED_AGENTS, state.byAgent.size)
        assertTrue(state.byAgent.containsKey("bot-79"))
        assertFalse(state.byAgent.containsKey("bot-0"))
    }
}
