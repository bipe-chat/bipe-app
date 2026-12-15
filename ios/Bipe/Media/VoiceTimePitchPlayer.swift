// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

import AVFoundation
import Foundation

// Also compiled into the Mac app (macos/project.yml): keep it free of app-only types.

/// Plays one local audio file through AVPlayer with a chosen time-pitch algorithm. AVAudioPlayer gives no such
/// choice, and its stretch sounds rough on speech at 2x (bipe-chat/bipe#1508). The item uses `.spectral`, which
/// Apple documents as its highest-quality algorithm.
@MainActor
final class VoiceTimePitchPlayer {
    /// Called when the item plays to its end.
    var onEnd: (@MainActor () -> Void)?
    /// Called about every 50 ms while the item plays, with the played part from 0 to 1.
    var onProgress: (@MainActor (Double) -> Void)?

    private let player: AVPlayer
    private var item: AVPlayerItem?
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var playing = false

    /// Throws when the file cannot be read.
    init(url: URL) throws {
        guard FileManager.default.isReadableFile(atPath: url.path) else { throw CocoaError(.fileReadNoPermission) }
        let item = AVPlayerItem(url: url)
        item.audioTimePitchAlgorithm = .spectral
        self.item = item
        player = AVPlayer(playerItem: item)
        let interval = CMTime(seconds: 0.05, preferredTimescale: 600)
        timeObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
            MainActor.assumeIsolated { self?.report(time) }
        }
        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.finish() }
        }
    }

    deinit {
        if let timeObserver { player.removeTimeObserver(timeObserver) }
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
    }

    /// The speed. Setting it while the item plays changes the speed at once. Setting it while the item is paused
    /// sets the speed of the next play() and does not start it.
    var rate: Float {
        get { playing ? player.rate : player.defaultRate }
        set {
            player.defaultRate = newValue
            if playing { player.rate = newValue }
        }
    }

    var currentTime: TimeInterval { player.currentTime().seconds }

    /// The length of the item, 0 until the player has loaded it.
    var duration: TimeInterval {
        guard let item else { return 0 }
        let seconds = item.duration.seconds
        return seconds.isFinite ? seconds : 0
    }

    /// Plays at the speed in `rate`.
    func play() {
        guard item != nil else { return }
        playing = true
        player.play()
    }

    func pause() {
        player.pause()
        playing = false
    }

    /// Stops and releases the item. The player cannot be used again.
    func stop() {
        player.pause()
        playing = false
        if let timeObserver {
            player.removeTimeObserver(timeObserver)
            self.timeObserver = nil
        }
        if let endObserver {
            NotificationCenter.default.removeObserver(endObserver)
            self.endObserver = nil
        }
        player.replaceCurrentItem(with: nil)
        item = nil
    }

    /// Moves to a part of the item, from 0 to 1. Does nothing until the length is known.
    func seek(toFraction fraction: Double) {
        guard duration > 0 else { return }
        seek(toTime: duration * max(0, min(1, fraction)))
    }

    func seek(toTime time: TimeInterval) {
        let target = CMTime(seconds: max(0, time), preferredTimescale: 600)
        player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero)
    }

    private func report(_ time: CMTime) {
        guard playing, duration > 0 else { return }
        onProgress?(max(0, min(1, time.seconds / duration)))
    }

    private func finish() {
        playing = false
        onEnd?()
    }
}
