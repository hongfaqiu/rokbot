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

internal suspend fun ChatRepository.loadDraftImpl(agentId: String): DraftEntity? {
    val key = HostKeyHelper.scopedKey(currentHostId, agentId)
    val local = db.draftDao().getDraft(key)
    val hasLocalContent = local != null && (
        local.text.isNotBlank() ||
            !local.quoteEntryId.isNullOrBlank() ||
            (local.attachmentsJson.isNotBlank() && local.attachmentsJson != "[]")
        )
    if (hasLocalContent) return local

    val remote = runCatching { api.getAgentDraft(agentId) }.getOrNull()
    val remoteText = remote?.resolvedText().orEmpty()
    val remoteReplyTo = remote?.resolvedReplyTo()?.takeIf { it.isNotBlank() }
    if (remoteText.isNotBlank() || remoteReplyTo != null) {
        val hydrated = DraftEntity(
            draftKey = key,
            hostId = currentHostId,
            agentId = agentId,
            text = remoteText,
            quoteEntryId = remoteReplyTo,
            quoteExcerpt = null,
            attachmentsJson = "[]",
            updatedAt = remote?.resolvedUpdatedAtMs() ?: System.currentTimeMillis()
        )
        runCatching { db.draftDao().upsertDraft(hydrated) }
        return hydrated
    }
    return local
}


internal suspend fun ChatRepository.saveDraftImpl(agentId: String, text: String, quoteEntryId: String?, quoteExcerpt: String?, attachments: List<DraftAttachment>) {
    val key = HostKeyHelper.scopedKey(currentHostId, agentId)
    if (text.isBlank() && quoteEntryId == null && attachments.isEmpty()) {
        db.draftDao().deleteDraft(key)
        scheduleRemoteDraftSync(key, agentId, text = "", replyTo = null)
        return
    }
    db.draftDao().upsertDraft(
        DraftEntity(
            draftKey = key,
            hostId = currentHostId,
            agentId = agentId,
            text = text,
            quoteEntryId = quoteEntryId,
            quoteExcerpt = quoteExcerpt,
            attachmentsJson = json.encodeToString(attachments),
            updatedAt = System.currentTimeMillis()
        )
    )
    scheduleRemoteDraftSync(key, agentId, text = text, replyTo = quoteEntryId)
}

/**
 * Non-cancellable draft save launched on [ChatRepository]'s application scope so calling it from
 * Compose `DisposableEffect.onDispose` or `Lifecycle.Event.ON_STOP` never drops typed text.
 */


internal fun ChatRepository.saveDraftAsyncImpl(agentId: String, text: String, quoteEntryId: String?, quoteExcerpt: String?, attachments: List<DraftAttachment>) {
    scope.launch {
        withContext(NonCancellable) {
            runCatching { saveDraft(agentId, text, quoteEntryId, quoteExcerpt, attachments) }
        }
    }
}


internal suspend fun ChatRepository.clearDraftImpl(agentId: String) {
    val key = HostKeyHelper.scopedKey(currentHostId, agentId)
    db.draftDao().deleteDraft(key)
    pendingDraftSyncJobs.remove(key)?.cancel()
    scope.launch {
        withContext(NonCancellable) {
            runCatching { api.clearAgentDraft(agentId) }
        }
    }
}


internal fun ChatRepository.scheduleRemoteDraftSync(
        key: String,
        agentId: String,
        text: String,
        replyTo: String?
    ) {
    pendingDraftSyncJobs.remove(key)?.cancel()
    val job = scope.launch {
        delay(800L)
        runCatching {
            if (text.isBlank() && replyTo.isNullOrBlank()) {
                api.clearAgentDraft(agentId)
            } else {
                api.saveAgentDraft(agentId, text, replyTo)
            }
        }
    }
    pendingDraftSyncJobs[key] = job
}


internal fun ChatRepository.classifyOutboxLaneImpl(item: OutboxItemEntity): OutboxLane =
    classifyOutboxItemLane(item)


