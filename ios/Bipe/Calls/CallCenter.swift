// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

import BipeKit
import Foundation
import MatrixRustSDK

/// The one call of the app (spec call): who is in a call, and whether the call screen shows.
@MainActor
final class CallCenter: ObservableObject {
    static let shared = CallCenter()

    @Published private(set) var active: CallSession?
    @Published var isPresented = false
    private(set) var media: MediaLoader?
    /// The LiveKit focus of each server's well-known, nil when it names none.
    private var foci: [String: String?] = [:]
    /// true while a start runs: a second tap does nothing.
    private var starting = false

    /// The focus of the account's server (org.matrix.msc4143.rtc_foci). nil: no call buttons.
    func focusUrl(for session: AccountSession) async -> String? {
        let server = session.userId.split(separator: ":", maxSplits: 1).last.map(String.init) ?? ""
        if let known = foci[server] { return known }
        guard !server.isEmpty, let url = URL(string: "https://\(server)/.well-known/matrix/client") else { return nil }
        guard let (data, response) = try? await URLSession.shared.data(from: url),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        let focus = BipeCall.focusUrl(wellKnown: json)
        foci[server] = .some(focus)
        return focus
    }

    func isInCall(roomId: String) -> Bool { active?.roomId == roomId }

    /// Starts or joins the call of a room. A call in another room stays; its screen shows instead.
    /// - ring: who to ring when the room has no call yet (spec call start); nil when answering a ring.
    /// - replacing: the user answered a ring in the app, so a call in another room ends and this call takes its place.
    ///   A failed call never joined: a new start drops it.
    /// - callKitId: the CallKit call that CallKit answered (bipe-chat/bipe#760); nil starts one through CXStartCallAction.
    func start(session: AccountSession, room: Room, roomName: String, video: Bool, ring: CallRingTarget? = nil,
               callKitId: UUID? = nil, replacing: Bool = false) async {
        guard !starting else { return }
        starting = true
        defer { starting = false }
        if let current = active {
            if current.phase == .failed {
                active = nil
            } else if replacing, current.roomId != room.id() {
                await current.leave()
                if active === current { active = nil }
            } else {
                isPresented = true
                return
            }
        }
        guard let focus = await focusUrl(for: session),
              let call = try? CallSession(session: session, room: room, roomName: roomName, focusUrl: focus, video: video, ring: ring) else {
            if let callKitId { CallKitCenter.shared.reportEnded(callKitId, reason: .failed) }
            return
        }
        if let callKitId {
            call.callKitId = callKitId
        } else {
            let id = UUID()
            if await CallKitCenter.shared.startOutgoing(id, roomId: room.id(), name: roomName, video: video) { call.callKitId = id }
        }
        call.onFinished = { [weak self, weak call] in
            guard let self, self.active === call else { return }
            self.active = nil
            self.isPresented = false
        }
        media = MediaLoader(client: session.client)
        active = call
        isPresented = true
        await call.start()
    }

    /// Closes a call that never joined (no microphone, no connection).
    func dismissFailed() {
        guard let call = active, call.phase == .failed else {
            isPresented = false
            return
        }
        active = nil
        isPresented = false
    }
}
