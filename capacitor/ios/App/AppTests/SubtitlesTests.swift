import XCTest

final class SubtitlesTests: XCTestCase {
    func testParsesWebVTTCues() {
        let vtt = """
        \u{FEFF}WEBVTT - CI

        NOTE a comment
        that is not a cue

        intro-1
        00:01.000 --> 00:02.500 align:center line:90%
        <v Narrator>Hello <i>there</i></v>
        second &amp; <c.yellow>last</c> line

        01:00:00.250 --> 01:00:03.000
        <b>An hour</b> in &lt;3

        00:00:05.000 --> 00:00:04.000
        ends before it starts

        00:00:06,000 --> 00:00:07,000
        SRT-style comma
        """
        // Downloads come with CRLF as often as LF
        let cues = WebVTT.parse(vtt.replacingOccurrences(of: "\n", with: "\r\n"))
        XCTAssertEqual(cues.count, 3)
        guard cues.count == 3 else { return }
        XCTAssertEqual(cues[0].start, 1, accuracy: 0.0001)
        XCTAssertEqual(cues[0].end, 2.5, accuracy: 0.0001)
        XCTAssertEqual(cues[0].text, "Hello there\nsecond & last line")
        XCTAssertEqual(cues[0].runs, [SubtitleCue.Run(text: "Hello ", italic: false),
                                      SubtitleCue.Run(text: "there", italic: true),
                                      SubtitleCue.Run(text: "\nsecond & last line", italic: false)])
        // In start order, so the 6 s cue comes before the one an hour in
        XCTAssertEqual(cues[1].start, 6, accuracy: 0.0001)
        XCTAssertEqual(cues[1].text, "SRT-style comma")
        XCTAssertEqual(cues[2].start, 3600.25, accuracy: 0.0001)
        XCTAssertEqual(cues[2].end, 3603, accuracy: 0.0001)
        XCTAssertEqual(cues[2].text, "An hour in <3")
    }

    func testTimestamps() {
        XCTAssertEqual(WebVTT.timestamp("00:01.000"), 1)
        XCTAssertEqual(WebVTT.timestamp("12:34.5"), 754.5)
        XCTAssertEqual(WebVTT.timestamp("01:02:03.500"), 3723.5)
        XCTAssertEqual(WebVTT.timestamp("100:00:00.000"), 360_000)
        XCTAssertNil(WebVTT.timestamp("1.5"))
        XCTAssertNil(WebVTT.timestamp("00:61.000"))
        XCTAssertNil(WebVTT.timestamp("aa:01.000"))
    }

    func testFindsTheCuesAtATimeIncludingOverlaps() {
        let cues = WebVTT.parse("""
        WEBVTT

        00:00:03.000 --> 00:00:04.000
        B

        00:00:01.000 --> 00:00:05.000
        A

        00:00:06.000 --> 00:00:07.000
        C
        """)
        let at = { (seconds: Double) in WebVTT.cues(cues, at: seconds).map(\.text) }
        XCTAssertEqual(at(0.5), [])
        XCTAssertEqual(at(1), ["A"])
        // Both, in start order
        XCTAssertEqual(at(3.5), ["A", "B"])
        XCTAssertEqual(at(4), ["A"])
        XCTAssertEqual(at(5), [])
        XCTAssertEqual(at(6.2), ["C"])
        XCTAssertEqual(at(.nan), [])
    }

    func testLanguageNames() {
        for label in ["en", "eng", "English", "english", "English [CC]", "EN"] {
            XCTAssertEqual(SubtitleLanguage.name(label), "English", label)
        }
        XCTAssertEqual(SubtitleLanguage.name("jpn"), "Japanese")
        XCTAssertEqual(SubtitleLanguage.name("ja"), "Japanese")
        XCTAssertEqual(SubtitleLanguage.name("ger"), "German")
        XCTAssertEqual(SubtitleLanguage.name("deu"), "German")
        XCTAssertEqual(SubtitleLanguage.name("pt-BR"), "Portuguese")
        // Not in the table: Foundation's name for the code, else the label itself
        XCTAssertEqual(SubtitleLanguage.name("nl"), "Dutch")
        XCTAssertEqual(SubtitleLanguage.name("Klingon"), "Klingon")
    }

    /// /api/watch for a downloaded episode whose subs/ holds 1Ep.en.vtt, 1Ep.eng.vtt and 1Ep.jpn.ass, as on the
    /// device (backend/utils/downloadedSubtitles.test.js builds that list from the same layout).
    func testSidecarsFromTheDownloadedEpisodesWatchResponse() throws {
        let file = "%2Fprivate%2Fvar%2Fmobile%2FContainers%2FData%2FApplication%2FX%2FDocuments%2FAnime%2FShow%2Fsubs%2F"
        let watch = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(#"""
        {"sources":[{"url":"/video?path=%2FDocuments%2FAnime%2FShow%2F1Ep.mp4","quality":"HD","server":"Local"}],
        "subtitles":[{"url":"/subtitles?file=\#(file)1Ep.en.vtt","lang":"en"},
        {"url":"/subtitles?file=\#(file)1Ep.eng.vtt","lang":"eng"},
        {"url":"/subtitles?file=\#(file)1Ep.jpn.ass","lang":"jpn"},
        {"url":"https://cdn.test/remote.vtt","lang":"es"},
        {"lang":"fr"}]}
        """#.utf8)) as? [String: Any])
        let item = try XCTUnwrap(PlaybackItem.downloaded(watch: watch, progress: nil, episodeNumber: 1))
        // en and eng are one language; only the backend's own /subtitles files are sidecars
        XCTAssertEqual(item.sidecars.map(\.language), ["English", "Japanese"])
        let url = try XCTUnwrap(item.sidecars.first?.url)
        XCTAssertEqual(url.host, "127.0.0.1")
        XCTAssertEqual(url.port, 9545)
        // The backend converts SRT and ASS to WebVTT there (routes/media.js, iOS only)
        XCTAssertEqual(url.path, "/api/stream/subs.vtt")
        let src = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "src" }?.value
        XCTAssertEqual(src, "http://127.0.0.1:9545/subtitles?file=\(file)1Ep.en.vtt")
        XCTAssertFalse(url.absoluteString.contains("+"))

        XCTAssertEqual(PlaybackItem.downloaded(watch: ["sources": watch["sources"]!], progress: nil, episodeNumber: 1)?.sidecars, [])
    }

    func testDefaultSubtitleIsThePreferredLanguageElseEnglishElseTheFirst() {
        let track = { (language: String) in SidecarSubtitle(language: language, url: URL(string: "http://127.0.0.1/\(language)")!) }
        let tracks = [track("Japanese"), track("English"), track("Spanish")]
        XCTAssertEqual(SidecarSubtitle.preferred(in: tracks, languages: ["Spanish", "English"]), 2)
        XCTAssertEqual(SidecarSubtitle.preferred(in: tracks, languages: ["spa"]), 2)
        XCTAssertEqual(SidecarSubtitle.preferred(in: tracks, languages: ["French"]), 1)
        XCTAssertEqual(SidecarSubtitle.preferred(in: tracks, languages: []), 1)
        XCTAssertEqual(SidecarSubtitle.preferred(in: [track("Japanese"), track("Spanish")], languages: ["French"]), 0)
        XCTAssertNil(SidecarSubtitle.preferred(in: [], languages: ["English"]))
    }
}
