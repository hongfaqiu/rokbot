package dev.rokbot.app.ui.detail

import android.content.Context
import android.content.SharedPreferences
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlin.math.max
import kotlin.math.pow

enum class BotDetailQuickActionId(
    val wireKey: String,
    val isInPlaceToggle: Boolean = false
) {
    VOICE("voice"),
    SEARCH("search"),
    MUTE("mute", isInPlaceToggle = true),
    PIN("pin", isInPlaceToggle = true),
    COMPUTER("computer"),
    MODEL("model"),
    USAGE("usage"),
    CONTEXT("context"),
    TASKS("tasks"),
    PROACTIVE("proactive"),
    LIBRARY("library"),
    ROUTINES("routines"),
    INSTRUCTIONS("instructions"),
    MEMORY("memory"),
    SKILLS("skills"),
    TOOLS("tools"),
    VAULT("vault"),
    APPEARANCE("appearance"),
    COMPACT("compact"),
    MEMBERS("members");

    companion object {
        private val byKey: Map<String, BotDetailQuickActionId> = entries.associateBy { it.wireKey }

        fun fromWireKey(key: String): BotDetailQuickActionId? = byKey[key]

        fun eligibleActions(isGroup: Boolean): List<BotDetailQuickActionId> = if (isGroup) {
            listOf(
                SEARCH,
                MUTE,
                PIN,
                MEMBERS,
                CONTEXT,
                TASKS,
                LIBRARY,
                ROUTINES,
                INSTRUCTIONS,
                SKILLS,
                TOOLS,
                VAULT,
                COMPACT
            )
        } else {
            entries.filterNot { it == MEMBERS }
        }

        fun defaultActions(isGroup: Boolean): List<BotDetailQuickActionId> = if (isGroup) {
            listOf(SEARCH, MUTE, PIN)
        } else {
            listOf(VOICE, SEARCH, MUTE, PIN, COMPUTER)
        }

        fun essentialFallbacks(isGroup: Boolean): List<BotDetailQuickActionId> = if (isGroup) {
            listOf(SEARCH, MUTE, PIN)
        } else {
            listOf(VOICE, SEARCH, MUTE, PIN)
        }
    }
}

@Serializable
data class BotDetailActionUsageRecord(
    val decayedCount: Double = 0.0,
    val totalCount: Int = 0,
    val lastUsedAtMs: Long = 0L
)

@Serializable
data class BotDetailQuickActionUsageState(
    val global: Map<String, BotDetailActionUsageRecord> = emptyMap(),
    val byAgent: Map<String, Map<String, BotDetailActionUsageRecord>> = emptyMap()
)

object BotDetailQuickActionFrecency {
    const val HALF_LIFE_MS: Double = 14.0 * 24.0 * 60.0 * 60.0 * 1000.0
    const val GLOBAL_WEIGHT: Double = 0.35
    const val MIN_ACTIVE_SCORE: Double = 0.05
    const val MAX_PROMOTED: Int = 5
    const val MAX_TRACKED_AGENTS: Int = 64
    const val PRUNE_MAX_AGE_MS: Long = 90L * 24L * 60L * 60L * 1000L
    const val PRUNE_MIN_SCORE: Double = 0.01
    private const val SCORE_EPSILON: Double = 1e-6

    fun effectiveScore(record: BotDetailActionUsageRecord?, nowMs: Long): Double {
        if (record == null || !record.decayedCount.isFinite() || record.decayedCount <= 0.0) {
            return 0.0
        }
        val elapsedMs = max(0L, nowMs - record.lastUsedAtMs).toDouble()
        val factor = 0.5.pow(elapsedMs / HALF_LIFE_MS)
        return record.decayedCount * factor
    }

