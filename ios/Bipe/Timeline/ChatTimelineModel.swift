// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

import BipeKit
import Combine
import Foundation
import MatrixRustSDK
import UIKit

/// Type TimelineMessage of spec chat-timeline, with the cause of spec message-undecryptable.
struct TimelineMessage: Identifiable, Equatable {
    enum Kind: Equatable {
        case text
        /// Image, video, file or sticker (spec timeline-media).
        case media
        /// Voice message or audio file (spec voice-message).
        case voice
        case undecryptable
        case poll
        /// m.location (spec location-view).
        case location
        /// MSC3489 live location share (spec location-view, live row).
        case liveLocation
        case unsupported
    }

    enum SendState: Equatable {
        case sent
        case sending
        case failed
    }

    /// Spec identity-change sendAnyway: the send queue held the message because of a member's identity.
    enum SendFailure: Equatable {
        /// QueueWedgeError identityViolations: users that were verified and are not any more.
        case identity(users: [String])
        /// QueueWedgeError insecureDevices: user ID to device IDs.
        case devices([String: [String]])
    }

    /// Bipe's grouping of the SDK UtdCause (spec message-undecryptable).
    enum UndecryptableCause: Equatable {
        case waiting
        case beforeJoined
        case historyNotOnThisPhone
        case notSharedWithThisPhone
        case unapprovedSenderDevice
    }

    var id: String
    var kind: Kind
    var body: String?
    var senderId: String
    var senderName: String
    /// Spec timeline-rows nameAmbiguous: another member of the room shows the same name (bipe-chat/bipe#825).
    var senderNameAmbiguous = false
    /// Spec timeline-rows: false only for the one other person of a DM. A room flagged direct can hold messages from people who left.
    var showsSender = true
    /// Spec chat-timeline senderRole: admin or moderator, groups only.
    var senderRole: GroupRole? = nil
    var isOwn: Bool
    var sentAt: Date
    var sendState: SendState
    /// sendState failed only.
    var sendFailure: SendFailure? = nil
    var cause: UndecryptableCause?
    /// Kind poll: the data of spec poll-detail.
    var poll: PollData?
    /// Kind media.
    var media: MediaMessage? = nil
    /// Kind voice.
    var voice: VoiceMessage? = nil
    /// Kind location.
    var location: LocationMessage? = nil
    /// Kind liveLocation.
    var live: LiveLocationMessage? = nil
    /// m.emote has a display prefix; body stays unchanged for edits and copying.
    var isEmote = false
    /// Native, sanitized text runs. The original body stays available to edit and copy.
    var richText: BipeMessageText? = nil
    /// Spec chat-timeline notes (ADR 0210): bipe_app_assistant_sent_label when the sender's assistant sent the message.
    var assistantLabel: String? = nil
    /// Spec chat-timeline forwardCount (bipe-chat/bipe#933): the count of the forward mark, 0 without one.
    var forwardCount = 0
    /// bipe-chat/bipe#1260: the post also went to the public feed (publicationOnly.feedPostKey): the bubble shows Público.
    var isPublicFeed = false
    /// Spec work-chat-bar notes (ADR 0284 point 19): bipe_chat_reply_by with the seat name, inside a work account only.
    var replyByLabel: String? = nil
}

/// A member whose assistant reads the chat (spec chat-timeline notes, bipe-chat/bipe#439).
struct AssistantReader: Identifiable, Equatable {
    /// The member's user ID.
    let id: String
    let name: String
}

/// Type MessageEdit of spec message-edit.
struct MessageEdit: Equatable {
    var rowId: String
    var originalText: String
}

/// State of spec message-report.
struct MessageReport: Equatable {
    var rowId: String
    var eventId: String
    var senderId: String
    var senderName: String
    var reason = ""
    var alsoBlock = false
    var isSending = false
    var error = false
}

/// One-time notices of the timeline specs.
enum TimelineNotice: Equatable {
    case copied
    case reactionFailed
    case editFailed
    case pinFailed
    case deleteFailed
    case reported
    case inviteAgainFailed
    case keepLimit
    case keepFailed
    case forwarded
    case forwardFailed(String)
    case selectionForwarded
    case selectionLimit
    case selectionDeleteFailed
    case stickerSaved
    case stickerSaveFailed
    /// Spec chat-timeline jumpToDate: the picked day has no message.
    case jumpEmpty
    case jumpFailed
    /// Spec composer send (bipe-chat/bipe#1260): the public copy failed, so nothing was sent.
    case feedPostFailed(String)

    /// A notice that tells the person an action failed. It starts the quiet window of the rating prompt.
    var isFailure: Bool {
        switch self {
        case .reactionFailed, .editFailed, .pinFailed, .deleteFailed, .inviteAgainFailed, .keepFailed, .forwardFailed,
             .selectionDeleteFailed, .stickerSaveFailed, .jumpFailed, .feedPostFailed:
            true
        case .copied, .reported, .keepLimit, .forwarded, .selectionForwarded, .selectionLimit, .stickerSaved, .jumpEmpty:
            false
        }
    }

    var text: String {
        switch self {
        case .feedPostFailed(let handle): BipeStrings.groupPublicFeedFailed(handle)
        case .jumpEmpty: BipeStrings.jumpToDateEmpty
        case .jumpFailed: BipeStrings.errorGeneric
        case .forwarded: BipeStrings.forwardDone
        case .forwardFailed(let names): BipeStrings.forwardFailed(names)
        case .selectionForwarded: BipeStrings.selectForwardDone
        case .selectionLimit: BipeStrings.selectLimit(String(ChatTimelineModel.selectionLimit))
        case .selectionDeleteFailed: BipeStrings.selectDeleteFailed
        case .stickerSaved: BipeStrings.stickerSaved
        case .stickerSaveFailed: BipeStrings.stickerSaveFailed
        case .copied: BipeStrings.appCopied
        case .keepLimit: BipeStrings.voiceKeepLimit(String(BipeRegistries.voiceMediaMaxKeptPerAccount))
        case .keepFailed: BipeStrings.errorGeneric
        case .reactionFailed: BipeStrings.appReactionFailed
        case .editFailed: BipeStrings.appMessageEditFailed
        case .pinFailed: BipeStrings.errorGeneric
        case .deleteFailed: BipeStrings.appMessageDeleteFailed
        case .reported: BipeStrings.appMessageReported
        case .inviteAgainFailed: BipeStrings.dmInviteAgainFailed
        }
    }
}

/// Specs chat-timeline, timeline-rows, message-actions, message-reply, message-reactions, message-edit,
/// message-delete, message-report, read-receipts and typing-indicator (bipe-shared product/screens).
@MainActor
final class ChatTimelineModel: ObservableObject {
    enum PeerAway: Equatable {
        case none
        case left
        case accountGone
    }

    static let historyPage: UInt16 = 20
    /// One loadHistory pages on until it adds this many message rows (state events give no rows).
    static let historyFill = 10
    /// The most pages one loadHistory requests.
    static let historyPagesPerLoad = 5
    /// The tries of one page before the load stops: a fresh login can fail the first pages during the first sync.
    static let historyTries = 3
    /// The pause after a failed load before the top of the list tries again.
    static let historyRetry: Duration = .seconds(10)
    /// Spec message-reactions notes: the quick reactions, in this order.
    static let quickReactions = BipeReactions.quickKeys
    /// Spec message-reply openOriginal: at most 5 pages back.
    static let originalSearchPages = 5
    /// Spec typing-indicator: typing on at most once every 4 seconds.
    static let typingInterval: TimeInterval = 4
    /// Spec message-forward selection: at most this many messages.
    nonisolated static let selectionLimit = 10

