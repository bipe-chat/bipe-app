// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

import Foundation
import HouseKitCore
import HouseKitUI
import SwiftUI

/// The unfiltered native rating prompt (michellzappa/factory standards/ratings.md, bipe-chat/bipe#1707).
/// HouseKit holds the pacing engine (3 install days, 5 events, 2 active days, 60 days between asks, 24 hours of quiet
/// after an error, 1.5 s settle delay) and the StoreKit call. This file names Bipe's satisfaction moment and its
/// suppression. No pre-prompt, no sentiment gate, no copy about stars.
enum RatingPrompt {
    /// The one controller of the app. No prompt in an XCTest run or in an Xcode debug build: neither has a store page to rate.
    /// Bipe has no demo mode and no screenshot capture flag in the iOS app; a new one must return true here.
    static let shared = RatingPromptController.native(isSuppressed: {
        RatingPromptController.environmentSuppressed || AppConfig.isDeveloperBuild
    })
}

/// Satisfaction moment of a messenger: the person comes back to the chat list after a message of theirs went out, with
/// no failed send and no error shown in between. The pacing engine counts one event per return and enforces the days.
/// Never called inside an open chat, so the sheet never lands over a conversation.
@MainActor
enum ChatRatingMoment {
    private static var sentInOpenChat = false

    /// A message of this device went from sending to sent.
    static func messageSent() {
        sentInOpenChat = true
    }

    /// A message of this device failed to send: no satisfaction from this visit, and 24 hours of quiet.
    static func sendFailed() {
        errorShown()
    }

    /// Any error that the person sees (a failed action, a failed list action).
    static func errorShown() {
        sentInOpenChat = false
        RatingPrompt.shared.recordError()
    }

    /// A chat opens: a request that waits for the settle delay is dropped.
    static func chatOpened() {
        RatingPrompt.shared.cancelPending()
    }

    /// The chat list shows again after a chat.
    static func listShown() {
        guard sentInOpenChat else { return }
        sentInOpenChat = false
        RatingPrompt.shared.recordSatisfaction()
    }
}

/// The chat list reports to [ChatRatingMoment]: a chat opens or closes, and a list action fails.
private struct ChatListRatingMoments: ViewModifier {
    let chatIsOpen: Bool
    let failed: Bool

    func body(content: Content) -> some View {
        content
            .onChange(of: chatIsOpen) { _, open in
                if open { ChatRatingMoment.chatOpened() } else { ChatRatingMoment.listShown() }
            }
            .onChange(of: failed) { _, failed in
                if failed { ChatRatingMoment.errorShown() }
            }
    }
}

extension View {
    /// chatIsOpen: a chat or another detail shows beside or over the list. failed: a list action shows an error.
    func chatListRatingMoments(chatIsOpen: Bool, failed: Bool) -> some View {
        modifier(ChatListRatingMoments(chatIsOpen: chatIsOpen, failed: failed))
    }
}
