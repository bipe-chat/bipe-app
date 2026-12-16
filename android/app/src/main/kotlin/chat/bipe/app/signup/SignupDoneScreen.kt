// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

package chat.bipe.app.signup

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import chat.bipe.app.common.bipeMotion
import chat.bipe.phosphor.PhosphorIcon
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import chat.bipe.app.BipeTheme
import chat.bipe.app.account.AccountSession
import chat.bipe.app.account.SignupOutcome
import chat.bipe.app.common.BipeMarkShape
import chat.bipe.shared.R
import chat.bipe.shared.generated.BipeOnboarding
import chat.bipe.shared.generated.BipeScreen
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.matrix.rustcomponents.sdk.CreateRoomParameters
import org.matrix.rustcomponents.sdk.MessageType
import org.matrix.rustcomponents.sdk.RoomPreset
import org.matrix.rustcomponents.sdk.RoomVisibility
import org.matrix.rustcomponents.sdk.TextMessageContent
import org.matrix.rustcomponents.sdk.messageEventContentNew

/** Spec signup-done (bipe-shared product/screens/signup-done.json). */
class SignupDoneModel(
    private val session: AccountSession,
    outcome: SignupOutcome,
    private val scope: CoroutineScope,
    /** bipe_inviter_greeting. */
    private val greeting: String,
    /** The room to open: a chat ID, or `null` for the chat list. */
    private val onContinue: (String?) -> Unit,
) {
    enum class Phase { SHOWN, OPENING_CHAT }

    private val _phase = MutableStateFlow(Phase.SHOWN)
    val phase: StateFlow<Phase> = _phase.asStateFlow()
    val inviterUserId = outcome.inviterUserId
    val inviterHandle = outcome.inviterHandle
    private val groupRoomId = outcome.groupRoomId
    private val sendsGreeting = outcome.sendsGreeting
    private var continued = false

    /** Action appear: the success line for a short moment, then continue. */
    fun appear() {
        scope.launch {
            delay(1_500)
            continueFlow()
        }
    }

    /** Action continue: the chat with the inviter, or the chat list. */
    fun continueFlow() {
        if (continued) return
        continued = true
        val group = groupRoomId
        if (group != null) {
            // Spec group-link-open: the groups service account invited the new account at sign-up. The group opens first.
            _phase.value = Phase.OPENING_CHAT
            scope.launch {
                if (runCatching { session.client.joinRoomById(group) }.isSuccess) return@launch onContinue(group)
                val inviter = inviterUserId ?: return@launch onContinue(null)
                onContinue(directChat(inviter))
            }
            return
        }
        val inviter = inviterUserId ?: return onContinue(null)
        _phase.value = Phase.OPENING_CHAT
        scope.launch {
            val roomId = directChat(inviter)
            if (sendsGreeting && roomId != null) greet(roomId)
            onContinue(roomId)
        }
    }

    /** The hello of a second account to the account that invited it. The send queue keeps it until it goes out. */
    private suspend fun greet(roomId: String) {
        runCatching {
            session.client.getRoom(roomId)?.timeline()?.use {
                it.send(messageEventContentNew(MessageType.Text(TextMessageContent(greeting, null))))
            }
        }
    }

    /** The DM with the inviter: the existing one, else a new encrypted one that invites them. Never a second DM. */
    private suspend fun directChat(userId: String): String? {
        val client = session.client
        runCatching { client.getDmRoom(userId) }.getOrNull()?.let { return it.id() }
        val parameters = CreateRoomParameters(
            name = null,
            isEncrypted = true,
            isDirect = true,
            visibility = RoomVisibility.Private,
            preset = RoomPreset.TRUSTED_PRIVATE_CHAT,
            invite = listOf(userId),
        )
        val roomId = runCatching { client.createRoom(parameters) }.getOrNull() ?: return null
        runCatching { client.awaitRoomRemoteEcho(roomId) }
        return roomId
    }
}

@Composable
fun SignupDoneScreen(session: AccountSession, outcome: SignupOutcome, onContinue: (String?) -> Unit) {
    val scope = rememberCoroutineScope()
    val greeting = stringResource(R.string.bipe_inviter_greeting)
    val model = remember(session) { SignupDoneModel(session, outcome, scope, greeting, onContinue) }
    val phase by model.phase.collectAsState()
    val colors = BipeTheme.colors
    LaunchedEffect(model) { model.appear() }
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { shown = true }
    val badge by animateFloatAsState(if (shown) 1f else 0.3f, bipeMotion(spring(dampingRatio = 0.45f)), label = "badge")
    Surface(
        modifier = Modifier.fillMaxSize().clickable(onClick = model::continueFlow).testTag(BipeScreen.SIGNUP_DONE.id),
        color = colors.surfaceBase,
    ) {
        OnboardingBackdrop()
        Column(
            modifier = Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(24.dp, Alignment.CenterVertically),
        ) {
            Box(Modifier.size(140.dp).clearAndSetSemantics {}, contentAlignment = Alignment.BottomEnd) {
                Box(Modifier.fillMaxSize().background(colors.accentWash, CircleShape), contentAlignment = Alignment.Center) {
                    Box(
                        Modifier.size(76.dp)
                            .shadow(10.dp, BipeMarkShape, ambientColor = colors.accentFill, spotColor = colors.accentFill)
                            .background(Brush.linearGradient(listOf(colors.accentFill, colors.accentFillPressed)), BipeMarkShape),
                    )
                }
                Box(
                    Modifier.offset(x = (-4).dp, y = (-4).dp).size(44.dp).scale(badge).alpha(if (shown) 1f else 0f)
                        .background(colors.surfaceBase, CircleShape).padding(4.dp)
                        .background(colors.statusSuccess, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(painterResource(PhosphorIcon.CHECK.drawable), contentDescription = null, tint = colors.inkOnAccent, modifier = Modifier.size(22.dp))
                }
            }
            Text(
                stringResource(BipeOnboarding.created),
                style = MaterialTheme.typography.headlineLarge,
                fontWeight = FontWeight.Bold,
                color = colors.inkPrimary,
                textAlign = TextAlign.Center,
            )
            if (phase == SignupDoneModel.Phase.OPENING_CHAT) CircularProgressIndicator(color = colors.accentFill)
        }
    }
}
