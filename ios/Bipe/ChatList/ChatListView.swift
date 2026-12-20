// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

import BipeKit
import Combine
import MatrixRustSDK
import Phosphor
import SwiftUI

private enum RequestInboxRoute: Hashable { case inbox }

/// The root of the detail column: an action from the list replaces it; screens inside the detail push onto `path`.
private enum ChatDetail: Hashable {
    case room(String)
    case requests
    case people(PeopleRoute)
    /// Spec interno, with the room to open first.
    case interno(String?)
}

/// Spec chat-list, one scope: Conversas or Grupos (ADR 0053), or both in one list for a company account (spec app-tabs).
struct ChatListView: View {
    @ObservedObject private var model: ChatListModel
    @ObservedObject private var archive: ChatArchiveModel
    @State private var showingArchived = false
    /// State reorderingFavourites of spec chat-list.
    @State private var reorderingFavourites = false
    /// State muralEnabled of spec chat-list: the setting of this account on this device (ADR 0246).
    @AppStorage private var muralEnabled: Bool
    /// State muralShowsList of spec chat-list.
    @State private var muralShowsList = false
    @StateObject private var mural: MuralModel
    @ObservedObject private var notifications = NotificationActions.shared
    @StateObject private var handle: HandlePickModel
    @StateObject private var recovery: RecoveryReminderModel
    @State private var showsRecoveryEmail = false
    // Spec pin-reminder (bipe-chat/bipe#202).
    @StateObject private var pinReminder: PinReminderModel
    @StateObject private var settings: SettingsModel
    @State private var showsPinReminder = false
    @State private var showsPinChange = false
    // Specs bring-people and bring-people-reminder (bipe-chat/bipe#752).
    @StateObject private var bringPeople: BringPeopleModel
    @State private var showsBringPeople = false
    @State private var bringShare: BipeInviteShare?
    @StateObject private var requests: ChatRequestsModel
    @StateObject private var banner: RemoteBannerModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    /// Spec encryption-status: one model per account, owned by AppTabsView, which also presents its sheet.
    @ObservedObject private var encryption: EncryptionStatusModel
    @StateObject private var people: PeopleService
    /// One selection for both layouts. A wide window shows it beside the list; a narrow one pushes it.
    /// A change of window size keeps the same detail, timeline and path.
    @State private var detail: ChatDetail?
    /// The message the open chat scrolls to (spec room-link-open, bipe-chat/bipe#666). Any other detail clears it.
    @State private var focusEventId: String?
    /// Spec chat-row-actions sendMedia: the open chat shows the photo picker. Any other detail clears it.
    @State private var startAttachment: AttachmentChoice?
    @State private var path = NavigationPath()
    @State private var compactColumn: NavigationSplitViewColumn
    @State private var showsHandlePick = false
    @State private var openingLink: String?
    /// queue-customer from the counter QR code (https://bipe.chat/@handle?fila).
    @State private var openingQueue: String?
    /// A group link waiting for room-link-open.
    @State private var openingRoomLink: RoomLink?
    @State private var openingGroupLink: GroupLinkCode?
    /// A pack link (spec sticker-pack).
    @State private var openingPack: StickerPackRef?
    @State private var newGroupWith: [Person]?
    @State private var notificationsRoom: String?
    @State private var groupDetailsRoom: String?
    private let scope: ChatScope
    private let api: BipeAPIClient
    @State private var showingInvites = false
    @State private var creatingGroup = false
    @State private var deletingDm: String?
    @ObservedObject private var cleared = ClearedChatsStore.shared
    /// Spec drafts openList: the list of the assistant drafts, from the chat list toolbar while drafts exist.
    @ObservedObject private var assistantDrafts = AssistantDraftsStore.shared
    @State private var showsDrafts = false
    /// Spec work-chats (ADR 0284 phase A): the filters and who has each customer chat, with two or more people.
    @ObservedObject private var workQueue = WorkQueueStore.shared
    /// Spec interno (ADR 0284 phase B): the member sessions, for the row and its pushes.
    @ObservedObject private var interno = InternoSessions.shared
    @StateObject private var cards: FirstListCardsModel
    @StateObject private var asks: AccountAsksModel
    @State private var showsProfileEdit = false
    @State private var shareItem: ShareItem?
    private struct ShareItem: Identifiable {
        let url: URL
        var id: URL { url }
    }

    /// initialRoomId: the chat to open at once (signup-done opens the chat with the inviter).
    init(model: ChatListModel, scope: ChatScope, api: BipeAPIClient, encryption: EncryptionStatusModel,
         initialRoomId: String? = nil) {
        self.api = api
        _muralEnabled = AppStorage(wrappedValue: false, MuralSetting.key(userId: model.session.userId))
        _mural = StateObject(wrappedValue: MuralModel(chatList: model))
        _model = ObservedObject(wrappedValue: model)
        _archive = ObservedObject(wrappedValue: model.archive)
        _handle = StateObject(wrappedValue: HandlePickModel(api: api, session: model.session))
        _recovery = StateObject(wrappedValue: RecoveryReminderModel(api: api, session: model.session))
        _pinReminder = StateObject(wrappedValue: PinReminderModel(session: model.session))
        _bringPeople = StateObject(wrappedValue: BringPeopleModel(session: model.session, api: api))
        _settings = StateObject(wrappedValue: SettingsModel(session: model.session, api: api))
        let people = PeopleService(session: model.session, api: api, media: model.media)
        _requests = StateObject(wrappedValue: ChatRequestsModel(session: model.session, api: api, people: people))
        _banner = StateObject(wrappedValue: RemoteBannerModel(api: api))
        _encryption = ObservedObject(wrappedValue: encryption)
        _people = StateObject(wrappedValue: people)
        _detail = State(initialValue: initialRoomId.map(ChatDetail.room))
        _compactColumn = State(initialValue: initialRoomId == nil ? .sidebar : .detail)
        _cards = StateObject(wrappedValue: FirstListCardsModel(userId: model.session.userId))
        _asks = StateObject(wrappedValue: AccountAsksModel(session: model.session))
        self.scope = scope
    }

