package dev.rokbot.app.data.repo

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.compose.runtime.Immutable
import dev.rokbot.app.RokBotApp
import dev.rokbot.app.RokBotStatusWidgetProvider
import dev.rokbot.app.widget.RokBotSmartWidgetUpdater
import dev.rokbot.app.widget.WidgetDeckContextDetector
import dev.rokbot.app.widget.WidgetDeckLocalBuilder
import dev.rokbot.app.widget.WidgetDeckRefreshScheduler
import dev.rokbot.app.widget.WidgetDeckSnapshot
import dev.rokbot.app.widget.WidgetDeckStore
import dev.rokbot.app.data.local.*
import dev.rokbot.app.data.model.*
import dev.rokbot.app.data.remote.*
import dev.rokbot.app.ui.theme.PluginThemeTokenBridge
import dev.rokbot.design.tokens.BotAvatarStyle
import dev.rokbot.nativeapp.AppContextHolder
import dev.rokbot.nativeapp.AppUpdater
import dev.rokbot.nativeapp.ConnectionHistory
import dev.rokbot.nativeapp.HostApiClient
import dev.rokbot.nativeapp.HostProfile
import dev.rokbot.nativeapp.Localize
import dev.rokbot.nativeapp.NotificationService
import dev.rokbot.nativeapp.PushManager
import dev.rokbot.nativeapp.RokBotAvatarManager
import dev.rokbot.nativeapp.Storage
import dev.rokbot.nativeapp.TailcatManager
import dev.rokbot.nativeapp.UiChrome
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import java.io.InputStream
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.SSLException
import kotlin.math.min

internal fun ChatRepository.collapsedMirrorKey(hostId: String): String = "section_collapsed_mirror_$hostId"


internal fun ChatRepository.loadCollapsedMirror(hostId: String): Map<String, Boolean> {
    val raw = runCatching { Storage.getStringPref(context, collapsedMirrorKey(hostId), "") }.getOrDefault("")
    if (raw.isBlank()) return emptyMap()
    return runCatching { json.decodeFromString<Map<String, Boolean>>(raw) }.getOrDefault(emptyMap())
}


internal fun ChatRepository.saveCollapsedMirror(hostId: String, map: Map<String, Boolean>) {
    runCatching { Storage.setStringPref(context, collapsedMirrorKey(hostId), json.encodeToString(map)) }
}


internal fun ChatRepository.isSectionCollapsedImpl(key: HomeGroupKey, count: Int): Boolean {
    return _homeState.value.sectionCollapsed[key.name.lowercase()] == true
}


internal fun ChatRepository.toggleSectionCollapsedImpl(key: HomeGroupKey, currentCollapsed: Boolean) {
    toggleCustomSectionCollapsed(key.name.lowercase(), currentCollapsed)
}


internal fun ChatRepository.isCustomSectionCollapsedImpl(sectionKey: String, defaultCollapsed: Boolean): Boolean {
    return _homeState.value.sectionCollapsed[sectionKey] ?: defaultCollapsed
}


internal fun ChatRepository.toggleCustomSectionCollapsedImpl(sectionKey: String, currentCollapsed: Boolean) {
    val normalizedKey = sectionKey
    val hostId = currentHostId
    var next = !currentCollapsed
    var nextMap: Map<String, Boolean> = emptyMap()
    _homeState.update { st ->
        val current = st.sectionCollapsed[normalizedKey] ?: currentCollapsed
        next = !current
        nextMap = st.sectionCollapsed + (normalizedKey to next)
        st.copy(sectionCollapsed = nextMap)
    }
    saveCollapsedMirror(hostId, nextMap)
    scope.launch {
        db.sectionCollapseDao().upsertSection(
            SectionCollapseEntity(
                collapseKey = HostKeyHelper.scopedKey(hostId, normalizedKey),
                hostId = hostId,
                sectionKey = normalizedKey,
                collapsed = next
            )
        )
    }
}


