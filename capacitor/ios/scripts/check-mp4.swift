// CI: opens an MP4 with AVFoundation, as Files and the Apple players do, and checks that it is playable,
// has the expected tracks, decodes a frame and lasts the expected time (within 0.5 s).
// Usage: check-mp4 <file> <expected seconds> <video+audio|video>. Prints the file name only, never the path.
import AVFoundation
import Foundation

let args = CommandLine.arguments
guard args.count == 4, let expected = Double(args[2]), ["video+audio", "video"].contains(args[3]) else {
    print("usage: check-mp4 <file> <expected seconds> <video+audio|video>")
    exit(2)
}
let url = URL(fileURLWithPath: args[1])
let name = url.lastPathComponent
let wantAudio = args[3] == "video+audio"

func fail(_ message: String) -> Never {
    print("\(name): FAIL \(message)")
    exit(1)
}

let asset = AVURLAsset(url: url)
do {
    let (playable, duration) = try await asset.load(.isPlayable, .duration)
    let video = try await asset.loadTracks(withMediaType: .video)
    let audio = try await asset.loadTracks(withMediaType: .audio)
    let seconds = duration.seconds
    let summary = "playable \(playable), \(video.count) video + \(audio.count) audio, "
        + String(format: "%.2f s (expected %.1f)", seconds, expected)
    guard playable else { fail(summary) }
    guard video.count == 1 else { fail("\(summary): want 1 video track") }
    guard audio.count == (wantAudio ? 1 : 0) else { fail("\(summary): want \(wantAudio ? 1 : 0) audio tracks") }
    guard seconds.isFinite, abs(seconds - expected) <= 0.5 else { fail("\(summary): duration off by more than 0.5 s") }
    let generator = AVAssetImageGenerator(asset: asset)
    generator.requestedTimeToleranceBefore = .zero
    generator.requestedTimeToleranceAfter = .zero
    let frame = try await generator.image(at: CMTime(seconds: min(1, seconds / 2), preferredTimescale: 600)).image
    print("\(name): ok, \(summary), frame \(frame.width)x\(frame.height) decoded")
} catch {
    fail(error.localizedDescription)
}