    var body: some View {
        NavigationSplitView(preferredCompactColumn: $compactColumn) {
            content
                .background(BipeColor.surfaceBase.ignoresSafeArea())
                .navigationTitle(scope == .grupos ? BipeStrings.tabGroups : BipeStrings.appChatListTitle)
                .navigationSplitViewColumnWidth(min: 300, ideal: 360, max: 420)
                .toolbar {
                    // No account avatar here: Você shows the current account (MZ decision 25 Oct 2026, spec chat-list).
                    ToolbarItem(placement: .topBarTrailing) {
                        CreateGroupButton(createGroup: { creatingGroup = true }, invite: { showingInvites = true })
                    }
                    if assistantDrafts.userId == model.session.userId, !assistantDrafts.drafts.isEmpty {
                        ToolbarItem(placement: .topBarLeading) {
                            Button(BipeStrings.appDraftsTitle) { showsDrafts = true }
                        }
                    }
                }
        } detail: {
            NavigationStack(path: $path) {
                detailRoot
                    .navigationDestination(for: String.self) { roomId in
                        timeline(roomId)
                    }
                    .navigationDestination(for: RequestInboxRoute.self) { _ in
                        requestsScreen
                    }
                    .navigationDestination(for: PeopleRoute.self) { route in
                        peopleScreen(route)
                    }
            }
        }
        .navigationSplitViewStyle(.balanced)
        .onChange(of: compactColumn) { _, column in
            // Back from the detail on a narrow window: nothing stays selected underneath.
            if column == .sidebar && horizontalSizeClass == .compact { closeDetail() }
        }
        .groupHost(session: model.session, api: api, media: model.media, openChat: openChat, closeChat: closeDetail,
                   creatingGroup: $creatingGroup, deletingDm: $deletingDm, showingInvites: $showingInvites)
        .accessibilityIdentifier(BipeScreen.chatList.rawValue)
        // Rating prompt (standards/ratings.md): the list shows again after a chat; a list error starts the quiet window.
        .chatListRatingMoments(chatIsOpen: detail != nil,
                               failed: model.readActionFailed || model.favouriteFailed || archive.failed || requests.error)
        .task {
            if scope != .grupos {
                await handle.load()
                await recovery.load()
                await bringPeople.load()
                await asks.load()
                openBringPeopleIfDue()
                await loadWork()
            }
        }
        .onChange(of: detail) { _, next in
            if next == nil { openBringPeopleIfDue() }
        }
        .task { await requests.start() }
        .onReceive(model.$chats) { requests.rememberDmPartners($0) }
        .onReceive(model.$hasUndecryptable) { if $0 { encryption.noteUndecryptable() } }
        .task { await banner.refresh() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task {
                    await banner.refresh()
                    await requests.refreshTrust()
                    if scope != .grupos {
                        await recovery.load()
                        await bringPeople.load()
                        await asks.load()
                        await loadWork()
                    }
                    pinReminder.refresh()
                }
            }
        }
        .environment(\.bipeBrandMarks, people.brandMarks)
        .environment(\.bipeCompanySeals, people.seals)
        .environment(\.bipeHandles, people.handles)
        .onAppear { people.start() }
        .sheet(isPresented: $showsDrafts) {
            AssistantDraftsList(store: assistantDrafts, userId: model.session.userId) { openChat($0) }
        }
        .sheet(isPresented: $showsHandlePick) {
            HandlePickView(model: handle)
        }
        .sheet(isPresented: $showsProfileEdit, onDismiss: { Task { await asks.load() } }) {
            NavigationStack { ProfileEditView(people: people) }
        }
        .sheet(item: $shareItem) { item in
            ShareSheet(items: [item.url]).ignoresSafeArea()
        }
        .sheet(isPresented: $showsPinReminder) {
            PinReminderView(session: model.session, api: api, onResult: { pinReminder.checked($0) },
                            changePin: { Task { try? await Task.sleep(for: .milliseconds(500)); showsPinChange = true } })
        }
        .sheet(isPresented: $showsBringPeople, onDismiss: { Task { await bringPeople.load() } }) {
            BringPeopleView(model: bringPeople,
                            openChat: { openChat($0) },
                            openPerson: { show(.people(.person(userId: $0, fromDm: false))) },
                            openInvites: { Task { try? await Task.sleep(for: .milliseconds(500)); showingInvites = true } })
        }
        .sheet(item: $bringShare) { item in
            ShareSheet(items: [item.message]).ignoresSafeArea()
        }
        .sheet(isPresented: $showsPinChange) {
            NavigationStack { PinChangeView(model: settings) }
        }
        .sheet(isPresented: $showsRecoveryEmail) {
            RecoveryEmailAddView(api: api, session: model.session, current: recovery.account?.email,
                                 pending: recovery.account?.emailPending, pinSet: recovery.account?.pinSet ?? false) {
                Task { await recovery.load() }
            }
        }
        .sheet(item: Binding(get: { openingLink.map(HandleLink.init) }, set: { openingLink = $0?.handle })) { link in
            ProfileLinkOpenView(people: people, handle: link.handle,
                                openPerson: { show(.people(.person(userId: $0, fromDm: false))) },
                                openOwnLink: { show(.people(.profileLink)) })
        }
        .sheet(item: $openingRoomLink) { link in
            RoomLinkOpenView(session: model.session, link: link, media: model.media) { openMessage($0, eventId: $1) }
        }
        .sheet(item: $openingGroupLink) { link in
            GroupLinkOpenView(session: model.session, link: link) { openChat($0) }
        }
        .sheet(item: $openingPack) { pack in
            StickerPackView(model: StickerPackModel(ref: pack, client: model.session.client, handles: people.handles),
                            loader: model.media) { openingPack = nil }
        }
        .sheet(item: Binding(get: { openingQueue.map(HandleLink.init) }, set: { openingQueue = $0?.handle })) { link in
            QueueCustomerView(api: model.session.business(api), business: link.handle, close: { _ in openingQueue = nil })
        }
        // person-profile: group-create with the person picked, chat-notifications and dm-delete for the DM.
        .sheet(item: Binding(get: { newGroupWith.map(PeoplePick.init) }, set: { newGroupWith = $0?.people })) { pick in
            GroupCreateView(session: model.session, media: model.media, people: pick.people) { roomId, _ in
                openChat(roomId)
            }
        }
        .sheet(item: Binding(get: { notificationsRoom.map(RoomSheetId.init) }, set: { notificationsRoom = $0?.id })) { room in
            NavigationStack { ChatNotificationsView(session: model.session, roomId: room.id) }
        }
        .sheet(item: Binding(get: { groupDetailsRoom.map(RoomSheetId.init) }, set: { groupDetailsRoom = $0?.id })) { room in
            NavigationStack {
                GroupDetailsView(session: model.session, media: model.media, roomId: room.id)
                    .id(model.session.userId)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button(BipeStrings.appClose) { groupDetailsRoom = nil } } }
            }
        }
        // invite-signed-in: the inviter's chat or profile-link-open, in the Conversas list.
        .onReceive(TabsLinks.shared.$link.compactMap { $0 }) { link in
            guard scope != .grupos else { return }
            TabsLinks.shared.link = nil
            switch link {
            case .chat(let roomId): openChat(roomId)
            case .profile(let handle): openingLink = handle
            case .person(let userId): show(.people(.person(userId: userId, fromDm: false)))
            case .queue(let handle): openingQueue = handle
            case .room(let link): openingRoomLink = link
            case .groupLink(let link): openingGroupLink = link
            }
        }
        // Spec app-tabs, action homeQuickAction: the actions that open a screen, in the Conversas list.
        .onReceive(HomeQuickActions.shared.$pending.compactMap { $0 }) { action in
            Task { @MainActor in
                let quickActions = HomeQuickActions.shared
                guard scope != .grupos, quickActions.pending == action else { return }
                switch action {
                case .newChat:
                    quickActions.pending = nil
                    show(.people(.contacts))
                case .myQrCode:
                    quickActions.pending = nil
                    show(.people(.profileQr))
                case .search, .switchAccount:
                    break
                }
            }
        }
        .onOpenURL { url in
            // Both tabs show a chat list; the Conversas one takes profile links.
            guard scope != .grupos else { return }
            if let pack = StickerPackRef.fromLink(url.absoluteString) {
                openingPack = pack
                return
            }
            switch PeopleLink(url: url) {
            case .handle(let handle): openingLink = handle
            case .userId(let userId): show(.people(.person(userId: userId, fromDm: false)))
            case .queue(let handle): openingQueue = handle
            case nil: openingRoomLink = RoomLink(url: url)
            }
        }
        // Spec interno notes, Push: a tap on a push of this account's member session opens Interno at that chat.
        .onReceive(notifications.$roomToOpen.compactMap { $0 }) { target in
            Task { @MainActor in
                guard scope != .grupos, notifications.roomToOpen == target,
                      let member = interno.session(forWork: model.session.userId),
                      target.accountUserId == member.userId else { return }
                notifications.roomToOpen = nil
                showingArchived = false
                show(.interno(target.roomId))
            }
        }
        // Spec notification-service, action open.
        .onReceive(notifications.$roomToOpen.compactMap { $0 }) { target in
            // @Published emits before assignment. Consume after the owner/tab route has settled.
            Task { @MainActor in
                let destinationScope: ChatScope = target.destination == .groups ? .grupos : .conversas
                guard scope == destinationScope || scope == .todas, target.accountUserId == model.session.userId,
                      notifications.owns(model.session), notifications.roomToOpen == target else { return }
                var opensChat = false
                if target.destination == .chat,
                   let room = try? model.session.client.getRoom(roomId: target.roomId),
                   let info = try? await room.roomInfo() {
                    opensChat = info.membership == .joined && !info.isSpace
                }
                guard notifications.owns(model.session), notifications.roomToOpen == target else { return }
                notifications.roomToOpen = nil
                showingArchived = false
                switch target.destination {
                case .chat: if opensChat { openChat(target.roomId) } else { closeDetail() }
                case .requests: show(.requests)
                case .groups, .inbox: closeDetail()
                }
            }
        }
    }

    /// The people and profile screens (bipe-chat/bipe#568). Until the Você tab and Privacidade exist
    /// (lanes D and E), this menu is their way in.
    private var peopleMenu: some View {
        Menu {
            Button { path.append(PeopleRoute.profileEdit) } label: { IconLabel(icon: .userCircle, text: BipeStrings.settingsProfile) }
            Button { path.append(PeopleRoute.profileLink) } label: { IconLabel(icon: .qrCode, text: BipeStrings.appProfileLink) }
            Button { path.append(PeopleRoute.contacts) } label: { IconLabel(icon: .addressBook, text: BipeStrings.contactsTitle) }
            Button { path.append(PeopleRoute.whoCanMessage) } label: { IconLabel(icon: .chatText, text: BipeStrings.messagingTitle) }
            Button { path.append(PeopleRoute.blockedList) } label: { IconLabel(icon: .prohibit, text: BipeStrings.privacyBlocked) }
        } label: {
            PhosphorIcon.userCircle.labelledImage(BipeStrings.settingsProfile)
                .resizable()
                .frame(width: 26, height: 26)
                .foregroundStyle(BipeColor.accentInk)
        }
    }

    @ViewBuilder
    private func peopleScreen(_ route: PeopleRoute) -> some View {
        switch route {
        case .person(let userId, let fromDm):
            PersonProfileView(people: people, userId: userId, fromDm: fromDm,
                              routes: PersonProfileRoutes(
                                  openChat: { openChat($0) },
                                  newGroup: { userId in
                                      Task {
                                          let person = try? await people.person(userId)
                                          newGroupWith = [person ?? Person(userId: userId, displayName: nil, avatarUrl: nil)]
                                      }
                                  },
                                  notifications: { notificationsRoom = $0 }))
        case .profileEdit:
            ProfileEditView(people: people, pickHandle: { showsHandlePick = true },
                            openLink: { path.append(PeopleRoute.profileLink) })
        case .profileQr:
            ProfileLinkView(people: people, pickHandle: { showsHandlePick = true }, initiallyShowsQr: true)
        case .profileLink:
            ProfileLinkView(people: people, pickHandle: { showsHandlePick = true })
        case .contacts:
            ContactsView(people: people, openChat: { openChat($0) }, invite: { showingInvites = true })
        case .whoCanMessage:
            WhoCanMessageView(people: people)
        case .blockedList:
            BlockedListView(people: people) { path.append(PeopleRoute.person(userId: $0, fromDm: false)) }
        }
    }

    /// Spec chat-list-prompt (bipe-chat/bipe#894): the entries whose source condition holds now.
    private var eligiblePrompts: Set<BipeChatListPrompt> {
        var eligible: Set<BipeChatListPrompt> = []
        if banner.state != .hidden && banner.banner != nil { eligible.insert(.remoteBanner) }
        if encryption.showsBanner { eligible.insert(.approvePhone) }
        if asks.showsNotifications { eligible.insert(.notifications) }
        if asks.showsOsTheft { eligible.insert(.osTheftProtection) }
        if asks.showsPhoto { eligible.insert(.photo) }
        if recovery.showsCard { eligible.insert(.recovery) }
        if pinReminder.showsCard { eligible.insert(.pinReminder) }
        if handle.showsPrompt { eligible.insert(.handle) }
        if bringPeople.reminder != nil { eligible.insert(.bringPeopleReminder) }
        let count = model.chats(in: .conversas, archived: false).count
        for card in cards.visible(chatCount: count, handle: handle.currentHandle, bringPeopleShown: bringPeople.memory.sheetShown) {
            if let entry = BipeChatListPrompt(rawValue: card.rawValue) { eligible.insert(entry) }
        }
        return eligible
    }

    /// Spec chat-list-prompt: one card at a time, the first row of every chat list but the archived one.
    @ViewBuilder
    private var promptRow: some View {
        let slot = BipePromptSlot(userID: model.session.userId)
        if !showingArchived, let card = slot.chatListCard(eligible: eligiblePrompts) {
            promptCard(card)
                .id(card)
                .onAppear { slot.didShowCard(card) }
                .listRowBackground(BipeColor.surfaceBase)
                .listRowSeparator(.hidden)
        }
    }

    @ViewBuilder
    private func promptCard(_ card: BipeChatListPrompt) -> some View {
        switch card {
        case .remoteBanner:
            RemoteBannerView(model: banner)
        case .approvePhone:
            ApprovePhoneCard(model: encryption)
        case .notifications:
            AccountAskCard(prompt: .notifications, open: { Task { await asks.allowNotifications() } },
                           dismiss: asks.dismissNotifications)
        case .notificationCheckup:
            // Android only (spec notification-checkup): iOS never makes this entry eligible.
            EmptyView()
        case .appUpdate:
            // Android tester APK only (spec app-update): TestFlight and the App Store update iOS.
            EmptyView()
        case .recovery:
            RecoveryReminderCard(model: recovery) { showsRecoveryEmail = true }
        case .pinReminder:
            PinReminderCard(model: pinReminder) { showsPinReminder = true }
        case .osTheftProtection:
            AccountAskCard(prompt: .osTheftProtection, note: OsTheftProtection.pathText,
                           open: { asks.finishOsTheft(); OsTheftProtection.openSettings() },
                           dismiss: asks.finishOsTheft)
        case .handle:
            HandlePromptCard(model: handle) { showsHandlePick = true }
        case .photo:
            AccountAskCard(prompt: .photo, open: { showsProfileEdit = true }, dismiss: asks.dismissPhoto)
        case .bringPeopleReminder:
            if let reminder = bringPeople.reminder {
                BringPeopleReminderCard(model: bringPeople, reminder: reminder,
                                        share: { bringShare = $0 },
                                        openInvites: { showingInvites = true })
            }
        case .profile, .invite, .notes:
            if let first = BipeOnboardingCard(rawValue: card.rawValue) {
                FirstListCardView(card: first, handle: handle.currentHandle) { target in run(target, of: first) }
            }
        }
    }

    /// Mural is on for this list. With Mural on, Conversas has the todas scope, as for a company, and no Grupos tab shows
    /// (spec chat-list, Mural scope).
    private var muralOn: Bool { muralEnabled && scope == .todas }

    private var content: some View {
        VStack(spacing: 0) {
            // Spec live-location-banner: this account shares its live location.
            LiveLocationListRow(userId: model.session.userId)
            list
        }
    }

    /// The card actions of spec chat-list-cards. Each one, dismiss included, ends the card.
    private func run(_ target: BipeOnboardingTarget, of card: BipeOnboardingCard) {
        cards.finish(card)
        switch target {
        case .shareInvite:
            // Spec chat-list-cards shareInvite: opens bring-people, which says why when no invite is left.
            bringPeople.sheetShown()
            showsBringPeople = true
        case .shareProfile:
            if let url = handle.currentHandle.flatMap(BipeProfileLink.url(handle:)) { shareItem = ShareItem(url: url) }
        case .profileQr:
            show(.people(.profileQr))
        case .notes:
            Task { if let roomId = try? await model.openNotes() { openChat(roomId) } }
        default:
            break
        }
    }

    /// Spec work-chats: shown in Conversas of a work account with two or more people only.
    private var workActive: Bool {
        scope != .grupos && workQueue.isActive(userId: model.session.userId)
    }

    /// Spec interno: the row shows in Conversas of a work account with two or more people, on a phone with a person.
    private var internoShown: Bool {
        workActive && workQueue.mySeatId != nil
    }

    /// Spec work-chats: only customer chats have records. Groups and official chats are not.
    private func isCustomerChat(_ chat: ChatSummary) -> Bool {
        chat.isDm && !chat.isOfficial
    }

    /// Spec work-chats selectFilter: on the device, Todas keeps every chat.
    private func workFiltered(_ chats: [ChatSummary]) -> [ChatSummary] {
        guard workActive, !showingArchived else { return chats }
        return chats.filter { workQueue.matches(roomId: $0.roomId, isCustomerChat: isCustomerChat($0)) }
    }

    /// Spec work-chats: the row line, nil for the pool and outside a work account with people.
    private func assigneeLine(_ chat: ChatSummary) -> String? {
        guard workActive, isCustomerChat(chat) else { return nil }
        return workQueue.rowLine(roomId: chat.roomId)
    }

    /// Spec work-chats load: GET seats, then GET chats, when Conversas opens and when the app comes to the front.
    private func loadWork() async {
        guard scope != .grupos else { return }
        let isCompany = await model.media.isCompany(userId: model.session.userId)
        await workQueue.load(session: model.session, api: api, isCompany: isCompany)
    }

    /// The requests row and the group invites above the chats (specs chat-requests and chat-list-filters).
    @ViewBuilder
    private var topRows: some View {
        // Spec chat-list-prompt: the one prompt card is the first row, so it scrolls with the chats (MZ decision
        // 25 Oct 2026), in every chat list (bipe-chat/bipe#853, #894).
        promptRow
        if internoShown && !showingArchived && !(muralOn && !muralShowsList) {
            Button { show(.interno(nil)) } label: { InternoRow(workId: model.session.userId) }
                .buttonStyle(.plain)
                .listRowBackground(rowBackground(.interno(nil)))
        }
        if workActive && !showingArchived && !(muralOn && !muralShowsList) {
            Picker(selection: $workQueue.filter) {
                ForEach(WorkChatFilter.allCases) { filter in
                    Text(filter.title).tag(filter)
                }
            } label: {
                EmptyView()
            }
            .pickerStyle(.segmented)
            .listRowSeparator(.hidden)
            .accessibilityIdentifier(BipeScreen.workChats.rawValue)
        }
        // Spec chat-archive openArchived: Archived opens from the last row of the list; this row goes back.
        if showingArchived {
            Button { showingArchived = false } label: {
                ListEntryRow(icon: .caretLeft, title: scope == .grupos ? BipeStrings.tabGroups : BipeStrings.appChatListTitle)
            }
            .buttonStyle(.plain)
        } else if muralOn && muralShowsList {
            // Spec chat-list openMuralList: back returns to the tiles.
            Button { muralShowsList = false } label: {
                ListEntryRow(icon: .caretLeft, title: BipeStrings.appChatListTitle)
            }
            .buttonStyle(.plain)
        }
        if model.readActionFailed {
            VStack(alignment: .leading) {
                Text(BipeStrings.chatReadError).foregroundStyle(BipeColor.trustDangerInk)
                Button(BipeStrings.appRetry) { Task { await model.retryReadAction() } }
                    .disabled(model.markingRoomId != nil)
            }
        }
        if model.favouriteFailed {
            Text(BipeStrings.errorGeneric).foregroundStyle(BipeColor.trustDangerInk)
        }
        if archive.failed {
            VStack(alignment: .leading) {
                Text(BipeStrings.archiveError).foregroundStyle(BipeColor.trustDangerInk)
                Button(BipeStrings.appRetry) { archive.retry(model.chats) }
            }
        }
        if !showingArchived && scope != .grupos && requests.rowCount > 0 {
            // Action openBox.
            Button { show(.requests) } label: {
                ChatRequestsRow(count: requests.rowCount)
            }
            .listRowBackground(rowBackground(.requests))
        }
        ForEach(!showingArchived && scope != .conversas ? requests.visibleGroupInvites : []) { invite in
            GroupInviteRow(model: requests, invite: invite, media: model.media, onOpenChat: openChat)
        }
        if requests.error {
            Text(BipeStrings.errorGeneric)
                .foregroundStyle(BipeColor.trustDangerInk)
        }
    }

    @ViewBuilder
    private var list: some View {
        switch model.phase(in: scope, archived: showingArchived) {
        case .loading:
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .empty:
            List {
                topRows
                if showingArchived {
                    Text(BipeStrings.archivedEmpty).foregroundStyle(BipeColor.inkSecondary)
                } else {
                    emptyState
                        // Spec chat-list loadMore: a page with no chat for this tab asks for the next page.
                        .task(id: model.chats.count) { model.loadMore(in: scope) }
                }
                moreRows
                    .listRowSeparator(.hidden)
            }
            .listStyle(.plain)
        case .loaded where muralOn && !muralShowsList && !showingArchived:
            muralList
        case .loaded:
            // Spec chat-list favourites: a favourite shows in the row at the top, not again below it. In Mural there is no
            // favourites row, so the plain list has every chat.
            let chats = workFiltered(model.chats(in: scope, archived: showingArchived).filter { showingArchived || muralOn || !$0.isFavourite })
            let favourites = showingArchived || muralOn ? [] : workFiltered(model.favourites(in: scope)
                .filter { !cleared.hidden(roomId: $0.roomId, latest: $0.lastActivity) })
            List {
                // The first item of the list, above banners, cards, requests and invites.
                if !favourites.isEmpty {
                    FavouritesGrid(chats: favourites, media: model.media, reordering: $reorderingFavourites, open: openChat,
                                   move: { roomId, index in
                                       let shown = favourites.map(\.roomId)
                                       Task { await model.moveFavourite(roomId: roomId, to: index, shown: shown) }
                                   }) { rowMenu($0) }
                        .listRowBackground(BipeColor.surfaceBase)
                        .listRowSeparator(.hidden)
                }
                topRows
                ForEach(chats.filter { !cleared.hidden(roomId: $0.roomId, latest: $0.lastActivity) }) { chat in
                    Button { openChat(chat.roomId) } label: { ChatRow(chat: chat, media: model.media, assigneeLine: assigneeLine(chat)) }
                    .buttonStyle(.plain)
                    .listRowBackground(rowBackground(.room(chat.roomId)))
                    .swipeActions(edge: .trailing) { archiveAction(chat) }
                    .contextMenu { rowMenu(chat.roomId) }
                    .accessibilityActions { rowMenu(chat.roomId) }
                    // Runs again when a page adds rooms while the last row is still on screen.
                    .task(id: chat.id == chats.last?.id ? model.chats.count : -1) {
                        if chat.id == chats.last?.id && !showingArchived { model.loadMore(in: scope) }
                    }
                }
                moreRows
            }
            .listStyle(.plain)
        }
    }

    /// Spec chat-list, Mural on and the tiles shown: the banners, the cards and the Pedidos row, then the tiles.
    private var muralList: some View {
        let live = Dictionary(muralChats(model.chats).map { ($0.roomId, $0) }, uniquingKeysWith: { first, _ in first })
        return List {
            topRows
            MuralTileRows(model: mural, chats: live, media: model.media, selectedRoomId: selectedRoomId,
                          open: { roomId in
                              mural.keepReply()
                              openChat(roomId)
                          },
                          openList: {
                              mural.keepReply()
                              muralShowsList = true
                          }) { rowMenu($0) }
        }
        .listStyle(.plain)
        .scrollDismissesKeyboard(.interactively)
        // Spec chat-list, Mural grid rules: a tile does not move during a touch or a scroll.
        .onScrollPhaseChange { _, phase in mural.setHold(.scroll, phase != .idle) }
        // Every publish of the rows: a read of the local timeline can change the plan and leave the summaries equal.
        .onReceive(model.$chats) { mural.update(muralRooms($0)) }
        .onChange(of: muralRooms(model.chats), initial: true) { _, rooms in mural.update(rooms) }
        .onChange(of: detail) { _, next in
            // Back from a chat: its composer can have changed the saved draft.
            if next == nil { mural.reloadDraft() }
        }
        .onDisappear {
            mural.keepReply()
            mural.setHold(.scroll, false)
        }
    }

    /// The chats with a score: joined (ChatListModel lists no invite), not archived, not cleared.
    private func muralChats(_ chats: [ChatSummary]) -> [ChatSummary] {
        chats.filter { !archive.contains($0) && !cleared.hidden(roomId: $0.roomId, latest: $0.lastActivity) }
    }

    /// Spec chat-list, Mural inputs. The seal store reads are synchronous and observable: a new answer draws this view again.
    private func muralRooms(_ chats: [ChatSummary]) -> [BipeHomeInputs.Room] {
        muralChats(chats).map { chat in
            let peer = chat.isDm ? chat.peerUserId : nil
            return BipeHomeInputs.Room(
                id: chat.roomId, isDm: chat.isDm,
                isCompany: peer.map { people.seals.isCompany($0) } ?? false,
                sealMark: peer.flatMap { people.seals.mark(for: $0) },
                official: chat.isOfficial, favourite: chat.isFavourite, muted: chat.isMuted,
                mentionCount: chat.mentionCount, unreadCount: chat.unreadCount,
                lastActivityMs: chat.lastActivity.map(MuralModel.milliseconds))
        }
    }

    /// The open chat beside the tiles, on a wide window.
    private var selectedRoomId: String? {
        if horizontalSizeClass == .regular, case .room(let roomId) = detail { return roomId }
        return nil
    }

    @ViewBuilder private func rowMenu(_ roomId: String) -> some View {
        if let chat = model.currentChat(roomId) {
            // Spec chat-row-actions: Send media first, Archive last, no delete (a chat is archived, never deleted).
            Button { sendMedia(roomId) } label: {
                Label(BipeStrings.chatSendMedia, systemImage: "photo.on.rectangle")
            }
            // Spec chat-row-actions favourite. The SDK drops m.lowpriority when it sets m.favourite: not for an archive.
            if !archive.contains(chat) {
                Button {
                    Task { await model.setFavourite(roomId: roomId, favourite: !chat.isFavourite) }
                } label: {
                    Label(chat.isFavourite ? BipeStrings.chatUnfavouriteAction : BipeStrings.chatFavouriteAction,
                          systemImage: chat.isFavourite ? "star.slash" : "star")
                }
                // Spec chat-row-actions reorderFavourites: a favourite, when its scope has two or more.
                if chat.isFavourite && !muralOn && model.favourites(in: scope).count >= 2 {
                    Button { reorderingFavourites = true } label: {
                        Label(BipeStrings.chatFavouritesReorderAction, systemImage: "arrow.left.arrow.right")
                    }
                }
            }
            Button {
                Task { await model.setUnread(roomId: roomId, unread: !chat.isUnread) }
            } label: {
                Label(chat.isUnread ? BipeStrings.appNotificationMarkRead : BipeStrings.chatMarkUnread,
                      systemImage: chat.isUnread ? "envelope.open" : "envelope.badge")
            }
            .disabled(model.markingRoomId != nil)
            Button { notificationsRoom = roomId } label: {
                Label(BipeStrings.settingsNotifications, systemImage: "bell")
            }
            Button { openDetails(chat) } label: {
                Label(BipeStrings.chatDetails, systemImage: "info.circle")
            }
                .disabled(chat.isDm && chat.peerUserId == nil)
            archiveAction(chat)
        }
    }

    private func openDetails(_ chat: ChatSummary) {
        if chat.isDm {
            if let peer = chat.peerUserId { show(.people(.person(userId: peer, fromDm: true))) }
        } else { groupDetailsRoom = chat.roomId }
    }

    private func archiveAction(_ chat: ChatSummary) -> some View {
        let archived = archive.contains(chat)
        return Button {
            archive.set(chat, archived: !archived)
        } label: {
            Label(archived ? BipeStrings.unarchiveAction : BipeStrings.archiveAction,
                  systemImage: archived ? "tray.and.arrow.up" : "archivebox")
        }
    }

    @ViewBuilder private var moreRows: some View {
        if !showingArchived {
            Button { showingArchived = true } label: {
                ListEntryRow(icon: .archive, title: BipeStrings.archivedTitle)
            }
            .buttonStyle(.plain)
        }
    }

    /// The empty messages of chat-list-filters: noChats offers start chat.
    @ViewBuilder
    private var emptyState: some View {
        VStack(spacing: 12) {
            if scope == .grupos {
                Text(BipeStrings.groupsEmptyTitle).font(.headline).foregroundStyle(BipeColor.inkPrimary)
                Text(BipeStrings.groupsEmptyBody).foregroundStyle(BipeColor.inkSecondary)
                // Spec chat-list-cards createGroup.
                Button(BipeStrings.groupsEmptyCreate) { creatingGroup = true }
                    .buttonStyle(.bipeProminent)
            } else {
                Text(BipeStrings.chatsEmptyTitle)
                    .font(.headline)
                    .foregroundStyle(BipeColor.inkPrimary)
                Text(BipeStrings.chatsEmptyBody)
                    .foregroundStyle(BipeColor.inkSecondary)
                Button(BipeStrings.actionStartChat) { show(.people(.contacts)) }
                    .buttonStyle(.bipeProminent)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 48)
    }

    /// Trigger firstChatListAfterSignup (spec bring-people): Conversas shows with nothing open over it, after the first
    /// message to the inviter (the inviter hint is gone), on an account that signed up on this phone. Once.
    private func openBringPeopleIfDue() {
        guard scope != .grupos, detail == nil, !showsBringPeople, !showsHandlePick, !showsPinReminder, !showsPinChange,
              !showsRecoveryEmail, !showingInvites, !creatingGroup, shareItem == nil, openingLink == nil,
              openingRoomLink == nil, openingGroupLink == nil, openingQueue == nil, bringPeople.memory.sheetDue,
              BipeInviteStore(userID: model.session.userId).inviterGreeting() == nil else { return }
        bringPeople.sheetShown()
        showsBringPeople = true
    }

    /// Action openChat. It replaces the detail, from the list or from a screen inside the detail.
    private func openChat(_ roomId: String) {
        show(.room(roomId))
    }

    /// Opens the chat at a message when eventId is set.
    /// Spec chat-row-actions sendMedia: opens the chat with the photo picker.
    private func sendMedia(_ roomId: String) {
        show(.room(roomId))
        startAttachment = .photos
    }

    private func openMessage(_ roomId: String, eventId: String?) {
        show(.room(roomId))
        focusEventId = eventId
    }

    private func show(_ next: ChatDetail) {
        focusEventId = nil
        startAttachment = nil
        detail = next
        path = NavigationPath()
        compactColumn = .detail
    }

    /// closeChat: back to the list with nothing selected.
    private func closeDetail() {
        focusEventId = nil
        startAttachment = nil
        detail = nil
        path = NavigationPath()
        compactColumn = .sidebar
    }

    /// The selected row stays marked while its detail is beside the list.
    /// nil keeps the standard list row background.
    private func rowBackground(_ row: ChatDetail) -> Color? {
        horizontalSizeClass == .regular && detail == row ? BipeColor.accentWash : nil
    }

    @ViewBuilder
    private var detailRoot: some View {
        switch detail {
        case .room(let roomId):
            // The room id keeps one timeline per chat; the layout change does not replace it.
            timeline(roomId, focusEventId: focusEventId).id(roomId)
        case .requests:
            requestsScreen
        case .people(let route):
            peopleScreen(route)
        case .interno(let roomId):
            InternoView(work: model.session, api: api, initialRoomId: roomId)
                .id(roomId ?? "")
        case nil:
            // Wide window with no chat open. The list beside it is the call to action, so no text here.
            BipeMark()
                .fill(BipeColor.inkSecondary)
                .frame(width: 64, height: 64)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(BipeColor.surfaceBase.ignoresSafeArea())
                .accessibilityHidden(true)
        }
    }

    private func timeline(_ roomId: String, focusEventId: String? = nil) -> some View {
        ChatTimelineView(session: model.session, media: model.media, roomId: roomId, people: people,
                         focusEventId: focusEventId, openInfo: {
            Task {
                if let userId = await people.dmPartner(roomId: roomId) {
                    path.append(PeopleRoute.person(userId: userId, fromDm: true))
                }
            }
        }, archive: archiveToggle(roomId), startAttachment: startAttachment)
    }

    /// Spec chat-archive from the DM chat menu, on the same archive as the row action.
    private func archiveToggle(_ roomId: String) -> ChatArchiveToggle {
        ChatArchiveToggle(
            isArchived: { [archive] in archive.markers[roomId] != nil },
            set: { [model, archive] archived in
                if let chat = model.chats.first(where: { $0.roomId == roomId }) { archive.set(chat, archived: archived) }
            }
        )
    }

    private var requestsScreen: some View {
        ChatRequestsView(model: requests, media: model.media, onOpenChat: openChat,
                         onOpenWhoCanMessage: { path.append(PeopleRoute.whoCanMessage) })
    }
}

