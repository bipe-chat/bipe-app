// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

package chat.bipe.app.rating

import android.app.Activity

/** No Google Play services in this build, and no store to rate in: the foss flavour never shows a rating prompt (ADR 0150). */
object NativeRatingPrompt {
    @Suppress("UNUSED_PARAMETER")
    fun launch(activity: Activity) = Unit
}