internal suspend fun ChatRepository.saveSidebarSectionsImpl(sections: List<SidebarSection>): HostSettings {
    val normalized = sections.mapNotNull { sec ->
        val cleanTitle = SidebarSection.normalizeTitle(sec.title.ifBlank { sec.name })
        if (cleanTitle.isEmpty()) return@mapNotNull null
        sec.copy(name = cleanTitle, title = cleanTitle, agentIds = sec.agentIds.distinct())
    }
    val before = _homeState.value.hostSettings
    _homeState.update { it.copy(hostSettings = it.hostSettings.copy(sidebarSections = normalized)) }
    val patch = buildJsonObject {
        putJsonArray("sidebarSections") {
            normalized.forEach { sec ->
                addJsonObject {
                    put("id", sec.id)
                    put("name", sec.displayTitle)
                    put("title", sec.displayTitle)
                    putJsonArray("agentIds") { sec.agentIds.forEach { add(it) } }
                    put("collapsed", sec.collapsed)
                }
            }
        }
    }
    return try {
        val updated = api.setHostSettings(patch)
        val reconciled = when {
            normalized.isEmpty() -> updated.copy(sidebarSections = emptyList())
            updated.sidebarSections.isEmpty() -> updated.copy(sidebarSections = normalized)
            else -> updated
        }
        _homeState.update { it.copy(hostSettings = reconciled) }
        scheduleHomeSnapshotSave()
        reconciled
    } catch (e: Throwable) {
        _homeState.update { it.copy(hostSettings = before) }
        throw e
    }
}


internal suspend fun ChatRepository.createSidebarSectionImpl(name: String, agentIds: List<String>): SidebarSection {
    val cleanTitle = SidebarSection.normalizeTitle(name)
    val id = "sec-${UUID.randomUUID().toString().take(8)}"
    val newSec = SidebarSection(
        id = id,
        name = cleanTitle,
        title = cleanTitle,
        agentIds = agentIds.distinct(),
        collapsed = false
    )
    val current = _homeState.value.hostSettings.sidebarSections
    // Remove newly-assigned agents from previous sections so each Bot belongs to one custom group
    val cleaned = current.map { sec ->
        sec.copy(agentIds = sec.agentIds.filterNot { it in agentIds })
    }
    saveSidebarSections(cleaned + newSec)
    return newSec
}


internal suspend fun ChatRepository.renameSidebarSectionImpl(sectionId: String, newName: String) {
    val cleanTitle = SidebarSection.normalizeTitle(newName)
    if (cleanTitle.isEmpty()) return
    val updated = _homeState.value.hostSettings.sidebarSections.map { sec ->
        if (sec.id == sectionId) sec.copy(name = cleanTitle, title = cleanTitle) else sec
    }
    saveSidebarSections(updated)
}


internal suspend fun ChatRepository.updateSidebarSectionAgentsImpl(sectionId: String, agentIds: List<String>) {
    val distinct = agentIds.distinct()
    val updated = _homeState.value.hostSettings.sidebarSections.map { sec ->
        if (sec.id == sectionId) {
            sec.copy(agentIds = distinct)
        } else {
            sec.copy(agentIds = sec.agentIds.filterNot { it in distinct })
        }
    }
    saveSidebarSections(updated)
}


internal suspend fun ChatRepository.deleteSidebarSectionImpl(sectionId: String) {
    val updated = _homeState.value.hostSettings.sidebarSections.filterNot { it.id == sectionId }
    saveSidebarSections(updated)
    val hostId = currentHostId
    val pruneKeys = setOf("bot_sec_$sectionId", "sec_$sectionId", "sec:$sectionId", sectionId)
    var nextMap: Map<String, Boolean> = emptyMap()
    _homeState.update { st ->
        nextMap = st.sectionCollapsed.filterKeys { it !in pruneKeys }
        st.copy(sectionCollapsed = nextMap)
    }
    saveCollapsedMirror(hostId, nextMap)
    for (k in pruneKeys) {
        db.sectionCollapseDao().deleteSectionByKey(hostId, k)
        db.sectionCollapseDao().deleteSection(HostKeyHelper.scopedKey(hostId, k))
    }
}


internal suspend fun ChatRepository.moveAgentToSectionImpl(agentId: String, targetSectionId: String?) {
    val updated = _homeState.value.hostSettings.sidebarSections.map { sec ->
        val without = sec.agentIds.filterNot { it == agentId }
        if (sec.id == targetSectionId) {
            sec.copy(agentIds = without + agentId)
        } else {
            sec.copy(agentIds = without)
        }
    }
    saveSidebarSections(updated)
}


