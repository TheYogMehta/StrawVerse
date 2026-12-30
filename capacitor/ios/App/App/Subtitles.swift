import Foundation

/// One subtitle cue: its times in seconds and its text in runs, tags removed; a run inside <i> is italic.
struct SubtitleCue: Equatable {
    struct Run: Equatable {
        let text: String
        let italic: Bool
    }

    let start: Double
    let end: Double
    let runs: [Run]

    var text: String { runs.map(\.text).joined() }
}

/// WebVTT, as the backend's subs.vtt serves every downloaded subtitle (SRT and ASS converted there).
enum WebVTT {
    /// The cues in start order. Headers, NOTE/STYLE/REGION blocks and cues that end before they start are skipped.
    static func parse(_ text: String) -> [SubtitleCue] {
        // "\r\n" is one Character in Swift, so it must go before the split
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
            .split(separator: "\n", omittingEmptySubsequences: false)
        var cues: [SubtitleCue] = []
        var index = 0
        while index < lines.count {
            let timing = lines[index].components(separatedBy: "-->")
            index += 1
            guard timing.count == 2,
                  let start = timestamp(timing[0].trimmingCharacters(in: .whitespaces)),
                  let endText = timing[1].split(whereSeparator: { $0 == " " || $0 == "\t" }).first,
                  let end = timestamp(String(endText)) else { continue }
            var body: [Substring] = []
            while index < lines.count, !lines[index].trimmingCharacters(in: .whitespaces).isEmpty {
                body.append(lines[index])
                index += 1
            }
            let runs = self.runs(body.joined(separator: "\n"))
            if end > start, !runs.map(\.text).joined().trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                cues.append(SubtitleCue(start: start, end: end, runs: runs))
            }
        }
        return cues.sorted { $0.start < $1.start }
    }

    /// `mm:ss.ttt` or `hh:mm:ss.ttt` in seconds; a comma is taken for the dot, as SRT writes it.
    static func timestamp(_ text: String) -> Double? {
        let parts = text.replacingOccurrences(of: ",", with: ".").split(separator: ":", omittingEmptySubsequences: false)
        guard (2...3).contains(parts.count), let seconds = Double(parts[parts.count - 1]), seconds >= 0, seconds < 60
        else { return nil }
        let units = parts.dropLast().compactMap { Int($0) }
        guard units.count == parts.count - 1, units.allSatisfy({ $0 >= 0 }) else { return nil }
        return Double(units.reduce(0) { $0 * 60 + $1 }) * 60 + seconds
    }

    /// The cues shown at `seconds`: every one that has started and not ended, in start order.
    static func cues(_ cues: [SubtitleCue], at seconds: Double) -> [SubtitleCue] {
        cues.filter { $0.start <= seconds && seconds < $0.end }
    }

    /// Cue text without its tags (<b>, <c.x>, <v Name>, <ruby>, timestamps); <i> becomes italic runs.
    private static func runs(_ text: String) -> [SubtitleCue.Run] {
        var runs: [SubtitleCue.Run] = []
        var current = ""
        var italic = 0
        func flush() {
            if !current.isEmpty { runs.append(SubtitleCue.Run(text: entities(current), italic: italic > 0)) }
            current = ""
        }
        var index = text.startIndex
        while index < text.endIndex {
            if text[index] == "<", let close = text[index...].firstIndex(of: ">") {
                let tag = text[text.index(after: index)..<close].lowercased()
                if tag == "i" || tag.hasPrefix("i.") || tag.hasPrefix("i ") {
                    flush()
                    italic += 1
                } else if tag == "/i" {
                    flush()
                    italic = max(0, italic - 1)
                }
                index = text.index(after: close)
            } else {
                current.append(text[index])
                index = text.index(after: index)
            }
        }
        flush()
        return runs
    }

    private static func entities(_ text: String) -> String {
        guard text.contains("&") else { return text }
        return [("&lt;", "<"), ("&gt;", ">"), ("&nbsp;", "\u{00A0}"), ("&lrm;", ""), ("&rlm;", ""),
                ("&quot;", "\""), ("&apos;", "'"), ("&amp;", "&")]
            .reduce(text) { $0.replacingOccurrences(of: $1.0, with: $1.1) }
    }
}

/// Language names for subtitle labels, which are names or ISO 639-1/639-2 codes ("English", "en", "eng").
enum SubtitleLanguage {
    /// The languages Settings offers, with their codes (backend/utils/ios/hlsSubtitles.js LANGUAGE_CODES).
    private static let known: [(name: String, codes: [String])] = [
        ("English", ["en", "eng"]), ("Spanish", ["es", "spa"]), ("French", ["fr", "fre", "fra"]),
        ("German", ["de", "ger", "deu"]), ("Italian", ["it", "ita"]), ("Portuguese", ["pt", "por"]),
        ("Russian", ["ru", "rus"]), ("Japanese", ["ja", "jpn"]), ("Chinese", ["zh", "chi", "zho"]),
        ("Arabic", ["ar", "ara"]), ("Hindi", ["hi", "hin"]), ("Indonesian", ["id", "ind"]),
        ("Thai", ["th", "tha"]), ("Vietnamese", ["vi", "vie"]),
    ]

    /// One name per language: "en", "eng", "English" and "English [CC]" are all "English".
    static func name(_ label: String) -> String {
        let text = label.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return "English" } // the backend's own default for a file without a code
        let tokens = text.split(whereSeparator: { !$0.isLetter }).map(String.init)
        if let match = known.first(where: { language in
            text.contains(language.name.lowercased()) || tokens.contains { language.codes.contains($0) }
        }) {
            return match.name
        }
        if (2...3).contains(text.count), text.allSatisfy(\.isLetter),
           let name = Locale(identifier: "en_US").localizedString(forLanguageCode: text), name.lowercased() != text {
            return name
        }
        return label.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// A downloaded episode's own subtitle file (subs/<n>Ep.<lang>.<ext>), as /api/watch lists it
/// (Metadata.getSourceById), served as WebVTT by the backend.
struct SidecarSubtitle: Equatable {
    let language: String
    let url: URL

    /// One per language, in the backend's order. Only the backend's own `/subtitles?file=` files count.
    static func tracks(_ watch: [String: Any]) -> [SidecarSubtitle] {
        var seen = Set<String>()
        return (watch["subtitles"] as? [[String: Any]] ?? []).compactMap { sub in
            guard let path = sub["url"] as? String, path.hasPrefix("/subtitles?"),
                  let local = URL(string: path, relativeTo: BackendClient.base)?.absoluteURL else { return nil }
            let language = SubtitleLanguage.name(sub["lang"] as? String ?? "")
            guard seen.insert(language).inserted,
                  let url = URL(string: "\(BackendClient.base.absoluteString)/api/stream/subs.vtt?src="
                      + PlaybackItem.queryValue(local.absoluteString)) else { return nil }
            return SidecarSubtitle(language: language, url: url)
        }
    }

    /// The track shown first: the first preferred language there is, else English, else the first track.
    static func preferred(in tracks: [SidecarSubtitle], languages: [String]) -> Int? {
        guard !tracks.isEmpty else { return nil }
        for language in languages + ["English"] {
            let name = SubtitleLanguage.name(language)
            if let index = tracks.firstIndex(where: { $0.language == name }) { return index }
        }
        return 0
    }
}