    // chat-timeline and timeline-rows
    @Published private(set) var roomName = BipeStrings.dmNoName
    /// The account's news room (NewsRoomMark, bipe-chat/bipe#978): the header shows the Bipe badge.
    @Published private(set) var isNewsRoom = false
    @Published private(set) var roomAvatarUrl: String?
    @Published private(set) var peerUserId: String?
    /// Spec chat-list notes, Group avatar: members shown when a group has no photo.
    @Published private(set) var avatarMembers: [Person] = []
    /// Spec chat-timeline peerAway (ADR 0141): the other person of a DM left, or the account is gone.
    @Published private(set) var peerAway: PeerAway = .none
    @Published private(set) var invitingAgain = false
    /// Spec chat-timeline theftMark: a valid theft statement for the other person of a DM, else nil.
    @Published private(set) var theftMark: BipeTheftStatement?
    private var theftTask: Task<Void, Never>?
    /// The person whose profile was checked for accountGone, so the lookup runs once per leave.
    private var accountGoneChecked: (userId: String, gone: Bool)?
    @Published private(set) var isGroup = false
    @Published private(set) var rows: [TimelineRow] = []
    @Published private(set) var isLoadingHistory = false
    @Published private(set) var reachedStart = false
    /// Goes up after each load that did not fail, so the view asks for the next page while the top is on screen.
    @Published private(set) var historyLoads = 0
    @Published private(set) var isDm = false
    @Published private(set) var isEncrypted = true
    /// Spec call: a call runs in the room (RoomInfo.hasRoomCall).
    @Published private(set) var hasCall = false
    /// Spec chat-timeline notes, upgraded groups (bipe#773): RoomInfo.successorRoom.
    @Published private(set) var successorRoomId: String?
    /// RoomInfo.predecessorRoom, with the old group's name.
    @Published private(set) var predecessor: (roomId: String, name: String)?
    /// A DM or a group that needs an invite, for the show-media setting (spec timeline-media).
    @Published private(set) var isPrivateRoom = true
    /// Spec timeline-media fromStranger (bipe-chat/bipe#827): a DM accepted from Pedidos whose other person is not a
    /// contact. Starts true for such a room, so no media loads before the contact check.
    @Published private(set) var fromStranger = false
    @Published var draft = ""
    // composer
    /// The pills in the draft, in order.
    @Published private(set) var mentions: [ComposerMention] = []
    /// @ suggestions in a group; empty hides the list.
    @Published private(set) var suggestions: [MentionSuggestion] = []
    /// mode recording: voice-recording replaces the field.
    @Published var recording: VoiceRecordingModel?
    /// false: the composer is off, with the reason bar instead.
    @Published private(set) var canPost = true
    /// Spec composer publicationClosed (bipe-chat/bipe#1263): the reason bar says how to comment.
    @Published private(set) var publicationClosed = false
    private var levelsAllowPost = true
    private var isPublicationOnly = false
    /// Spec composer feedHandle (bipe-chat/bipe#1260): this group posts to bipe.chat/@feedHandle and the user is an admin there.
    @Published private(set) var feedHandle: String?
    private var feedTask: Task<Void, Never>?
    private let feedApi = BipeAPIClient(baseURL: AppConfig.apiBaseURL)
    /// The poll row of attachment-picker. Never in a DM (ADR 0192).
    @Published private(set) var canPoll = true
    /// Spec message-pins (bipe#665): RoomPowerLevels.canOwnUserPinUnpin, groups only.
    @Published private(set) var canPin = false
    /// RoomInfo.pinnedEventIds.
    @Published private(set) var pinnedEventIds: Set<String> = []
    private let mentionDirectory = MentionDirectory()
    /// signup-done: the inviter while this chat has no first message (ADR 0034).
    @Published private(set) var inviterHint: BipeInviterGreeting?
    // message-actions
    @Published var actionsRowId: String?
    /// Spec message-forward: the messages the picker is open for.
    @Published var forwardingRowIds: [String]?
    /// Spec message-forward selection (bipe#860): the picked rows in tap order. nil while the mode is off.
    @Published private(set) var selection: [String]?
    /// Spec message-forward deleteSelection: the dialog is open.
    @Published var confirmsDeleteSelection = false
    /// Spec scam-warning money pause: one per message while this chat is open.
    @Published private(set) var moneyPause = BipeMoneyPause()
    // message-reply
    @Published private(set) var replyingTo: MessageReply?
    @Published private(set) var replyingToRowId: String?
    @Published private(set) var scrollTarget: String?
    @Published private(set) var highlightedRowId: String?
    // message-reactions
    @Published var pickerOpenFor: String?
    @Published var reactionSheet: MessageReaction?
    // message-edit
    @Published private(set) var editing: MessageEdit?
    @Published private(set) var isSavingEdit = false
    // message-delete
    @Published var confirmDeleteRowId: String?
    // message-report
    @Published var report: MessageReport?
    /// message-actions viewStickerPack: opens sticker-pack.
    @Published var openingStickerPack: StickerPackRef?
    // read-receipts
    @Published var readersSheet: [ReceiptReader]?
    // typing-indicator
    @Published private(set) var typingNames: [String] = []
    // One-time notices (copied, failures, reported).
    @Published private(set) var notice: TimelineNotice?
    /// Spec chat-timeline notes, assistant readers (ADR 0130, bipe-chat/bipe#439): the members whose assistant reads
    /// this chat, one persistent notice each. Empty shows nothing, also after a failed read.
    @Published private(set) var assistantReaders: [AssistantReader] = []
    private var readersTask: Task<Void, Never>?
    /// The reader marker state events in the loaded timeline; a change reads the room state again.
    private var readerMarkerCount = 0

    let roomId: String
    private let session: AccountSession
    private var room: Room?
    private(set) var timeline: Timeline?
    private var items: [TimelineItem] = []
    /// Row IDs of own messages that showed sending or failed in this life of the model (noteSendOutcomes).
    private var sendingIds: Set<String> = []
    private var failedSendIds: Set<String> = []
    /// Megolm sessions of undecryptable rows that already got their retries (retryUndecryptable).
    private var retriedUtdSessions: Set<String> = []
    private var utdRetryTask: Task<Void, Never>?
    private var handle: TaskHandle?
    private var typingHandle: TaskHandle?
    private var started = false
    private var acceptsMenuActions = true
    private var facts: RoomFacts
    private var membersLoading = Set<String>()
    private var keptDraft = ""
    private var typingSentAt: Date?
    private var typingUserIds: [String] = []
    private var handleChangesTask: Task<Void, Never>?
    private var factsTask: Task<Void, Never>?
    /// Reads the timeline diffs. Not the view's task: SwiftUI cancels that one when the screen goes off screen for a
    /// pushed screen or a cover, and start() runs once, so new messages would stop until the chat opened again.
    private var diffsTask: Task<Void, Never>?
    private var factsStale = false
    /// Spec read-receipts: a new delivered ack for this room rebuilds the ticks.
    private var deliveredChanges: AnyCancellable?
    private var lastReadEventId: String?
    private var noticeTask: Task<Void, Never>?
    /// The account's @ resolver (People names), set by the view before start. nil: names fall back to the cached @.
    var handles: BipeHandleResolver?
    /// Spec work-chat-bar reply: runs before a text send; false keeps the draft and sends nothing.
    var beforeSend: (@MainActor () async -> Bool)?
    /// true while beforeSend runs: send ignores a second tap until it ends.
    private var isClaimingSend = false
    /// Spec work-chat-bar reply: each message this device sent in this chat, once with its event ID.
    var onSent: (@MainActor (String) -> Void)?
    /// Spec work-chat-bar notes: event ID to bipe_chat_reply_by, set by the view from the notes room.
    var replyByLabels: [String: String] = [:] {
        didSet { if oldValue != replyByLabels { rebuild() } }
    }
    /// Unique IDs of local echoes seen in this model, and the event IDs already passed to onSent.
    private var localEchoIds: Set<String> = []
    private var sentEventIds: Set<String> = []

    /// Spec threads (bipe#667): the root event of the thread view; nil for the main timeline.
    let threadRoot: String?
    /// The thread the main timeline asks the view to open (spec threads openThread).
    @Published var openThreadRoot: String?
    /// Spec chat-timeline dayFocus (bipe-chat/bipe#828): the day view's event and day; nil for the main and thread timelines.
    let dayFocus: DayFocus?
    /// The day view the main timeline asks the view to open (action jumpToDate).
    @Published var openDay: DayFocus?
    /// Day view only: the newest events are loaded (paginateForwards hit the end).
    @Published private(set) var reachedEnd = false
    /// Goes up after each forward load that did not fail, so the view asks for the next while the bottom is on screen.
    @Published private(set) var newerLoads = 0
    private var isLoadingNewer = false
    private var dayScrolled = false

    /// The main timeline of the chat: not a thread view and not a day view.
    var isMainTimeline: Bool { threadRoot == nil && dayFocus == nil }

    init(session: AccountSession, roomId: String, threadRoot: String? = nil, dayFocus: DayFocus? = nil) {
        self.session = session
        self.roomId = roomId
        self.threadRoot = threadRoot
        self.dayFocus = dayFocus
        fromStranger = RequestRooms.contains(roomId)
        facts = RoomFacts(ownUserId: session.userId, isDm: false, isEncrypted: true, joinedMembers: 2,
                          canRedactOwn: true, canRedactOther: false, members: [:], replyLoadsTried: [])
    }

    deinit {
        handle?.cancel()
        utdRetryTask?.cancel()
        typingHandle?.cancel()
        diffsTask?.cancel()
        handleChangesTask?.cancel()
        theftTask?.cancel()
        readersTask?.cancel()
    }

    /// Spec typing-indicator sharesTyping: the presence setting (bipe_privacy_presence). On unless turned off.
    var sharesTyping: Bool {
        UserDefaults.standard.object(forKey: SettingsKeys.sharePresence) as? Bool ?? true
    }