internal fun ChatRepository.updateAgentAvatarLocalImpl(agentId: String, updated: AgentSummary?) {
    _homeState.update { st ->
        st.copy(
            agents = st.agents.map { a ->
                if (a.id != agentId) a
                else if (updated != null) {
                    a.copy(
                        avatarUrl = updated.avatarUrl,
                        avatarDataUrl = updated.avatarDataUrl,
                        avatarVersion = updated.avatarVersion ?: System.currentTimeMillis().toString()
                    )
                } else {
                    a.copy(avatarUrl = null, avatarDataUrl = null, avatarVersion = null)
                }
            }
        )
    }
    scheduleHomeSnapshotSave()
}


internal suspend fun ChatRepository.togglePinAgentImpl(agentId: String) {
    val current = _homeState.value.hostSettings.pinnedAgentIds
    val updated = if (agentId in current) current - agentId else current + agentId
    val patch = buildJsonObject {
        putJsonArray("pinnedAgentIds") { updated.forEach { add(it) } }
    }
    val newSettings = api.setHostSettings(patch)
    _homeState.update { it.copy(hostSettings = newSettings) }
    scheduleHomeSnapshotSave()
}


internal suspend fun ChatRepository.setAgentUnreadImpl(agentId: String, unread: Boolean) {
    if (unread) {
        explicitlyUnreadAgents.add(agentId)
        localReadWatermarks.remove(agentId)
        api.setAgentUnread(agentId, true)
    } else {
        explicitlyUnreadAgents.remove(agentId)
        val agentLastAt = _homeState.value.agents.find { it.id == agentId }?.lastMessageAt ?: 0L
        val watermark = maxOf(System.currentTimeMillis(), agentLastAt)
        localReadWatermarks[agentId] = maxOf(watermark, localReadWatermarks[agentId] ?: 0L)
        api.markAgentRead(agentId)
        runCatching { api.markAgentViewed(agentId) }
    }
    val clearWatermark = if (unread) 0L else (localReadWatermarks[agentId] ?: System.currentTimeMillis())
    _homeState.update { st ->
        st.copy(
            agents = st.agents.map {
                if (it.id == agentId) {
                    it.copy(
                        hasUnread = unread,
                        unreadCount = if (unread) maxOf(1, it.unreadCount) else 0,
                        lastViewedAt = if (unread) it.lastViewedAt else maxOf(it.lastViewedAt, clearWatermark)
                    )
                } else it
            }
        )
    }
    ChatReadStateStore.update(context, currentHostId, agentId) { pos ->
        pos.copy(unreadCount = if (unread) maxOf(1, pos.unreadCount) else 0)
    }
    scheduleHomeSnapshotSave()
}


internal suspend fun ChatRepository.setAgentNotifyImpl(agentId: String, enabled: Boolean) {
    api.setAgentNotifyOnUpdates(agentId, enabled)
    _homeState.update { st ->
        st.copy(agents = st.agents.map { if (it.id == agentId) it.copy(notifyOnUpdatesEnabled = enabled) else it })
    }
}


internal suspend fun ChatRepository.setAgentHidden(agentId: String, hidden: Boolean) {
    val prevHidden = _homeState.value.agents.find { it.id == agentId }?.isHiddenFromSidebar
    _homeState.update { st ->
        st.copy(agents = st.agents.map { if (it.id == agentId) it.copy(isHiddenFromSidebar = hidden) else it })
    }
    try {
        api.setAgentHiddenFromSidebar(agentId, hidden)
        scheduleHomeSnapshotSave()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Throwable) {
        if (prevHidden != null) {
            _homeState.update { st ->
                st.copy(agents = st.agents.map { if (it.id == agentId) it.copy(isHiddenFromSidebar = prevHidden) else it })
            }
        }
        throw e
    }
}


internal suspend fun ChatRepository.hideAgentImpl(agentId: String) {
    setAgentHidden(agentId, true)
}


internal suspend fun ChatRepository.unhideAgentImpl(agentId: String) {
    setAgentHidden(agentId, false)
}


internal suspend fun ChatRepository.checkAgentStillExistsOnHost(agentId: String): Boolean? {
    val first = runCatching { api.listAgents() }.getOrNull()
    if (first != null) {
        if (first.none { it.id == agentId }) return false
        delay(1500L)
        val second = runCatching { api.listAgents() }.getOrNull()
        return if (second != null) second.any { it.id == agentId } else true
    }
    delay(1500L)
    val retry = runCatching { api.listAgents() }.getOrNull()
    return retry?.any { it.id == agentId }
}


