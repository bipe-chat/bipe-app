// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

package chat.bipe.shared.rating

import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/**
 * Configuration for the unfiltered native store rating prompt
 * (`michellzappa/factory` `standards/ratings.md` §5).
 */
data class RatingPromptConfig(
    val minInstallDays: Int = 3,
    val minEvents: Int = 5,
    val minActiveDays: Int = 2,
    val cooldownDays: Int = 60,
    val errorQuietHours: Int = 24,
    /** Wait after the last satisfaction event before the sheet appears; a new event restarts it. */
    val settleDelayMs: Long = 1_500L,
)

/** Device-local persistence for rating prompt pacing state. */
interface RatingPromptStore {
    var firstLaunchAtMs: Long?
    var eventCount: Int
    var activeDayKeys: Set<String>
    var lastPromptAtMs: Long?
    var lastErrorAtMs: Long?
}

/** `SharedPreferences`-backed store for production Android clients. */
class SharedPreferencesRatingPromptStore(
    private val prefs: SharedPreferences,
) : RatingPromptStore {
    private object Keys {
        const val FIRST_LAUNCH_AT_MS = "bipe.ratingPrompt.firstLaunchAtMs"
        const val EVENT_COUNT = "bipe.ratingPrompt.eventCount"
        const val ACTIVE_DAY_KEYS = "bipe.ratingPrompt.activeDayKeys"
        const val LAST_PROMPT_AT_MS = "bipe.ratingPrompt.lastPromptAtMs"
        const val LAST_ERROR_AT_MS = "bipe.ratingPrompt.lastErrorAtMs"
    }

    override var firstLaunchAtMs: Long?
        get() = if (prefs.contains(Keys.FIRST_LAUNCH_AT_MS)) prefs.getLong(Keys.FIRST_LAUNCH_AT_MS, 0L) else null
        set(value) {
            prefs.edit().apply {
                if (value == null) remove(Keys.FIRST_LAUNCH_AT_MS) else putLong(Keys.FIRST_LAUNCH_AT_MS, value)
            }.apply()
        }

    override var eventCount: Int
        get() = prefs.getInt(Keys.EVENT_COUNT, 0)
        set(value) {
            prefs.edit().putInt(Keys.EVENT_COUNT, value).apply()
        }

    override var activeDayKeys: Set<String>
        get() = prefs.getStringSet(Keys.ACTIVE_DAY_KEYS, emptySet())?.toSet() ?: emptySet()
        set(value) {
            prefs.edit().putStringSet(Keys.ACTIVE_DAY_KEYS, value.toSet()).apply()
        }

    override var lastPromptAtMs: Long?
        get() = if (prefs.contains(Keys.LAST_PROMPT_AT_MS)) prefs.getLong(Keys.LAST_PROMPT_AT_MS, 0L) else null
        set(value) {
            prefs.edit().apply {
                if (value == null) remove(Keys.LAST_PROMPT_AT_MS) else putLong(Keys.LAST_PROMPT_AT_MS, value)
            }.apply()
        }

    override var lastErrorAtMs: Long?
        get() = if (prefs.contains(Keys.LAST_ERROR_AT_MS)) prefs.getLong(Keys.LAST_ERROR_AT_MS, 0L) else null
        set(value) {
            prefs.edit().apply {
                if (value == null) remove(Keys.LAST_ERROR_AT_MS) else putLong(Keys.LAST_ERROR_AT_MS, value)
            }.apply()
        }
}

/** In-memory store for deterministic unit tests. */
class InMemoryRatingPromptStore : RatingPromptStore {
    override var firstLaunchAtMs: Long? = null
    override var eventCount: Int = 0
    override var activeDayKeys: Set<String> = emptySet()
    override var lastPromptAtMs: Long? = null
    override var lastErrorAtMs: Long? = null
}

