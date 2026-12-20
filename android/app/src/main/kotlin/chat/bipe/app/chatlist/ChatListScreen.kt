// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

package chat.bipe.app.chatlist

import chat.bipe.app.update.collectShows
import chat.bipe.app.business.InternoScreen
import chat.bipe.app.business.WorkChatFilter
import chat.bipe.app.business.WorkChatFilters
import chat.bipe.app.business.shows
import chat.bipe.app.business.workAssigneeText
import chat.bipe.app.business.workQueueState
import chat.bipe.app.update.AppUpdateCard
import android.content.Intent
import android.text.format.DateUtils
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import chat.bipe.shared.api.claimWebRecords
import chat.bipe.app.common.BipeToasts
import chat.bipe.app.rating.ChatRatingMoment
import chat.bipe.app.business.ShopClaims
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import chat.bipe.app.BipeApplication
import chat.bipe.app.BipeTheme
import chat.bipe.app.account.AccountSession
import chat.bipe.app.account.AgeSignalModel
import chat.bipe.app.account.AgeSignalSources
import chat.bipe.app.account.TermsReacceptModel
import chat.bipe.app.account.TermsReacceptScreen
import chat.bipe.app.common.Avatar
import chat.bipe.app.common.InviterGreetings
import chat.bipe.app.common.LocalBipeHandles
import chat.bipe.app.common.MediaLoader
import chat.bipe.app.common.LocalBipeCompanySeals
import chat.bipe.app.common.OfficialBadge
import chat.bipe.app.common.SealMark
import chat.bipe.app.common.sealMarkOf
import chat.bipe.app.encryption.ApprovePhoneCard
import chat.bipe.app.encryption.EncryptionSheet
import chat.bipe.app.encryption.EncryptionStatusModel
import chat.bipe.app.encryption.LocalEncryptionStatus
import chat.bipe.app.encryption.collectShowsCard
import chat.bipe.app.groups.CreateGroupButton
import chat.bipe.app.groups.GroupHost
import chat.bipe.app.groups.Person as GroupPerson
import chat.bipe.app.groups.withoutClearedDms
import chat.bipe.app.handle.HandlePickModel
import chat.bipe.app.handle.HandlePickScreen
import chat.bipe.app.handle.HandlePromptCard
import chat.bipe.app.notifications.NotificationCheckupCard
import chat.bipe.app.notifications.NotificationCheckupScreen
import chat.bipe.app.notifications.notificationCheckupShows
import chat.bipe.app.people.BrandMarkCaption
import chat.bipe.app.people.LocalBipeBrandMarks
import chat.bipe.app.people.PeopleLinks
import chat.bipe.app.people.PeopleMenu
import chat.bipe.app.people.PeopleNavigation
import chat.bipe.app.people.PeopleRoute
import chat.bipe.app.people.PeopleScreen
import chat.bipe.app.people.PeopleService
import chat.bipe.app.people.Person
import chat.bipe.app.pixcheck.PixPreview
import chat.bipe.app.pixcheck.PixSendScreen
import chat.bipe.app.recovery.RecoveryAlertModel
import chat.bipe.app.recovery.RecoveryAlertScreen
import chat.bipe.app.recovery.RecoveryEmailAddScreen
import chat.bipe.app.recovery.RecoveryReminderCard
import chat.bipe.app.recovery.RecoveryReminderModel
import chat.bipe.app.settings.PhoneConfirmNoticeDialog
import chat.bipe.app.settings.PhoneConfirmNoticeModel
import chat.bipe.app.settings.PinChangeScreen
import chat.bipe.app.settings.SettingsModel
import chat.bipe.app.share.ShareShortcuts
import chat.bipe.app.share.ShareToChatScreen
import chat.bipe.app.signup.SignupStart
import chat.bipe.app.tabs.AccountNewScreen
import chat.bipe.app.tabs.AppTabsModel
import chat.bipe.app.tabs.AppTabsScreen
import chat.bipe.app.tabs.InviteSignedInScreen
import chat.bipe.app.timeline.AssistantDraftsList
import chat.bipe.app.timeline.AssistantDraftsStore
import chat.bipe.app.timeline.ChatArchiveToggle
import chat.bipe.app.timeline.ChatTimelineScreen
import chat.bipe.phosphor.PhosphorIcon
import chat.bipe.shared.BipeFavouritesOrder
import chat.bipe.shared.BipeNotificationDestination
import chat.bipe.shared.BipeNotificationTarget
import chat.bipe.shared.BipeProfileLink
import chat.bipe.shared.R
import chat.bipe.shared.api.BipeApiClient
import chat.bipe.shared.generated.BipeChatListPrompt
import chat.bipe.shared.generated.BipeOnboardingCard
import chat.bipe.shared.generated.BipeOnboardingTarget
import chat.bipe.shared.generated.BipeScreen
import chat.bipe.shared.onboarding.BipeBringPeopleMemory
import chat.bipe.shared.onboarding.BipePromptSlot
import java.text.NumberFormat
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * The signed-in app: app-tabs, chat-timeline on top of it when a chat is open, handle-pick from the prompt card, and
 * terms-reaccept over everything when the legal version changed.
 */