internal suspend fun ChatRepository.deleteAgentImpl(agentId: String) {
    val previousAgents = _homeState.value.agents
    _homeState.update { st -> st.copy(agents = st.agents.filterNot { it.id == agentId }) }
    try {
        val res = api.deleteAgents(listOf(agentId))
        if (agentId in res.refusedAgentIds || agentId in res.failedAgentIds) {
            _homeState.update { it.copy(agents = previousAgents) }
            throw IllegalStateException("Host refused or failed to delete bot")
        }
        purgeAgentLocalState(agentId)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Throwable) {
        val mayHaveSucceeded = e is java.net.SocketTimeoutException ||
            e is java.io.IOException ||
            (e is HostHttpException && e.statusCode in setOf(502, 504))
        if (mayHaveSucceeded && checkAgentStillExistsOnHost(agentId) == false) {
            purgeAgentLocalState(agentId)
            return
        }
        _homeState.update { it.copy(agents = previousAgents) }
        throw e
    }
}


internal suspend fun ChatRepository.createBotImpl(name: String, title: String?, description: String?, avatarShape: String?, avatarColor: String?, avatarStyle: String?, instructions: String?, templateId: String?): AgentSummary {
    val res = if (!templateId.isNullOrBlank()) {
        try {
            api.createAgentFromTemplate(
                templateId = templateId,
                name = name,
                title = title,
                description = description,
                instructions = instructions,
                avatarShape = avatarShape,
                avatarColor = avatarColor,
                avatarStyle = avatarStyle
            )
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 501) {
                api.createAgent(name, title, description, avatarShape, avatarColor, avatarStyle, instructions)
            } else {
                throw e
            }
        }
    } else {
        api.createAgent(name, title, description, avatarShape, avatarColor, avatarStyle, instructions)
    }
    val created = res.agent.let { a ->
        a.copy(
            avatarShape = if (a.avatarShape.isBlank() || a.avatarShape == "circle") avatarShape ?: a.avatarShape else a.avatarShape,
            avatarColor = a.avatarColor.ifBlank { avatarColor.orEmpty() },
            avatarStyle = a.avatarStyle ?: avatarStyle
        )
    }
    _homeState.update { st ->
        val without = st.agents.filterNot { it.id == created.id }
        st.copy(agents = listOf(created) + without)
    }
    scheduleHomeSnapshotSave()
    return created
}


internal suspend fun ChatRepository.markAllAgentsReadImpl() {
    val now = System.currentTimeMillis()
    explicitlyUnreadAgents.clear()
    val watermarksById = HashMap<String, Long>()
    _homeState.value.agents.forEach { ag ->
        val wm = maxOf(localReadWatermarks[ag.id] ?: 0L, ag.lastMessageAt ?: 0L, ag.sortTimestamp, now)
        localReadWatermarks[ag.id] = wm
        watermarksById[ag.id] = wm
        ChatReadStateStore.update(context, currentHostId, ag.id) { pos ->
            if (pos.unreadCount != 0) pos.copy(unreadCount = 0) else pos
        }
    }
    _homeState.update { st ->
        st.copy(
            agents = st.agents.map { ag ->
                val wm = watermarksById[ag.id] ?: now
                if (ag.hasUnread || ag.unreadCount > 0 || ag.lastViewedAt < wm) {
                    ag.copy(hasUnread = false, unreadCount = 0, lastViewedAt = maxOf(ag.lastViewedAt, wm))
                } else ag
            }
        )
    }
    scheduleHomeSnapshotSave()
    runCatching { api.markAllAgentsRead() }
}


internal suspend fun ChatRepository.createGroupImpl(name: String?, memberAgentIds: List<String>): AgentSummary {
    val res = api.createGroup(name, memberAgentIds)
    val created = if (res.agent.memberIds.isEmpty()) res.agent.copy(memberIds = memberAgentIds, isGroup = true) else res.agent
    _homeState.update { st ->
        val without = st.agents.filterNot { it.id == created.id }
        st.copy(agents = listOf(created) + without)
    }
    scheduleHomeSnapshotSave()
    return created
}

