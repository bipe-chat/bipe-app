// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

package chat.bipe.app.timeline

import android.content.Context
import android.os.Build
import chat.bipe.app.account.AccountSession
import chat.bipe.app.common.InviterGreetings
import chat.bipe.app.rating.ChatRatingMoment
import chat.bipe.app.common.applyDiff
import chat.bipe.app.common.serverRoomState
import chat.bipe.shared.BipeGroupPublication
import chat.bipe.shared.generated.BipeGroupPowerLevels
import chat.bipe.app.common.displayName
import chat.bipe.app.common.toVectorDiff
import chat.bipe.app.composer.ComposerMarkdown
import chat.bipe.app.composer.ComposerMention
import chat.bipe.app.composer.MentionDirectory
import chat.bipe.app.composer.MentionSuggestion
import chat.bipe.app.composer.keepDraft
import chat.bipe.app.composer.newMessageDraft
import chat.bipe.app.media.voice.VoiceMediaExpiry
import chat.bipe.app.media.voice.VoiceMediaStore
import chat.bipe.app.media.voice.VoiceRecordingModel
import chat.bipe.shared.api.BipeKeptMedia
import chat.bipe.app.common.AppConfig
import chat.bipe.shared.api.BipeApiClient
import chat.bipe.shared.api.BipeFeedPost
import chat.bipe.shared.api.BipeFeedPostMark
import chat.bipe.shared.api.deleteFeedPost
import chat.bipe.shared.api.feedRoom
import chat.bipe.shared.api.publishFeedPost
import chat.bipe.app.location.LiveLocationMessage
import chat.bipe.app.location.LocationMessage
import chat.bipe.app.media.MediaMessage
import chat.bipe.app.media.VoiceMessage
import chat.bipe.app.polls.PollData
import chat.bipe.shared.R
import chat.bipe.shared.media.BipeForwardMark
import chat.bipe.app.groups.GroupPeople
import chat.bipe.shared.BipeHandleChangeStore
import chat.bipe.shared.BipeMoneyPause
import chat.bipe.shared.BipeTheftStatement
import chat.bipe.shared.ScamWarningKind
import chat.bipe.shared.drafts.BipeAssistantSend
import org.matrix.rustcomponents.sdk.MembershipState
import chat.bipe.stickers.StickerPackRef
import kotlinx.coroutines.CancellationException
import org.matrix.rustcomponents.sdk.ErrorKind
import org.matrix.rustcomponents.sdk.ClientException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.matrix.rustcomponents.sdk.DateDividerMode
import org.matrix.rustcomponents.sdk.EditedContent
import org.matrix.rustcomponents.sdk.EventTimelineItem
import org.matrix.rustcomponents.sdk.MessageType
import org.matrix.rustcomponents.sdk.MsgLikeKind
import org.matrix.rustcomponents.sdk.OtherState
import org.matrix.rustcomponents.sdk.TimelineItemContent
import org.matrix.rustcomponents.sdk.Room
import org.matrix.rustcomponents.sdk.TaskHandle
import org.matrix.rustcomponents.sdk.TextMessageContent
import org.matrix.rustcomponents.sdk.Timeline
import org.matrix.rustcomponents.sdk.TimelineConfiguration
import org.matrix.rustcomponents.sdk.TimelineDiff
import org.matrix.rustcomponents.sdk.TimelineFilter
import org.matrix.rustcomponents.sdk.TimelineFocus
import org.matrix.rustcomponents.sdk.TimelineItem
import org.matrix.rustcomponents.sdk.TimelineListener
import org.matrix.rustcomponents.sdk.TypingNotificationsListener
import org.matrix.rustcomponents.sdk.messageEventContentNew
import uniffi.matrix_sdk_base.EncryptionState
import uniffi.matrix_sdk_ui.TimelineEventFocusThreadMode
import uniffi.matrix_sdk_ui.TimelineReadReceiptTracking
import uniffi.ruma_events.MessageLikeEventType

/** Type TimelineMessage of spec chat-timeline, with the cause of spec message-undecryptable. */
data class TimelineMessage(
    val id: String,
    val kind: Kind,
    val body: String?,
    val senderId: String,
    val senderName: String,
    val isOwn: Boolean,
    val sentAt: Long,
    val sendState: SendState,
    val cause: UndecryptableCause?,
    /** sendState FAILED only: the send queue held the message because of a member's identity (spec identity-change). */
    val sendFailure: SendFailure? = null,
    /** Kind POLL: the data of spec poll-detail. */
    val poll: PollData? = null,
    /** Kind MEDIA: image, video, file or sticker (spec timeline-media). */
    val media: MediaMessage? = null,
    /** Kind VOICE: voice message or audio file (spec voice-message). */
    val voice: VoiceMessage? = null,
    /** Kind LOCATION: m.location (spec location-view). */
    val location: LocationMessage? = null,
    /** Kind LIVE_LOCATION: an MSC3489 live location share (spec location-view, live row). */
    val live: LiveLocationMessage? = null,
    /** m.emote has a display prefix; body stays unchanged for edits and copying. */
    val isEmote: Boolean = false,
    /** Sanitized native text runs; body remains the original text for editing and copying. */
    val richText: chat.bipe.shared.BipeMessageText? = null,
    /** Spec chat-timeline notes (ADR 0210): bipe_app_assistant_sent_label when the sender's assistant sent the message. */
    val assistantLabel: String? = null,
    /** Spec chat-timeline forwardCount (bipe-chat/bipe#933): the count of the forward mark, 0 without one. */
    val forwardCount: Int = 0,
    /** bipe-chat/bipe#1260: the post also went to the public feed (publicationOnly.feedPostKey): the bubble shows Público. */
    val isPublicFeed: Boolean = false,
    /** Spec timeline-rows nameAmbiguous: another member of the room shows the same name (bipe-chat/bipe#825). */
    val senderNameAmbiguous: Boolean = false,
    /** Spec timeline-rows: false only for the one other person of a DM. A room flagged direct can hold messages from people who left. */
    val showsSender: Boolean = true,
    /** Spec chat-timeline senderRole: admin or moderator, groups only (bipe-chat/bipe#733). */
    val senderRole: chat.bipe.app.groups.GroupRole? = null,
) {
    enum class Kind { TEXT, MEDIA, VOICE, UNDECRYPTABLE, POLL, LOCATION, LIVE_LOCATION, UNSUPPORTED }

    enum class SendState { SENT, SENDING, FAILED }

    /** Spec identity-change sendAnyway. */
    sealed interface SendFailure {
        /** QueueWedgeError identityViolations: users that were verified and are not any more. */
        data class Identity(val users: List<String>) : SendFailure

        /** QueueWedgeError insecureDevices: user ID to device IDs. */
        data class Devices(val devices: Map<String, List<String>>) : SendFailure
    }

    /** Bipe's grouping of the SDK UtdCause (spec message-undecryptable). */
    enum class UndecryptableCause { WAITING, BEFORE_JOINED, HISTORY_NOT_ON_THIS_PHONE, NOT_SHARED_WITH_THIS_PHONE, UNAPPROVED_SENDER_DEVICE }
}

/** Type MessageAction of spec message-actions, in the order of the sheet. */
enum class MessageAction { REPLY, REPLY_IN_THREAD, EDIT, REMOVE_CAPTION, COPY, COPY_LINK, PIN, UNPIN, FORWARD, SELECT, SAVE_STICKER, VIEW_STICKER_PACK, KEEP_AUDIO, UNKEEP_AUDIO, RETRY, DELETE, REPORT }

/** Type MessageEdit of spec message-edit. */
data class MessageEdit(val rowId: String, val originalText: String)

/** State of spec message-report. */
data class MessageReport(
    val rowId: String,
    val eventId: String,
    val senderId: String,
    val senderName: String,
    val reason: String = "",
    val alsoBlock: Boolean = false,
    val isSending: Boolean = false,
    val error: Boolean = false,
)

/** One-time notices of the timeline specs. */
enum class TimelineNotice { PIN_FAILED, STICKER_SAVED, STICKER_SAVE_FAILED, COPIED, REACTION_FAILED, EDIT_FAILED, DELETE_FAILED, REPORTED, INVITE_AGAIN_FAILED, KEEP_LIMIT, KEEP_FAILED, FORWARDED, FORWARD_FAILED, SELECTION_FORWARDED, SELECTION_LIMIT, SELECTION_DELETE_FAILED, JUMP_EMPTY, JUMP_FAILED, FEED_POST_FAILED }

/** Spec chat-timeline peerAway (ADR 0141): the other person of a DM left, or the account is gone. */
enum class PeerAway { NONE, LEFT, ACCOUNT_GONE }

/** The interaction state of the message specs: one value, so the screen reads it in one place. */
data class TimelineInteractions(
    // message-actions
    val actionsRowId: String? = null,
    // message-reply
    val replyingTo: MessageReply? = null,
    val replyingToRowId: String? = null,
    val scrollTarget: String? = null,
    val highlightedRowId: String? = null,
    // message-reactions
    val pickerOpenFor: String? = null,
    val reactionSheet: MessageReaction? = null,
    // message-edit
    val editing: MessageEdit? = null,
    val isSavingEdit: Boolean = false,
    // message-delete
    val confirmDeleteRowId: String? = null,
    // message-report
    val report: MessageReport? = null,
    // message-actions viewStickerPack: opens sticker-pack.
    val openingStickerPack: StickerPackRef? = null,
    // read-receipts
    val readersSheet: List<ReceiptReader>? = null,
    // typing-indicator
    val typingNames: List<String> = emptyList(),
    val notice: TimelineNotice? = null,
    /** The placeholder of [notice]: the chat names of FORWARD_FAILED. */
    val noticeArg: String? = null,
    // message-forward: the messages the picker is open for.
    val forwardingRowIds: List<String>? = null,
    /** Spec message-forward selection (bipe-chat/bipe#860): the picked rows in tap order. null while the mode is off. */
    val selection: List<String>? = null,
    /** Spec message-forward deleteSelection: the dialog is open. */
    val confirmsDeleteSelection: Boolean = false,
)

