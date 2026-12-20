// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

package chat.bipe.app.rating

import android.app.Activity
import android.content.Context
import chat.bipe.app.BuildConfig
import chat.bipe.shared.rating.RatingPromptController
import chat.bipe.shared.rating.SharedPreferencesRatingPromptStore
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

/**
 * Bipe's satisfaction moment for the native rating prompt (michellzappa/factory standards/ratings.md,
 * bipe-chat/bipe#1707): the person comes back to the chat list after a message of theirs went out, with no failed send
 * and no error shown in between. The pacing engine ([RatingPromptController]) counts one event per return and enforces
 * the days. Never called inside an open chat, so the sheet never lands over a conversation. No sentiment question, no
 * copy about stars. The Play call is in the Play flavour (`NativeRatingPrompt`); the foss flavour never asks.
 */
object ChatRatingMoment {
    private lateinit var controller: RatingPromptController
    @Volatile private var sentInOpenChat = false

    /** App start: opens the device-local pacing state and stamps the first launch. */
    fun init(context: Context) {
        controller = RatingPromptController(
            SharedPreferencesRatingPromptStore(context.applicationContext.getSharedPreferences("bipe_rating_prompt", Context.MODE_PRIVATE)),
        )
        controller.noteLaunch()
    }

    /** No prompt in a debug build: it has no store page to rate. Bipe has no demo mode in the Android app. */
    private val suppressed: Boolean get() = BuildConfig.DEBUG

    /** A message of this device went from sending to sent. */
    fun messageSent() {
        sentInOpenChat = true
    }

    /** A message of this device failed to send: no satisfaction from this visit, and 24 hours of quiet. */
    fun sendFailed() = errorShown()

    /** Any error that the person sees (a failed action, a failed list action). */
    fun errorShown() {
        sentInOpenChat = false
        controller.recordError()
    }

    /** A chat opens: a request that waits for the settle delay is dropped. */
    fun chatOpened() = controller.cancelPending()

    /** The chat list shows again after a chat. */
    fun listShown() {
        if (!sentInOpenChat) return
        sentInOpenChat = false
        controller.recordSatisfaction(suppressed = suppressed)
    }

    /** The activity left the resumed state: a request that waits is dropped, so the sheet never lands in the background. */
    fun activityPaused() = controller.cancelPending()

    /**
     * Runs while [activity] is resumed. Each satisfaction event restarts the settle delay; when the person pauses, the
     * Play flavour asks Google Play for the sheet. Play owns the sheet and its quota.
     */
    suspend fun launchWhenSettled(activity: Activity) {
        controller.requests.collectLatest {
            delay(controller.settleDelayMs)
            if (controller.consumePending()) NativeRatingPrompt.launch(activity)
        }
    }
}