@Composable
fun HomeScreen(
    session: AccountSession,
    tabs: AppTabsModel,
    api: BipeApiClient,
    initialRoomId: String?,
    foregroundCount: Int,
    onSignOut: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val model = remember(session) { tabs.chatList(session) }
    val media = remember(session) { tabs.media(session) }
    val handle = remember(session) { HandlePickModel(context, api, session, scope) }
    val recovery = remember(session) { RecoveryReminderModel(context.applicationContext, api, session, scope) }
    val recoveryState by recovery.state.collectAsState()
    var showsRecoveryEmail by rememberSaveable { mutableStateOf(false) }
    // Spec recovery-reminder syncOff and spec pin-reminder (bipe-chat/bipe#202).
    var syncOff by remember(session) { mutableStateOf(false) }
    val pinReminder = remember(session) { PinReminderModel(context.applicationContext, session.userId) }
    val showsPinCard by pinReminder.showsCard.collectAsState()
    var showsPinReminder by rememberSaveable { mutableStateOf(false) }
    var showsPinChange by rememberSaveable { mutableStateOf(false) }
    // Specs bring-people and bring-people-reminder (bipe-chat/bipe#752).
    val bringPeople = remember(session) { BringPeopleModel(context.applicationContext, session, api) }
    val bringState by bringPeople.state.collectAsState()
    var showsBringPeople by rememberSaveable { mutableStateOf(false) }
    val settings = remember(session) { SettingsModel(context.applicationContext, session, api, scope) }
    val terms = remember(session) { TermsReacceptModel(api, session, scope) }
    val ageSignal = remember(session) { AgeSignalModel(api, session, AgeSignalSources.create(context.applicationContext), scope) }
    val people = remember(session) { PeopleService(context, session, api, media, scope) }
    val requests = remember(session) { ChatRequestsModel(context.applicationContext, session, api, scope, people) }
    val search = remember(session) { ChatSearchModel(session, model, scope, context.applicationContext) }
    val remoteBanner = remember(session) { RemoteBannerModel(context.applicationContext, api, scope) }
    var showsRequests by rememberSaveable { mutableStateOf(false) }
    var notificationListOpen by rememberSaveable { mutableStateOf(0) }
    val encryption = remember(session) { EncryptionStatusModel(session, scope, context.applicationContext) }
    val recoveryAlert = remember(session) { RecoveryAlertModel(context.applicationContext, api, session, scope) }
    val alertNotice by recoveryAlert.notice.collectAsState()
    val phoneNotice = remember(session) { PhoneConfirmNoticeModel(context.applicationContext, api, session, scope) }
    var openRoomId by rememberSaveable { mutableStateOf(initialRoomId) }
    // Rating prompt (standards/ratings.md): the list shows again after a chat, or a chat opens over the list.
    LaunchedEffect(openRoomId) { if (openRoomId == null) ChatRatingMoment.listShown() else ChatRatingMoment.chatOpened() }
    // Spec chat-search openMessage (bipe-chat/bipe#671): the message the opened chat scrolls to.
    var focusEventId by rememberSaveable { mutableStateOf<String?>(null) }
    /** Spec chat-row-actions sendMedia: the chat that opens with the photo picker. */
    var sendMediaRoomId by rememberSaveable { mutableStateOf<String?>(null) }
    var showsHandlePick by rememberSaveable { mutableStateOf(false) }
    var showsNewAccount by rememberSaveable { mutableStateOf(false) }
    // Spec interno: Interno of this work account, and the room a member identity's notification opens in it.
    var showsInterno by rememberSaveable(session.userId) { mutableStateOf(false) }
    var internoRoomId by rememberSaveable(session.userId) { mutableStateOf<String?>(null) }
    // invite-signed-in: a sign-up with someone else's invite from a link.
    var newAccountPreset by remember { mutableStateOf<SignupStart?>(null) }
    val inviteTap by tabs.start.inviteTap.collectAsState()
    val termsPhase by terms.phase.collectAsState()
    DisposableEffect(requests) {
        handle.load()
        requests.start()
        onDispose { requests.close(); search.dispose() }
    }
    // Spec chat-request contactCollision: the joined DMs are contacts (security rule 8).
    LaunchedEffect(requests, model) { model.chats.collect { requests.rememberDmPartners(it) } }
    // Spec encryption-status noteUndecryptable: the chat list read an undecryptable message (bipe-chat/bipe#853).
    LaunchedEffect(encryption, model) { model.hasUndecryptable.collect { if (it) encryption.noteUndecryptable() } }
    val app = context.applicationContext as BipeApplication
    DisposableEffect(encryption) {
        encryption.observe()
        onDispose { encryption.close() }
    }
    // terms-reaccept, action check: after sign-in and on every return to the foreground.
    LaunchedEffect(foregroundCount) { terms.check(); tabs.refreshProfiles(); requests.refreshTrust() }
    // Spec work-chats load: the seats and who has each chat of a work account, at start and on each return to the front.
    LaunchedEffect(session, foregroundCount) {
        if (media.isCompany(session.userId)) chat.bipe.app.business.WorkQueue.of(context, session).refresh()
    }
    // Settings opens with its subtitles and switches filled (SettingsModel keeps the last values per account).
    LaunchedEffect(settings) { settings.load() }
    var peopleStack by remember { mutableStateOf(listOf<PeopleRoute>()) }
    DisposableEffect(people) {
        people.start()
        onDispose { people.close() }
    }
    // A profile link from the system (spec profile-link-open) opens once the home screen shows.
    val pendingLink by PeopleLinks.pending.collectAsState()
    LaunchedEffect(pendingLink) {
        PeopleLinks.take()?.let { peopleStack = peopleStack + it }
    }
    // ADR 0195 point 7: a claim link from the shop on the web moves its records here, then the chat with the shop opens.
    LaunchedEffect(session, foregroundCount) {
        val (shop, token) = ShopClaims.pending(context.applicationContext) ?: return@LaunchedEffect
        val records = runCatching { BipeApiClient.withTokenRetry({ session.accessToken() }) { api.claimWebRecords(shop, token, it) } }.getOrNull()
        ShopClaims.clear(context.applicationContext)
        if (records == null) return@LaunchedEffect
        BipeToasts.show(context.getString(R.string.bipe_loja_claimed, "@$shop"))
        val businessId = records.bookings.firstOrNull()?.businessId ?: records.orders.firstOrNull()?.businessId ?: return@LaunchedEffect
        runCatching { people.openOrCreateDm(businessId) }.getOrNull()?.let { openRoomId = it }
    }
    val navigation = PeopleNavigation(
        push = { peopleStack = peopleStack + it },
        pop = { peopleStack = peopleStack.dropLast(1) },
        openChat = { id ->
            peopleStack = emptyList()
            focusEventId = null
            openRoomId = id
        },
        openMessage = { id, event ->
            peopleStack = emptyList()
            focusEventId = event
            openRoomId = id
        },
        pickHandle = { showsHandlePick = true },
    )
    // recovery-alert, action check: on launch and on every return to the foreground.
    LaunchedEffect(foregroundCount) { recoveryAlert.check() }
    // recovery-alert, action check: at once on a recovery push for this account or its tap (bipe-chat/bipe#171).
    val recoveryToCheck by app.recoveryToCheck.collectAsState()
    LaunchedEffect(recoveryToCheck) {
        if (recoveryToCheck != session.userId) return@LaunchedEffect
        app.recoveryToCheck.value = null
        recoveryAlert.check()
    }
    // invites, refresh: at once on an invite join push for this account or its tap (bipe-chat/bipe#967).
    val invitesToRefresh by app.invitesToRefresh.collectAsState()
    LaunchedEffect(invitesToRefresh) {
        if (invitesToRefresh != session.userId) return@LaunchedEffect
        app.invitesToRefresh.value = null
        app.appTabs.invites(session).refresh()
    }
    // phone-link-status, action checkNotice: on launch and on every return to the foreground.
    LaunchedEffect(foregroundCount) { phoneNotice.check() }
    // ADR 0229: the OS age signal, at most once per recheck period (the server's age_checked_at).
    LaunchedEffect(foregroundCount) { ageSignal.check() }
    PhoneConfirmNoticeDialog(phoneNotice)
    // Critical banners refresh alongside account/profile and recovery checks.
    LaunchedEffect(foregroundCount) { remoteBanner.refresh() }
    // Spec app-update check: the tester APK looks for a newer build (ADR 0233).
    LaunchedEffect(foregroundCount) { app.appUpdate.check() }
    LaunchedEffect(foregroundCount) { recovery.load() }
    LaunchedEffect(foregroundCount) { bringPeople.load() }
    LaunchedEffect(foregroundCount) {
        pinReminder.refresh()
        syncOff = tabs.start.recoveryTokens.isAvailable && !tabs.start.recoveryTokens.isBackedUp()
    }
    // Spec notification-service, action open.
    val roomToOpen by app.roomToOpen.collectAsState()
    // Spec pix-check-result, action sendToChat: a preview from Conferir no Bipe, for this account only.
    val pixPreview by app.pixPreview.collectAsState()
    val pendingPix = remember(pixPreview) { pixPreview?.let { PixPreview.resolve(context, it) } }
    LaunchedEffect(Unit) { PixPreview.deleteStale(context) }
    // Spec share-to-chat: a share from another app, for the current account, shown under the app lock.
    val pendingShare by app.pendingShare.collectAsState()
    // Spec share-to-chat notes: the newest chats of this account are the sharing shortcuts.
    LaunchedEffect(model) {
        model.chats
            .map { chats -> chats.take(ShareShortcuts.COUNT).map { it.roomId to it.name } }
            .distinctUntilChanged()
            .collect { ShareShortcuts.update(context.applicationContext, session.userId, model.chats.value) }
    }
    LaunchedEffect(roomToOpen) {
        // Spec interno: a notification of this work account's member identity opens its room in Interno.
        roomToOpen?.takeIf { app.interno.workAccountOf(it.accountUserId) == session.userId }?.let {
            app.roomToOpen.value = null
            tabs.selectTab(AppTabsModel.Tab.CONVERSAS)
            peopleStack = emptyList()
            showsHandlePick = false
            showsRequests = false
            internoRoomId = it.roomId
            showsInterno = true
            return@LaunchedEffect
        }
        roomToOpen?.takeIf { it.accountUserId == session.userId }?.let {
            var opensChat = false
            if (it.destination == BipeNotificationDestination.CHAT) {
                opensChat = runCatching {
                    val info = session.client.getRoom(it.roomId)?.roomInfo()
                    info != null && info.membership == org.matrix.rustcomponents.sdk.Membership.JOINED && !info.isSpace
                }.getOrDefault(false)
            }
            if (app.accountStart.sessions.value.none { active -> active === session } || app.roomToOpen.value != it) return@LaunchedEffect
            // The current owner can consume this before the parent route effect; select its destination here too.
            tabs.selectTab(if (it.destination == BipeNotificationDestination.GROUPS) AppTabsModel.Tab.GRUPOS else AppTabsModel.Tab.CONVERSAS)
            peopleStack = emptyList()
            showsHandlePick = false
            showsRequests = it.destination == BipeNotificationDestination.REQUESTS
            notificationListOpen += 1
            openRoomId = it.roomId.takeIf { opensChat }
            app.roomToOpen.value = null
        }
    }
    // An open chat has no notifications, and its pushes show none.
    DisposableEffect(session, openRoomId) {
        val target = BipeNotificationTarget.create(session.userId, openRoomId)
        app.notifications.visibleRoom = target
        target?.let { app.notifications.clear(it) }
        onDispose { if (app.notifications.visibleRoom == target) app.notifications.visibleRoom = null }
    }
    val roomId = openRoomId
    // Trigger firstChatListAfterSignup (spec bring-people): Conversas with nothing open over it, after the first message
    // to the inviter (the inviter hint is gone), on an account that signed up on this phone. Once.
    val tabState by tabs.state.collectAsState()
    LaunchedEffect(roomId, peopleStack.isEmpty(), showsHandlePick, showsPinReminder, showsPinChange, showsRecoveryEmail,
        showsRequests, showsNewAccount, inviteTap, termsPhase, tabState.selectedTab) {
        if (roomId == null && peopleStack.isEmpty() && !showsHandlePick && !showsPinReminder && !showsPinChange &&
            !showsRecoveryEmail && !showsRequests && !showsNewAccount && inviteTap == null &&
            termsPhase == TermsReacceptModel.Phase.HIDDEN && tabState.selectedTab == AppTabsModel.Tab.CONVERSAS &&
            !showsBringPeople && bringPeople.memory.sheetDue && InviterGreetings(context, session.userId).get() == null
        ) {
            bringPeople.sheetShown()
            showsBringPeople = true
        }
    }
    // Spec brand-mark: chat list rows read the session's brand marks.
    // LocalEncryptionStatus: the oldMessages settings row opens the same EncryptionSheet (bipe-chat/bipe#793).
    CompositionLocalProvider(LocalBipeCompanySeals provides people.seals, LocalBipeBrandMarks provides people.brandMarks, LocalBipeHandles provides people.handles, LocalEncryptionStatus provides encryption) {
        when {
            termsPhase != TermsReacceptModel.Phase.HIDDEN -> TermsReacceptScreen(terms, onSignOut)
            pendingPix != null -> PixSendScreen(pendingPix, model, media) {
                pendingPix.delete()
                app.pixPreview.value = null
            }
            pendingShare?.takeIf { !it.isExpired } != null -> ShareToChatScreen(pendingShare!!, model, media) { sentTo ->
                // Sent: the send queue keeps the files. Cancelled: every copy goes.
                if (sentTo == null) pendingShare?.delete()
                app.pendingShare.value = null
                if (sentTo != null) {
                    tabs.selectTab(AppTabsModel.Tab.CONVERSAS)
                    peopleStack = emptyList()
                    openRoomId = sentTo
                }
            }
            alertNotice != null -> RecoveryAlertScreen(recoveryAlert) { showsRecoveryEmail = true }
            showsNewAccount -> AccountNewScreen(tabs, session, api, onClose = { showsNewAccount = false; newAccountPreset = null },
                preset = newAccountPreset)
            inviteTap != null -> InviteSignedInScreen(
                inviteTap!!, session, api, tabs.state.value.accounts.map { it.userId },
                onClose = tabs.start::inviteTapShown,
                openChat = { roomId ->
                    tabs.start.inviteTapShown()
                    tabs.selectTab(AppTabsModel.Tab.CONVERSAS)
                    peopleStack = emptyList()
                    openRoomId = roomId
                },
                openProfile = { handle ->
                    tabs.start.inviteTapShown()
                    tabs.selectTab(AppTabsModel.Tab.CONVERSAS)
                    navigation.push(PeopleRoute.ProfileLinkOpen(handle))
                },
                newAccount = { start ->
                    tabs.start.inviteTapShown()
                    newAccountPreset = start
                    showsNewAccount = true
                },
            )
            showsHandlePick -> {
                BackHandler { showsHandlePick = false }
                HandlePickScreen(handle, onClose = { showsHandlePick = false })
            }
            showsPinReminder -> {
                BackHandler { showsPinReminder = false }
                PinReminderScreen(session, api, onResult = pinReminder::checked,
                    onChangePin = { showsPinReminder = false; showsPinChange = true }, onClose = { showsPinReminder = false })
            }
            showsPinChange -> {
                BackHandler { showsPinChange = false }
                PinChangeScreen(settings, onClose = { showsPinChange = false })
            }
            showsRecoveryEmail -> RecoveryEmailAddScreen(
                api, session, current = recoveryState.account?.email, pending = recoveryState.account?.emailPending,
                pinSet = recoveryState.account?.pinSet ?: false, onSent = recovery::load, onClose = { showsRecoveryEmail = false },
            )
            showsRequests -> ChatRequestsScreen(requests, media,
                onBack = { showsRequests = false },
                onOpenChat = { showsRequests = false; openRoomId = it },
                onOpenWhoCanMessage = { showsRequests = false; navigation.push(PeopleRoute.WhoCanMessage) })
            showsInterno -> InternoScreen(session, internoRoomId) {
                showsInterno = false
                internoRoomId = null
            }
            else -> GroupHost(session, api, media, roomId, foregroundCount, onOpenRoom = {
                peopleStack = emptyList()
                openRoomId = it
            }) { groups ->
                if (showsBringPeople) {
                    val close = {
                        showsBringPeople = false
                        scope.launch { bringPeople.load() }
                        Unit
                    }
                    BackHandler { close() }
                    BringPeopleScreen(
                        bringPeople,
                        onClose = close,
                        openChat = { openRoomId = it },
                        openPerson = { navigation.push(PeopleRoute.PersonProfile(it, fromDm = false)) },
                        openInvites = groups.openInvites,
                    )
                } else if (peopleStack.isNotEmpty()) {
                    BackHandler { navigation.pop() }
                    // The people screens reach group-create, chat-notifications, dm-delete and invites through GroupHost.
                    val withGroups = PeopleNavigation(
                        push = navigation.push,
                        pop = navigation.pop,
                        openChat = navigation.openChat,
                        openMessage = navigation.openMessage,
                        pickHandle = navigation.pickHandle,
                        newGroup = { userId ->
                            scope.launch {
                                val person = runCatching { people.person(userId) }.getOrNull()
                                groups.createGroupWith(
                                    listOf(GroupPerson(userId, person?.displayName ?: Person.name(userId, null), person?.avatarUrl, person?.handle)),
                                )
                            }
                        },
                        notifications = groups.openNotifications,
                        invite = groups.openInvites,
                    )
                    PeopleScreen(peopleStack.last(), people, withGroups)
                } else if (roomId != null) {
                    BackHandler { openRoomId = null; focusEventId = null; sendMediaRoomId = null }
                    val archiveMarkers by model.archive.markers.collectAsState()
                    ChatTimelineScreen(
                        session,
                        media,
                        roomId,
                        onBack = { openRoomId = null; focusEventId = null; sendMediaRoomId = null },
                        focusEventId = focusEventId,
                        startPhotos = sendMediaRoomId == roomId,
                        onStartPhotosUsed = { sendMediaRoomId = null },
                        onHistoryHelp = encryption::openSheet,
                        onOpenGroupDetails = groups.openGroupDetails,
                        onOpenInfo = {
                            scope.launch {
                                people.dmPartner(roomId)?.let { navigation.push(PeopleRoute.PersonProfile(it, fromDm = true)) }
                            }
                        },
                        // Spec chat-archive from the DM chat menu, on the same archive as the row action.
                        archive = ChatArchiveToggle(roomId in archiveMarkers) { archived ->
                            model.currentChat(roomId)?.let { model.archive.set(it, archived) }
                        },
                        people = people,
                        onOpenChat = { openRoomId = it },
                    )
                } else {
                    // Spec chat-list-prompt (bipe-chat/bipe#894): the entries this screen owns, with their cards, while
                    // their condition holds. ChatListScreen adds its own and shows one card at a time.
                    val showsApprovePhone = encryption.collectShowsCard()
                    val asks = accountAsks(session) { navigation.push(PeopleRoute.ProfileEdit) }
                    val prompts = buildMap<BipeChatListPrompt, @Composable () -> Unit> {
                        if (showsApprovePhone) put(BipeChatListPrompt.APPROVE_PHONE) { ApprovePhoneCard(encryption) }
                        if (recovery.showsCard(recoveryState)) {
                            put(BipeChatListPrompt.RECOVERY) { RecoveryReminderCard(recovery, syncOff) { showsRecoveryEmail = true } }
                        }
                        if (showsPinCard) put(BipeChatListPrompt.PIN_REMINDER) { PinReminderCard(pinReminder) { showsPinReminder = true } }
                        bringState.reminder?.let { reminder ->
                            put(BipeChatListPrompt.BRING_PEOPLE_REMINDER) { BringPeopleReminderCard(bringPeople, reminder, openInvites = groups.openInvites) }
                        }
                        putAll(asks)
                    }
                    AppTabsScreen(
                        tabs = tabs, chatList = model, media = media, handle = handle,
                        listOpenRequest = notificationListOpen,
                        onOpenHandlePick = { showsHandlePick = true },
                        onOpenChat = { openRoomId = it },
                        onNewAccount = { showsNewAccount = true },
                        prompts = prompts,
                        onBringPeople = {
                            bringPeople.sheetShown()
                            showsBringPeople = true
                        },
                        onCreateGroup = groups.createGroup,
                        onSendMedia = {
                            focusEventId = null
                            sendMediaRoomId = it
                            openRoomId = it
                        },
                        onChatNotifications = groups.openNotifications,
                        onChatInfo = { chat ->
                            if (chat.isDm) chat.peerUserId?.let { navigation.push(PeopleRoute.PersonProfile(it, fromDm = true)) }
                            else groups.openDetailsForRoom(chat.roomId)
                        },
                        requests = requests, search = search, remoteBanner = remoteBanner,
                        onOpenRequests = { showsRequests = true },
                        onFindHandle = { navigation.push(PeopleRoute.ProfileLinkOpen(it.trim().removePrefix("@"))) },
                        onOpenMessage = { room, event ->
                            focusEventId = event
                            openRoomId = room
                        },
                        onInvite = groups.openInvites,
                        onOpenPeople = navigation.push,
                        onOpenInterno = { showsInterno = true },
                    )
                }
            }
        }
    }
    EncryptionSheet(encryption)
}