/**
 * Pacing of the unfiltered native Google Play In-App Review (`michellzappa/factory` `standards/ratings.md`).
 *
 * Satisfaction moment in Bipe: the chat list shows again after a message of the person went out, with no failed
 * send (`ChatRatingMoment` in the app module). Never gates behind a sentiment question, never asks for 5 stars, and
 * never treats Play's review flow completion as proof that the user saw or submitted a rating. This class holds no
 * Play call: the Play flavour of the app launches the flow (`NativeRatingPrompt`, ADR 0150).
 */
class RatingPromptController(
    private val store: RatingPromptStore,
    private val config: RatingPromptConfig = RatingPromptConfig(),
    private val zoneId: ZoneId = ZoneId.systemDefault(),
    private val nowMs: () -> Long = { System.currentTimeMillis() },
) {
    private val lock = Any()
    private var pending = false
    private val _requests = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val requests: SharedFlow<Unit> = _requests.asSharedFlow()

    /** Records the first launch timestamp if it has not been stamped yet. */
    fun noteLaunch(now: Long = nowMs()) {
        synchronized(lock) {
            if (store.firstLaunchAtMs == null) {
                store.firstLaunchAtMs = now
            }
        }
    }

    /** Records a user-facing error to enforce the quiet window (`errorQuietHours`). */
    fun recordError(now: Long = nowMs()) {
        synchronized(lock) {
            store.lastErrorAtMs = now
            pending = false
        }
    }

    /** Drops a request that waits for the settle delay (undo, delete, or other friction). */
    fun cancelPending() {
        synchronized(lock) { pending = false }
    }

    /** True once, while a request waits; the activity calls it after the settle delay, then launches the flow. */
    fun consumePending(): Boolean = synchronized(lock) {
        val was = pending
        pending = false
        was
    }

    /**
     * Records a completed satisfaction action (a chat list return after a sent message). When all pacing rules pass
     * it marks a request pending. While a request is pending, every satisfaction event emits
     * on [requests], so a collector can restart its settle delay (`collectLatest { delay(...) }`)
     * and call [consumePending] after the burst ends. Returns `true` if this event passed pacing.
     */
    fun recordSatisfaction(
        now: Long = nowMs(),
        suppressed: Boolean = false,
    ): Boolean {
        val shouldRequest = synchronized(lock) {
            if (store.firstLaunchAtMs == null) {
                store.firstLaunchAtMs = now
            }
            store.eventCount += 1

            val days = (store.activeDayKeys + dayKey(now)).sorted().takeLast(14).toSet()
            store.activeDayKeys = days

            if (suppressed || !isEligibleLocked(now)) {
                false
            } else {
                store.lastPromptAtMs = now
                pending = true
                true
            }
        }

        val emit = synchronized(lock) { pending }
        if (emit) {
            _requests.tryEmit(Unit)
        }
        return shouldRequest
    }

    val settleDelayMs: Long get() = config.settleDelayMs

    private fun isEligibleLocked(now: Long): Boolean {
        val firstLaunchAt = store.firstLaunchAtMs ?: return false
        val minInstallMs = config.minInstallDays * DAY_MS
        if (now - firstLaunchAt < minInstallMs) return false
        if (store.eventCount < config.minEvents) return false
        if (store.activeDayKeys.size < config.minActiveDays) return false

        val lastPromptAt = store.lastPromptAtMs
        if (lastPromptAt != null && now - lastPromptAt < config.cooldownDays * DAY_MS) return false

        val lastErrorAt = store.lastErrorAtMs
        if (lastErrorAt != null && now - lastErrorAt < config.errorQuietHours * HOUR_MS) return false

        return true
    }

    private fun dayKey(epochMs: Long): String =
        Instant.ofEpochMilli(epochMs).atZone(zoneId).toLocalDate().format(DateTimeFormatter.ISO_LOCAL_DATE)

    companion object {
        private const val HOUR_MS = 3_600_000L
        private const val DAY_MS = 86_400_000L
        val UTC: ZoneId = ZoneOffset.UTC
    }
}
