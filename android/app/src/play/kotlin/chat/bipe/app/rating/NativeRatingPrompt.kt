// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

package chat.bipe.app.rating

import android.app.Activity
import com.google.android.play.core.review.ReviewManagerFactory

/**
 * Google Play In-App Review, the rating prompt of the Play flavour (ADR 0150; michellzappa/factory
 * standards/ratings.md). No pre-prompt and no gate. The flow's completion says nothing about whether the person saw or
 * sent a rating, so nothing here reads it. Only a file with RatingPrompt in its name may call the review API.
 */
object NativeRatingPrompt {
    fun launch(activity: Activity) {
        runCatching {
            val manager = ReviewManagerFactory.create(activity)
            manager.requestReviewFlow().addOnCompleteListener { task ->
                if (!task.isSuccessful || activity.isFinishing || activity.isDestroyed) return@addOnCompleteListener
                val reviewInfo = task.result ?: return@addOnCompleteListener
                manager.launchReviewFlow(activity, reviewInfo)
            }
        }
    }
}
