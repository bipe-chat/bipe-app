// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

package chat.bipe.app.chatlist

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import chat.bipe.app.BipeTheme
import chat.bipe.app.common.MediaLoader
import chat.bipe.shared.R

/**
 * Spec chat-list favourites: large avatars, three per line, the name under each.
 * In reorder mode (spec chat-list reorderingFavourites) a cell drags onto another cell to take its place; tap does nothing.
 */
@Composable
fun FavouritesGrid(
    chats: List<ChatSummary>, media: MediaLoader, ownerId: String, commands: (ChatSummary) -> ChatRowCommands,
    onOpen: (String) -> Unit,
    reordering: Boolean = false,
    onDone: () -> Unit = {},
    onMove: (roomId: String, index: Int) -> Unit = { _, _ -> },
) {
    val view = LocalView.current
    val label = stringResource(R.string.bipe_chat_favourites)
    val latestChats by rememberUpdatedState(chats)
    val latestMove by rememberUpdatedState(onMove)
    val drag = remember(view) { FavouritesDrag(view, { latestChats }, { id, index -> latestMove(id, index) }) }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)
            .semantics { contentDescription = label },
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        if (reordering) ReorderHeader(onDone)
        chats.chunked(COLUMNS).forEachIndexed { lineIndex, line ->
            Row(
                Modifier.zIndex(if (line.any { it.roomId == drag.lifted }) 1f else 0f),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                line.forEachIndexed { column, chat ->
                    val slot = Modifier.weight(1f)
                    if (reordering) {
                        FavouriteCell(
                            chat, media, ownerId, commands(chat),
                            slot.favouriteDrag(drag, chat.roomId).moveActions(chat.roomId, lineIndex * COLUMNS + column, chats.size, onMove),
                            reordering = true,
                        ) {}
                    } else {
                        FavouriteCell(chat, media, ownerId, commands(chat), slot) { onOpen(chat.roomId) }
                    }
                }
                repeat(COLUMNS - line.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun ReorderHeader(onDone: () -> Unit) {
    val colors = BipeTheme.colors
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(
            stringResource(R.string.bipe_chat_favourites_reorder_hint),
            style = MaterialTheme.typography.bodySmall,
            color = colors.inkSecondary,
            modifier = Modifier.weight(1f),
        )
        TextButton(onClick = onDone) {
            Text(stringResource(R.string.bipe_chat_favourites_reorder_done), color = colors.accentFill, fontWeight = FontWeight.SemiBold)
        }
    }
}

/** Screen readers move a favourite one place earlier or later without dragging. */
@Composable
private fun Modifier.moveActions(roomId: String, index: Int, count: Int, onMove: (String, Int) -> Unit): Modifier {
    val earlier = stringResource(R.string.bipe_chat_favourite_move_earlier)
    val later = stringResource(R.string.bipe_chat_favourite_move_later)
    return semantics {
        customActions = buildList {
            if (index > 0) add(CustomAccessibilityAction(earlier) { onMove(roomId, index - 1); true })
            if (index < count - 1) add(CustomAccessibilityAction(later) { onMove(roomId, index + 1); true })
        }
    }
}

private const val COLUMNS = 3