/** Spec chat-list, one scope: Conversas or Grupos (ADR 0053). Search is an action in the top bar (spec app-tabs). */
@Composable
fun ChatListScreen(
    model: ChatListModel,
    scope: ChatScope,
    media: MediaLoader,
    handle: HandlePickModel,
    onOpenSearch: () -> Unit,
    onOpenHandlePick: () -> Unit,
    onOpenChat: (String) -> Unit,
    requests: ChatRequestsModel? = null,
    remoteBanner: RemoteBannerModel? = null,
    onOpenRequests: () -> Unit = {},
    /** Spec chat-list-prompt: the entries the caller owns (approvePhone, recovery, pinReminder, bringPeopleReminder). */
    prompts: Map<BipeChatListPrompt, @Composable () -> Unit> = emptyMap(),
    onCreateGroup: () -> Unit = {},
    /** Spec chat-row-actions sendMedia: opens the chat with the photo picker. */
    onSendMedia: (String) -> Unit = {},
    onChatNotifications: (String) -> Unit = {},
    onChatInfo: (ChatSummary) -> Unit = {},
    onInvite: () -> Unit = {},
    onOpenPeople: (PeopleRoute) -> Unit = {},
    listOpenRequest: Int = 0,
    /** Spec chat-list-cards shareInvite; `null` outside Conversas. */
    api: BipeApiClient? = null,
    /** Spec chat-list-cards shareInvite: opens bring-people. */
    onBringPeople: () -> Unit = {},
    /** State muralEnabled of spec chat-list (ADR 0246): the Conversas tab of an account with Mural on. */
    mural: Boolean = false,
    /** Spec interno: opens Interno from its row; null outside Conversas. */
    onOpenInterno: (() -> Unit)? = null,
) {
    val colors = BipeTheme.colors
    val context = LocalContext.current
    val cardScope = rememberCoroutineScope()
    val cards = remember(model.session.userId) { FirstListCardsModel(context, model.session.userId) }
    val doneCards by cards.done.collectAsState()
    val notesTitle = stringResource(R.string.bipe_self_chat_title)
    val allPhase by model.phase.collectAsState()
    val allChats by model.chats.collectAsState()
    val archiveMarkers by model.archive.markers.collectAsState()
    val archiveFailed by model.archive.failed.collectAsState()
    val readFailed by model.readActionFailed.collectAsState()
    val markingRoomId by model.markingRoomId.collectAsState()
    val favouriteFailed by model.favouriteFailed.collectAsState()
    val favouritesOrder by model.favouritesOrder.collectAsState()
    /** State reorderingFavourites of spec chat-list. Not saveable: leaving the list ends reorder mode. */
    var reorderingFavourites by remember(model.session.userId, scope) { mutableStateOf(false) }
    var showingArchived by rememberSaveable(model.session.userId, scope) { mutableStateOf(false) }
    LaunchedEffect(listOpenRequest) { if (listOpenRequest > 0) showingArchived = false }
    /** State muralShowsList of spec chat-list. */
    var muralShowsList by rememberSaveable(model.session.userId, scope) { mutableStateOf(false) }
    val showsMuralTiles = mural && !muralShowsList && !showingArchived
    // Spec chat-list openMuralList: back returns to the tiles. The archived list opens from the plain list only.
    BackHandler(enabled = mural && muralShowsList) { if (showingArchived) showingArchived = false else muralShowsList = false }
    val visibleChats = withoutClearedDms(allChats, { it.roomId }, { it.lastActivity })
    // Spec work-chats: a work account with two or more people filters its customer chats; null shows the list as before.
    val work = if (scope == ChatScope.GRUPOS) null else workQueueState(model.session.userId)
    var workFilter by rememberSaveable(model.session.userId) { mutableStateOf(WorkChatFilter.ALL) }
    val chats = visibleChats.filter {
        scope.shows(it.scope) && archiveMarkers.containsKey(it.roomId) == showingArchived &&
            (work == null || workFilter == WorkChatFilter.ALL || (it.isCustomerChat && work.shows(workFilter, it.roomId)))
    }
    val phase = model.phase(scope, allPhase, chats)
    // Spec chat-list favourites: a favourite shows in the row at the top, not again below it.
    // Spec chat-list, Mural scope: no favourites row in Mural, so the plain list of Mural has every favourite as a row.
    val favourites = if (showingArchived || mural) emptyList() else {
        BipeFavouritesOrder.sorted(chats.filter { it.isFavourite }, favouritesOrder, { it.roomId }, { it.name })
    }
    LaunchedEffect(favourites.size) { if (favourites.size < 2) reorderingFavourites = false }
    val listChats = if (showingArchived || mural) chats else chats.filterNot { it.isFavourite }
    val listState = rememberLazyListState()
    // Spec chat-list, Mural grid rules: new tiers and positions wait until the screen is at rest.
    val muralTouch = remember { mutableStateOf(false) }
    var muralReplyFocused by remember { mutableStateOf(false) }
    val muralPlan = if (mural) {
        rememberMuralPlan(chats, media, atRest = !listState.isScrollInProgress && !muralTouch.value && !muralReplyFocused)
    } else {
        emptyList()
    }
    LaunchedEffect(showsMuralTiles) { if (mural) listState.scrollToItem(0) }
    fun commands(chat: ChatSummary) = ChatRowCommands(
        archived = archiveMarkers.containsKey(chat.roomId), readPending = markingRoomId != null,
        onArchive = { model.currentChat(chat.roomId)?.let { model.archive.set(it, !archiveMarkers.containsKey(it.roomId)) } },
        onRead = { model.setUnread(chat.roomId, !chat.isUnread) },
        onNotifications = { if (model.currentChat(chat.roomId) != null) onChatNotifications(chat.roomId) },
        onInfo = if (!chat.isDm || chat.peerUserId != null) ({ model.currentChat(chat.roomId)?.let(onChatInfo) }) else null,
        onSendMedia = { if (model.currentChat(chat.roomId) != null) onSendMedia(chat.roomId) },
        onFavourite = if (archiveMarkers.containsKey(chat.roomId)) null else ({ model.setFavourite(chat.roomId, !chat.isFavourite) }),
        onReorder = if (chat.isFavourite && favourites.size >= 2 && !archiveMarkers.containsKey(chat.roomId)) ({ reorderingFavourites = true }) else null,
    )
    val handleState by handle.state.collectAsState()
    val requestList = requests?.requests?.collectAsState()?.value.orEmpty()
    val groupInvites = requests?.groupInvites?.collectAsState()?.value.orEmpty()
    val pending = requests?.pending?.collectAsState()?.value.orEmpty()
    val requestsError = requests?.error?.collectAsState()?.value == true
    // Rating prompt (standards/ratings.md): a list error starts the quiet window.
    LaunchedEffect(archiveFailed || readFailed || favouriteFailed || requestsError) {
        if (archiveFailed || readFailed || favouriteFailed || requestsError) ChatRatingMoment.errorShown()
    }
    val rowCount = requestList.count { it.roomId !in pending }
    val invites = groupInvites.filter { it.roomId !in pending }
    Surface(modifier = Modifier.fillMaxSize().testTag(BipeScreen.CHAT_LIST.id), color = colors.surfaceBase) {
        Column(modifier = Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
            Row(modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    stringResource(if (scope == ChatScope.GRUPOS) R.string.bipe_tab_groups else R.string.bipe_app_chat_list_title),
                    style = MaterialTheme.typography.headlineMedium,
                    color = colors.inkPrimary,
                    modifier = Modifier.weight(1f).padding(vertical = 8.dp),
                )
                // Spec drafts openList: shown only while the account has drafts.
                val draftsState by AssistantDraftsStore.state.collectAsState()
                var showsDrafts by rememberSaveable(model.session.userId) { mutableStateOf(false) }
                if (draftsState.userId == model.session.userId && draftsState.drafts.isNotEmpty()) {
                    TextButton(onClick = { showsDrafts = true }) { Text(stringResource(R.string.bipe_app_drafts_title)) }
                }
                if (showsDrafts) {
                    AssistantDraftsList(model.session.userId, onDismiss = { showsDrafts = false }, onOpenChat = onOpenChat)
                }
                CreateGroupButton(onCreateGroup, onInvite)
                // Search apart from the bottom bar destinations, at the end of the top bar (spec app-tabs). No account
                // avatar here: Você shows the current account (MZ decision 25 Oct 2026, spec chat-list).
                IconButton(onClick = onOpenSearch) {
                    Icon(
                        painterResource(PhosphorIcon.MAGNIFYING_GLASS.drawable),
                        contentDescription = stringResource(R.string.bipe_app_tab_search),
                        tint = colors.inkPrimary,
                        modifier = Modifier.size(24.dp),
                    )
                }
            }
            // Spec live-location-banner: this account shares its live location.
            chat.bipe.app.location.LiveLocationListRow(model.session.userId)
            if (work != null && !showingArchived) WorkChatFilters(workFilter) { workFilter = it }
            // Spec interno: the row of a work account with two or more people, at the top of Conversas.
            if (work != null && onOpenInterno != null && !showingArchived) chat.bipe.app.business.InternoRow(model.session, onOpenInterno)
            // Spec notification-checkup (bipe-chat/bipe#823): the card is a chat-list-prompt entry.
            var showsCheckup by rememberSaveable { mutableStateOf(false) }
            var checkupClosed by remember { mutableIntStateOf(0) }
            if (showsCheckup) {
                Dialog(
                    onDismissRequest = { showsCheckup = false },
                    properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
                ) {
                    NotificationCheckupScreen(model.session.userId, onBack = { showsCheckup = false })
                }
            }
            // Spec chat-list-prompt (bipe-chat/bipe#894): one card at a time, from the entries whose condition holds.
            val remoteShows = remoteBanner?.collectShows() == true
            val appUpdate = (context.applicationContext as BipeApplication).appUpdate
            val updateShows = appUpdate.collectShows()
            val checkupShows = notificationCheckupShows(checkupClosed)
            val conversasCount = allChats.count { it.scope == ChatScope.CONVERSAS && !archiveMarkers.containsKey(it.roomId) }
            val firstCards = cards.visible(doneCards, conversasCount, handleState.currentHandle, BipeBringPeopleMemory(context, model.session.userId).sheetShown)
            val eligible = buildSet {
                addAll(prompts.keys)
                if (remoteShows) add(BipeChatListPrompt.REMOTE_BANNER)
                if (updateShows) add(BipeChatListPrompt.APP_UPDATE)
                if (checkupShows) add(BipeChatListPrompt.NOTIFICATION_CHECKUP)
                if (handleState.showsPrompt) add(BipeChatListPrompt.HANDLE)
                firstCards.forEach { card -> BipeChatListPrompt.entries.firstOrNull { it.name == card.name }?.let { add(it) } }
            }
            val slot = remember(model.session.userId) { BipePromptSlot(context, model.session.userId) }
            val promptCard = if (showingArchived) null else slot.chatListCard(eligible)
            fun runCard(card: BipeOnboardingCard, target: BipeOnboardingTarget) {
                cards.finish(card)
                when (target) {
                    // Spec chat-list-cards shareInvite: opens bring-people (bipe-chat/bipe#752).
                    BipeOnboardingTarget.SHARE_INVITE -> onBringPeople()
                    BipeOnboardingTarget.SHARE_PROFILE -> handleState.currentHandle?.let { BipeProfileLink.url(it) }?.let { link ->
                        context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain")
                            .putExtra(Intent.EXTRA_TEXT, link), null))
                    }
                    BipeOnboardingTarget.PROFILE_QR -> onOpenPeople(PeopleRoute.ProfileQr)
                    BipeOnboardingTarget.NOTES -> cardScope.launch {
                        runCatching { model.openNotes(notesTitle) }.getOrNull()?.let(onOpenChat)
                    }
                    else -> Unit
                }
            }
            run {
                when (phase) {
                    ChatListModel.Phase.LOADING -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = colors.accentFill)
                    }
                    ChatListModel.Phase.EMPTY, ChatListModel.Phase.LOADED -> LazyColumn(
                        modifier = Modifier.fillMaxSize().then(if (mural) Modifier.imePadding().muralTouchWatch(muralTouch) else Modifier),
                        state = listState,
                    ) {
                        // Spec chat-list favourites: the first item, above banners, cards, requests and invites.
                        if (favourites.isNotEmpty()) item(key = "favourites") {
                            FavouritesGrid(
                                favourites, media, model.session.userId, ::commands, onOpenChat,
                                reordering = reorderingFavourites,
                                onDone = { reorderingFavourites = false },
                                onMove = { roomId, index -> model.moveFavourite(roomId, index, favourites.map { it.roomId }) },
                            )
                        }
                        // Spec chat-list-prompt: under the favourites, so it scrolls with the chats (MZ decision 25 Oct 2026).
                        promptCard?.let { card ->
                            item(key = "prompt-${card.name}") {
                                LaunchedEffect(card) { slot.didShow(card) }
                                when (card) {
                                    BipeChatListPrompt.REMOTE_BANNER -> remoteBanner?.let { RemoteBannerCard(it, context) }
                                    BipeChatListPrompt.APP_UPDATE -> AppUpdateCard(appUpdate)
                                    BipeChatListPrompt.NOTIFICATION_CHECKUP ->
                                        NotificationCheckupCard(onOpen = { showsCheckup = true }, onClose = { checkupClosed++ })
                                    BipeChatListPrompt.HANDLE -> HandlePromptCard(handle, open = onOpenHandlePick)
                                    BipeChatListPrompt.INVITE, BipeChatListPrompt.PROFILE, BipeChatListPrompt.NOTES -> {
                                        val first = BipeOnboardingCard.entries.first { it.name == card.name }
                                        FirstListCard(first, handleState.currentHandle) { target -> runCard(first, target) }
                                    }
                                    else -> prompts[card]?.invoke()
                                }
                            }
                        }
                        // Spec chat-archive openArchived: Archived opens from the last row of the list; this row goes back.
                        // The action errors scroll with the list, after the cards (same order as iOS).
                        if (mural && muralShowsList && !showingArchived) item(key = "mural-back") {
                            ListEntryRow(PhosphorIcon.CARET_LEFT, stringResource(R.string.bipe_app_chat_list_title)) { muralShowsList = false }
                        }
                        if (showingArchived) item(key = "archived-back") {
                            ListEntryRow(PhosphorIcon.CARET_LEFT, stringResource(if (scope == ChatScope.GRUPOS) R.string.bipe_tab_groups else R.string.bipe_app_chat_list_title)) {
                                showingArchived = false
                            }
                        }
                        if (readFailed) item(key = "read-error") {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(stringResource(R.string.bipe_chat_read_error), color = colors.trustDangerInk, modifier = Modifier.weight(1f).padding(16.dp))
                                TextButton(onClick = model::retryReadAction, enabled = markingRoomId == null) { Text(stringResource(R.string.bipe_app_retry)) }
                            }
                        }
                        if (favouriteFailed) item(key = "favourite-error") {
                            Text(stringResource(R.string.bipe_error_generic), color = colors.trustDangerInk, modifier = Modifier.padding(16.dp))
                        }
                        if (archiveFailed) item(key = "archive-error") {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(stringResource(R.string.bipe_archive_error), color = colors.trustDangerInk, modifier = Modifier.weight(1f).padding(16.dp))
                                TextButton(onClick = { model.archive.retry(allChats) }) { Text(stringResource(R.string.bipe_app_retry)) }
                            }
                        }
                        // The requests row and the group invites (specs chat-requests and chat-list-filters).
                        if (!showingArchived && scope != ChatScope.GRUPOS && rowCount > 0) item(key = "requests") { ChatRequestsRow(rowCount, onOpenRequests) }
                        if (!showingArchived && scope != ChatScope.CONVERSAS && requests != null) {
                            items(invites, key = { "invite-${it.roomId}" }) { invite ->
                                GroupInviteRow(requests, invite, media, onOpenChat)
                            }
                        }
                        if (requestsError) item(key = "requests-error") {
                            Text(stringResource(R.string.bipe_error_generic), color = colors.trustDangerInk, modifier = Modifier.padding(16.dp))
                        }
                        if (phase == ChatListModel.Phase.EMPTY) item(key = "empty") {
                            if (showingArchived) Text(stringResource(R.string.bipe_archived_empty), color = colors.inkSecondary, modifier = Modifier.padding(16.dp))
                            else {
                                EmptyState(scope, onStartChat = { onOpenPeople(PeopleRoute.Contacts) }, onCreateGroup = onCreateGroup)
                                // Spec chat-list loadMore: a page with no chat for this tab asks for the next page.
                                LaunchedEffect(allChats.size) { model.loadMore(scope) }
                            }
                        }
                        if (showsMuralTiles) {
                            muralItems(
                                muralPlan, chats, media, model, ::commands, onOpenChat,
                                onReplyFocus = { muralReplyFocused = it },
                                onShowList = { muralShowsList = true },
                                onLoadMore = { model.loadMore(scope) },
                            )
                        } else {
                            items(listChats, key = { it.roomId }) { listed ->
                                // Spec work-chats: each customer chat shows who has it.
                                val chat = if (work != null && listed.isCustomerChat) listed.copy(assignee = workAssigneeText(work, listed.roomId)) else listed
                                ArchivedChatRow(chat, media, ownerId = model.session.userId, commands = commands(chat), onOpen = { onOpenChat(chat.roomId) })
                                if (!showingArchived && chat.roomId == listChats.lastOrNull()?.roomId) {
                                    LaunchedEffect(allChats.size) { model.loadMore(scope) }
                                }
                            }
                            if (!showingArchived) item(key = "archived") {
                                ListEntryRow(PhosphorIcon.ARCHIVE, stringResource(R.string.bipe_archived_title)) { showingArchived = true }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun ChatRow(chat: ChatSummary, media: MediaLoader, onLongClick: (() -> Unit)? = null, actions: @Composable () -> Unit = {}, onClick: () -> Unit) {
    val colors = BipeTheme.colors
    val context = LocalContext.current
    val menuLabel = stringResource(R.string.bipe_chat_actions)
    Row(
        modifier = Modifier.fillMaxWidth()
            .combinedClickable(onClick = onClick, onLongClick = onLongClick, onLongClickLabel = menuLabel.takeIf { onLongClick != null })
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(chat.name, chat.avatarUrl, media, userId = chat.peerUserId, official = chat.isNewsRoom, members = chat.avatarMembers)
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                val sealUserId = chat.peerUserId.takeIf { chat.isDm }
                val hasSeal = sealMarkOf(sealUserId) != null
                Text(
                    chat.name,
                    style = MaterialTheme.typography.titleMedium,
                    color = colors.inkPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = !chat.isOfficial && !hasSeal),
                )
                if (chat.isOfficial) {
                    Spacer(Modifier.width(6.dp))
                    OfficialBadge()
                }
                if (hasSeal) {
                    Spacer(Modifier.width(6.dp))
                    SealMark(sealUserId)
                }
                if (chat.isOfficial || hasSeal) Spacer(Modifier.weight(1f))
                chat.lastActivity?.let { time ->
                    Text(
                        timeLabel(context, time),
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.inkSecondary,
                        maxLines = 1,
                        modifier = Modifier.semantics {
                            contentDescription = java.text.DateFormat.getDateTimeInstance(
                                java.text.DateFormat.FULL, java.text.DateFormat.SHORT,
                                context.resources.configuration.locales[0],
                            ).format(time)
                        },
                    )
                }
            }
            // Spec brand-mark: a reseller's mark under the name.
            BrandMarkCaption(chat.peerUserId)
            // Spec work-chats: who has the chat, inside a work account with two or more people.
            chat.assignee?.let { line ->
                Text(line, style = MaterialTheme.typography.labelMedium, color = colors.accentInk, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    chat.lastMessage.orEmpty(),
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.inkSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                // Spec chat-notifications: a muted chat keeps its badge, without sound or notification.
                if (chat.isMuted) {
                    Icon(
                        painterResource(PhosphorIcon.BELL_SLASH.drawable),
                        contentDescription = stringResource(R.string.bipe_app_notification_mode_off),
                        tint = colors.glyphSecondary,
                        modifier = Modifier.padding(start = 8.dp).size(16.dp),
                    )
                }
                ChatUnreadBadge(chat)
            }
        }
        actions()
    }
}