struct ChatRow: View {
    let chat: ChatSummary
    let media: MediaLoader
    /// Spec work-chats: who has the chat, in Conversas of a work account with two or more people.
    var assigneeLine: String? = nil

    var body: some View {
        HStack(spacing: 12) {
            AvatarView(name: chat.name, mxcUrl: chat.avatarUrl, loader: media, userId: chat.peerUserId, official: chat.isNewsRoom, members: chat.avatarMembers)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline) {
                    Text(chat.name)
                        .font(.headline)
                        .foregroundStyle(BipeColor.inkPrimary)
                        .lineLimit(1)
                    if chat.isOfficial {
                        OfficialBadge()
                    }
                    if chat.isDm {
                        SealMark(userId: chat.peerUserId)
                    }
                    Spacer(minLength: 8)
                    if let lastActivity = chat.lastActivity {
                        Text(lastActivity, format: Self.timeFormat(for: lastActivity))
                            .font(.caption)
                            .foregroundStyle(BipeColor.inkSecondary)
                            .monospacedDigit()
                            .fixedSize(horizontal: true, vertical: false)
                            .layoutPriority(1)
                            .accessibilityLabel(lastActivity.formatted(date: .complete, time: .shortened))
                    }
                }
                // Spec brand-mark: a reseller's mark under the name.
                BrandMarkCaption(userId: chat.peerUserId)
                if let assigneeLine {
                    Text(assigneeLine)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(BipeColor.accentInk)
                        .lineLimit(1)
                }
                HStack {
                    Text(chat.lastMessage ?? "")
                        .font(.subheadline)
                        .foregroundStyle(BipeColor.inkSecondary)
                        .lineLimit(2)
                    Spacer(minLength: 8)
                    ChatRowBadges(chat: chat)
                }
            }
            // The separator starts at the text, not at the initials inside the avatar.
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
    }

    /// The chat-list date: the time today, else day and month. chat-search message hits use it too.
    static func timeFormat(for date: Date) -> Date.FormatStyle {
        Calendar.current.isDateInToday(date)
            ? .dateTime.hour().minute()
            : .dateTime.day().month(.abbreviated)
    }
}

