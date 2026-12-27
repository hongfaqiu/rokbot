package dev.rokbot.app.widget

import android.content.Context
import dev.rokbot.app.data.local.ColdStartRosterCache
import dev.rokbot.app.data.local.HostKeyHelper
import dev.rokbot.app.data.remote.HostEventDecoder
import dev.rokbot.nativeapp.Storage
import kotlinx.serialization.encodeToString

/**
 * Lightweight persisted snapshot store backing RokBot's Smart Home Screen Widgets.
 */
object WidgetDeckStore {
    private const val PREF_KEY = "rokbot_widget_deck_snapshot_v1"
    private val json = HostEventDecoder.json

    fun save(context: Context, snapshot: WidgetDeckSnapshot) {
        runCatching {
            val encoded = json.encodeToString(snapshot)
            Storage.setStringPref(context, PREF_KEY, encoded)
        }
    }

    fun load(context: Context): WidgetDeckSnapshot? {
        val raw = runCatching { Storage.getStringPref(context, PREF_KEY, "") }.getOrNull()
        if (raw.isNullOrBlank()) return null
        return runCatching { json.decodeFromString<WidgetDeckSnapshot>(raw) }.getOrNull()
    }

    fun clear(context: Context) {
        runCatching { Storage.setStringPref(context, PREF_KEY, "") }
    }

    /**
     * Loads the latest cached widget deck or falls back cleanly to local cold-start roster ranking.
     */
    fun loadOrBuildFallback(context: Context): WidgetDeckSnapshot {
        val isPaired = runCatching { Storage.isPaired(context) }.getOrDefault(false)
        if (!isPaired) return WidgetDeckSnapshot.unpaired()

        load(context)?.takeIf { it.isPaired && it.items.isNotEmpty() }?.let { return it }

        val hostId = HostKeyHelper.hostId(
            runCatching { Storage.getGatewayUrl(context) }.getOrNull(),
            runCatching { Storage.getDeviceId(context) }.getOrNull()
        )
        val cold = ColdStartRosterCache.readSync(context, hostId)
        return WidgetDeckLocalBuilder.build(
            agents = cold?.agents.orEmpty(),
            pinnedIds = cold?.hostSettings?.pinnedAgentIds.orEmpty(),
            isPaired = true
        )
    }
}