/** The unread count of a chat, with the @ mark of a mention, or the dot of a chat marked unread. Nothing when read. */
@Composable
internal fun ChatUnreadBadge(chat: ChatSummary) {
    val colors = BipeTheme.colors
    if (chat.unreadCount > 0) {
        if (chat.mentionCount > 0) {
            // A mention has its own mark, not only a colour (bipe#497). The count's label reads it.
            Text(
                "@",
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Bold,
                color = colors.inkOnAccent,
                modifier = Modifier
                    .padding(start = 8.dp)
                    .background(colors.accentFill, CircleShape)
                    .padding(horizontal = 6.dp, vertical = 2.dp)
                    .clearAndSetSemantics {},
            )
        }
        val count = NumberFormat.getIntegerInstance().format(chat.unreadCount)
        // A mention is read with the count; the badge shows it by colour only (bipe#495).
        val unread = stringResource(R.string.bipe_app_chat_list_unread, count)
        val label = if (chat.mentionCount > 0) "$unread, ${stringResource(R.string.bipe_a11y_mention)}" else unread
        Text(
            count,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold,
            color = colors.inkOnAccent,
            modifier = Modifier
                .padding(start = 8.dp)
                .background(colors.accentFill, CircleShape)
                .padding(horizontal = 7.dp, vertical = 2.dp)
                .semantics { contentDescription = label },
        )
    } else if (chat.isMarkedUnread) {
        val unreadLabel = stringResource(R.string.bipe_chat_unread_state)
        Box(Modifier.size(8.dp).background(colors.accentFill, CircleShape).semantics { contentDescription = unreadLabel })
    }
}