internal suspend fun ChatRepository.sendMessageImpl(agentId: String, promptText: String, attachments: List<DraftAttachment>, replyTo: String?, onOptimisticInserted: (() -> Unit)?) {
    val nonce = UUID.randomUUID().toString()
    val outboxId = UUID.randomUUID().toString()
    val now = System.currentTimeMillis()
    dev.rokbot.app.live.TaskDescriptionFormatter.summarizeUserPromptForTask(promptText, 44)?.let { hint ->
        lastUserTaskHints[agentId] = hint
    }
    runCatching { dev.rokbot.app.live.LiveActivityManager.onUserTaskHint(agentId, promptText) }
    val committedPaths = attachments.mapNotNull { it.committedPath }.toMutableList()
    val names = attachments.map { it.name }.toMutableList()
    val pendingItems = attachments.filter { it.committedPath == null }.map {
        PendingUploadItem(it.uploadId, it.localUri, it.name, it.size, null, it.mimeType, it.durationMs, it.width, it.height)
    }
    val optimisticAttachments = attachments.map { att ->
        AttachmentRef(
            path = att.committedPath ?: att.localUri,
            url = att.localUri.takeIf { it.isNotBlank() },
            fileName = att.name,
            mimeType = att.mimeType,
            sizeBytes = att.size,
            durationMs = att.durationMs,
            width = att.width,
            height = att.height
        )
    }.takeIf { it.isNotEmpty() }
    val initialLocalStatus = computeOptimisticLocalStatus(_homeState.value.isOffline, eventStream.connectionState.value)

    val optimistic = TranscriptEntry(
        kind = "message",
        id = "local-$outboxId",
        seq = (pendingTranscriptMap.values.maxOfOrNull { it.seq } ?: 0L) + 1L,
        timestampMs = now,
        clientNonce = nonce,
        role = "user",
        content = promptText,
        replyTo = replyTo,
        attachments = optimisticAttachments,
        localStatus = initialLocalStatus
    )
    upsertLocalEntry(optimistic)
    onOptimisticInserted?.invoke()
    explicitlyUnreadAgents.remove(agentId)
    localReadWatermarks[agentId] = maxOf(now, localReadWatermarks[agentId] ?: 0L)
    savePersistedChatPosition(agentId = agentId, lastReadEntryId = optimistic.id, unreadCount = 0)
    _homeState.update { st ->
        val target = st.agents.find { it.id == agentId }
        if (target != null && (target.hasUnread || target.unreadCount > 0 || target.lastViewedAt < now)) {
            st.copy(
                agents = st.agents.map { ag ->
                    if (ag.id == agentId) {
                        ag.copy(hasUnread = false, unreadCount = 0, lastViewedAt = maxOf(ag.lastViewedAt, now))
                    } else ag
                }
            )
        } else {
            st
        }
    }
    // Sending a new user turn invalidates previous-turn AI chips & dismissal immediately.
    inMemoryDismissedKeys.remove(agentId)
    suggestionsSeq.incrementAndGet()
    if (activeAgentId == agentId) {
        _chatState.update { cur ->
            if (cur.agentId == agentId) {
                cur.copy(
                    unreadAnchorEntryId = null,
                    initialLastViewedAt = 0L,
                    suggestions = null,
                    isSuggestionsLoading = false,
                    suggestionsDismissed = false
                )
            } else cur
        }
    }

    var item = OutboxItemEntity(
        id = outboxId,
        hostId = currentHostId,
        agentId = agentId,
        clientNonce = nonce,
        prompt = promptText,
        attachmentPathsJson = json.encodeToString(committedPaths),
        attachmentNamesJson = json.encodeToString(names),
        pendingUploadsJson = json.encodeToString(pendingItems),
        attempts = 0,
        nextAttemptAt = now,
        lastError = null,
        permanentFailure = false,
        createdAt = now
    )
    db.outboxDao().upsertItem(item)

    if (pendingItems.isNotEmpty()) {
        // Route attachment uploads onto the dedicated UPLOAD lane so large uploads never block fast text replies.
        try {
            val uploadedPaths = mutableListOf<String>()
            val remainingPending = pendingItems.toMutableList()
            val iter = remainingPending.iterator()
            while (iter.hasNext()) {
                val p = iter.next()
                val uri = Uri.parse(p.localUri)
                val (committed, displayName, _) = uploadUriAttachment(agentId, uri) {}
                uploadedPaths.add(committed)
                if (displayName.isNotBlank() && displayName !in names) {
                    names.add(displayName)
                }
                iter.remove()
                item = item.copy(
                    attachmentPathsJson = json.encodeToString(committedPaths + uploadedPaths),
                    attachmentNamesJson = json.encodeToString(names),
                    pendingUploadsJson = json.encodeToString(remainingPending)
                )
                db.outboxDao().upsertItem(item)
            }
            committedPaths.addAll(uploadedPaths)
            api.sendPrompt(
                agentId = agentId,
                clientNonce = nonce,
                prompt = promptText,
                attachmentPaths = committedPaths,
                attachmentNames = names,
                replyTo = replyTo
            )
            db.outboxDao().deleteItem(outboxId)
            clearDraft(agentId)
            onPromptAcceptedWhileMaybeDisconnected(agentId, outboxId, optimistic)
        } catch (e: Throwable) {
            val isPerm = (e as? HostHttpException)?.isPermanentClientError == true
            val failedItem = item.copy(
                attempts = 1,
                nextAttemptAt = now + 2000L,
                lastError = e.message ?: "Upload/send failed",
                permanentFailure = isPerm
            )
            db.outboxDao().upsertItem(failedItem)
            upsertLocalEntry(
                optimistic.copy(
                    localStatus = "failed",
                    localError = failedItem.lastError
                )
            )
            if (!isPerm) {
                scheduleUploadLaneSweep(2000L)
            }
        }
    } else {
        // Fast TEXT lane directly
        try {
            api.sendPrompt(
                agentId = agentId,
                clientNonce = nonce,
                prompt = promptText,
                attachmentPaths = committedPaths,
                attachmentNames = names,
                replyTo = replyTo
            )
            db.outboxDao().deleteItem(outboxId)
            clearDraft(agentId)
            onPromptAcceptedWhileMaybeDisconnected(agentId, outboxId, optimistic)
        } catch (e: Throwable) {
            val isPerm = (e as? HostHttpException)?.isPermanentClientError == true
            val failedItem = item.copy(
                attempts = 1,
                nextAttemptAt = now + 2000L,
                lastError = e.message ?: "Send failed",
                permanentFailure = isPerm
            )
            db.outboxDao().upsertItem(failedItem)
            upsertLocalEntry(
                optimistic.copy(
                    localStatus = "failed",
                    localError = failedItem.lastError
                )
            )
            if (!isPerm) {
                scheduleTextLaneSweep(2000L)
            }
        }
    }
}