/// The mute mark, the mention mark and the unread count of a chat (spec chat-list), on a row or a Mural tile.
struct ChatRowBadges: View {
    let chat: ChatSummary

    var body: some View {
        // Spec chat-notifications: a muted chat keeps its badge, without sound or notification.
        if chat.isMuted {
            PhosphorIcon.bellSlash.labelledImage(BipeStrings.appNotificationModeOff)
                .resizable()
                .frame(width: 16, height: 16)
                .foregroundStyle(BipeColor.inkSecondary)
        }
        if chat.unreadCount > 0 {
            if chat.mentionCount > 0 {
                // A mention has its own mark, not only a colour (bipe#497). The count's label reads it.
                Text(verbatim: "@")
                    .font(.caption.bold())
                    .foregroundStyle(BipeColor.inkOnAccent)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Circle().fill(BipeColor.accentFill))
                    .accessibilityHidden(true)
            }
            let count = chat.unreadCount.formatted()
            Text(count)
                .font(.caption.bold())
                .foregroundStyle(BipeColor.inkOnAccent)
                .padding(.horizontal, 7)
                .padding(.vertical, 2)
                .background(Capsule().fill(BipeColor.accentFill))
                // A mention is read with the count; the badge shows it by colour only (bipe#495).
                .accessibilityLabel(chat.mentionCount > 0
                    ? BipeStrings.appChatListUnread(count) + ", " + BipeStrings.a11yMention
                    : BipeStrings.appChatListUnread(count))
        } else if chat.isMarkedUnread {
            Circle().fill(BipeColor.accentFill).frame(width: 8, height: 8)
                .accessibilityLabel(BipeStrings.chatUnreadState)
        }
    }
}