    var canSend: Bool {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return false }
        if let editing {
            return !isSavingEdit && text != editing.originalText
        }
        return true
    }

    /// The messages of the rows, oldest first (polls read their data here).
    var messages: [TimelineMessage] {
        rows.compactMap(\.message)
    }

    func row(_ id: String?) -> TimelineRow? {
        guard let id else { return nil }
        return rows.first { $0.id == id }
    }

    func start() async {
        guard !started else { return }
        started = true
        // Rating prompt: a sheet that waits for its settle delay never lands over a chat that just opened.
        ChatRatingMoment.chatOpened()
        guard let room = try? session.client.getRoom(roomId: roomId) else { return }
        self.room = room
        // Spec threads notes: a group's main timeline hides thread replies; a DM shows them as plain messages.
        let isDmRoom = (try? await room.roomInfo())?.isDm ?? false
        let focus: TimelineFocus
        if let dayFocus {
            // Spec chat-timeline dayFocus: a focused timeline on the first event of the picked day.
            focus = .event(eventId: dayFocus.eventId, numContextEvents: 40,
                           threadMode: .automatic(hideThreadedEvents: !isDmRoom))
        } else {
            focus = threadRoot.map { .thread(rootEventId: $0) } ?? .live(hideThreadedEvents: !isDmRoom)
        }
        let configuration = TimelineConfiguration(focus: focus,
                                                  filter: .all,
                                                  internalIdPrefix: nil,
                                                  dateDividerMode: .daily,
                                                  trackReadReceipts: .messageLikeEvents,
                                                  // The UTD hook (UtdCounter, bipe-chat/bipe#1122) sees this timeline.
                                                  reportUtds: true)
        guard let timeline = try? await room.timelineWithConfiguration(configuration: configuration) else { return }
        self.timeline = timeline
        if let greeting = BipeInviteStore(userID: session.userId).inviterGreeting(),
           (try? session.client.getDmRoom(userId: greeting.userID))?.id() == roomId {
            inviterHint = greeting
        }
        await loadRoomFacts(room)
        deliveredChanges = NotificationCenter.default.publisher(for: DeliveredLog.changed)
            .compactMap { $0.userInfo?["roomId"] as? String }
            .filter { [roomId] in $0 == roomId }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.rebuild() }
        refreshAssistantReaders()
        // Action appear of spec composer: a saved newMessage draft fills the field.
        if draft.isEmpty, dayFocus == nil, let saved = await room.newMessageDraft(threadRoot: threadRoot) {
            draft = saved
        }
        if !facts.isDm {
            Task { [weak self] in
                guard let self else { return }
                await mentionDirectory.load(room: room, ownUserId: session.userId)
            }
        }
        await loadHandleChanges(room)
        watchTheftMark()
        let typing = TypingStream()
        typingHandle = room.subscribeToTypingNotifications(listener: typing)
        Task { [weak self] in
            for await userIds in typing.updates {
                self?.typingChanged(userIds)
            }
        }
        let stream = TimelineDiffStream()
        handle = await timeline.addListener(listener: stream)
        Task { [weak self] in await self?.loadHistory() }
        diffsTask = Task { [weak self] in
            for await diffs in stream.updates {
                guard let self else { return }
                for diff in diffs {
                    self.items.apply(diff.vectorDiff)
                }
                // The rows follow the SDK at once. The room facts can wait on the network (a DM peer's @handle,
                // the peer's membership), so they load after and build the rows again.
                self.rebuild()
                self.scrollToFocusedDay()
                self.refreshRoomFacts(room)
                self.noteReaderMarkers()
            }
        }
    }

    /// Called when the screen goes away: typing off (spec typing-indicator draftChanged).
    func resumeMenuActions() { acceptsMenuActions = true }

    func close() {
        acceptsMenuActions = false
        actionsRowId = nil
        pickerOpenFor = nil
        cancelSelection()
        sendTyping(false)
        leave()
    }

    /// Action leave of spec composer: keeps the draft on this device, or clears it.
    /// A room key that the notification extension received stays in the shared store: the SDK in this process is not
    /// told, so the row stays locked until the chat opens again (matrix-rust-sdk event cache redecryptor docs, issue
    /// matrix-org/matrix-rust-sdk#4445). Timeline.retryDecryption makes the SDK try those sessions again. It runs for
    /// a new undecryptable session after 2, 6 and 15 seconds, and for all of them when the app comes to the front.
    func retryUndecryptable() {
        guard let timeline else { return }
        let sessions = Self.utdSessionIds(items)
        if !sessions.isEmpty { timeline.retryDecryption(sessionIds: Array(sessions)) }
    }

    private func scheduleUtdRetries() {
        let fresh = Self.utdSessionIds(items).subtracting(retriedUtdSessions)
        guard !fresh.isEmpty else { return }
        retriedUtdSessions.formUnion(fresh)
        utdRetryTask?.cancel()
        utdRetryTask = Task { [weak self] in
            for delay in [2, 6, 15] as [UInt64] {
                try? await Task.sleep(nanoseconds: delay * 1_000_000_000)
                guard !Task.isCancelled, let self else { return }
                self.retryUndecryptable()
            }
        }
    }

    private static func utdSessionIds(_ items: [TimelineItem]) -> Set<String> {
        var sessions: Set<String> = []
        for item in items {
            guard let event = item.asEvent(), case .msgLike(let content) = event.content,
                  case .unableToDecrypt(let encrypted) = content.kind,
                  case .megolmV1AesSha2(let sessionId, _) = encrypted else { continue }
            sessions.insert(sessionId)
        }
        return sessions
    }

    func leave() {
        // The day view has no composer: it never keeps or clears the chat's draft.
        guard let room, editing == nil, dayFocus == nil else { return }
        let text = draft
        Task { [threadRoot] in await room.keepDraft(text, threadRoot: threadRoot) }
    }

    /// The room, for spec call.
    var matrixRoom: Room? { room }

    /// The client, for upload-preview and sticker-picker.
    var client: Client { session.client }
    /// Expiry and keep state of this account's voice messages (ADR 0164).
    var voiceMedia: VoiceMediaStore { VoiceMediaStore.store(for: session) }

    /// The reply target for a media, voice or sticker send; the reply bar closes.
    func takeReplyEventId() -> String? {
        let eventId = replyingTo?.eventId
        replyingTo = nil
        replyingToRowId = nil
        return eventId
    }

    /// Loads the room facts off the timeline update path, then builds the rows again. One load at a time;
    /// a change during a load runs one more.
    private func refreshRoomFacts(_ room: Room) {
        factsStale = true
        guard factsTask == nil else { return }
        factsTask = Task { [weak self] in
            while let self, self.factsStale {
                self.factsStale = false
                await self.loadRoomFacts(room)
                self.rebuild()
            }
            self?.factsTask = nil
        }
    }

    private func loadRoomFacts(_ room: Room) async {
        var creators: [String] = []
        if let info = try? await room.roomInfo() {
            creators = info.creators ?? []
            facts.isDm = info.isDm
            facts.joinedMembers = Int(info.joinedMembersCount)
            isGroup = !info.isDm && !info.isSpace
            let peer = info.isDm ? info.heroes.first(where: { $0.userId != session.userId }) : nil
            facts.dmPeerId = peer?.userId
            var peerHandle: String?
            if let peer, BipeChatRowName.realName(peer.displayName, userID: peer.userId) == nil {
                peerHandle = await handles?.resolve(peer.userId)
            }
            isNewsRoom = NewsRoomMark.roomId(for: session.userId) == info.id
            roomName = isNewsRoom ? BipeStrings.newsRoomName
                : BipeChatRowName.resolve(roomID: info.id, sdkName: info.displayName, peerName: peer?.displayName,
                                          peerID: peer?.userId, unnamed: BipeStrings.dmNoName,
                                          dmRoomName: info.isDm ? info.rawName : nil, peerHandle: peerHandle,
                                          groupHeroes: Self.groupHeroes(of: info, ownUserId: session.userId))
            roomAvatarUrl = info.isDm ? peer?.avatarUrl : info.avatarUrl
            peerUserId = peer?.userId
            avatarMembers = Person.groupAvatarMembers(of: info, ownUserId: session.userId)
            hasCall = info.hasRoomCall
            successorRoomId = info.successorRoom?.roomId
            if let old = room.predecessorRoom()?.roomId, predecessor?.roomId != old {
                let name = (try? session.client.getRoom(roomId: old))?.displayName()?.nilIfBlank
                predecessor = (old, name ?? BipeStrings.groupCommonNoRoomName)
            }
            pinnedEventIds = Set(info.pinnedEventIds)
            await loadPeerAway(room, peer: peer?.userId)
        }
        if let state = try? await room.latestEncryptionState() {
            facts.isEncrypted = state != .notEncrypted
        }
        if let powerLevels = try? await room.getPowerLevels() {
            facts.canRedactOwn = powerLevels.canOwnUserRedactOwn()
            facts.canRedactOther = powerLevels.canOwnUserRedactOther()
            levelsAllowPost = powerLevels.canOwnUserSendMessage(message: .roomMessage)
            canPoll = !facts.isDm && powerLevels.canOwnUserSendMessage(message: .pollStart)
            canPin = !facts.isDm && powerLevels.canOwnUserPinUnpin()
            facts.roles = facts.isDm ? [:] : GroupRole.staff(levels: powerLevels.userPowerLevels(), creators: creators)
            updateCanPost()
        }
        isDm = facts.isDm
        isEncrypted = facts.isEncrypted
        isPrivateRoom = room.isPublic() != true
    }

    /// Spec timeline-media fromStranger: the contact check of the DM's other person (contacts).
    func checkFromStranger(peerIsContact: Bool) {
        fromStranger = RequestRooms.contains(roomId) && !peerIsContact
    }

    // MARK: chat-timeline

    /// Action loadHistory: back-paginates 20 events at a time until the rows have historyFill more messages,
    /// at most maxPages pages. A failed page is tried again. After a failed load it waits historyRetry, then
    /// changes historyLoads so the top of the list tries again. Does nothing at the start or while a load runs.
    func loadHistory(maxPages: Int = ChatTimelineModel.historyPagesPerLoad) async {
        guard let timeline, !reachedStart, !isLoadingHistory else { return }
        isLoadingHistory = true
        defer { isLoadingHistory = false }
        let before = messages.count
        for _ in 0..<maxPages {
            guard let hitStart = await paginateBackwards(timeline) else {
                // Without a new historyLoads the header task keeps its id and history stops loading.
                try? await Task.sleep(for: Self.historyRetry)
                if !Task.isCancelled { historyLoads += 1 }
                return
            }
            if hitStart {
                reachedStart = true
                break
            }
            // The new items reach rows through the timeline listener, so this count can lag one page.
            if messages.count - before >= Self.historyFill { break }
        }
        historyLoads += 1
    }

    /// Day view only: one page of newer events at the bottom (spec chat-timeline dayFocus), tried historyTries times.
    func loadNewer() async {
        guard dayFocus != nil, let timeline, !reachedEnd, !isLoadingNewer else { return }
        isLoadingNewer = true
        defer { isLoadingNewer = false }
        for attempt in 1...Self.historyTries {
            if let hitEnd = try? await timeline.paginateForwards(numEvents: Self.historyPage) {
                if hitEnd { reachedEnd = true }
                newerLoads += 1
                return
            }
            if attempt < Self.historyTries {
                try? await Task.sleep(for: .seconds(attempt))
            }
        }
    }

    /// Action jumpToDate (bipe-chat/bipe#828): the first event of the day from the homeserver, then a scroll when the
    /// loaded rows reach that day, else the day view.
    func jumpToDate(_ day: Date) async {
        let calendar = Calendar.current
        let start = calendar.startOfDay(for: day)
        guard let next = calendar.date(byAdding: .day, value: 1, to: start) else { return }
        let found: (eventId: String, sentAt: Date)?
        do {
            found = try await TimestampToEvent.first(client: session.client, roomId: roomId, onOrAfter: start)
        } catch {
            show(.jumpFailed)
            return
        }
        guard let found, found.sentAt < next else {
            show(.jumpEmpty)
            return
        }
        if TimelineDays.reaches(start, in: rows, reachedStart: reachedStart),
           let target = TimelineDays.firstRow(onOrAfter: start, in: rows) {
            scrollTarget = target.id
            return
        }
        openDay = DayFocus(eventId: found.eventId, day: start)
    }

    /// Day view: once the first rows are in, the list goes to the first row of the picked day.
    private func scrollToFocusedDay() {
        guard let dayFocus, !dayScrolled,
              let target = TimelineDays.firstRow(onOrAfter: dayFocus.day, in: rows) else { return }
        dayScrolled = true
        scrollTarget = target.id
    }

    /// One page back, tried historyTries times. nil when every try failed.
    private func paginateBackwards(_ timeline: Timeline) async -> Bool? {
        for attempt in 1...Self.historyTries {
            if let hitStart = try? await timeline.paginateBackwards(numEvents: Self.historyPage) {
                return hitStart
            }
            if attempt < Self.historyTries {
                try? await Task.sleep(for: .seconds(attempt))
            }
        }
        return nil
    }

    /// Action editDraft, with typing-indicator draftChanged.
    func editDraft(_ text: String) {
        draft = text
        guard editing == nil else { return }
        // Spec composer editText: pills that left the text go; an @word in a group filters the members.
        mentions = ComposerMarkdown.mentions(mentions, in: text)
        if !isDm, let query = ComposerMarkdown.mentionQuery(text) {
            suggestions = mentionDirectory.suggestions(query, everyoneLabel: BipeStrings.appComposerMentionEveryone, handles: handles)
        } else {
            suggestions = []
        }
        let isBlank = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if isBlank {
            sendTyping(false)
        } else if typingSentAt.map({ Date().timeIntervalSince($0) >= Self.typingInterval }) ?? true {
            sendTyping(true)
        }
    }

    /// Action send (chat-timeline), sendReply (message-reply) or saveEdit (message-edit).
    func send() async {
        if editing != nil {
            await saveEdit()
            return
        }
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let timeline, !text.isEmpty, !isClaimingSend else { return }
        if let beforeSend {
            // The draft stays in the field while the work-chat claim runs over the network. Before this guard a
            // second tap in that window read the same draft and sent the message twice (web: the claiming ref).
            isClaimingSend = true
            let goes = await beforeSend()
            isClaimingSend = false
            guard goes else { return }
        }
        // Spec composer send (bipe-chat/bipe#1260): a top-level post of a group that posts to a public feed goes to the
        // feed first. A failure keeps the draft and sends nothing, so the group and the page never differ.
        var feedPost: BipeFeedPost?
        if let feedHandle, replyingTo == nil, threadRoot == nil, !isClaimingSend {
            isClaimingSend = true
            feedPost = try? await withFeedToken { (token: String) async throws(BipeAPIError) -> BipeFeedPost in
                try await self.feedApi.publishFeedPost(text: text, accessToken: token)
            }
            isClaimingSend = false
            guard feedPost != nil else {
                show(.feedPostFailed(feedHandle))
                return
            }
        }
        // Spec composer send: Markdown with the pills as matrix.to links, then the mentions.
        let content = ComposerMarkdown.content(text: text, mentions: mentions)
        draft = ""
        mentions = []
        suggestions = []
        if let room { Task { [threadRoot] in try? await room.clearComposerDraft(threadRoot: threadRoot) } }
        sendTyping(false)
        BipeHaptics.play(.tap)
        if let replyingTo {
            self.replyingTo = nil
            replyingToRowId = nil
            try? await timeline.sendReply(msg: content, eventId: replyingTo.eventId)
        } else if let feedPost {
            do {
                _ = try await timeline.sendWithExtraContent(msg: content, extraContentJson: BipeFeedPostMark.extraContentJson(post: feedPost))
            } catch {
                await deleteFeedPost(id: feedPost.id)
            }
        } else {
            _ = try? await timeline.send(msg: content)
        }
    }

    /// Spec composer feedHandle: asks the API whether this group posts to a public feed, in a publication-only group on
    /// the main timeline. Any failure means no feed.
    private func refreshFeedHandle() {
        feedTask?.cancel()
        guard isPublicationOnly, threadRoot == nil, dayFocus == nil, !facts.isDm else {
            feedHandle = nil
            return
        }
        feedTask = Task { [weak self, roomId] in
            guard let self else { return }
            let room = try? await self.withFeedToken { (token: String) async throws(BipeAPIError) -> BipeFeedRoom in
                try await self.feedApi.feedRoom(roomId: roomId, accessToken: token)
            }
            if !Task.isCancelled { self.feedHandle = room?.handle }
        }
    }

    /// The feed post of a message that carries the mark (bipe-chat/bipe#1260), from the event JSON.
    private func feedPostId(_ event: EventTimelineItem) -> String? {
        BipeFeedPostMark.postId(eventJson: event.lazyProvider.debugInfo().originalJson)
    }

    /// Deletes the public copy. A failure is silent: the group message is the one people see first.
    private func deleteFeedPost(id: String) async {
        _ = try? await withFeedToken { (token: String) async throws(BipeAPIError) in
            try await self.feedApi.deleteFeedPost(id: id, accessToken: token)
        }
    }

    private func withFeedToken<T>(_ operation: @MainActor (String) async throws(BipeAPIError) -> T) async throws(BipeAPIError) -> T {
        try await BipeAPIClient.withTokenRetry(accessToken: { self.session.accessToken() }, operation)
    }

    /// Action pickSuggestion of spec composer: the @word becomes a pill.
    func pickSuggestion(_ suggestion: MentionSuggestion) {
        let inserted = ComposerMarkdown.insert(suggestion, into: draft, everyoneLabel: BipeStrings.appComposerMentionEveryone)
        mentions.append(inserted.mention)
        draft = inserted.text
        suggestions = []
    }

    /// Action startRecording of spec composer.
    func startRecording() {
        guard let timeline, recording == nil, let model = try? VoiceRecordingModel(timeline: timeline, replyToEventId: takeReplyEventId()) else { return }
        recording = model
    }

    /// The action of the inviter hint (spec signup-done notes): sends bipe_inviter_greeting.
    func sendGreeting() async {
        guard let timeline,
              let content = try? messageEventContentNew(msgtype: .text(content: TextMessageContent(body: BipeStrings.inviterGreeting, formatted: nil)))
        else { return }
        _ = try? await timeline.send(msg: content)
    }

    /// Action retrySend: sends a failed own message again. A message held for an identity change is sent anyway
    /// (spec identity-change sendAnyway).
    func retrySend(id: String) async {
        guard let handle = item(id)?.asEvent()?.lazyProvider.getSendHandle() else { return }
        switch row(id)?.message?.sendFailure {
        case .identity(let users)?:
            try? await room?.withdrawVerificationAndResend(userIds: users, sendHandle: handle)
        case .devices(let devices)?:
            try? await room?.ignoreDeviceTrustAndResend(devices: devices, sendHandle: handle)
        case nil:
            try? await handle.tryResend()
        }
    }

    /// Action cancelUpload of spec timeline-media: cancels the send of own media and removes the row.
    func cancelUpload(id: String) async {
        guard let handle = item(id)?.asEvent()?.lazyProvider.getSendHandle() else { return }
        _ = try? await handle.abort()
    }

    // MARK: timeline-rows

    /// Action markAsRead: a read receipt for the newest event, while the newest rows are on screen. Public, except in a
    /// DM while the read receipts switch is off (ADR 0222).
    func markAsRead() async {
        guard let timeline, dayFocus == nil, UIApplication.shared.applicationState == .active,
              let newest = await timeline.latestEventId(), newest != lastReadEventId else { return }
        lastReadEventId = newest
        try? await timeline.markAsRead(receiptType: ReadReceiptSetting.receiptType(isDm: facts.isDm))
    }

    // MARK: message-actions

    /// Action open: date, notice and deleted rows have no sheet.
    func openActions(rowId: String) {
        guard acceptsMenuActions, let row = self.row(rowId), row.kind == .message || row.kind == .undecryptable,
              showsReactions(row) || !actions(for: row).isEmpty else { return }
        BipeHaptics.play(.hold)
        actionsRowId = rowId
    }

    /// The actions that apply to a row (spec message-actions notes).
    func actions(for row: TimelineRow) -> [MessageAction] {
        guard let message = row.message else { return [] }
        if row.kind == .undecryptable {
            // Undecryptable rows have no MessageDetails. Resolve the original SDK event instead.
            let eventId = item(row.id)?.asEvent().flatMap { TimelineRowBuilder.eventId($0) }
            let isSent = message.sendState == .sent && eventId != nil
            return !message.isOwn && isSent ? [.report] : []
        }
        let isSent = message.sendState == .sent && row.details?.eventId != nil
        guard row.kind == .message, let details = row.details else { return [] }
        return MessageAction.allCases.filter { action in
            switch action {
            case .reply: details.canReply && isSent && !publicationClosed
            // Spec threads: groups only, not inside a thread view, not a reply that is in a thread already.
            case .replyInThread: !isDm && threadRoot == nil && isSent && !details.inThread
            case .edit: details.canEdit && !publicationClosed
            // Spec message-edit removeCaption (bipe#668).
            case .removeCaption: details.canEdit && message.media?.caption?.nilIfBlank != nil
            // Media copies its caption, voice its transcript (specs timeline-media, voice-message).
            case .copy: message.kind == .text || message.media?.caption?.nilIfBlank != nil || message.voice?.transcript != nil
            // Spec message-actions notes (bipe-chat/bipe#666): sent messages in a group, never in a DM (ADR 0141).
            case .copyLink: isGroup && isSent
            // Spec message-pins: groups only, sent messages.
            case .pin: canPin && isSent && !pinnedEventIds.contains(details.eventId ?? "")
            case .unpin: canPin && isSent && pinnedEventIds.contains(details.eventId ?? "")
            // Spec message-forward notes: sent messages of kind message; no stickers or polls.
            case .forward: isSent && forwardContent(rowId: row.id) != nil
            case .select: canSelect(row)
            // Spec message-actions notes (bipe#670): every sent sticker.
            case .saveSticker: isSent && message.media?.kind == .sticker
            // A sent sticker with stickerPackField (spec message-actions notes, ADR 0205).
            case .viewStickerPack: isSent && message.media?.stickerPack != nil
            // Spec message-actions notes (ADR 0164): sent voice messages whose audio is still on the server.
            case .keepAudio: keepable(message, isSent: isSent) && voiceMedia.kept[message.voice!.source.url] == nil
            case .unkeepAudio: message.voice.map { voiceMedia.kept[$0.source.url] != nil } ?? false
            case .retry: message.isOwn && message.sendState == .failed
            case .delete: details.canDelete || (message.isOwn && !isSent)
            case .report: !message.isOwn && isSent
            }
        }
    }

    private func keepable(_ message: TimelineMessage, isSent: Bool) -> Bool {
        guard let voice = message.voice, voice.isVoice, isSent else { return false }
        return !VoiceMediaExpiry.shared.isExpired(voice)
    }

    /// Spec message-actions showsReactions: messages that take reactions (message-reactions notes).
    func showsReactions(_ row: TimelineRow) -> Bool {
        row.kind == .message && row.details?.eventId != nil && row.message?.sendState == .sent
    }

    /// Spec scam-warning startPause: the first time the card of a money kind shows.
    func startMoneyPause(rowId: String, kind: ScamWarningKind) {
        guard BipeMoneyPause.applies(to: kind), moneyPause.start(id: rowId, kind: kind) else { return }
        // Screen readers hear the countdown once, at the start (spec scam-warning notes).
        UIAccessibility.post(notification: .announcement,
                             argument: BipeStrings.pauseCountdown(String(BipeRegistries.scamMoneyPauseSeconds)))
    }

    /// Seconds before Copiar works again on this row (0: no pause).
    func pauseSecondsLeft(rowId: String, now: Date = .now) -> Int {
        moneyPause.secondsLeft(id: rowId, now: now)
    }

    /// The menu title of an action: the countdown for a paused copy.
    func menuTitle(_ action: MessageAction, rowId: String) -> String {
        if action == .edit, let media = row(rowId)?.message?.media {
            return media.caption?.nilIfBlank == nil ? BipeStrings.captionAdd : BipeStrings.captionEdit
        }
        if action == .retry, row(rowId)?.message?.sendFailure != nil { return BipeStrings.identityChangeSendAnyway }
        let left = action == .copy ? pauseSecondsLeft(rowId: rowId) : 0
        return left > 0 ? BipeStrings.pauseCountdown(String(left)) : action.menuTitle
    }

    /// Action choose.
    func choose(_ action: MessageAction, rowId: String) {
        actionsRowId = nil
        guard acceptsMenuActions, let current = row(rowId), actions(for: current).contains(action) else { return }
        switch action {
        case .reply: startReply(rowId: rowId)
        case .replyInThread: openThreadRoot = current.details?.eventId
        case .edit: startEdit(rowId: rowId)
        case .removeCaption: Task { await removeCaption(rowId: rowId) }
        case .copy:
            guard pauseSecondsLeft(rowId: rowId) == 0 else { return }
            UIPasteboard.general.string = row(rowId)?.message?.body
            BipeHaptics.play(.tap)
            show(.copied)
        case .copyLink:
            guard let room, let eventId = current.details?.eventId else { return }
            Task {
                // A link that the SDK cannot make shows nothing (spec message-actions notes).
                guard let link = try? await room.matrixToEventPermalink(eventId: eventId) else { return }
                UIPasteboard.general.string = link
                BipeHaptics.play(.tap)
                show(.copied)
            }
        case .keepAudio, .unkeepAudio:
            guard let url = current.message?.voice?.source.url else { return }
            let store = voiceMedia
            Task {
                if action == .unkeepAudio {
                    if await !store.unkeep(url: url) { self.show(.keepFailed) }
                    return
                }
                switch await store.keep(url: url, reason: .kept) {
                case .done: BipeHaptics.play(.tap)
                case .limit: self.show(.keepLimit)
                case .failed: self.show(.keepFailed)
                }
            }
        case .forward: forwardingRowIds = [rowId]
        case .select: startSelection(rowId: rowId)
        case .pin, .unpin:
            guard let timeline, let eventId = current.details?.eventId else { return }
            Task {
                do {
                    if action == .pin {
                        _ = try await timeline.pinEvent(eventId: eventId)
                    } else {
                        _ = try await timeline.unpinEvent(eventId: eventId)
                    }
                    BipeHaptics.play(.tap)
                } catch {
                    show(.pinFailed)
                }
            }
        case .saveSticker:
            guard let sticker = current.message?.media, let packClient = StickerPickerModel.packClient(client) else { return }
            Task {
                do {
                    _ = try await packClient.saveToUserPack(url: sticker.source.url, width: sticker.width, height: sticker.height,
                                                            mimeType: sticker.mimeType, size: nil)
                    BipeHaptics.play(.tap)
                    show(.stickerSaved)
                } catch {
                    show(.stickerSaveFailed)
                }
            }
        case .viewStickerPack: openingStickerPack = current.message?.media?.stickerPack
        case .retry: Task { await retrySend(id: rowId) }
        case .delete: askDelete(rowId: rowId)
        case .report: openReport(rowId: rowId)
        }
    }

    // MARK: message-reply

    /// Action startReply: also runs from a swipe on the message. Keeps the draft.
    func startReply(rowId: String) {
        guard let row = self.row(rowId), let details = row.details, details.canReply,
              let eventId = details.eventId, let message = row.message else { return }
        if editing != nil { cancelEdit() }
        replyingTo = MessageReply(eventId: eventId, state: .ready,
                                  senderName: message.isOwn ? BipeStrings.appYou : message.senderName,
                                  preview: message.body)
        replyingToRowId = rowId
    }

    /// Spec drafts edit: an assistant draft becomes the composer text, with message-reply for its replyTo.
    func takeAssistantDraft(body: String, replyTo: String?) async {
        if editing != nil { cancelEdit() }
        editDraft(body)
        guard let replyTo else { return }
        if let row = rows.first(where: { $0.details?.eventId == replyTo }), let message = row.message {
            replyingTo = MessageReply(eventId: replyTo, state: .ready,
                                      senderName: message.isOwn ? BipeStrings.appYou : message.senderName,
                                      preview: message.body)
            replyingToRowId = row.id
        } else if let event = try? await timeline?.getEventTimelineItemByEventId(eventId: replyTo) {
            var preview: String?
            if case .msgLike(let content) = event.content, case .message(let message) = content.kind { preview = message.body }
            replyingTo = MessageReply(eventId: replyTo, state: .ready,
                                      senderName: event.isOwn ? BipeStrings.appYou : event.senderProfile.displayName(or: event.sender),
                                      preview: preview)
            replyingToRowId = nil
        } else {
            replyingTo = MessageReply(eventId: replyTo, state: .unavailable)
            replyingToRowId = nil
        }
    }

    /// Action cancelReply: the draft stays.
    func cancelReply() {
        replyingTo = nil
        replyingToRowId = nil
    }

    /// Action openOriginal: scrolls to the original, back-paginating at most 5 pages to find it.
    func openOriginal(eventId: String) async {
        for page in 0...Self.originalSearchPages {
            if let target = rows.first(where: { $0.details?.eventId == eventId }) {
                scrollTarget = target.id
                highlightedRowId = target.id
                try? await Task.sleep(for: .seconds(1.5))
                if highlightedRowId == target.id { highlightedRowId = nil }
                return
            }
            guard page < Self.originalSearchPages, !reachedStart else { return }
            await loadHistory(maxPages: 1)
            // The new items reach rows through the timeline listener.
            try? await Task.sleep(for: .milliseconds(300))
        }
    }

    func scrolledToTarget() {
        scrollTarget = nil
    }

    /// Action loadReply: asks the SDK once for the original of a quote that came on screen without details.
    func loadReply(rowId: String) async {
        guard let timeline, let details = row(rowId)?.details, let reply = details.reply,
              reply.state == .loading, let eventId = details.eventId,
              !facts.replyLoadsTried.contains(reply.eventId) else { return }
        facts.replyLoadsTried.insert(reply.eventId)
        try? await timeline.fetchDetailsForEvent(eventId: eventId)
        rebuild()
    }

    // MARK: message-reactions

    /// Action toggle: adds or removes this account's reaction with that key.
    func toggleReaction(rowId: String, key: String) async {
        guard let timeline, let event = item(rowId)?.asEvent() else { return }
        BipeHaptics.play(.tick)
        do {
            _ = try await timeline.toggleReaction(itemId: event.eventOrTransactionId, key: key)
        } catch {
            show(.reactionFailed)
        }
    }

    /// Action react of message-actions: toggle, then the sheet closes.
    func react(rowId: String, key: String) {
        guard acceptsMenuActions, let current = row(rowId), showsReactions(current) else { return }
        actionsRowId = nil
        Task { await toggleReaction(rowId: rowId, key: key) }
    }

    /// Action moreReactions of message-actions.
    func moreReactions(rowId: String) {
        guard acceptsMenuActions, let current = row(rowId), showsReactions(current) else { return }
        actionsRowId = nil
        pickerOpenFor = rowId
    }

    /// A chosen emoji of the picker runs toggle.
    func pickEmoji(_ key: String) {
        guard let rowId = pickerOpenFor else { return }
        pickerOpenFor = nil
        Task { await toggleReaction(rowId: rowId, key: key) }
    }

    /// Action openSenders: a long press on a pill.
    func openSenders(rowId: String, key: String) {
        reactionSheet = row(rowId)?.details?.reactions.first { $0.key == key }
    }

    // MARK: message-edit

    /// Action startEdit: the message text goes into the composer, the unsent draft is kept aside. Ends a reply first.
    func startEdit(rowId: String) {
        guard let row = self.row(rowId), row.details?.canEdit == true, let message = row.message,
              let body = message.media.map({ $0.caption ?? "" }) ?? message.body else { return }
        cancelReply()
        if editing == nil { keptDraft = draft }
        sendTyping(false)
        editing = MessageEdit(rowId: rowId, originalText: body)
        draft = body
    }

    /// Action cancelEdit: puts the kept draft back.
    func cancelEdit() {
        editing = nil
        draft = keptDraft
        keptDraft = ""
    }

    /// Action saveEdit.
    func saveEdit() async {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let editing, let timeline, canSend, let event = item(editing.rowId)?.asEvent() else { return }
        let newContent: EditedContent
        if row(editing.rowId)?.message?.media != nil {
            // A caption (bipe#668).
            newContent = .mediaCaption(caption: text, formattedCaption: nil, mentions: nil)
        } else {
            guard let content = try? messageEventContentNew(msgtype: .text(content: TextMessageContent(body: text, formatted: nil))) else { return }
            newContent = .roomMessage(content: content)
        }
        isSavingEdit = true
        defer { isSavingEdit = false }
        do {
            try await timeline.edit(eventOrTransactionId: event.eventOrTransactionId, newContent: newContent)
            cancelEdit()
        } catch {
            show(.editFailed)
        }
    }

    /// Action removeCaption of spec message-edit: no question.
    func removeCaption(rowId: String) async {
        guard let timeline, let event = item(rowId)?.asEvent() else { return }
        do {
            try await timeline.edit(eventOrTransactionId: event.eventOrTransactionId,
                                    newContent: .mediaCaption(caption: nil, formattedCaption: nil, mentions: nil))
        } catch {
            show(.editFailed)
        }
    }

    // MARK: message-delete

    /// Action askDelete: an own message that is not sent yet is dropped without the question.
    func askDelete(rowId: String) {
        guard let message = row(rowId)?.message else { return }
        if message.isOwn, message.sendState != .sent {
            Task {
                if let handle = item(rowId)?.asEvent()?.lazyProvider.getSendHandle() {
                    _ = try? await handle.abort()
                }
            }
            return
        }
        confirmDeleteRowId = rowId
    }

    /// Action confirmDelete: deletes for everyone, without a reason.
    func confirmDelete(rowId: String) async {
        confirmDeleteRowId = nil
        guard let timeline, let event = item(rowId)?.asEvent() else { return }
        let postId = feedPostId(event)
        do {
            try await timeline.redactEvent(eventOrTransactionId: event.eventOrTransactionId, reason: nil)
            if let postId { await deleteFeedPost(id: postId) }
        } catch {
            show(.deleteFailed)
        }
    }

    // MARK: message-report

    private func openReport(rowId: String) {
        guard let message = row(rowId)?.message, let event = item(rowId)?.asEvent(),
              let eventId = TimelineRowBuilder.eventId(event) else { return }
        report = MessageReport(rowId: rowId, eventId: eventId, senderId: message.senderId, senderName: message.senderName)
    }

    /// Action send of message-report: the report, then the block when alsoBlock is on.
    func sendReport() async {
        guard let room, var report = self.report, !report.isSending else { return }
        report.isSending = true
        report.error = false
        self.report = report
        let reason = report.reason.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try await room.reportContent(eventId: report.eventId, reason: reason.isEmpty ? nil : reason)
        } catch {
            report.isSending = false
            report.error = true
            self.report = report
            return
        }
        if report.alsoBlock {
            // A failed block still counts the report as sent (spec message-report notes).
            try? await session.client.ignoreUser(userId: report.senderId)
        }
        self.report = nil
        show(.reported)
    }

    // MARK: read-receipts

    /// Action openReaders: group only.
    func openReaders(rowId: String) {
        guard !isDm, let receipt = row(rowId)?.details?.receipt, !receipt.readersUpToHere.isEmpty else { return }
        readersSheet = receipt.readersUpToHere
    }

    // MARK: typing-indicator

    private func typingChanged(_ userIds: [String]) {
        guard sharesTyping else {
            typingNames = []
            return
        }
        typingUserIds = userIds.filter { $0 != session.userId }
        typingNames = typingUserIds.map { facts.members[$0]?.name ?? BipeChatRowName.person(userID: $0, displayName: nil, handle: nil) }
        loadMembers(Set(typingUserIds).subtracting(facts.members.keys))
    }

    private func sendTyping(_ isTyping: Bool) {
        guard let room, sharesTyping else { return }
        if isTyping {
            typingSentAt = Date()
        } else {
            guard typingSentAt != nil else { return }
            typingSentAt = nil
        }
        Task { try? await room.typingNotice(isTyping: isTyping) }
    }

    // MARK: Rows

    private func item(_ rowId: String) -> TimelineItem? {
        items.first { $0.uniqueId().id == rowId }
    }

    // MARK: message-forward

    /// The content JSON a forward of a row sends (spec message-forward send, bipe-chat/bipe#83): the original content with
    /// the forward mark. nil without the event JSON (a local echo), so that no copy goes out without its mark.
    func forwardContent(rowId: String) -> ForwardContent? {
        guard let event = item(rowId)?.asEvent(),
              case .msgLike(let content) = event.content,
              case .message(let message) = content.kind else { return nil }
        // The SDK has no typed access to Bipe's own content fields, so the debug JSON stays the source of the mark
        // (bipe-chat/bipe#1124).
        let debugInfo = event.lazyProvider.debugInfo()
        guard let json = BipeForwardMark.forwardedContentJson(originalJson: debugInfo.originalJson, latestEditJson: debugInfo.latestEditJson) else { return nil }
        return ForwardContent(message: message, contentJson: json)
    }

    /// The forward contents of rows, in timeline order (spec message-forward send).
    func forwardContents(rowIds: [String]) -> [ForwardContent] {
        let wanted = Set(rowIds)
        return rows.filter { wanted.contains($0.id) }.compactMap { forwardContent(rowId: $0.id) }
    }

    /// The picker closed: nil when cancelled, else the names of the chats that failed.
    func forwardClosed(failed: [String]?) {
        let count = forwardingRowIds?.count ?? 0
        forwardingRowIds = nil
        guard let failed else { return }
        // A sent forward ends selection mode; a cancelled picker keeps it.
        cancelSelection()
        if failed.isEmpty {
            BipeHaptics.play(.tap)
            show(count > 1 ? .selectionForwarded : .forwarded)
        } else {
            show(.forwardFailed(failed.joined(separator: ", ")))
        }
    }

    // MARK: message-forward selection (bipe#860)

    /// A selectable row: a sent message that can be forwarded, or an own message the account can delete.
    func canSelect(_ row: TimelineRow) -> Bool {
        guard row.kind == .message, let message = row.message, message.sendState == .sent,
              row.details?.eventId != nil else { return false }
        return forwardContent(rowId: row.id) != nil || deletesInSelection(row)
    }

    private func deletesInSelection(_ row: TimelineRow) -> Bool {
        row.message?.isOwn == true && row.message?.sendState == .sent && row.details?.canDelete == true
    }

    /// The picked rows that are still in the timeline and selectable, in timeline order.
    private var selectedRows: [TimelineRow] {
        guard let selection else { return [] }
        let picked = Set(selection)
        return rows.filter { picked.contains($0.id) && canSelect($0) }
    }

    /// Action startSelection: the mode starts with the long-pressed message picked.
    func startSelection(rowId: String) {
        guard acceptsMenuActions, let row = row(rowId), canSelect(row) else { return }
        actionsRowId = nil
        selection = [rowId]
    }

    /// Action toggleSelection: an 11th message shows the limit; removing the last one ends the mode.
    func toggleSelection(rowId: String) {
        guard var picked = selection else { return }
        if let index = picked.firstIndex(of: rowId) {
            picked.remove(at: index)
        } else if picked.count >= Self.selectionLimit {
            show(.selectionLimit)
            return
        } else if let row = row(rowId), canSelect(row) {
            picked.append(rowId)
        } else {
            return
        }
        BipeHaptics.play(.tick)
        selection = picked.isEmpty ? nil : picked
    }

    /// Action cancelSelection.
    func cancelSelection() {
        selection = nil
        confirmsDeleteSelection = false
    }

    /// bipe_forward_action of the bar: on only when every picked message can be forwarded.
    var canForwardSelection: Bool {
        let picked = selectedRows
        return !picked.isEmpty && picked.allSatisfy { forwardContent(rowId: $0.id) != nil }
    }

    /// bipe_app_message_action_delete of the bar: on when one picked message is own and can be deleted.
    var canDeleteSelection: Bool {
        selectedRows.contains { deletesInSelection($0) }
    }

    /// Action forwardSelection: the picker opens with the picked messages.
    func forwardSelection() {
        guard canForwardSelection else { return }
        forwardingRowIds = selectedRows.map(\.id)
    }

    /// Action deleteSelection: one dialog for all own picked messages.
    func askDeleteSelection() {
        guard canDeleteSelection else { return }
        confirmsDeleteSelection = true
    }

    /// The dialog of deleteSelection confirmed: deletes each own picked message for everyone, without a reason.
    func confirmDeleteSelection() async {
        let events = selectedRows.filter { deletesInSelection($0) }.compactMap { item($0.id)?.asEvent() }
        let targets = events.map { (id: $0.eventOrTransactionId, postId: feedPostId($0)) }
        cancelSelection()
        guard let timeline, !targets.isEmpty else { return }
        var failed = false
        for target in targets {
            do {
                try await timeline.redactEvent(eventOrTransactionId: target.id, reason: nil)
                if let postId = target.postId { await deleteFeedPost(id: postId) }
            } catch {
                failed = true
            }
        }
        if failed { show(.selectionDeleteFailed) }
    }

    // MARK: theftMark

    /// Asks for the DM partner's theft mark when the chat opens, then every checkMinutes while it stays open.
    private func watchTheftMark() {
        theftTask?.cancel()
        theftTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.checkTheftMark()
                try? await Task.sleep(for: .seconds(TheftMarkChecks.interval))
            }
        }
    }

    private func checkTheftMark() async {
        guard isDm, let peer = peerUserId else {
            theftMark = nil
            return
        }
        let statement = await TheftMarkChecks.statement(for: peer, session: session)
        // The chat may have changed partner while the call ran.
        if peerUserId == peer {
            theftMark = statement
        }
    }

    /// bipe_theft_message_marker: a message of the marked partner sent from stolen_at minus markedMessageMinutes on.
    func showsTheftMarker(_ message: TimelineMessage) -> Bool {
        guard let theftMark, !message.isOwn, message.senderId == theftMark.sub else { return false }
        return message.sentAt >= theftMark.markerStart
    }

    // MARK: assistant readers

    /// Spec chat-timeline notes, assistant readers (ADR 0130, bipe-chat/bipe#439): reads the room state from the
    /// server (the SDK has no call for a custom state event) and runs assistantReaders. Called when the chat opens,
    /// when the app comes to the foreground and when a reader marker reaches the timeline. A failed read shows nothing.
    func refreshAssistantReaders() {
        guard threadRoot == nil, let room else { return }
        readersTask?.cancel()
        readersTask = Task { [weak self, session, roomId] in
            let state = try? await ServerRoomState.json(client: session.client, roomId: roomId)
            if !Task.isCancelled, let self, let isOn = BipeGroupPublication.isOn(stateJson: state) {
                self.isPublicationOnly = isOn
                self.updateCanPost()
                self.refreshFeedHandle()
            }
            var readers: [AssistantReader] = []
            for userId in BipeAssistantSend.readers(stateJson: state) {
                let name = ((try? await room.memberDisplayName(userId: userId)) ?? nil)?.nilIfBlank
                readers.append(AssistantReader(id: userId, name: name ?? BipeWebLink.localpart(of: userId)))
            }
            guard !Task.isCancelled, let self else { return }
            if self.assistantReaders != readers { self.assistantReaders = readers }
        }
    }

    /// Spec composer canPost and publicationClosed. A thread view stays open. Staff has a level of 50 or more, or is a creator.
    private func updateCanPost() {
        publicationClosed = isPublicationOnly && !facts.isDm && threadRoot == nil && facts.roles[session.userId] == nil
        canPost = levelsAllowPost && !publicationClosed
    }

    /// The marker and the publication-only mode are room state: when the count of these events in the timeline changes, the state is read again.
    private func noteReaderMarkers() {
        let count = items.reduce(into: 0) { count, item in
            if let event = item.asEvent(), case .state(_, .custom(let eventType)) = event.content,
               eventType == BipeAssistantSend.readerEventType || eventType == BipeGroupPowerLevels.publicationOnlyEvent {
                count += 1
            }
        }
        guard count != readerMarkerCount else { return }
        readerMarkerCount = count
        refreshAssistantReaders()
    }

    // MARK: handle-change-line

    /// Spec handle-change-line: the cached changes of the room's members now, then a fetch of new ones.
    /// A failed fetch keeps the cache and tries again on the next open.
    private func loadHandleChanges(_ room: Room) async {
        let store = HandleChangeStores.store(for: session)
        guard let members = await GroupPeople.members(of: room, cachedOnly: true) else { return }
        let joined = members.filter { $0.membership == .join }
        facts.roomMembers = Set(joined.map(\.userId))
        let newMembers = joined.filter { facts.members[$0.userId] == nil }
        let found = await resolveHandles(of: newMembers.filter { BipeChatRowName.realName($0.displayName, userID: $0.userId) == nil }.map(\.userId))
        for member in newMembers where facts.members[member.userId] == nil {
            facts.members[member.userId] = (BipeChatRowName.person(userID: member.userId, displayName: member.displayName,
                                                                   handle: found[member.userId]), member.avatarUrl)
        }
        facts.handleChanges = store.changes(for: facts.roomMembers)
        handleChangesTask = Task { [weak self] in
            for await _ in store.changesPublisher.values {
                guard let self else { return }
                self.facts.handleChanges = store.changes(for: self.facts.roomMembers)
                self.rebuild()
            }
        }
        let userIds = facts.roomMembers
        Task { await store.refresh(userIDs: userIds) }
    }

    private func rebuild() {
        // Spec read-receipts: delivered acks and the read receipts switch count in a DM only.
        facts.deliveredEventIds = facts.isDm ? Set(DeliveredLog.eventIds(userId: session.userId, roomId: roomId)) : []
        facts.showsOthersRead = !facts.isDm || ReadReceiptSetting.isOn
        trackSentEchoes()
        let built = TimelineRowBuilder.rows(items: items, facts: facts)
        noteSendOutcomes(built.rows.compactMap(\.message))
        var builtRows = built.rows
        if !replyByLabels.isEmpty {
            for index in builtRows.indices where builtRows[index].message?.isOwn == true {
                if let eventId = builtRows[index].details?.eventId, let label = replyByLabels[eventId] {
                    builtRows[index].message?.replyByLabel = label
                }
            }
        }
        rows = builtRows
        scheduleUtdRetries()
        if built.hitStart {
            reachedStart = true
        }
        if let hint = inviterHint {
            let messages = built.rows.compactMap(\.message)
            if messages.contains(where: { $0.isOwn && $0.kind != .unsupported }) {
                BipeInviteStore(userID: session.userId).setInviterGreeting(nil)
                inviterHint = nil
            } else if messages.contains(where: { $0.senderId == hint.userID && $0.kind != .unsupported }) {
                inviterHint = nil
            }
        }
        loadMembers(built.unknownUsers)
    }

    /// Rating prompt (standards/ratings.md): an own message of this device that went from sending to sent is a
    /// satisfaction candidate, and one that failed starts the quiet window. Messages that load from the server
    /// never show sending, so history gives no event.
    private func noteSendOutcomes(_ messages: [TimelineMessage]) {
        for message in messages where message.isOwn {
            switch message.sendState {
            case .sending:
                sendingIds.insert(message.id)
            case .failed:
                sendingIds.remove(message.id)
                if failedSendIds.insert(message.id).inserted { ChatRatingMoment.sendFailed() }
            case .sent:
                failedSendIds.remove(message.id)
                if sendingIds.remove(message.id) != nil { ChatRatingMoment.messageSent() }
            }
        }
    }

    /// Spec work-chat-bar reply: a local echo of this device that got its event ID goes to onSent once. Remote events
    /// from the account's other devices have no local echo here.
    private func trackSentEchoes() {
        guard let onSent else { return }
        for item in items {
            guard let event = item.asEvent(), event.isOwn else { continue }
            let uniqueId = item.uniqueId().id
            var sentEventId: String?
            switch event.eventOrTransactionId {
            case .transactionId:
                localEchoIds.insert(uniqueId)
                if case .sent(let eventId)? = event.localSendState { sentEventId = eventId }
            case .eventId(let eventId):
                if localEchoIds.contains(uniqueId) { sentEventId = eventId }
            }
            guard let eventId = sentEventId else { continue }
            localEchoIds.remove(uniqueId)
            if sentEventIds.insert(eventId).inserted { onSent(eventId) }
        }
    }

    /// Display names and avatars of members for receipts, reactions and typing.
    private func loadMembers(_ userIds: Set<String>) {
        let missing = userIds.subtracting(membersLoading)
        guard let room, !missing.isEmpty else { return }
        membersLoading.formUnion(missing)
        Task {
            var loaded: [String: (name: String?, avatarUrl: String?)] = [:]
            for userId in missing {
                let name = (try? await room.memberDisplayName(userId: userId)) ?? nil
                let avatarUrl = (try? await room.memberAvatarUrl(userId: userId)) ?? nil
                loaded[userId] = (name, avatarUrl)
            }
            let found = await resolveHandles(of: loaded.filter { BipeChatRowName.realName($0.value.name, userID: $0.key) == nil }.map(\.key))
            for (userId, member) in loaded {
                facts.members[userId] = (BipeChatRowName.person(userID: userId, displayName: member.name, handle: found[userId]),
                                         member.avatarUrl)
            }
            typingNames = typingUserIds.map { facts.members[$0]?.name ?? BipeChatRowName.person(userID: $0, displayName: nil, handle: nil) }
            rebuild()
        }
    }

    /// People names: the @handles of members without a real name, through the resolver's batched lookup.
    private func resolveHandles(of userIds: [String]) async -> [String: String] {
        guard let handles, !userIds.isEmpty else { return [:] }
        return await withTaskGroup(of: (String, String?).self) { group in
            for userId in userIds {
                group.addTask { (userId, await handles.resolve(userId)) }
            }
            var found: [String: String] = [:]
            for await (userId, handle) in group {
                if let handle { found[userId] = handle }
            }
            return found
        }
    }

    /// The heroes of a group without m.room.name, for BipeChatRowName.resolve. nil for a DM or a named group.
    nonisolated static func groupHeroes(of info: RoomInfo, ownUserId: String) -> [(userID: String, displayName: String?)]? {
        guard !info.isDm, (info.rawName ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return info.heroes.filter { $0.userId != ownUserId }.map { ($0.userId, $0.displayName) }
    }

    /// peerAway: Room.member of the DM's other person; a leave or ban is left, and a profile that is not found
    /// (a deactivated account) is accountGone. The profile lookup runs once per leave.
    private func loadPeerAway(_ room: Room, peer: String?) async {
        guard let peer, let member = try? await room.member(userId: peer) else {
            peerAway = .none
            return
        }
        switch member.membership {
        case .leave, .ban:
            if accountGoneChecked?.userId != peer {
                accountGoneChecked = (peer, await Self.accountIsGone(peer, client: session.client))
            }
            peerAway = accountGoneChecked?.gone == true ? .accountGone : .left
        default:
            accountGoneChecked = nil
            peerAway = .none
        }
    }

    private static func accountIsGone(_ userId: String, client: Client) async -> Bool {
        do {
            _ = try await client.getProfile(userId: userId)
            return false
        } catch let error as ClientError {
            if case .MatrixApi(kind: .notFound, code: _, msg: _, details: _) = error { return true }
            return false
        } catch {
            return false
        }
    }

    /// Action inviteAgain of spec chat-timeline: Room.inviteUserById when the user may invite. In a DM created with
    /// the DM power levels nobody may, so `createDM` makes a new DM; its room id comes back for the screen to open.
    func inviteAgain(createDM: (String) async throws -> String) async -> String? {
        guard peerAway == .left, !invitingAgain, let room, let peer = peerUserId else { return nil }
        invitingAgain = true
        defer { invitingAgain = false }
        do {
            if let powerLevels = try? await room.getPowerLevels(), powerLevels.canOwnUserInvite() {
                try await room.inviteUserById(userId: peer)
                await loadPeerAway(room, peer: peer)
                return nil
            }
            return try await createDM(peer)
        } catch {
            show(.inviteAgainFailed)
            return nil
        }
    }

    private func show(_ notice: TimelineNotice) {
        if notice.isFailure { ChatRatingMoment.errorShown() }
        self.notice = notice
        noticeTask?.cancel()
        noticeTask = Task {
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { self.notice = nil }
        }
    }
}
