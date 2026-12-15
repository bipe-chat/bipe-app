// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

import AVFoundation
import Combine
import MatrixRustSDK
import UIKit

/// The player of the voice-message rows of one chat. One row plays at a time (action togglePlay).
@MainActor
final class VoicePlayer: ObservableObject {
    /// playback of spec voice-message.
    enum Playback: Equatable {
        case idle
        case loading
        case playing
        case paused
        case failed
    }

    @Published private(set) var rowId: String?
    @Published private(set) var playback = Playback.idle
    /// Played part of the current row, 0 to 1.
    @Published private(set) var progress = 0.0
    @Published private(set) var failedRows: Set<String> = []
    /// speed of spec voice-message: one speed for every row on this phone (bipe#824).
    @Published private(set) var speed = Speed(rawValue: UserDefaults.standard.string(forKey: Speed.key) ?? "") ?? .normal

    /// State speed of spec voice-message (VoicePlaybackSpeed, shared with the Mac).
    typealias Speed = VoicePlaybackSpeed

    private var player: VoiceTimePitchPlayer?
    private var observers: [NSObjectProtocol] = []
    /// Positions of rows that were paused, so a row resumes where it stopped.
    private var positions: [String: (time: TimeInterval, fraction: Double)] = [:]

    init() {
        let center = NotificationCenter.default
        // A call or other audio stops playback (spec voice-message notes).
        observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.pause() }
        })
        observers.append(center.addObserver(forName: UIDevice.proximityStateDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.routeForProximity() }
        })
    }

    deinit {
        observers.forEach(NotificationCenter.default.removeObserver)
    }

    func playback(of id: String) -> Playback {
        if rowId == id { return playback }
        return failedRows.contains(id) ? .failed : .idle
    }

    func progress(of id: String) -> Double {
        if rowId == id { return progress }
        return positions[id]?.fraction ?? 0
    }

    /// Action togglePlay: downloads the audio when needed, then plays or pauses. Starting one row stops any other.
    func togglePlay(id: String, voice: VoiceMessage, loader: MediaLoader) {
        if rowId == id, playback == .playing {
            pause()
            return
        }
        if rowId == id, playback == .paused, let player {
            start(player)
            return
        }
        stop()
        rowId = id
        playback = .loading
        failedRows.remove(id)
        Task {
            do {
                let url = try await playableFile(voice, loader: loader)
                guard rowId == id else { return }
                let player = try VoiceTimePitchPlayer(url: url)
                player.onEnd = { [weak self] in self?.finished() }
                player.onProgress = { [weak self] fraction in self?.progress = fraction }
                if let position = positions[id] {
                    player.seek(toTime: position.time)
                }
                self.player = player
                start(player)
            } catch {
                if Self.isGone(error) { VoiceMediaExpiry.shared.markExpired(voice.source.url) }
                guard rowId == id else { return }
                failedRows.insert(id)
                playback = .failed
            }
        }
    }

    /// Action cycleSpeed. A playing row changes speed at once; the pitch stays (VoiceTimePitchPlayer).
    func cycleSpeed() {
        speed = speed.next
        UserDefaults.standard.set(speed.rawValue, forKey: Speed.key)
        player?.rate = speed.rate
    }

    /// Action seek.
    func seek(id: String, fraction: Double, duration: TimeInterval) {
        let fraction = max(0, min(1, fraction))
        guard rowId == id, let player else {
            positions[id] = (duration * fraction, fraction)
            objectWillChange.send()
            return
        }
        player.seek(toFraction: fraction)
        progress = fraction
    }

    func pause() {
        guard let player, playback == .playing else { return }
        player.pause()
        if let rowId { positions[rowId] = (player.currentTime, progress) }
        playback = .paused
        leaveSession()
    }

    func stop() {
        player?.stop()
        player = nil
        leaveSession()
        rowId = nil
        playback = .idle
        progress = 0
    }

    private func start(_ player: VoiceTimePitchPlayer) {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .spokenAudio)
        try? session.setActive(true)
        UIDevice.current.isProximityMonitoringEnabled = true
        player.rate = speed.rate
        player.play()
        playback = .playing
    }

    /// The item played to its end: the row starts over next time.
    private func finished() {
        if let rowId { positions[rowId] = nil }
        stop()
    }

    private func leaveSession() {
        UIDevice.current.isProximityMonitoringEnabled = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// Speaker by default; the earpiece when the phone is at the ear.
    private func routeForProximity() {
        guard playback == .playing else { return }
        let session = AVAudioSession.sharedInstance()
        if UIDevice.current.proximityState {
            try? session.setCategory(.playAndRecord, mode: .voiceChat)
            try? session.overrideOutputAudioPort(.none)
        } else {
            try? session.setCategory(.playback, mode: .spokenAudio)
        }
    }

    /// The media repository answered 404 (M_NOT_FOUND): the server deleted the audio after its time (ADR 0164).
    private static func isGone(_ error: Error) -> Bool {
        guard let error = error as? ClientError else { return false }
        switch error {
        case .MatrixApi(kind: .notFound, code: _, msg: _, details: _): return true
        // Media downloads can report the HTTP error as text.
        case .Generic(let msg, _): return msg.contains("M_NOT_FOUND")
        default: return false
        }
    }

    /// The downloaded file, decoded to PCM first when it is Ogg Opus. The listener transcript reads it too (bipe#500).
    func playableFile(_ voice: VoiceMessage, loader: MediaLoader) async throws -> URL {
        let file = try await loader.file(voice.source, filename: voice.filename, mimeType: voice.mimeType)
        guard OggOpusDecoder.isOgg(file) else { return file }
        let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Voice", isDirectory: true)
        try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
        let name = Data(voice.source.url.utf8).base64EncodedString()
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "+", with: "-")
        let decoded = cache.appendingPathComponent(name).appendingPathExtension("caf")
        if !FileManager.default.fileExists(atPath: decoded.path) {
            try await Task.detached(priority: .userInitiated) {
                try OggOpusDecoder.decode(file, to: decoded)
            }.value
        }
        return decoded
    }
}
