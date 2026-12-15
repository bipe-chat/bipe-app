// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

package chat.bipe.app.chatlist

import android.view.View
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.zIndex
import chat.bipe.app.common.bipeHaptic
import chat.bipe.shared.generated.BipeHaptic

/**
 * Drag state of the favourites reorder mode (spec chat-list reorderingFavourites).
 * One cell at a time is lifted and follows the finger; the cell under its centre is the target.
 * Letting go over a target moves the lifted chat to the target's index.
 */
@Stable
internal class FavouritesDrag(
    private val view: View,
    private val chats: () -> List<ChatSummary>,
    private val move: (roomId: String, index: Int) -> Unit,
) {
    /** Cell bounds in root coordinates, keyed by room id. */
    val bounds = mutableStateMapOf<String, Rect>()
    var lifted by mutableStateOf<String?>(null)
        private set
    var shift by mutableStateOf(Offset.Zero)
        private set
    var target by mutableStateOf<String?>(null)
        private set

    fun lift(roomId: String) {
        lifted = roomId
        shift = Offset.Zero
    }

    fun follow(roomId: String, delta: Offset) {
        shift += delta
        val centre = bounds[roomId]?.center?.plus(shift)
        target = centre?.let { point ->
            bounds.entries.firstOrNull { (id, box) -> id != roomId && box.contains(point) }?.key
        }
    }

    fun drop() {
        val from = lifted
        val to = chats().indexOfFirst { it.roomId == target }
        if (from != null && to >= 0 && target != from) {
            view.bipeHaptic(BipeHaptic.Hold)
            move(from, to)
        }
        reset()
    }

    fun reset() {
        lifted = null
        target = null
        shift = Offset.Zero
    }
}

/** Reports the cell's bounds and moves it with the finger while it is the lifted one. */
internal fun Modifier.favouriteDrag(drag: FavouritesDrag, roomId: String): Modifier = this
    .onGloballyPositioned { drag.bounds[roomId] = it.boundsInRoot() }
    .zIndex(if (drag.lifted == roomId) 1f else 0f)
    .graphicsLayer {
        if (drag.lifted == roomId) {
            translationX = drag.shift.x
            translationY = drag.shift.y
        }
        alpha = if (drag.target == roomId) 0.5f else 1f
    }
    .pointerInput(roomId) {
        detectDragGestures(
            onDragStart = { drag.lift(roomId) },
            onDrag = { change, delta ->
                change.consume()
                drag.follow(roomId, delta)
            },
            onDragEnd = drag::drop,
            onDragCancel = drag::reset,
        )
    }