private fun timeLabel(context: android.content.Context, time: Long): String =
    if (DateUtils.isToday(time)) {
        DateUtils.formatDateTime(context, time, DateUtils.FORMAT_SHOW_TIME)
    } else {
        DateUtils.formatDateTime(context, time, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_MONTH or DateUtils.FORMAT_NO_YEAR)
    }

/** The empty messages of chat-list-filters: noChats offers start chat. */
@Composable
private fun EmptyState(scope: ChatScope, onStartChat: () -> Unit, onCreateGroup: () -> Unit) {
    val colors = BipeTheme.colors
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (scope == ChatScope.GRUPOS) {
            Text(stringResource(R.string.bipe_groups_empty_title), style = MaterialTheme.typography.titleMedium, color = colors.inkPrimary)
            Text(stringResource(R.string.bipe_groups_empty_body), color = colors.inkSecondary)
            // Spec chat-list-cards createGroup.
            TextButton(onClick = onCreateGroup) { Text(stringResource(R.string.bipe_groups_empty_create)) }
        } else {
            Text(stringResource(R.string.bipe_chats_empty_title), style = MaterialTheme.typography.titleMedium, color = colors.inkPrimary)
            Text(stringResource(R.string.bipe_chats_empty_body), color = colors.inkSecondary)
            TextButton(onClick = onStartChat) { Text(stringResource(R.string.bipe_action_start_chat)) }
        }
    }
}