    private fun pruneMap(
        map: Map<String, BotDetailActionUsageRecord>,
        nowMs: Long
    ): Map<String, BotDetailActionUsageRecord> {
        if (map.isEmpty()) return emptyMap()
        val out = linkedMapOf<String, BotDetailActionUsageRecord>()
        for ((key, record) in map) {
            val score = effectiveScore(record, nowMs)
            val isStale = (nowMs - record.lastUsedAtMs) > PRUNE_MAX_AGE_MS && score < PRUNE_MIN_SCORE
            if (!isStale && record.decayedCount.isFinite() && record.decayedCount > 0.0) {
                out[key] = record
            }
        }
        return out
    }

    private fun bumpEntry(
        map: Map<String, BotDetailActionUsageRecord>,
        actionKey: String,
        nowMs: Long
    ): Map<String, BotDetailActionUsageRecord> {
        val next = pruneMap(map, nowMs).toMutableMap()
        val prev = next[actionKey]
        val decayed = effectiveScore(prev, nowMs) + 1.0
        val total = (prev?.totalCount ?: 0) + 1
        next[actionKey] = BotDetailActionUsageRecord(
            decayedCount = decayed,
            totalCount = total,
            lastUsedAtMs = nowMs
        )
        return next
    }

    fun recordUsage(
        state: BotDetailQuickActionUsageState,
        agentId: String,
        actionKey: String,
        nowMs: Long = System.currentTimeMillis()
    ): BotDetailQuickActionUsageState {
        val nextGlobal = bumpEntry(state.global, actionKey, nowMs)
        val cleanAgentId = agentId.trim()
        val nextByAgent = linkedMapOf<String, Map<String, BotDetailActionUsageRecord>>()
        for ((id, entries) in state.byAgent) {
            val pruned = pruneMap(entries, nowMs)
            if (pruned.isNotEmpty()) {
                nextByAgent[id] = pruned
            }
        }
        if (cleanAgentId.isNotEmpty()) {
            nextByAgent[cleanAgentId] = bumpEntry(nextByAgent[cleanAgentId].orEmpty(), actionKey, nowMs)
        }
        val cappedByAgent = if (nextByAgent.size > MAX_TRACKED_AGENTS) {
            nextByAgent.entries
                .sortedByDescending { (_, entries) -> entries.values.maxOfOrNull { it.lastUsedAtMs } ?: 0L }
                .take(MAX_TRACKED_AGENTS)
                .associate { it.key to it.value }
        } else {
            nextByAgent
        }
        return BotDetailQuickActionUsageState(
            global = nextGlobal,
            byAgent = cappedByAgent
        )
    }

    fun resolveQuickActions(
        state: BotDetailQuickActionUsageState,
        agentId: String,
        eligible: List<BotDetailQuickActionId>,
        defaults: List<BotDetailQuickActionId>,
        essentialFallbacks: List<BotDetailQuickActionId>,
        nowMs: Long = System.currentTimeMillis(),
        maxPromoted: Int = MAX_PROMOTED
    ): List<BotDetailQuickActionId> {
        val cleanAgentId = agentId.trim()
        val botMap = if (cleanAgentId.isNotEmpty()) state.byAgent[cleanAgentId].orEmpty() else emptyMap()
        val defaultIndex = defaults.withIndex().associate { it.value to it.index }
        val eligibleIndex = eligible.withIndex().associate { it.value to it.index }

        data class ScoredAction(
            val action: BotDetailQuickActionId,
            val score: Double,
            val latestMs: Long,
            val defaultRank: Int,
            val eligibleRank: Int
        )

        val used = mutableListOf<ScoredAction>()
        for (action in eligible) {
            val botEntry = botMap[action.wireKey]
            val globalEntry = state.global[action.wireKey]
            val botScore = effectiveScore(botEntry, nowMs)
            val globalScore = effectiveScore(globalEntry, nowMs)
            val combined = botScore + GLOBAL_WEIGHT * globalScore
            if (combined >= MIN_ACTIVE_SCORE) {
                val latestMs = max(botEntry?.lastUsedAtMs ?: 0L, globalEntry?.lastUsedAtMs ?: 0L)
                used.add(
                    ScoredAction(
                        action = action,
                        score = combined,
                        latestMs = latestMs,
                        defaultRank = defaultIndex[action] ?: Int.MAX_VALUE,
                        eligibleRank = eligibleIndex[action] ?: Int.MAX_VALUE
                    )
                )
            }
        }

        used.sortWith { a, b ->
            val scoreDiff = b.score - a.score
            when {
                kotlin.math.abs(scoreDiff) > SCORE_EPSILON -> if (scoreDiff > 0) 1 else -1
                a.latestMs != b.latestMs -> b.latestMs.compareTo(a.latestMs)
                a.defaultRank != b.defaultRank -> a.defaultRank.compareTo(b.defaultRank)
                else -> a.eligibleRank.compareTo(b.eligibleRank)
            }
        }

        val result = ArrayList<BotDetailQuickActionId>(max(maxPromoted, defaults.size) + essentialFallbacks.size)
        val seen = HashSet<BotDetailQuickActionId>()
        for (item in used.take(maxPromoted)) {
            if (seen.add(item.action)) {
                result.add(item.action)
            }
        }
        if (result.size < defaults.size) {
            for (action in defaults) {
                if (seen.add(action)) {
                    result.add(action)
                }
            }
        }
        for (action in essentialFallbacks) {
            if (seen.add(action)) {
                result.add(action)
            }
        }
        return result
    }
}