internal suspend fun ChatRepository.retryFailedMessageImpl(entryId: String) {
    val outboxId = entryId.removePrefix("local-")
    val items = db.outboxDao().getOutbox(currentHostId)
    val item = items.find { it.id == outboxId } ?: return
    db.outboxDao().upsertItem(item.copy(permanentFailure = false, nextAttemptAt = System.currentTimeMillis()))
    upsertLocalEntry(
        TranscriptEntry(
            kind = "message",
            id = entryId,
            seq = (pendingTranscriptMap[entryId]?.seq ?: 0L),
            timestampMs = item.createdAt,
            clientNonce = item.clientNonce,
            role = "user",
            content = item.prompt,
            attachments = buildOutboxAttachments(item).takeIf { it.isNotEmpty() },
            localStatus = "sending",
            localError = null
        )
    )
    processOutboxItem(item)
}


internal suspend fun ChatRepository.discardFailedMessageImpl(entryId: String) {
    val outboxId = entryId.removePrefix("local-")
    db.outboxDao().deleteItem(outboxId)
    removeEntriesLocally(listOf(entryId))
}

/** Cancels a pending/sending/failed outbox entry, removes its local bubble, and returns the cancelled item. */


internal suspend fun ChatRepository.cancelOutboxItemImpl(entryId: String): OutboxItemEntity? {
    val outboxId = entryId.removePrefix("local-")
    val existing = db.outboxDao().getOutbox(currentHostId).find { it.id == outboxId }
    db.outboxDao().deleteItem(outboxId)
    removeEntriesLocally(listOf(entryId))
    return existing
}