/** State of spec composer that the timeline does not hold already (text is the draft). */
data class ComposerState(
    /** The pills in the draft, in order. */
    val mentions: List<ComposerMention> = emptyList(),
    /** @ suggestions in a group; empty hides the list. */
    val suggestions: List<MentionSuggestion> = emptyList(),
    /** false: the composer is off, with the reason bar instead. */
    val canPost: Boolean = true,
    /** Spec composer publicationClosed (bipe-chat/bipe#1263): the reason bar says how to comment. */
    val publicationClosed: Boolean = false,
    /** Spec composer feedHandle (bipe-chat/bipe#1260): this group posts to bipe.chat/@feedHandle and the user is an admin there. */
    val feedHandle: String? = null,
    /** The public copy of a post is on its way: a second send does nothing. */
    val isPublishing: Boolean = false,
    /** The poll row of attachment-picker. Never in a DM (ADR 0192). */
    val canPoll: Boolean = true,
    /** mode recording: voice-recording replaces the field. */
    val recording: VoiceRecordingModel? = null,
)

/**
 * Specs chat-timeline, timeline-rows, message-actions, message-reply, message-reactions, message-edit,
 * message-delete, message-report, read-receipts and typing-indicator (bipe-shared product/screens).
 */
class ChatTimelineModel(
    private val session: AccountSession,
    val roomId: String,
    private val scope: CoroutineScope,
    private val greetings: InviterGreetings,
    private val strings: RowStrings,
    private val unnamedChatText: String,
    /** Spec typing-indicator sharesTyping: the presence setting (bipe_privacy_presence). */
    private val sharesTyping: () -> Boolean,
    /** Spec handle-change-line: the account's handle-change cache. */
    private val handleChanges: BipeHandleChangeStore? = null,
    /** Expiry and keep state of this account's voice messages (ADR 0164). */
    val voiceMedia: VoiceMediaStore? = null,
    /** Spec threads (bipe-chat/bipe#667): the root event of the thread view; null for the main timeline. */
    val threadRoot: String? = null,
    /** Spec chat-timeline dayFocus (bipe-chat/bipe#828): the day view's event and day; null for the main and thread timelines. */
    val dayFocus: DayFocus? = null,
    /** The account's @ resolver (People names). null: names fall back to the cached @. */
    private val handles: chat.bipe.shared.BipeHandleResolver? = null,
) {
    /** The account of this chat, for the work queue lines (spec work-chat-bar). */
    val userId: String get() = session.userId

    /** The main timeline of the chat: not a thread view and not a day view. */
    val isMainTimeline: Boolean get() = threadRoot == null && dayFocus == null

    private val _openDay = MutableStateFlow<DayFocus?>(null)
    /** The day view the main timeline asks the screen to open (action jumpToDate). */
    val openDay: StateFlow<DayFocus?> = _openDay.asStateFlow()

    fun openDay(day: DayFocus?) {
        _openDay.value = day
    }

    /** Day view only: the newest events are loaded (paginateForwards hit the end). */
    private val _reachedEnd = MutableStateFlow(false)
    val reachedEnd: StateFlow<Boolean> = _reachedEnd.asStateFlow()
    /** Goes up after each forward load that did not fail, so the screen asks for the next while the bottom is on screen. */
    private val _newerLoads = MutableStateFlow(0)
    val newerLoads: StateFlow<Int> = _newerLoads.asStateFlow()
    private var isLoadingNewer = false
    private var dayScrolled = false

    private val _openThreadRoot = MutableStateFlow<String?>(null)
    /** The thread the main timeline asks the screen to open (spec threads openThread). */
    val openThreadRoot: StateFlow<String?> = _openThreadRoot.asStateFlow()

    fun openThread(rootEventId: String?) {
        _openThreadRoot.value = rootEventId
    }

    private val _roomName = MutableStateFlow("")
    val roomName: StateFlow<String> = _roomName.asStateFlow()
    private val _roomAvatarUrl = MutableStateFlow<String?>(null)
    val roomAvatarUrl = _roomAvatarUrl.asStateFlow()
    private val _peerUserId = MutableStateFlow<String?>(null)
    val peerUserId = _peerUserId.asStateFlow()
    /** Spec chat-list notes, Group avatar: members shown when a group has no photo. */
    private val _avatarMembers = MutableStateFlow<List<chat.bipe.app.people.Person>>(emptyList())
    val avatarMembers = _avatarMembers.asStateFlow()
    private val _peerAway = MutableStateFlow(PeerAway.NONE)
    val peerAway: StateFlow<PeerAway> = _peerAway.asStateFlow()
    private val _invitingAgain = MutableStateFlow(false)
    /** Spec chat-timeline theftMark: a valid theft statement for the other person of a DM, else null. */
    private val _theftMark = MutableStateFlow<BipeTheftStatement?>(null)
    val theftMark: StateFlow<BipeTheftStatement?> = _theftMark.asStateFlow()
    val invitingAgain: StateFlow<Boolean> = _invitingAgain.asStateFlow()
    /** The person whose profile was checked for ACCOUNT_GONE, so the lookup runs once per leave. */
    private var accountGoneChecked: Pair<String, Boolean>? = null
    private val _isGroup = MutableStateFlow(false)
    val isGroup = _isGroup.asStateFlow()
    private val _composer = MutableStateFlow(ComposerState())
    val composer: StateFlow<ComposerState> = _composer.asStateFlow()
    private val mentionDirectory = MentionDirectory()
    private var draftSave: Job? = null
    private val _rows = MutableStateFlow<List<TimelineRow>>(emptyList())
    val rows: StateFlow<List<TimelineRow>> = _rows.asStateFlow()
    /** The messages of the rows, oldest first (polls read their data here). */
    private val _messages = MutableStateFlow<List<TimelineMessage>>(emptyList())
    val messages: StateFlow<List<TimelineMessage>> = _messages.asStateFlow()
    private val _isLoadingHistory = MutableStateFlow(false)
    val isLoadingHistory: StateFlow<Boolean> = _isLoadingHistory.asStateFlow()
    private val _reachedStart = MutableStateFlow(false)
    val reachedStart: StateFlow<Boolean> = _reachedStart.asStateFlow()
    /** Goes up after each load that did not fail, so the screen asks for the next page while the top is on screen. */
    private val _historyLoads = MutableStateFlow(0)
    val historyLoads: StateFlow<Int> = _historyLoads.asStateFlow()
    /** signup-done: the inviter while this chat has no first message (ADR 0034). */
    private val _inviterHint = MutableStateFlow<InviterGreetings.Greeting?>(null)
    val inviterHint: StateFlow<InviterGreetings.Greeting?> = _inviterHint.asStateFlow()
    private val _isDm = MutableStateFlow(false)
    val isDm: StateFlow<Boolean> = _isDm.asStateFlow()
    /** The account's news room (NewsRoomMark, bipe-chat/bipe#978): the header shows the Bipe badge and its name. */
    val isNewsRoom: Boolean get() = chat.bipe.app.notifications.NewsRoomMark.roomId(session.userId) == roomId
    /** Spec call: the room is encrypted, and a call runs in it (RoomInfo.hasRoomCall). */
    private val _isEncrypted = MutableStateFlow(true)
    val isEncrypted: StateFlow<Boolean> = _isEncrypted.asStateFlow()
    /** Spec chat-timeline notes, upgraded groups (bipe-chat/bipe#773): RoomInfo.successorRoom. */
    private val _successorRoomId = MutableStateFlow<String?>(null)
    val successorRoomId: StateFlow<String?> = _successorRoomId.asStateFlow()
    /** RoomInfo.predecessorRoom with the old group's name (null name: no name). */
    private val _predecessor = MutableStateFlow<Pair<String, String?>?>(null)
    val predecessor: StateFlow<Pair<String, String?>?> = _predecessor.asStateFlow()
    /** Spec message-pins (bipe-chat/bipe#665): RoomPowerLevels.canOwnUserPinUnpin, groups only. */
    private var canPin = false
    /** RoomInfo.pinnedEventIds. */
    private var pinnedEventIds: Set<String> = emptySet()
    private val _hasCall = MutableStateFlow(false)
    val hasCall: StateFlow<Boolean> = _hasCall.asStateFlow()
    private val _isPrivateRoom = MutableStateFlow(true)

    /** A DM or a group that needs an invite, for the show-media setting (spec timeline-media). */
    val isPrivateRoom: StateFlow<Boolean> = _isPrivateRoom.asStateFlow()
    private val _draft = MutableStateFlow("")
    val draft: StateFlow<String> = _draft.asStateFlow()
    private val _ui = MutableStateFlow(TimelineInteractions())
    val ui: StateFlow<TimelineInteractions> = _ui.asStateFlow()

    private var room: Room? = null

    /** The room, for spec call. */
    val matrixRoom: Room? get() = room
    var timeline: Timeline? = null
        private set
    private val items = mutableListOf<TimelineItem>()
    /** Row IDs of own messages that showed sending or failed in this life of the model ([noteSendOutcomes]). */
    private val sendingIds = mutableSetOf<String>()
    private val failedSendIds = mutableSetOf<String>()
    private var handle: TaskHandle? = null
    private var typingHandle: TaskHandle? = null
    private var factsJob: Job? = null
    private var factsStale = false
    private var started = false
    private var acceptsMenuActions = true
    private var facts = RoomFacts(ownUserId = session.userId)
    private var levelsAllowPost = true
    private var isPublicationOnly = false
    private var feedJob: Job? = null
    private val feedApi = BipeApiClient(AppConfig.API_BASE_URL)
    private val membersLoading = mutableSetOf<String>()
    private var keptDraft = ""
    private var typingSentAt: Long? = null
    private var typingUserIds: List<String> = emptyList()
    private var lastReadEventId: String? = null
    private var noticeJob: Job? = null

    /** A member whose assistant reads the chat (spec chat-timeline notes, bipe-chat/bipe#439). */
    data class AssistantReader(val userId: String, val name: String)

    private val _assistantReaders = MutableStateFlow<List<AssistantReader>>(emptyList())
    /**
     * Spec chat-timeline notes, assistant readers (ADR 0130, bipe-chat/bipe#439): the members whose assistant reads
     * this chat, one persistent notice each. Empty shows nothing, also after a failed read.
     */
    val assistantReaders: StateFlow<List<AssistantReader>> = _assistantReaders.asStateFlow()
    private var readersJob: Job? = null
    /** The reader marker state events in the loaded timeline; a change reads the room state again. */
    private var readerMarkerCount = 0

    fun start() {
        acceptsMenuActions = true
        if (started) return
        started = true
        // Rating prompt: a sheet that waits for its settle delay never lands over a chat that just opened.
        ChatRatingMoment.chatOpened()
        scope.launch {
            val room = runCatching { session.client.getRoom(roomId) }.getOrNull() ?: return@launch
            this@ChatTimelineModel.room = room
            _roomName.value = unnamedChatText
            greetings.get()?.let { greeting ->
                if (runCatching { session.client.getDmRoom(greeting.userId) }.getOrNull()?.id() == roomId) _inviterHint.value = greeting
            }
            // Spec threads notes: a group's main timeline hides thread replies; a DM shows them as plain messages.
            val hideThreaded = runCatching { room.roomInfo().isDm }.getOrNull() == false
            val day = dayFocus
            val configuration = TimelineConfiguration(
                focus = when {
                    // Spec chat-timeline dayFocus: a focused timeline on the first event of the picked day.
                    day != null -> TimelineFocus.Event(day.eventId, DAY_CONTEXT_EVENTS, TimelineEventFocusThreadMode.Automatic(hideThreaded))
                    threadRoot != null -> TimelineFocus.Thread(threadRoot)
                    else -> TimelineFocus.Live(hideThreadedEvents = hideThreaded)
                },
                filter = TimelineFilter.All,
                internalIdPrefix = null,
                dateDividerMode = DateDividerMode.DAILY,
                trackReadReceipts = TimelineReadReceiptTracking.MESSAGE_LIKE_EVENTS,
                // The UTD hook (UtdCounter, bipe-chat/bipe#1122) sees this timeline.
                reportUtds = true,
            )
            val timeline = runCatching { room.timelineWithConfiguration(configuration) }.getOrNull() ?: return@launch
            this@ChatTimelineModel.timeline = timeline
            loadRoomFacts(room)
            // Spec read-receipts: a new delivered ack for this room rebuilds the ticks.
            launch { DeliveredLog.changes.collect { if (it == roomId) rebuild() } }
            refreshAssistantReaders()
            // Action appear of spec composer: a saved newMessage draft fills the field.
            if (_draft.value.isEmpty() && dayFocus == null) room.newMessageDraft(threadRoot)?.let { _draft.value = it }
            if (!facts.isDm) launch { mentionDirectory.load(room, session.userId) }
            loadHandleChanges(room)
            // The partner's theft mark when the chat opens, then every checkMinutes while it stays open.
            launch {
                while (true) {
                    checkTheftMark()
                    delay(TheftMarkChecks.INTERVAL_MILLIS)
                }
            }
            val typing = Channel<List<String>>(Channel.CONFLATED)
            typingHandle = room.subscribeToTypingNotifications(object : TypingNotificationsListener {
                override fun call(typingUserIds: List<String>) {
                    typing.trySend(typingUserIds)
                }
            })
            launch { for (userIds in typing) typingChanged(userIds) }
            val diffs = Channel<List<TimelineDiff>>(Channel.UNLIMITED)
            handle = timeline.addListener(object : TimelineListener {
                override fun onUpdate(diff: List<TimelineDiff>) {
                    diffs.trySend(diff)
                }
            })
            loadHistory()
            for (batch in diffs) {
                batch.forEach { items.applyDiff(it.toVectorDiff()) }
                // The rows follow the SDK at once. The room facts can wait on the network (a DM peer's @handle,
                // the peer's membership), so they load after and build the rows again.
                rebuild()
                scrollToFocusedDay()
                refreshRoomFacts(room)
                noteReaderMarkers()
            }
        }
    }

    /** Called when the screen goes away: typing off (spec typing-indicator draftChanged). */
    fun close() {
        acceptsMenuActions = false
        _ui.update { it.copy(actionsRowId = null, pickerOpenFor = null, selection = null, confirmsDeleteSelection = false) }
        sendTyping(false)
        leave()
        handle?.cancel()
        typingHandle?.cancel()
    }

    /**
     * Loads the room facts off the timeline update path, then builds the rows again. One load at a time;
     * a change during a load runs one more.
     */
    private fun refreshRoomFacts(room: Room) {
        factsStale = true
        if (factsJob?.isActive == true) return
        factsJob = scope.launch {
            while (factsStale) {
                factsStale = false
                loadRoomFacts(room)
                rebuild()
            }
        }
    }

    /**
     * Spec chat-timeline notes, assistant readers (ADR 0130, bipe-chat/bipe#439): reads the room state from the
     * server (the SDK has no call for a custom state event) and runs assistantReaders. Called when the chat opens,
     * when the app comes to the foreground and when a reader marker reaches the timeline. A failed read shows nothing.
     */
    fun refreshAssistantReaders() {
        if (threadRoot != null) return
        val room = room ?: return
        readersJob?.cancel()
        readersJob = scope.launch {
            val state = try {
                serverRoomState(session.client, roomId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                null
            }
            BipeGroupPublication.isOn(state)?.let { isOn ->
                isPublicationOnly = isOn
                updateCanPost()
                refreshFeedHandle()
            }
            val readers = BipeAssistantSend.readers(state).map { userId ->
                val name = runCatching { room.memberDisplayName(userId) }.getOrNull()?.takeIf { it.isNotBlank() }
                AssistantReader(userId, name ?: chat.bipe.shared.weblink.BipeWebLink.localpart(userId))
            }
            _assistantReaders.value = readers
        }
    }

    /** Spec composer canPost and publicationClosed. A thread view stays open. Staff has a level of 50 or more, or is a creator. */
    private fun updateCanPost() {
        val closed = isPublicationOnly && !facts.isDm && threadRoot == null && facts.roles[session.userId] == null
        _composer.update { it.copy(canPost = levelsAllowPost && !closed, publicationClosed = closed) }
    }

    /** The marker and the publication-only mode are room state: when the count of these events in the timeline changes, the state is read again. */
    private fun noteReaderMarkers() {
        val count = items.count { item ->
            val state = item.asEvent()?.content as? TimelineItemContent.State
            val eventType = (state?.content as? OtherState.Custom)?.eventType
            eventType == BipeAssistantSend.READER_EVENT_TYPE || eventType == BipeGroupPowerLevels.PUBLICATION_ONLY_EVENT
        }
        if (count == readerMarkerCount) return
        readerMarkerCount = count
        refreshAssistantReaders()
    }

    private suspend fun loadRoomFacts(room: Room) {
        var creators = emptyList<String>()
        runCatching { room.roomInfo() }.getOrNull()?.let { info ->
            creators = info.creators.orEmpty()
            facts = facts.copy(isDm = info.isDm, joinedMembers = info.joinedMembersCount.toInt())
            _isGroup.value = !info.isDm && !info.isSpace
            val peer = if (info.isDm) info.heroes.firstOrNull { it.userId != session.userId } else null
            facts = facts.copy(dmPeerId = peer?.userId)
            val peerHandle = peer?.takeIf { chat.bipe.shared.BipeChatRowName.realName(it.displayName, it.userId) == null }
                ?.let { handles?.resolve(it.userId) }
            _roomName.value = chat.bipe.shared.BipeChatRowName.resolve(
                info.id, info.displayName, peer?.displayName, peer?.userId, unnamedChatText,
                dmRoomName = if (info.isDm) info.rawName else null, peerHandle = peerHandle,
                groupHeroes = groupHeroes(info, session.userId), noName = chat.bipe.app.people.Person.noName(),
            )
            _roomAvatarUrl.value = if (info.isDm) peer?.avatarUrl else info.avatarUrl
            _peerUserId.value = peer?.userId
            _avatarMembers.value = chat.bipe.app.common.groupAvatarMembers(info, session.userId)
            _hasCall.value = info.hasRoomCall
            _successorRoomId.value = info.successorRoom?.roomId
            room.predecessorRoom()?.roomId?.takeIf { it != _predecessor.value?.first }?.let { old ->
                val name = runCatching { session.client.getRoom(old)?.displayName() }.getOrNull()?.takeIf { it.isNotBlank() }
                _predecessor.value = old to name
            }
            pinnedEventIds = info.pinnedEventIds.toSet()
            loadPeerAway(room, peer?.userId)
        }
        runCatching { room.latestEncryptionState() }.getOrNull()?.let { state ->
            facts = facts.copy(isEncrypted = state != EncryptionState.NOT_ENCRYPTED)
        }
        runCatching { room.getPowerLevels() }.getOrNull()?.let { powerLevels ->
            facts = facts.copy(canRedactOwn = powerLevels.canOwnUserRedactOwn(), canRedactOther = powerLevels.canOwnUserRedactOther())
            canPin = !facts.isDm && powerLevels.canOwnUserPinUnpin()
            facts = facts.copy(roles = if (facts.isDm) emptyMap() else GroupPeople.staffRoles(powerLevels.userPowerLevels(), creators))
            levelsAllowPost = powerLevels.canOwnUserSendMessage(MessageLikeEventType.RoomMessage)
            _composer.update { it.copy(canPoll = !facts.isDm && powerLevels.canOwnUserSendMessage(MessageLikeEventType.PollStart)) }
            updateCanPost()
        }
        _isDm.value = facts.isDm
        _isEncrypted.value = facts.isEncrypted
        _isPrivateRoom.value = runCatching { room.isPublic() }.getOrNull() != true
    }

    private suspend fun checkTheftMark() {
        val peer = _peerUserId.value
        if (!facts.isDm || peer == null) {
            _theftMark.value = null
            return
        }
        val statement = TheftMarkChecks.statement(peer, session)
        // The chat may have changed partner while the call ran.
        if (_peerUserId.value == peer) _theftMark.value = statement
    }

    /** bipe_theft_message_marker: a message of the marked partner sent from stolen_at minus markedMessageMinutes on. */
    fun showsTheftMarker(message: TimelineMessage, mark: BipeTheftStatement?): Boolean =
        mark != null && !message.isOwn && message.senderId == mark.sub && message.sentAt >= mark.markerStartMillis

    fun row(id: String?): TimelineRow? = id?.let { rowId -> _rows.value.firstOrNull { it.id == rowId } }

    val canSend: Boolean
        get() {
            val text = _draft.value.trim()
            if (text.isEmpty()) return false
            val editing = _ui.value.editing ?: return true
            return !_ui.value.isSavingEdit && text != editing.originalText
        }

    // chat-timeline

    /**
     * Action loadHistory: back-paginates 20 events at a time until the rows have HISTORY_FILL more messages,
     * at most HISTORY_PAGES_PER_LOAD pages. A failed page is tried again. After a failed load it waits HISTORY_RETRY_MS,
     * then changes historyLoads so the top of the list tries again. Does nothing at the start or while a load runs.
     */
    fun loadHistory() {
        scope.launch { paginate(HISTORY_PAGES_PER_LOAD) }
    }

    private suspend fun paginate(maxPages: Int) {
        val timeline = timeline ?: return
        if (_reachedStart.value || _isLoadingHistory.value) return
        _isLoadingHistory.value = true
        try {
            val before = _messages.value.size
            for (page in 1..maxPages) {
                val hitStart = paginateBackwards(timeline) ?: run {
                    // Without a new historyLoads the header effect keeps its keys and history stops loading.
                    delay(HISTORY_RETRY_MS)
                    _historyLoads.update { it + 1 }
                    return
                }
                if (hitStart) {
                    _reachedStart.value = true
                    break
                }
                // The new items reach rows through the timeline listener, so this count can lag one page.
                if (_messages.value.size - before >= HISTORY_FILL) break
            }
            _historyLoads.update { it + 1 }
        } finally {
            _isLoadingHistory.value = false
        }
    }

    /** Day view only: one page of newer events at the bottom (spec chat-timeline dayFocus), tried HISTORY_TRIES times. */
    fun loadNewer() {
        val timeline = timeline ?: return
        if (dayFocus == null || _reachedEnd.value || isLoadingNewer) return
        isLoadingNewer = true
        scope.launch {
            try {
                for (attempt in 1..HISTORY_TRIES) {
                    val hitEnd = runCatching { timeline.paginateForwards(HISTORY_PAGE) }.getOrNull()
                    if (hitEnd != null) {
                        if (hitEnd) _reachedEnd.value = true
                        _newerLoads.update { it + 1 }
                        return@launch
                    }
                    if (attempt < HISTORY_TRIES) delay(attempt * 1000L)
                }
            } finally {
                isLoadingNewer = false
            }
        }
    }

    /**
     * Action jumpToDate (bipe-chat/bipe#828): the first event of the day from the homeserver, then a scroll when the
     * loaded rows reach that day, else the day view. [dayStart] is the start of the picked day on the phone.
     */
    fun jumpToDate(dayStart: Long) {
        scope.launch {
            val next = java.time.Instant.ofEpochMilli(dayStart).atZone(java.time.ZoneId.systemDefault())
                .plusDays(1).toInstant().toEpochMilli()
            val found = try {
                timestampToEvent(session.client, roomId, dayStart)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                show(TimelineNotice.JUMP_FAILED)
                return@launch
            }
            if (found == null || found.sentAt >= next) {
                show(TimelineNotice.JUMP_EMPTY)
                return@launch
            }
            val rows = _rows.value
            val target = TimelineDays.firstRow(dayStart, rows)
            if (target != null && TimelineDays.reaches(dayStart, rows, _reachedStart.value)) {
                _ui.update { it.copy(scrollTarget = target.id) }
                return@launch
            }
            _openDay.value = DayFocus(found.eventId, dayStart)
        }
    }

    /** Day view: once the first rows are in, the list goes to the first row of the picked day. */
    private fun scrollToFocusedDay() {
        val day = dayFocus ?: return
        if (dayScrolled) return
        val target = TimelineDays.firstRow(day.dayStart, _rows.value) ?: return
        dayScrolled = true
        _ui.update { it.copy(scrollTarget = target.id) }
    }

    /** One page back, tried HISTORY_TRIES times. null when every try failed. */
    private suspend fun paginateBackwards(timeline: Timeline): Boolean? {
        for (attempt in 1..HISTORY_TRIES) {
            runCatching { timeline.paginateBackwards(HISTORY_PAGE) }.onSuccess { return it }
            if (attempt < HISTORY_TRIES) delay(attempt * 1000L)
        }
        return null
    }

    /** Action editDraft, with typing-indicator draftChanged. */
    fun editDraft(text: String) {
        _draft.value = text
        if (_ui.value.editing != null) return
        // Action leave of spec composer, also for the app going to the background: the draft is kept 1 s after the last change.
        draftSave?.cancel()
        draftSave = scope.launch {
            delay(DRAFT_SAVE_DELAY_MS)
            room?.keepDraft(text, threadRoot)
        }
        // Spec composer editText: pills that left the text go; an @word in a group filters the members.
        val query = if (facts.isDm) null else ComposerMarkdown.mentionQuery(text)
        _composer.update {
            it.copy(
                mentions = ComposerMarkdown.mentions(it.mentions, text),
                suggestions = query?.let { q -> mentionDirectory.suggestions(q, strings.label(R.string.bipe_app_composer_mention_everyone), handles) } ?: emptyList(),
            )
        }
        if (text.isBlank()) {
            sendTyping(false)
        } else if (typingSentAt.let { it == null || System.currentTimeMillis() - it >= TYPING_INTERVAL_MS }) {
            sendTyping(true)
        }
    }

    /** Action send (chat-timeline), sendReply (message-reply) or saveEdit (message-edit). */
    fun send() {
        if (_ui.value.editing != null) {
            saveEdit()
            return
        }
        val text = _draft.value.trim()
        val timeline = timeline ?: return
        if (text.isEmpty() || _composer.value.isPublishing) return
        val feedHandle = _composer.value.feedHandle
        // Spec composer send (bipe-chat/bipe#1260): a top-level post of a group that posts to a public feed goes to the
        // feed first. A failure keeps the draft and sends nothing, so the group and the page never differ.
        if (feedHandle != null && _ui.value.replyingTo == null && threadRoot == null) {
            _composer.update { it.copy(isPublishing = true) }
            scope.launch {
                val post = runCatching { withFeedToken { feedApi.publishFeedPost(text, it) } }.getOrNull()
                _composer.update { it.copy(isPublishing = false) }
                if (post == null) {
                    show(TimelineNotice.FEED_POST_FAILED, feedHandle)
                } else {
                    sendNow(text, timeline, post)
                }
            }
            return
        }
        sendNow(text, timeline, null)
    }

    /** The send of action send: clears the composer, then sends the group message (with the feed mark when [post] is set). */
    private fun sendNow(text: String, timeline: Timeline, post: BipeFeedPost?) {
        // Spec composer send: Markdown with the pills as matrix.to links, then the mentions.
        val mentions = _composer.value.mentions
        draftSave?.cancel()
        _draft.value = ""
        _composer.update { it.copy(mentions = emptyList(), suggestions = emptyList()) }
        sendTyping(false)
        val replyingTo = _ui.value.replyingTo
        _ui.update { it.copy(replyingTo = null, replyingToRowId = null) }
        val room = room
        scope.launch {
            room?.let { runCatching { it.clearComposerDraft(threadRoot) } }
            val sent = runCatching {
                val content = ComposerMarkdown.content(text, mentions)
                when {
                    replyingTo != null -> timeline.sendReply(content, replyingTo.eventId)
                    post != null -> timeline.sendWithExtraContent(content, BipeFeedPostMark.extraContentJson(post))
                    else -> timeline.send(content)
                }
            }
            if (sent.isFailure && post != null) deleteFeedPost(post.id)
        }
    }

    /**
     * Spec composer feedHandle: asks the API whether this group posts to a public feed, in a publication-only group on
     * the main timeline. Any failure means no feed.
     */
    private fun refreshFeedHandle() {
        feedJob?.cancel()
        if (!isPublicationOnly || !isMainTimeline || facts.isDm) {
            _composer.update { it.copy(feedHandle = null) }
            return
        }
        feedJob = scope.launch {
            val room = try {
                withFeedToken { feedApi.feedRoom(roomId, it) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                null
            }
            _composer.update { it.copy(feedHandle = room?.handle) }
        }
    }

    /** The feed post of a message that carries the mark (bipe-chat/bipe#1260), from the event JSON. */
    private fun feedPostId(event: EventTimelineItem): String? =
        runCatching { BipeFeedPostMark.postId(event.lazyProvider.debugInfo().originalJson) }.getOrNull()

    /** Deletes the public copy. A failure is silent: the group message is the one people see first. */
    private suspend fun deleteFeedPost(id: String) {
        runCatching { withFeedToken { feedApi.deleteFeedPost(id, it) } }
    }

    private suspend fun <T> withFeedToken(request: suspend (String) -> T): T =
        BipeApiClient.withTokenRetry({ session.accessToken() }, request)

    /** Action leave of spec composer: keeps the draft on this device, or clears it. */
    fun leave() {
        val room = room ?: return
        // The day view has no composer: it never keeps or clears the chat's draft.
        if (_ui.value.editing != null || dayFocus != null) return
        val text = _draft.value
        // Runs also when the screen scope is gone (the chat closed).
        CoroutineScope(Dispatchers.IO + NonCancellable).launch { room.keepDraft(text, threadRoot) }
    }

    /** Action pickSuggestion of spec composer: the @word becomes a pill. */
    fun pickSuggestion(suggestion: MentionSuggestion) {
        val (text, mention) = ComposerMarkdown.insert(suggestion, _draft.value, strings.label(R.string.bipe_app_composer_mention_everyone))
        _draft.value = text
        _composer.update { it.copy(mentions = it.mentions + mention, suggestions = emptyList()) }
    }

    /** The client, for upload-preview and sticker-picker. */
    val client get() = session.client

    /** The reply target for a media, voice or sticker send; the reply bar closes. */
    fun takeReplyEventId(): String? {
        val eventId = _ui.value.replyingTo?.eventId
        _ui.update { it.copy(replyingTo = null, replyingToRowId = null) }
        return eventId
    }

    /** Action startRecording of spec composer. */
    fun startRecording(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val timeline = timeline ?: return
        if (_composer.value.recording != null) return
        _composer.update { it.copy(recording = VoiceRecordingModel(context, timeline, takeReplyEventId(), scope)) }
    }

    /** Back to the text field after the recording was sent or deleted. */
    fun endRecording() {
        _composer.update { it.copy(recording = null) }
    }

    /** The action of the inviter hint (spec signup-done notes): sends [greeting] (bipe_inviter_greeting). */
    fun sendGreeting(greeting: String) {
        val timeline = timeline ?: return
        scope.launch { runCatching { timeline.send(messageEventContentNew(MessageType.Text(TextMessageContent(greeting, null)))) } }
    }

    /** Joins the successor group, via the server of the old room ID when it has one. null on failure. */
    suspend fun joinSuccessor(): String? {
        val successor = _successorRoomId.value ?: return null
        val servers = roomId.split(":", limit = 2).drop(1)
        return runCatching { session.client.joinRoomByIdOrAlias(successor, servers).id() }.getOrNull()
    }

    /**
     * Action retrySend: sends a failed own message again. A message held for an identity change is sent anyway
     * (spec identity-change sendAnyway).
     */
    fun retrySend(id: String) {
        val sendHandle = item(id)?.asEvent()?.lazyProvider?.getSendHandle() ?: return
        val failure = row(id)?.message?.sendFailure
        val room = room
        scope.launch {
            runCatching {
                when (failure) {
                    is TimelineMessage.SendFailure.Identity -> room?.withdrawVerificationAndResend(failure.users, sendHandle)
                    is TimelineMessage.SendFailure.Devices -> room?.ignoreDeviceTrustAndResend(failure.devices, sendHandle)
                    null -> sendHandle.tryResend()
                }
            }
        }
    }

    /** Action cancelUpload of spec timeline-media: cancels the send of own media and removes the row. */
    fun cancelUpload(id: String) {
        val sendHandle = item(id)?.asEvent()?.lazyProvider?.getSendHandle() ?: return
        scope.launch { runCatching { sendHandle.abort() } }
    }

    // timeline-rows

    /**
     * Action markAsRead: a read receipt for the newest event, while the newest rows are on screen. Public, except in a
     * DM while the read receipts switch is off (ADR 0222).
     */
    fun markAsRead() {
        val timeline = timeline ?: return
        if (dayFocus != null) return
        scope.launch {
            val newest = timeline.latestEventId() ?: return@launch
            if (newest == lastReadEventId) return@launch
            lastReadEventId = newest
            runCatching { timeline.markAsRead(ReadReceiptSetting.receiptType(facts.isDm)) }
        }
    }

    // message-actions

    /** Action open: date, notice and deleted rows have no sheet. Returns true when the sheet opens. */
    fun openActions(rowId: String): Boolean {
        if (!acceptsMenuActions) return false
        val row = row(rowId) ?: return false
        if (row.kind != TimelineRow.Kind.MESSAGE && row.kind != TimelineRow.Kind.UNDECRYPTABLE) return false
        if (!showsReactions(row) && actions(row).isEmpty()) return false
        _ui.update { it.copy(actionsRowId = rowId) }
        return true
    }

    /** Closes sticker-pack. */
    fun closeStickerPack() {
        _ui.update { it.copy(openingStickerPack = null) }
    }

    fun closeActions() {
        _ui.update { it.copy(actionsRowId = null) }
    }

    /** The actions that apply to a row (spec message-actions notes). */
    fun actions(row: TimelineRow): List<MessageAction> {
        val message = row.message ?: return emptyList()
        if (row.kind == TimelineRow.Kind.UNDECRYPTABLE) {
            // Undecryptable rows have no MessageDetails. Resolve the original SDK event instead.
            val eventId = item(row.id)?.asEvent()?.let(TimelineRowBuilder::eventId)
            val isSent = message.sendState == TimelineMessage.SendState.SENT && eventId != null
            return if (!message.isOwn && isSent) listOf(MessageAction.REPORT) else emptyList()
        }
        val isSent = message.sendState == TimelineMessage.SendState.SENT && row.details?.eventId != null
        val details = row.details ?: return emptyList()
        if (row.kind != TimelineRow.Kind.MESSAGE) return emptyList()
        return MessageAction.entries.filter { action ->
            when (action) {
                MessageAction.REPLY -> details.canReply && isSent && !_composer.value.publicationClosed
                // Spec threads: groups only, not inside a thread view, not a reply that is in a thread already.
                MessageAction.REPLY_IN_THREAD -> !facts.isDm && threadRoot == null && isSent && !details.inThread
                MessageAction.EDIT -> details.canEdit && !_composer.value.publicationClosed
                // Spec message-edit removeCaption (bipe-chat/bipe#668).
                MessageAction.REMOVE_CAPTION -> details.canEdit && !message.media?.caption.isNullOrBlank()
                // Media copies its caption, voice its transcript (specs timeline-media, voice-message).
                MessageAction.COPY -> !message.body.isNullOrBlank()
                // Spec message-actions notes (bipe-chat/bipe#666): sent messages in a group, never in a DM (ADR 0141).
                MessageAction.COPY_LINK -> _isGroup.value && isSent
                // Spec message-pins: groups only, sent messages.
                MessageAction.PIN -> canPin && isSent && details.eventId !in pinnedEventIds
                MessageAction.UNPIN -> canPin && isSent && details.eventId in pinnedEventIds
                // Spec message-forward notes: sent messages of kind message; no stickers or polls.
                MessageAction.FORWARD -> isSent && forwardContent(row.id) != null
                MessageAction.SELECT -> canSelect(row)
                // Spec message-actions notes (bipe-chat/bipe#670): every sent sticker.
                MessageAction.SAVE_STICKER -> isSent && message.media?.kind == chat.bipe.app.media.MediaMessage.Kind.STICKER
                // A sent sticker with stickerPackField (spec message-actions notes, ADR 0205).
                MessageAction.VIEW_STICKER_PACK -> isSent && message.media?.stickerPack != null
                // Spec message-actions notes (ADR 0164): sent voice messages whose audio is still on the server.
                MessageAction.KEEP_AUDIO -> keepable(message, isSent) && message.voice!!.source.url !in kept()
                MessageAction.UNKEEP_AUDIO -> message.voice?.source?.url?.let { it in kept() } ?: false
                MessageAction.RETRY -> message.isOwn && message.sendState == TimelineMessage.SendState.FAILED
                MessageAction.DELETE -> details.canDelete || (message.isOwn && !isSent)
                MessageAction.REPORT -> !message.isOwn && isSent
            }
        }
    }

    private fun kept(): Map<String, BipeKeptMedia.Reason> = voiceMedia?.kept?.value ?: emptyMap()

    private fun keepable(message: TimelineMessage, isSent: Boolean): Boolean {
        val voice = message.voice ?: return false
        return voiceMedia != null && voice.isVoice && isSent && !VoiceMediaExpiry.isExpired(voice.source.url)
    }

    /** Spec message-actions showsReactions: messages that take reactions (message-reactions notes). */
    fun showsReactions(row: TimelineRow): Boolean =
        row.kind == TimelineRow.Kind.MESSAGE && row.details?.eventId != null && row.message?.sendState == TimelineMessage.SendState.SENT

    private val _moneyPause = MutableStateFlow(BipeMoneyPause())
    /** Spec scam-warning money pause: one per message while this chat is open. */
    val moneyPause: StateFlow<BipeMoneyPause> = _moneyPause.asStateFlow()

    /** Spec scam-warning startPause: the first time the card of a money kind shows. Returns `true` when it started. */
    fun startMoneyPause(rowId: String, kind: ScamWarningKind): Boolean {
        val before = _moneyPause.value
        val after = before.started(rowId, kind)
        _moneyPause.value = after
        return after != before
    }

    /** Seconds before Copiar works again on this row (0: no pause). */
    fun pauseSecondsLeft(rowId: String, nowMs: Long = System.currentTimeMillis()): Int = _moneyPause.value.secondsLeft(rowId, nowMs)

    /** Action choose. copy puts the text on the clipboard through the screen. */
    fun choose(action: MessageAction, rowId: String, copy: (String) -> Unit) {
        closeActions()
        val current = row(rowId) ?: return
        if (!acceptsMenuActions || action !in actions(current)) return
        when (action) {
            MessageAction.REPLY -> startReply(rowId)
            MessageAction.REPLY_IN_THREAD -> openThread(current.details?.eventId)
            MessageAction.EDIT -> startEdit(rowId)
            MessageAction.REMOVE_CAPTION -> removeCaption(rowId)
            MessageAction.COPY -> if (pauseSecondsLeft(rowId) == 0) row(rowId)?.message?.body?.let {
                copy(it)
                show(TimelineNotice.COPIED)
            }
            MessageAction.COPY_LINK -> {
                val room = room ?: return
                val eventId = current.details?.eventId ?: return
                scope.launch {
                    // A link that the SDK cannot make shows nothing (spec message-actions notes).
                    val link = runCatching { room.matrixToEventPermalink(eventId) }.getOrNull() ?: return@launch
                    copy(link)
                    show(TimelineNotice.COPIED)
                }
            }
            MessageAction.KEEP_AUDIO, MessageAction.UNKEEP_AUDIO -> {
                val store = voiceMedia ?: return
                val url = current.message?.voice?.source?.url ?: return
                scope.launch {
                    if (action == MessageAction.UNKEEP_AUDIO) {
                        if (!store.unkeep(url)) show(TimelineNotice.KEEP_FAILED)
                        return@launch
                    }
                    when (store.keep(url, BipeKeptMedia.Reason.KEPT)) {
                        VoiceMediaStore.KeepResult.DONE -> Unit
                        VoiceMediaStore.KeepResult.LIMIT -> show(TimelineNotice.KEEP_LIMIT)
                        VoiceMediaStore.KeepResult.FAILED -> show(TimelineNotice.KEEP_FAILED)
                    }
                }
            }
            MessageAction.FORWARD -> _ui.update { it.copy(forwardingRowIds = listOf(rowId)) }
            MessageAction.SELECT -> startSelection(rowId)
            MessageAction.PIN, MessageAction.UNPIN -> {
                val timeline = timeline ?: return
                val eventId = current.details?.eventId ?: return
                scope.launch {
                    runCatching { if (action == MessageAction.PIN) timeline.pinEvent(eventId) else timeline.unpinEvent(eventId) }
                        .onFailure { show(TimelineNotice.PIN_FAILED) }
                }
            }
            MessageAction.SAVE_STICKER -> {
                val sticker = current.message?.media ?: return
                val packClient = chat.bipe.app.media.stickers.stickerPackClient(session.client) ?: return
                scope.launch {
                    runCatching { packClient.saveToUserPack(sticker.source.url, sticker.width, sticker.height, sticker.mimeType, sticker.size) }
                        .onSuccess { show(TimelineNotice.STICKER_SAVED) }
                        .onFailure { show(TimelineNotice.STICKER_SAVE_FAILED) }
                }
            }
            MessageAction.VIEW_STICKER_PACK -> _ui.update { it.copy(openingStickerPack = current.message?.media?.stickerPack) }
            MessageAction.RETRY -> retrySend(rowId)
            MessageAction.DELETE -> askDelete(rowId)
            MessageAction.REPORT -> openReport(rowId)
        }
    }

    // message-reply

    /** Action startReply: also runs from a swipe on the message. Keeps the draft. */
    fun startReply(rowId: String) {
        val row = row(rowId) ?: return
        val details = row.details ?: return
        val eventId = details.eventId ?: return
        val message = row.message ?: return
        if (!details.canReply) return
        if (_ui.value.editing != null) cancelEdit()
        val reply = MessageReply(eventId, MessageReply.State.READY, if (message.isOwn) strings.you else message.senderName, message.body)
        _ui.update { it.copy(replyingTo = reply, replyingToRowId = rowId) }
    }

    /** Spec drafts edit: an assistant draft becomes the composer text, with message-reply for its replyTo. */
    suspend fun takeAssistantDraft(body: String, replyTo: String?) {
        if (_ui.value.editing != null) cancelEdit()
        editDraft(body)
        if (replyTo == null) return
        val row = _rows.value.firstOrNull { it.details?.eventId == replyTo }
        val message = row?.message
        val reply = if (row != null && message != null) {
            MessageReply(replyTo, MessageReply.State.READY, if (message.isOwn) strings.you else message.senderName, message.body)
        } else {
            val event = timeline?.let { runCatching { it.getEventTimelineItemByEventId(replyTo) }.getOrNull() }
            if (event == null) {
                MessageReply(replyTo, MessageReply.State.UNAVAILABLE)
            } else {
                val preview = ((event.content as? TimelineItemContent.MsgLike)?.content?.kind as? MsgLikeKind.Message)?.content?.body
                MessageReply(replyTo, MessageReply.State.READY,
                    if (event.isOwn) strings.you else event.senderProfile.displayName(event.sender), preview)
            }
        }
        _ui.update { it.copy(replyingTo = reply, replyingToRowId = row?.id) }
    }

    /** Action cancelReply: the draft stays. */
    fun cancelReply() {
        _ui.update { it.copy(replyingTo = null, replyingToRowId = null) }
    }

    /** Action openOriginal: scrolls to the original, back-paginating at most 5 pages to find it. */
    fun openOriginal(eventId: String) {
        scope.launch {
            for (page in 0..ORIGINAL_SEARCH_PAGES) {
                val target = _rows.value.firstOrNull { it.details?.eventId == eventId }
                if (target != null) {
                    _ui.update { it.copy(scrollTarget = target.id, highlightedRowId = target.id) }
                    delay(1500)
                    _ui.update { if (it.highlightedRowId == target.id) it.copy(highlightedRowId = null) else it }
                    return@launch
                }
                if (page == ORIGINAL_SEARCH_PAGES || _reachedStart.value) return@launch
                paginate(maxPages = 1)
                // The new items reach rows through the timeline listener.
                delay(300)
            }
        }
    }

    fun scrolledToTarget() {
        _ui.update { it.copy(scrollTarget = null) }
    }

    /** Action loadReply: asks the SDK once for the original of a quote that came on screen without details. */
    fun loadReply(rowId: String) {
        val timeline = timeline ?: return
        val details = row(rowId)?.details ?: return
        val reply = details.reply ?: return
        val eventId = details.eventId ?: return
        if (reply.state != MessageReply.State.LOADING || reply.eventId in facts.replyLoadsTried) return
        facts = facts.copy(replyLoadsTried = facts.replyLoadsTried + reply.eventId)
        scope.launch {
            runCatching { timeline.fetchDetailsForEvent(eventId) }
            rebuild()
        }
    }

    // message-reactions

    /** Action toggle: adds or removes this account's reaction with that key. */
    fun toggleReaction(rowId: String, key: String) {
        val timeline = timeline ?: return
        val event = item(rowId)?.asEvent() ?: return
        scope.launch {
            runCatching { timeline.toggleReaction(event.eventOrTransactionId, key) }
                .onFailure { show(TimelineNotice.REACTION_FAILED) }
        }
    }

    /** Action react of message-actions: toggle, then the sheet closes. */
    fun react(rowId: String, key: String) {
        val current = row(rowId) ?: return
        if (!acceptsMenuActions || !showsReactions(current)) return
        closeActions()
        toggleReaction(rowId, key)
    }

    /** Action moreReactions of message-actions. */
    fun moreReactions(rowId: String) {
        val current = row(rowId) ?: return
        if (!acceptsMenuActions || !showsReactions(current)) return
        _ui.update { it.copy(actionsRowId = null, pickerOpenFor = rowId) }
    }

    /** A chosen emoji of the picker runs toggle. */
    fun pickEmoji(key: String) {
        val rowId = _ui.value.pickerOpenFor ?: return
        closePicker()
        toggleReaction(rowId, key)
    }

    fun closePicker() {
        _ui.update { it.copy(pickerOpenFor = null) }
    }

    /** Action openSenders: a long press on a pill. */
    fun openSenders(rowId: String, key: String) {
        val reaction = row(rowId)?.details?.reactions?.firstOrNull { it.key == key } ?: return
        _ui.update { it.copy(reactionSheet = reaction) }
    }

    /** Action closeSheet. */
    fun closeSenders() {
        _ui.update { it.copy(reactionSheet = null) }
    }

    // message-edit

    /** Action startEdit: the message text goes into the composer, the unsent draft is kept aside. Ends a reply first. */
    fun startEdit(rowId: String) {
        val row = row(rowId) ?: return
        val message = row.message ?: return
        // A photo, video or file edits its caption (bipe-chat/bipe#668).
        val body = message.media?.let { it.caption.orEmpty() } ?: message.body ?: return
        if (row.details?.canEdit != true) return
        cancelReply()
        if (_ui.value.editing == null) keptDraft = _draft.value
        sendTyping(false)
        _ui.update { it.copy(editing = MessageEdit(rowId, body)) }
        _draft.value = body
    }

    /** Action cancelEdit: puts the kept draft back. */
    fun cancelEdit() {
        _ui.update { it.copy(editing = null) }
        _draft.value = keptDraft
        keptDraft = ""
    }

    /** Action saveEdit. */
    fun saveEdit() {
        val editing = _ui.value.editing ?: return
        val timeline = timeline ?: return
        val event = item(editing.rowId)?.asEvent() ?: return
        if (!canSend) return
        val text = _draft.value.trim()
        _ui.update { it.copy(isSavingEdit = true) }
        scope.launch {
            runCatching {
                val edited = if (row(editing.rowId)?.message?.media != null) {
                    EditedContent.MediaCaption(text, null, null)
                } else {
                    EditedContent.RoomMessage(messageEventContentNew(MessageType.Text(TextMessageContent(text, null))))
                }
                timeline.edit(event.eventOrTransactionId, edited)
            }.onSuccess {
                _ui.update { it.copy(isSavingEdit = false) }
                cancelEdit()
            }.onFailure {
                _ui.update { it.copy(isSavingEdit = false) }
                show(TimelineNotice.EDIT_FAILED)
            }
        }
    }

    /** Action removeCaption of spec message-edit: no question. */
    fun removeCaption(rowId: String) {
        val timeline = timeline ?: return
        val event = item(rowId)?.asEvent() ?: return
        scope.launch {
            runCatching { timeline.edit(event.eventOrTransactionId, EditedContent.MediaCaption(null, null, null)) }
                .onFailure { show(TimelineNotice.EDIT_FAILED) }
        }
    }

    // message-delete

    /** Action askDelete: an own message that is not sent yet is dropped without the question. */
    fun askDelete(rowId: String) {
        val message = row(rowId)?.message ?: return
        if (message.isOwn && message.sendState != TimelineMessage.SendState.SENT) {
            val sendHandle = item(rowId)?.asEvent()?.lazyProvider?.getSendHandle() ?: return
            scope.launch { runCatching { sendHandle.abort() } }
            return
        }
        _ui.update { it.copy(confirmDeleteRowId = rowId) }
    }

    /** Action confirmDelete: deletes for everyone, without a reason. */
    fun confirmDelete() {
        val rowId = _ui.value.confirmDeleteRowId ?: return
        cancelDelete()
        val timeline = timeline ?: return
        val event = item(rowId)?.asEvent() ?: return
        val postId = feedPostId(event)
        scope.launch {
            runCatching { timeline.redactEvent(event.eventOrTransactionId, null) }
                .onSuccess { if (postId != null) deleteFeedPost(postId) }
                .onFailure { show(TimelineNotice.DELETE_FAILED) }
        }
    }

    /** Action cancelDelete. */
    fun cancelDelete() {
        _ui.update { it.copy(confirmDeleteRowId = null) }
    }

    // message-report

    private fun openReport(rowId: String) {
        val message = row(rowId)?.message ?: return
        val event = item(rowId)?.asEvent() ?: return
        val eventId = TimelineRowBuilder.eventId(event) ?: return
        _ui.update { it.copy(report = MessageReport(rowId, eventId, message.senderId, message.senderName)) }
    }

    /** Action editReason. */
    fun editReportReason(text: String) {
        _ui.update { state -> state.copy(report = state.report?.copy(reason = text)) }
    }

    /** Action setAlsoBlock. */
    fun setReportAlsoBlock(on: Boolean) {
        _ui.update { state -> state.copy(report = state.report?.copy(alsoBlock = on)) }
    }

    /** Action cancel of message-report. */
    fun cancelReport() {
        _ui.update { it.copy(report = null) }
    }

    /** Action send of message-report: the report, then the block when alsoBlock is on. */
    fun sendReport() {
        val room = room ?: return
        val report = _ui.value.report ?: return
        if (report.isSending) return
        _ui.update { it.copy(report = report.copy(isSending = true, error = false)) }
        val reason = report.reason.trim()
        scope.launch {
            val reported = runCatching { room.reportContent(report.eventId, reason.ifEmpty { null }) }.isSuccess
            if (!reported) {
                _ui.update { it.copy(report = report.copy(isSending = false, error = true)) }
                return@launch
            }
            if (report.alsoBlock) {
                // A failed block still counts the report as sent (spec message-report notes).
                runCatching { session.client.ignoreUser(report.senderId) }
            }
            _ui.update { it.copy(report = null) }
            show(TimelineNotice.REPORTED)
        }
    }

    // read-receipts

    /** Action openReaders: group only. */
    fun openReaders(rowId: String) {
        if (facts.isDm) return
        val readers = row(rowId)?.details?.receipt?.readersUpToHere?.takeIf { it.isNotEmpty() } ?: return
        _ui.update { it.copy(readersSheet = readers) }
    }

    /** Action closeReaders. */
    fun closeReaders() {
        _ui.update { it.copy(readersSheet = null) }
    }

    // typing-indicator

    private fun typingChanged(userIds: List<String>) {
        if (!sharesTyping()) {
            typingUserIds = emptyList()
        } else {
            typingUserIds = userIds.filter { it != session.userId }
            loadMembers(typingUserIds.toSet() - facts.members.keys)
        }
        updateTypingNames()
    }

    private fun updateTypingNames() {
        _ui.update { state -> state.copy(typingNames = typingUserIds.map { facts.members[it]?.name ?: chat.bipe.app.people.Person.name(it, null) }) }
    }

    private fun sendTyping(isTyping: Boolean) {
        val room = room ?: return
        if (!sharesTyping()) return
        if (isTyping) {
            typingSentAt = System.currentTimeMillis()
        } else {
            if (typingSentAt == null) return
            typingSentAt = null
        }
        scope.launch { runCatching { room.typingNotice(isTyping) } }
    }

    // Rows

    private fun item(rowId: String): TimelineItem? = items.firstOrNull { it.uniqueId().id == rowId }

    // handle-change-line

    /**
     * Spec handle-change-line: the cached changes of the room's members now, then a fetch of new ones.
     * A failed fetch keeps the cache and tries again on the next open.
     */
    private suspend fun loadHandleChanges(room: Room) {
        val store = handleChanges ?: return
        val members = GroupPeople.members(room, cachedOnly = true) ?: return
        val joined = members.filter { it.membership is MembershipState.Join }
        val newMembers = joined.filter { it.userId !in facts.members }
        val found = resolveHandles(newMembers.filter { chat.bipe.shared.BipeChatRowName.realName(it.displayName, it.userId) == null }.map { it.userId })
        val names = newMembers.associate { member ->
            member.userId to MemberInfo(chat.bipe.app.people.Person.name(member.userId, member.displayName, found[member.userId]), member.avatarUrl)
        }
        val roomMembers = joined.map { it.userId }.toSet()
        facts = facts.copy(roomMembers = roomMembers, members = facts.members + names, handleChanges = store.changes(roomMembers))
        scope.launch {
            store.changes.collect {
                facts = facts.copy(handleChanges = store.changes(facts.roomMembers))
                rebuild()
            }
        }
        scope.launch { store.refresh(roomMembers) }
    }

    private fun rebuild() {
        // Spec read-receipts: delivered acks and the read receipts switch count in a DM only.
        facts = facts.copy(
            deliveredEventIds = if (facts.isDm) DeliveredLog.eventIds(session.userId, roomId).toSet() else emptySet(),
            showsOthersRead = !facts.isDm || ReadReceiptSetting.isOn,
        )
        val built = TimelineRowBuilder.rows(items, facts, strings)
        _rows.value = built.rows
        _messages.value = built.rows.mapNotNull { it.message }
        noteSendOutcomes(_messages.value)
        if (built.hitStart) _reachedStart.value = true
        _inviterHint.value?.let { hint ->
            val messages = built.rows.mapNotNull { it.message }
            if (messages.any { it.isOwn && it.kind != TimelineMessage.Kind.UNSUPPORTED }) {
                greetings.clear()
                _inviterHint.value = null
            } else if (messages.any { it.senderId == hint.userId && it.kind != TimelineMessage.Kind.UNSUPPORTED }) {
                _inviterHint.value = null
            }
        }
        loadMembers(built.unknownUsers)
    }

    /** People names: the @handles of members without a real name, through the resolver's batched lookup. */
    private suspend fun resolveHandles(userIds: List<String>): Map<String, String> {
        val resolver = handles ?: return emptyMap()
        if (userIds.isEmpty()) return emptyMap()
        return coroutineScope {
            userIds.map { userId -> async { userId to resolver.resolve(userId) } }.awaitAll()
        }.mapNotNull { (userId, handle) -> handle?.let { userId to it } }.toMap()
    }

    /** Display names and avatars of members for receipts, reactions and typing. */
    private fun loadMembers(userIds: Set<String>) {
        val room = room ?: return
        val missing = userIds - membersLoading
        if (missing.isEmpty()) return
        membersLoading += missing
        scope.launch {
            val raw = missing.associateWith { userId ->
                runCatching { room.memberDisplayName(userId) }.getOrNull() to runCatching { room.memberAvatarUrl(userId) }.getOrNull()
            }
            val found = resolveHandles(raw.filter { chat.bipe.shared.BipeChatRowName.realName(it.value.first, it.key) == null }.keys.toList())
            val loaded = raw.mapValues { (userId, member) ->
                MemberInfo(chat.bipe.app.people.Person.name(userId, member.first, found[userId]), member.second)
            }
            facts = facts.copy(members = facts.members + loaded)
            updateTypingNames()
            rebuild()
        }
    }

    /**
     * peerAway: Room.member of the DM's other person; a leave or ban is LEFT, and a profile that is not found
     * (a deactivated account) is ACCOUNT_GONE. The profile lookup runs once per leave.
     */
    private suspend fun loadPeerAway(room: Room, peer: String?) {
        val member = peer?.let { runCatching { room.member(it) }.getOrNull() }
        if (peer == null || member == null) {
            _peerAway.value = PeerAway.NONE
            return
        }
        when (member.membership) {
            is MembershipState.Leave, is MembershipState.Ban -> {
                if (accountGoneChecked?.first != peer) accountGoneChecked = peer to accountIsGone(peer)
                _peerAway.value = if (accountGoneChecked?.second == true) PeerAway.ACCOUNT_GONE else PeerAway.LEFT
            }
            else -> {
                accountGoneChecked = null
                _peerAway.value = PeerAway.NONE
            }
        }
    }

    private suspend fun accountIsGone(userId: String): Boolean = try {
        session.client.getProfile(userId)
        false
    } catch (error: ClientException.MatrixApi) {
        error.kind is ErrorKind.NotFound
    } catch (error: CancellationException) {
        throw error
    } catch (error: Exception) {
        false
    }

    /**
     * Action inviteAgain of spec chat-timeline: Room.inviteUserById when the user may invite. In a DM created with
     * the DM power levels nobody may, so [createDm] makes a new DM; its room id comes back for the screen to open.
     */
    suspend fun inviteAgain(createDm: suspend (String) -> String): String? {
        val room = room ?: return null
        val peer = _peerUserId.value ?: return null
        if (_peerAway.value != PeerAway.LEFT || _invitingAgain.value) return null
        _invitingAgain.value = true
        return try {
            if (runCatching { room.getPowerLevels().canOwnUserInvite() }.getOrDefault(false)) {
                room.inviteUserById(peer)
                loadPeerAway(room, peer)
                null
            } else {
                createDm(peer)
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            show(TimelineNotice.INVITE_AGAIN_FAILED)
            null
        } finally {
            _invitingAgain.value = false
        }
    }

    // message-forward

    /**
     * The content JSON a forward of a row sends (spec message-forward send, bipe-chat/bipe#83): the original content with
     * the forward mark. null without the event JSON (a local echo), so that no copy goes out without its mark.
     */
    fun forwardContent(rowId: String): ForwardContent? {
        val event = item(rowId)?.asEvent() ?: return null
        val content = event.content as? TimelineItemContent.MsgLike ?: return null
        val message = (content.content.kind as? MsgLikeKind.Message)?.content ?: return null
        // The SDK has no typed access to Bipe's own content fields, so the debug JSON stays the source of the mark
        // (bipe-chat/bipe#1124).
        val debugInfo = runCatching { event.lazyProvider.debugInfo() }.getOrNull() ?: return null
        val json = BipeForwardMark.forwardedContentJson(debugInfo.originalJson, debugInfo.latestEditJson) ?: return null
        return ForwardContent(message, json)
    }

    /** The forward contents of rows, in timeline order (spec message-forward send). */
    fun forwardContents(rowIds: List<String>): List<ForwardContent> {
        val wanted = rowIds.toSet()
        return _rows.value.filter { it.id in wanted }.mapNotNull { forwardContent(it.id) }
    }

    /** The picker closed: null when cancelled, else the names of the chats that failed. */
    fun forwardClosed(failed: List<String>?) {
        val count = _ui.value.forwardingRowIds?.size ?: 0
        _ui.update { it.copy(forwardingRowIds = null) }
        // A sent forward ends selection mode; a cancelled picker keeps it.
        if (failed != null) cancelSelection()
        when {
            failed == null -> Unit
            failed.isEmpty() -> show(if (count > 1) TimelineNotice.SELECTION_FORWARDED else TimelineNotice.FORWARDED)
            else -> show(TimelineNotice.FORWARD_FAILED, failed.joinToString(", "))
        }
    }

    // message-forward selection (bipe-chat/bipe#860)

    /** A selectable row: a sent message that can be forwarded, or an own message the account can delete. */
    fun canSelect(row: TimelineRow): Boolean {
        val message = row.message ?: return false
        if (row.kind != TimelineRow.Kind.MESSAGE || message.sendState != TimelineMessage.SendState.SENT || row.details?.eventId == null) return false
        return forwardContent(row.id) != null || deletesInSelection(row)
    }

    private fun deletesInSelection(row: TimelineRow): Boolean {
        val message = row.message ?: return false
        return message.isOwn && message.sendState == TimelineMessage.SendState.SENT && row.details?.canDelete == true
    }

    /** The picked rows that are still in the timeline and selectable, in timeline order. */
    private fun selectedRows(): List<TimelineRow> {
        val picked = _ui.value.selection?.toSet() ?: return emptyList()
        return _rows.value.filter { it.id in picked && canSelect(it) }
    }

    /** Action startSelection: the mode starts with the long-pressed message picked. */
    fun startSelection(rowId: String) {
        val row = row(rowId) ?: return
        if (!acceptsMenuActions || !canSelect(row)) return
        _ui.update { it.copy(actionsRowId = null, selection = listOf(rowId)) }
    }

    /** Action toggleSelection: an 11th message shows the limit; removing the last one ends the mode. */
    fun toggleSelection(rowId: String) {
        val picked = _ui.value.selection ?: return
        val next = when {
            rowId in picked -> picked - rowId
            picked.size >= MESSAGE_SELECTION_LIMIT -> return show(TimelineNotice.SELECTION_LIMIT)
            row(rowId)?.let(::canSelect) == true -> picked + rowId
            else -> return
        }
        _ui.update { it.copy(selection = next.ifEmpty { null }) }
    }

    /** Action cancelSelection. */
    fun cancelSelection() {
        _ui.update { it.copy(selection = null, confirmsDeleteSelection = false) }
    }

    /** bipe_forward_action of the bar: on only when every picked message can be forwarded. */
    fun canForwardSelection(): Boolean {
        val picked = selectedRows()
        return picked.isNotEmpty() && picked.all { forwardContent(it.id) != null }
    }

    /** bipe_app_message_action_delete of the bar: on when one picked message is own and can be deleted. */
    fun canDeleteSelection(): Boolean = selectedRows().any(::deletesInSelection)

    /** Action forwardSelection: the picker opens with the picked messages. */
    fun forwardSelection() {
        if (!canForwardSelection()) return
        val rowIds = selectedRows().map { it.id }
        _ui.update { it.copy(forwardingRowIds = rowIds) }
    }

    /** Action deleteSelection: one dialog for all own picked messages. */
    fun askDeleteSelection() {
        if (canDeleteSelection()) _ui.update { it.copy(confirmsDeleteSelection = true) }
    }

    fun dismissDeleteSelection() {
        _ui.update { it.copy(confirmsDeleteSelection = false) }
    }

    /** The dialog of deleteSelection confirmed: deletes each own picked message for everyone, without a reason. */
    fun confirmDeleteSelection() {
        val targets = selectedRows().filter(::deletesInSelection).mapNotNull { item(it.id)?.asEvent() }
            .map { it.eventOrTransactionId to feedPostId(it) }
        cancelSelection()
        val timeline = timeline ?: return
        if (targets.isEmpty()) return
        scope.launch {
            val failed = targets.count { (target, postId) ->
                runCatching { timeline.redactEvent(target, null) }
                    .onSuccess { if (postId != null) deleteFeedPost(postId) }
                    .isFailure
            }
            if (failed > 0) show(TimelineNotice.SELECTION_DELETE_FAILED)
        }
    }

    /**
     * Rating prompt (standards/ratings.md): an own message of this device that went from sending to sent is a
     * satisfaction candidate, and one that failed starts the quiet window. Messages that load from the server never
     * show sending, so history gives no event.
     */
    private fun noteSendOutcomes(messages: List<TimelineMessage>) {
        for (message in messages) {
            if (!message.isOwn) continue
            when (message.sendState) {
                TimelineMessage.SendState.SENDING -> sendingIds.add(message.id)
                TimelineMessage.SendState.FAILED -> {
                    sendingIds.remove(message.id)
                    if (failedSendIds.add(message.id)) ChatRatingMoment.sendFailed()
                }
                TimelineMessage.SendState.SENT -> {
                    failedSendIds.remove(message.id)
                    if (sendingIds.remove(message.id)) ChatRatingMoment.messageSent()
                }
            }
        }
    }

    private fun show(notice: TimelineNotice, arg: String? = null) {
        if (notice in FAILURE_NOTICES) ChatRatingMoment.errorShown()
        _ui.update { it.copy(notice = notice, noticeArg = arg) }
        noticeJob?.cancel()
        noticeJob = scope.launch {
            delay(2000)
            _ui.update { it.copy(notice = null) }
        }
    }

    private companion object {
        /** The notices that tell the person an action failed. They start the quiet window of the rating prompt. */
        val FAILURE_NOTICES = setOf(
            TimelineNotice.PIN_FAILED, TimelineNotice.STICKER_SAVE_FAILED, TimelineNotice.REACTION_FAILED,
            TimelineNotice.EDIT_FAILED, TimelineNotice.DELETE_FAILED, TimelineNotice.INVITE_AGAIN_FAILED,
            TimelineNotice.KEEP_FAILED, TimelineNotice.FORWARD_FAILED, TimelineNotice.SELECTION_DELETE_FAILED,
            TimelineNotice.JUMP_FAILED, TimelineNotice.FEED_POST_FAILED,
        )
        const val HISTORY_PAGE: UShort = 20u
        /** Spec chat-timeline dayFocus: the events the day view loads around the first event of the day. */
        const val DAY_CONTEXT_EVENTS: UShort = 40u
        /** One loadHistory pages on until it adds this many message rows (state events give no rows). */
        const val HISTORY_FILL = 10
        /** The most pages one loadHistory requests. */
        const val HISTORY_PAGES_PER_LOAD = 5
        /** The tries of one page before the load stops: a fresh login can fail the first pages during the first sync. */
        const val HISTORY_TRIES = 3
        /** The pause after a failed load before the top of the list tries again. */
        const val HISTORY_RETRY_MS = 10_000L
        /** Spec message-reply openOriginal: at most 5 pages back. */
        const val ORIGINAL_SEARCH_PAGES = 5
        /** Spec typing-indicator: typing on at most once every 4 seconds. */
        const val TYPING_INTERVAL_MS = 4000L
        const val DRAFT_SAVE_DELAY_MS = 1000L
    }
}

/** The heroes of a group without m.room.name, for BipeChatRowName.resolve. null for a DM or a named group. */
internal fun groupHeroes(info: org.matrix.rustcomponents.sdk.RoomInfo, ownUserId: String): List<Pair<String, String?>>? {
    if (info.isDm || !info.rawName.isNullOrBlank()) return null
    return info.heroes.filter { it.userId != ownUserId }.map { it.userId to it.displayName }
}