object BotDetailQuickActionStore {
    const val PREFS_NAME = "rokbot_bot_detail_quick_actions"
    const val KEY_USAGE = "usage_v1"

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun load(prefs: SharedPreferences): BotDetailQuickActionUsageState {
        val raw = prefs.getString(KEY_USAGE, null) ?: return BotDetailQuickActionUsageState()
        return runCatching {
            json.decodeFromString<BotDetailQuickActionUsageState>(raw)
        }.getOrDefault(BotDetailQuickActionUsageState())
    }

    fun save(prefs: SharedPreferences, state: BotDetailQuickActionUsageState) {
        runCatching {
            prefs.edit().putString(KEY_USAGE, json.encodeToString(state)).apply()
        }
    }

    fun resolve(
        prefs: SharedPreferences,
        agentId: String,
        isGroup: Boolean,
        nowMs: Long = System.currentTimeMillis()
    ): List<BotDetailQuickActionId> {
        val state = load(prefs)
        return BotDetailQuickActionFrecency.resolveQuickActions(
            state = state,
            agentId = agentId,
            eligible = BotDetailQuickActionId.eligibleActions(isGroup),
            defaults = BotDetailQuickActionId.defaultActions(isGroup),
            essentialFallbacks = BotDetailQuickActionId.essentialFallbacks(isGroup),
            nowMs = nowMs
        )
    }

    fun resolve(
        context: Context,
        agentId: String,
        isGroup: Boolean,
        nowMs: Long = System.currentTimeMillis()
    ): List<BotDetailQuickActionId> = resolve(prefs(context), agentId, isGroup, nowMs)

    fun recordAndResolve(
        prefs: SharedPreferences,
        agentId: String,
        isGroup: Boolean,
        action: BotDetailQuickActionId,
        nowMs: Long = System.currentTimeMillis()
    ): List<BotDetailQuickActionId> {
        val next = BotDetailQuickActionFrecency.recordUsage(
            state = load(prefs),
            agentId = agentId,
            actionKey = action.wireKey,
            nowMs = nowMs
        )
        save(prefs, next)
        return BotDetailQuickActionFrecency.resolveQuickActions(
            state = next,
            agentId = agentId,
            eligible = BotDetailQuickActionId.eligibleActions(isGroup),
            defaults = BotDetailQuickActionId.defaultActions(isGroup),
            essentialFallbacks = BotDetailQuickActionId.essentialFallbacks(isGroup),
            nowMs = nowMs
        )
    }

    fun recordAndResolve(
        context: Context,
        agentId: String,
        isGroup: Boolean,
        action: BotDetailQuickActionId,
        nowMs: Long = System.currentTimeMillis()
    ): List<BotDetailQuickActionId> = recordAndResolve(prefs(context), agentId, isGroup, action, nowMs)
}