internal fun ChatRepository.onPromptAcceptedWhileMaybeDisconnected(
        agentId: String,
        outboxId: String,
        optimistic: TranscriptEntry
    ) {
    _homeState.update { if (it.isOffline) it.copy(isOffline = false) else it }
    val localKey = "local-$outboxId"
    val cur = synchronized(pendingEntriesLock) { pendingTranscriptMap[localKey] }
    if (cur != null && cur.localStatus == "queued") {
        upsertLocalEntry(cur.copy(localStatus = "sending", localError = null))
    } else if (optimistic.localStatus == "queued") {
        upsertLocalEntry(optimistic.copy(localStatus = "sending", localError = null))
    }
    if (eventStream.connectionState.value != StreamConnectionState.CONNECTED) {
        if (eventStream.isConnectAttemptStale(2_500L)) {
            eventStream.triggerReconnect(forceRefresh = false)
            lastEventStreamWakeAtMs = System.currentTimeMillis()
        }
        scope.launch(Dispatchers.IO) {
            delay(350L)
            val stillLocal = synchronized(pendingEntriesLock) { pendingTranscriptMap.containsKey(localKey) }
            if (activeAgentId == agentId && stillLocal) {
                runCatching { refreshActiveChat(agentId, force = true) }
            }
        }
    }
}


internal fun ChatRepository.scheduleOutboxRetrySweep(delayMs: Long = 500L, ignoreBackoff: Boolean = false) {
    scheduleTextLaneSweep(delayMs, ignoreBackoff)
    scheduleUploadLaneSweep(delayMs, ignoreBackoff)
}


internal fun ChatRepository.scheduleTextLaneSweep(delayMs: Long = 500L, ignoreBackoff: Boolean = false) {
    textLaneRetryJob?.cancel()
    textLaneRetryJob = scope.launch {
        delay(delayMs)
        _outboxLanesState.update { it.copy(textLaneBusy = true) }
        try {
            val all = db.outboxDao().getOutbox(currentHostId)
                .filter { classifyOutboxItemLane(it) == OutboxLane.TEXT }
            val byAgent = all.groupBy { it.agentId }
            for ((_, queue) in byAgent) {
                val head = queue.firstOrNull() ?: continue
                if (head.permanentFailure || head.attempts >= 5) continue
                if (!ignoreBackoff && head.nextAttemptAt > System.currentTimeMillis()) continue
                processOutboxItem(head)
            }
        } finally {
            _outboxLanesState.update { it.copy(textLaneBusy = false) }
        }
    }
}


internal fun ChatRepository.scheduleUploadLaneSweep(delayMs: Long = 500L, ignoreBackoff: Boolean = false) {
    uploadLaneRetryJob?.cancel()
    uploadLaneRetryJob = scope.launch {
        delay(delayMs)
        _outboxLanesState.update { it.copy(uploadLaneBusy = true) }
        try {
            val all = db.outboxDao().getOutbox(currentHostId)
                .filter { classifyOutboxItemLane(it) == OutboxLane.UPLOAD }
            val byAgent = all.groupBy { it.agentId }
            for ((_, queue) in byAgent) {
                val head = queue.firstOrNull() ?: continue
                if (head.permanentFailure || head.attempts >= 5) continue
                if (!ignoreBackoff && head.nextAttemptAt > System.currentTimeMillis()) continue
                processOutboxItem(head)
            }
        } finally {
            _outboxLanesState.update { it.copy(uploadLaneBusy = false) }
        }
    }
}