/// Spec chat-list favourites: large avatars, three per line, the name under each.
/// In reorder mode a cell drags onto another cell to take its place (spec chat-list reorderingFavourites).
private struct FavouritesGrid<MenuContent: View>: View {
    let chats: [ChatSummary]
    let media: MediaLoader
    @Binding var reordering: Bool
    let open: (String) -> Void
    let move: (_ roomId: String, _ index: Int) -> Void
    @ViewBuilder let menu: (String) -> MenuContent
    @State private var gridWidth: CGFloat = 0
    @State private var dropTarget: String?

    /// The avatar is 80% of its column, so it follows the screen width, not Dynamic Type. Capped at 92 pt on wide screens.
    private var avatarSize: CGFloat {
        guard gridWidth > 0 else { return 72 }
        return min((gridWidth - 2 * 12) / 3 * 0.8, 92)
    }

    var body: some View {
        VStack(spacing: 8) {
            if reordering {
                HStack {
                    Text(BipeStrings.chatFavouritesReorderHint)
                        .font(.footnote)
                        .foregroundStyle(BipeColor.inkSecondary)
                    Spacer()
                    Button(BipeStrings.chatFavouritesReorderDone) { reordering = false }
                        .font(.body.weight(.semibold))
                        .buttonStyle(.borderless)
                }
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 3), spacing: 16) {
                ForEach(Array(chats.enumerated()), id: \.element.id) { index, chat in
                    if reordering {
                        reorderCell(chat, index: index)
                    } else {
                        // A Menu, not .contextMenu: the grid is one List row, and List shows the first
                        // .contextMenu of a row for every cell in it. The Menu belongs to its own cell.
                        Menu { menu(chat.roomId) } label: { cell(chat) } primaryAction: { open(chat.roomId) }
                            .menuIndicator(.hidden)
                            .menuStyle(.button)
                            .buttonStyle(.plain)
                            // A Menu plays no haptic when a long press opens it; the list rows' .contextMenu does.
                            .simultaneousGesture(LongPressGesture().onEnded { _ in BipeHaptics.play(.hold) })
                            .accessibilityActions { menu(chat.roomId) }
                            .accessibilityLabel(cellLabel(chat))
                    }
                }
            }
        }
        .padding(.vertical, 8)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { gridWidth = $0 }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(BipeStrings.chatFavourites)
        // Reorder mode ends with fewer than two favourites or when the list goes away.
        .onChange(of: chats.count) { _, count in if count < 2 { reordering = false } }
        .onDisappear { reordering = false }
    }

    private func reorderCell(_ chat: ChatSummary, index: Int) -> some View {
        cell(chat)
            .opacity(dropTarget == chat.roomId ? 0.5 : 1)
            .draggable(chat.roomId) { cell(chat) }
            .dropDestination(for: String.self) { items, _ in
                guard let roomId = items.first, roomId != chat.roomId, chats.contains(where: { $0.roomId == roomId }) else { return false }
                BipeHaptics.play(.hold)
                move(roomId, index)
                return true
            } isTargeted: { targeted in
                if targeted { dropTarget = chat.roomId } else if dropTarget == chat.roomId { dropTarget = nil }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(cellLabel(chat))
            .accessibilityActions {
                if index > 0 {
                    Button(BipeStrings.chatFavouriteMoveEarlier) { move(chat.roomId, index - 1) }
                }
                if index < chats.count - 1 {
                    Button(BipeStrings.chatFavouriteMoveLater) { move(chat.roomId, index + 1) }
                }
            }
    }

    private func cellLabel(_ chat: ChatSummary) -> String {
        chat.isUnread ? chat.name + ", " + BipeStrings.chatUnreadState : chat.name
    }

    private func cell(_ chat: ChatSummary) -> some View {
        VStack(spacing: 6) {
            AvatarView(name: chat.name, mxcUrl: chat.avatarUrl, loader: media, size: avatarSize, userId: chat.peerUserId, official: chat.isNewsRoom,
                       members: chat.avatarMembers)
                .overlay(alignment: .topTrailing) {
                    if chat.isUnread {
                        Circle().fill(BipeColor.accentFill)
                            .frame(width: avatarSize * 0.2, height: avatarSize * 0.2)
                            .overlay(Circle().stroke(BipeColor.surfaceBase, lineWidth: 2))
                    }
                }
            HStack(spacing: 4) {
                Text(chat.name)
                    .font(.caption)
                    .foregroundStyle(BipeColor.inkPrimary)
                    .lineLimit(1)
                if chat.isOfficial { OfficialBadge() }
            }
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
    }
}

private struct PeoplePick: Identifiable {
    let people: [Person]
    var id: String { people.map(\.userId).joined(separator: ",") }
}

private struct RoomSheetId: Identifiable {
    let id: String
}
