// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

package chat.bipe.app.chatlist

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import chat.bipe.app.BipeTheme
import chat.bipe.app.common.Avatar
import chat.bipe.app.common.MediaLoader
import chat.bipe.app.common.OfficialBadge
import chat.bipe.app.common.bipeHaptic
import chat.bipe.shared.R
import chat.bipe.shared.generated.BipeHaptic

internal const val FAVOURITE_AVATAR_MAX = 92

/** One favourite: the avatar with an unread dot, and the name under it. Tap opens the chat; long press opens the row menu. */
@Composable
internal fun FavouriteCell(
    chat: ChatSummary, media: MediaLoader, ownerId: String, commands: ChatRowCommands, modifier: Modifier,
    reordering: Boolean = false, onOpen: () -> Unit,
) {
    val menu = rememberChatRowMenu(ownerId, chat.roomId)
    val view = LocalView.current
    val unread = stringResource(R.string.bipe_chat_unread_state)
    val spoken = if (chat.isUnread) "${chat.name}, $unread" else chat.name
    val actionsLabel = stringResource(R.string.bipe_chat_actions)
    val touch = if (reordering) Modifier else Modifier
        .combinedClickable(
            onClick = onOpen,
            onLongClick = { view.bipeHaptic(BipeHaptic.Hold); menu.value = true },
            onLongClickLabel = actionsLabel,
        )
        .chatRowSemantics(chat, commands, menu)
    Box(modifier) {
        Column(
            Modifier.fillMaxWidth().then(touch)
                .semantics(mergeDescendants = true) { contentDescription = spoken }
                .padding(vertical = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            FavouriteAvatar(chat, media)
            FavouriteName(chat)
        }
        if (!reordering) ChatRowMenu(chat, commands, menu)
    }
}

/** The avatar takes 80% of its column, so it follows the screen width, not the font scale. */
@Composable
private fun FavouriteAvatar(chat: ChatSummary, media: MediaLoader) {
    BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        val diameter = minOf(maxWidth * 0.8f, FAVOURITE_AVATAR_MAX.dp)
        Avatar(
            chat.name, chat.avatarUrl, media, size = diameter, userId = chat.peerUserId,
            official = chat.isNewsRoom, members = chat.avatarMembers,
        )
        if (chat.isUnread) UnreadDot(inset = (maxWidth - diameter) / 2)
    }
}

@Composable
private fun BoxScope.UnreadDot(inset: Dp) {
    val colors = BipeTheme.colors
    Box(
        Modifier.align(Alignment.TopEnd).padding(end = inset).size(20.dp)
            .border(2.dp, colors.surfaceBase, CircleShape)
            .padding(2.dp)
            .background(colors.accentFill, CircleShape),
    )
}

@Composable
private fun FavouriteName(chat: ChatSummary) {
    Row(
        Modifier.padding(top = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            chat.name,
            style = MaterialTheme.typography.labelMedium,
            color = BipeTheme.colors.inkPrimary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            textAlign = TextAlign.Center,
            modifier = Modifier.weight(1f, fill = false),
        )
        if (chat.isOfficial) OfficialBadge()
    }
}