internal suspend fun ChatRepository.processOutboxItem(item: OutboxItemEntity) {
    var current = item
    val lane = classifyOutboxLane(current)
    try {
        val accepted = api.promptAcceptanceStatus(current.agentId, current.clientNonce)
        if (accepted != null && accepted.accepted) {
            db.outboxDao().deleteItem(current.id)
            clearDraft(current.agentId)
            return
        }
        val paths = runCatching { json.decodeFromString<List<String>>(current.attachmentPathsJson) }
            .getOrDefault(emptyList()).toMutableList()
        val names = runCatching { json.decodeFromString<List<String>>(current.attachmentNamesJson) }
            .getOrDefault(emptyList()).toMutableList()
        val pending = runCatching { json.decodeFromString<List<PendingUploadItem>>(current.pendingUploadsJson) }
            .getOrDefault(emptyList())
        if (pending.isNotEmpty()) {
            val remaining = pending.toMutableList()
            val iter = remaining.iterator()
            while (iter.hasNext()) {
                val p = iter.next()
                if (!p.committedPath.isNullOrBlank()) {
                    if (p.committedPath !in paths) paths.add(p.committedPath)
                    iter.remove()
                    continue
                }
                if (p.localUri.isBlank()) {
                    iter.remove()
                    continue
                }
                val (committed, displayName, _) = uploadUriAttachment(current.agentId, Uri.parse(p.localUri)) {}
                paths.add(committed)
                if (displayName.isNotBlank() && displayName !in names) {
                    names.add(displayName)
                }
                iter.remove()
                current = current.copy(
                    attachmentPathsJson = json.encodeToString(paths),
                    attachmentNamesJson = json.encodeToString(names),
                    pendingUploadsJson = json.encodeToString(remaining)
                )
                db.outboxDao().upsertItem(current)
            }
        }
        api.sendPrompt(current.agentId, current.clientNonce, current.prompt, paths, names)
        db.outboxDao().deleteItem(current.id)
        clearDraft(current.agentId)
    } catch (e: Throwable) {
        val isPerm = (e as? HostHttpException)?.isPermanentClientError == true
        val attempts = current.attempts + 1
        val backoff = min(60_000L, 2000L * (1L shl min(attempts - 1, 5)))
        val updated = current.copy(
            attempts = attempts,
            nextAttemptAt = System.currentTimeMillis() + backoff,
            lastError = e.message ?: "Send failed",
            permanentFailure = isPerm
        )
        db.outboxDao().upsertItem(updated)
        if (activeAgentId == current.agentId) {
            upsertLocalEntry(
                TranscriptEntry(
                    kind = "message",
                    id = "local-${current.id}",
                    seq = pendingTranscriptMap["local-${current.id}"]?.seq ?: 0L,
                    timestampMs = current.createdAt,
                    clientNonce = current.clientNonce,
                    role = "user",
                    content = current.prompt,
                    attachments = buildOutboxAttachments(updated).takeIf { it.isNotEmpty() },
                    localStatus = "failed",
                    localError = updated.lastError
                )
            )
        }
        if (!isPerm && attempts < 5) {
            if (lane == OutboxLane.UPLOAD) scheduleUploadLaneSweep(backoff)
            else scheduleTextLaneSweep(backoff)
        }
    }
}


internal suspend fun ChatRepository.deleteMessagesImpl(agentId: String, ids: List<String>): Result<DeleteMessagesResponse> {
    val snapshotBefore: List<TranscriptEntry>
    synchronized(pendingEntriesLock) {
        snapshotBefore = pendingTranscriptMap.values.toList()
    }
    removeEntriesLocally(ids)
    return try {
        val res = api.deleteMessages(agentId, ids)
        Result.success(res)
    } catch (e: Throwable) {
        // Rollback on failure
        synchronized(pendingEntriesLock) {
            pendingTranscriptMap.clear()
            snapshotBefore.forEach { pendingTranscriptMap[it.id] = it }
        }
        _chatState.update {
            it.copy(
                entries = snapshotBefore,
                normalizedItems = TranscriptNormalizer.normalizeTranscript(snapshotBefore)
            )
        }
        Result.failure(e)
    }
}

