import Capacitor
import WebKit
import XCTest

final class CloudflareBypassPluginTests: XCTestCase {
    private let plugin = CloudflareBypassPlugin()

    // Recorded from the backend: /api/watch with Downloaded: true, then /api/history/progress
    private let watchResponse = #"""
    {"sources":[{"url":"/video?path=%2Fprivate%2Fvar%2Fmobile%2FDocuments%2FAnime%2FShow%2FShow%20EP%201.mp4",
    "quality":"HD","server":"Local","provider":"Local"}],"subtitles":[],
    "skipTimes":[{"skip_type":"op","interval":{"start_time":10.5,"end_time":95}}]}
    """#
    private let progressResponse = #"""
    {"hasProgress":true,"lastProgress":{"number":2,"season":1,"currentTime":300,"duration":1440,"isCompleted":false,"subdub":"sub"},
    "suggestedNumber":2,"episodesStatus":[
    {"id":1,"number":1,"season":1,"isCompleted":false,"currentTime":125.4,"duration":1440,"subdub":"sub","lastWatched":"2026-12-20T10:00:00.000Z"},
    {"id":2,"number":2,"season":1,"isCompleted":false,"currentTime":300,"duration":1440,"subdub":"sub","lastWatched":"2026-12-21T10:00:00.000Z"}],
    "chaptersStatus":[],"lastSubDub":"sub"}
    """#

    func testPlaybackItemFromDownloadedWatchResponse() throws {
        let watch = try object(watchResponse)
        let progress = try object(progressResponse)
        let item = try XCTUnwrap(PlaybackItem.downloaded(watch: watch, progress: progress, episodeNumber: 1))
        XCTAssertEqual(item.url.scheme, "http")
        XCTAssertEqual(item.url.host, "127.0.0.1")
        XCTAssertEqual(item.url.port, 9545)
        XCTAssertEqual(item.url.path, "/video")
        XCTAssertEqual(URLComponents(url: item.url, resolvingAgainstBaseURL: false)?.queryItems?.first?.value,
                       "/private/var/mobile/Documents/Anime/Show/Show EP 1.mp4")
        // Episode 1's own record, not the newer one of episode 2; 5 s before it, as on Android
        XCTAssertEqual(item.resumeSec, 120.4, accuracy: 0.001)
        XCTAssertEqual(item.skipTimes, [SkipRange(type: "op", start: 10.5, end: 95)])

        XCTAssertEqual(PlaybackItem.downloaded(watch: watch, progress: nil, episodeNumber: 1)?.resumeSec, 0)
        XCTAssertEqual(PlaybackItem.downloaded(watch: watch, progress: progress, episodeNumber: 3)?.resumeSec, 0)
        // Finished, or within 15 s of the end: from the start
        let finished = try object(#"{"episodesStatus":[{"number":1,"isCompleted":true,"currentTime":600,"duration":1440}]}"#)
        XCTAssertEqual(PlaybackItem.downloaded(watch: watch, progress: finished, episodeNumber: 1)?.resumeSec, 0)
        let nearEnd = try object(#"{"episodesStatus":[{"number":1,"isCompleted":false,"currentTime":1430,"duration":1440}]}"#)
        XCTAssertEqual(PlaybackItem.downloaded(watch: watch, progress: nearEnd, episodeNumber: 1)?.resumeSec, 0)
        // No local file: no item, so the player shows a message instead of a black screen
        XCTAssertNil(PlaybackItem.downloaded(watch: try object(#"{"sources":[]}"#), progress: progress, episodeNumber: 1))
    }

    func testNoOpMethodsResolve() {
        XCTAssertEqual(outcome(plugin.updateDownloadNotification, ["caption": "x", "currentSegments": 1, "totalSegments": 2]), "resolved")
        XCTAssertEqual(outcome(plugin.setDownloadNotificationEnabled, ["enabled": true]), "resolved")
        XCTAssertEqual(outcome(plugin.requestBatteryOptimizationExclusion), "resolved")
    }

    func testApkMethodsReject() {
        XCTAssertEqual(outcome(plugin.updateApkDownloadProgress, ["percent": 10]), "rejected: unsupported")
        XCTAssertEqual(outcome(plugin.showApkDownloadedNotification, ["path": "/x.apk"]), "rejected: unsupported")
        XCTAssertEqual(outcome(plugin.installApk, ["path": "/x.apk"]), "rejected: unsupported")
    }

    func testBypassAndNativeRequestsNeedAWebPage() {
        XCTAssertEqual(outcome(plugin.bypass, [:]), "rejected: URL is required")
        XCTAssertEqual(outcome(plugin.bypass, ["url": "file:///etc/hosts"]), "rejected: Only http and https pages can be checked")
        XCTAssertEqual(outcome(plugin.nativeRequest, ["requestId": "1", "url": "file:///etc/hosts"]),
                       "rejected: Invalid URL for native request")
        XCTAssertEqual(outcome(plugin.nativeRequest, ["requestId": "1"]), "rejected: Invalid URL for native request")
        XCTAssertEqual(outcome(plugin.cancelNativeRequests, ["requestIds": ["1"]]), "resolved")
    }

    // Android loads an AnimePahe API URL's site root instead (CloudflareBypassPlugin.java)
    func testAnimePaheAPIChecksOnTheSiteRoot() {
        func challenge(_ text: String) -> String { VerificationViewController.challengeURL(URL(string: text)!).absoluteString }
        XCTAssertEqual(challenge("https://animepahe.ru/api?m=search&q=x"), "https://animepahe.ru/")
        XCTAssertEqual(challenge("https://www.animepahe.si:8443/api/x"), "https://www.animepahe.si:8443/")
        XCTAssertEqual(challenge("https://animepahe.ru/anime/abc"), "https://animepahe.ru/anime/abc")
        XCTAssertEqual(challenge("https://kwik.cx/api/x"), "https://kwik.cx/api/x")
    }

    // A sheet UIKit does not show (here: a presenter outside any window) fails, so the queue moves on
    func testASheetThatCannotBeShownFails() {
        let failed = expectation(description: "the presentation failed")
        CloudflareBypassPlugin.present(UIViewController(), on: UIViewController()) { failed.fulfill() }
        wait(for: [failed], timeout: 5)
    }

    func testOpenSystemBrowserRefusesOtherSchemes() {
        XCTAssertEqual(outcome(plugin.openSystemBrowser, [:]), "rejected: URL is required")
        XCTAssertEqual(outcome(plugin.openSystemBrowser, ["url": "file:///etc/hosts"]), "rejected: Only http and https links open")
    }

    // A method the GUI calls but the plugin lacks would leave its promise unanswered.
    func testAllTwelveMethodsAreRegistered() {
        let names = ["playVideo", "bypass", "openSystemBrowser", "openFile", "nativeRequest", "cancelNativeRequests",
                     "updateDownloadNotification", "setDownloadNotificationEnabled", "requestBatteryOptimizationExclusion",
                     "updateApkDownloadProgress", "showApkDownloadedNotification", "installApk"]
        XCTAssertEqual(plugin.jsName, "CloudflareBypass")
        XCTAssertEqual(Set(plugin.pluginMethods.compactMap { $0.name }), Set(names))
        for name in names {
            XCTAssertTrue(plugin.responds(to: Selector(name + ":")), "\(name) has no @objc method")
        }
    }

    func testClosingTwiceSavesHistoryOnce() {
        let item = PlaybackItem(url: URL(string: "http://127.0.0.1:9545/video?path=x.mp4")!, resumeSec: 0, skipTimes: [],
                                subtitlesNote: nil)
        let history = HistoryInfo(mediaId: "show", type: "Anime", title: "Show", number: 1, image: "", provider: "local", malid: "")
        let controller = PlayerController(item: item, history: history, speed: 1)
        var saved: [[String: Any]] = []
        controller.saveHistory = { saved.append($0) }
        controller.position = { (current: 12, duration: 30) }
        controller.close()
        controller.close()
        XCTAssertEqual(saved.count, 1)
        XCTAssertEqual(saved.first?["mediaId"] as? String, "show")
        XCTAssertEqual(saved.first?["number"] as? Double, 1)
        XCTAssertEqual(saved.first?["currentTime"] as? Double, 12)
        XCTAssertEqual(saved.first?["duration"] as? Double, 30)
        XCTAssertNil(saved.first?["malid"])
    }

    // AVKit pauses the player when its Close button or the PiP close is tapped, just before the player closes
    func testPauseThenCloseSavesOnceUnlessThePositionMoved() {
        let item = PlaybackItem(url: URL(string: "http://127.0.0.1:9545/video?path=x.mp4")!, resumeSec: 0, skipTimes: [],
                                subtitlesNote: nil)
        let history = HistoryInfo(mediaId: "show", type: "Anime", title: "Show", number: 1, image: "", provider: "local", malid: "")
        for (closeAt, saves) in [(12.2, 1), (20.0, 2)] {
            let controller = PlayerController(item: item, history: history, speed: 1)
            var saved: [Double] = []
            controller.saveHistory = { saved.append($0["currentTime"] as? Double ?? -1) }
            controller.started = true
            controller.position = { (current: 12, duration: 30) }
            controller.playbackChanged(.paused)
            controller.position = { (current: closeAt, duration: 30) }
            controller.close()
            XCTAssertEqual(saved.count, saves, "closing at \(closeAt) s after a pause at 12 s")
        }
    }

    func testStreamGoesThroughTheProxyWithItsSubtitles() throws {
        let subtitles: [[String: Any]] = [["url": "https://cdn.test/en.vtt", "lang": "English"], ["lang": "no url"]]
        let url = try XCTUnwrap(PlaybackItem.proxyURL(
            stream: "https://cdn.test/a/master.m3u8?token=1+2", isM3U8: false,
            headers: ["Referer": "https://site.test/"], subtitles: subtitles, languages: ["English"]))
        XCTAssertEqual(url.host, "127.0.0.1")
        XCTAssertEqual(url.port, 9545)
        XCTAssertEqual(url.path, "/api/stream/m3u8")
        // "+" is encoded: Express would read it as a space
        XCTAssertTrue(url.absoluteString.contains("token%3D1%2B2"))
        let query = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
        func value(_ name: String) -> String? { query.first { $0.name == name }?.value }
        XCTAssertEqual(value("url"), "https://cdn.test/a/master.m3u8?token=1+2")
        XCTAssertEqual(value("referer"), "https://site.test/")
        let subs = try XCTUnwrap(JSONSerialization.jsonObject(with: Data((value("subs") ?? "").utf8)) as? [[String: String]])
        XCTAssertEqual(subs.map { $0["url"] }, ["https://cdn.test/en.vtt"])
        XCTAssertEqual(value("subLangs"), #"["English"]"#)

        // Not HLS: the segment proxy, no subtitles; Android's default referer
        let mp4 = try XCTUnwrap(PlaybackItem.proxyURL(stream: "https://cdn.test/v.mp4", isM3U8: false, headers: [:],
                                                      subtitles: subtitles, languages: []))
        XCTAssertEqual(mp4.path, "/api/stream/segment")
        XCTAssertFalse(mp4.absoluteString.contains("subs="))
        XCTAssertTrue(mp4.absoluteString.contains("referer=https%3A%2F%2Fmegaplay.buzz%2F"))
        // The flag counts when the URL does not say m3u8
        XCTAssertEqual(PlaybackItem.proxyURL(stream: "https://cdn.test/play", isM3U8: true, headers: [:], subtitles: [],
                                             languages: [])?.path, "/api/stream/m3u8")
        // The backend's own URLs as they are; other loopback ports (the CI's HLS) through the proxy
        XCTAssertEqual(PlaybackItem.proxyURL(stream: "/video?path=x", isM3U8: false, headers: [:], subtitles: [],
                                             languages: [])?.absoluteString, "http://127.0.0.1:9545/video?path=x")
        XCTAssertEqual(PlaybackItem.proxyURL(stream: "http://127.0.0.1:18546/ci.m3u8", isM3U8: true, headers: [:],
                                             subtitles: [], languages: [])?.path, "/api/stream/m3u8")
        XCTAssertNil(PlaybackItem.proxyURL(stream: "file:///etc/hosts", isM3U8: false, headers: [:], subtitles: [], languages: []))
    }

    // playVideo's options for a streamed episode exactly as InfoView.jsx and nativePlayer.js send them
    // (episodesList as a JSON string), recorded from the CI title's SOFT SUB button
    func testStreamedEpisodeOptionsFromTheGUI() throws {
        let recorded = #"""
        {"type":"Anime","animeId":"ci-local","episodeId":"ci-stream-2","episodeNumber":2,"downloaded":false,
         "subdub":"softsub","provider":"@CITest/citest","animeTitle":"CI Test","malid":"","image":"",
         "episodesList":"[{\"id\":\"ci-local-1\",\"number\":1,\"title\":\"Episode 1\",\"langs\":[\"sub\"]},{\"id\":\"ci-stream-2\",\"number\":2,\"title\":\"Episode 2\",\"langs\":[\"softsub\"]},{\"id\":\"ci-fail-3\",\"number\":3,\"title\":\"Episode 3\",\"langs\":[\"softdub\"]}]",
         "autoSkipIntro":false,"autoPlayNextEpisode":true,"playerSpeed":1.25,"preferredSubtitleLanguages":["Spanish","English"]}
        """#
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(recorded.utf8)) as? [String: Any])
        let options = PlayOptions(json)
        let episode = options.episode
        XCTAssertEqual(episode.animeId, "ci-local")
        XCTAssertEqual(episode.episodeId, "ci-stream-2")
        XCTAssertEqual(episode.number, 2)
        XCTAssertFalse(episode.downloaded)
        XCTAssertEqual(episode.languages, ["Spanish", "English"])
        XCTAssertEqual(episode.watchBody["ep"] as? String, "ci-stream-2")
        XCTAssertEqual(episode.watchBody["provider"] as? String, "@CITest/citest")
        XCTAssertEqual(episode.watchBody["subdub"] as? String, "softsub")
        XCTAssertEqual(episode.watchBody["Downloaded"] as? Bool, false)
        XCTAssertEqual(episode.history.title, "CI Test")
        XCTAssertEqual(episode.history.number, 2)
        XCTAssertEqual(options.speed, 1.25)
        XCTAssertFalse(options.autoSkipIntro)
        XCTAssertTrue(options.autoPlayNext)
        XCTAssertEqual(options.episodes.count, 3)
        XCTAssertEqual(episode.next(in: options.episodes)?.episodeId, "ci-fail-3")
        // Options left out get the GUI's defaults
        let bare = PlayOptions(["episodeId": "e", "episodesList": "not json"])
        XCTAssertEqual(bare.episode.type, "Anime")
        XCTAssertEqual(bare.episode.subdub, "sub")
        XCTAssertEqual(bare.episode.languages, ["English"])
        XCTAssertTrue(bare.episodes.isEmpty)
        XCTAssertEqual(bare.speed, 1)
        XCTAssertTrue(bare.autoPlayNext)
    }

    func testNextEpisodeComesFromTheEpisodeList() throws {
        let list = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(#"""
        [{"id":"ep-3","number":3},{"id":"ep-1","number":1},{"id":2,"number":"2"}]
        """#.utf8)) as? [[String: Any]])
        let episode = EpisodeRequest(type: "Anime", animeId: "show", episodeId: "ep-1", number: 1, downloaded: false,
                                     subdub: "sub", provider: "anime", title: "Show", image: "", malid: "",
                                     languages: ["English"])
        let second = try XCTUnwrap(episode.next(in: list))
        XCTAssertEqual(second.episodeId, "2")
        XCTAssertEqual(second.number, 2)
        XCTAssertEqual(second.history.number, 2)
        XCTAssertEqual(second.next(in: list)?.episodeId, "ep-3")
        XCTAssertNil(second.next(in: list)?.next(in: list))
        XCTAssertNil(episode.next(in: []))
        // A media type in place of the provider is left out, as on Android
        XCTAssertNil(episode.watchBody["provider"])
        XCTAssertEqual(episode.watchBody["ep"] as? String, "ep-1")
        XCTAssertEqual(episode.watchBody["Downloaded"] as? Bool, false)
        let skips: [[String: Any]] = [["skip_type": "mixed-op", "interval": ["start_time": 0, "end_time": 5]],
                                      ["skip_type": "ed", "interval": ["start_time": 1300, "end_time": 1390]]]
        XCTAssertEqual(PlaybackItem.skipRanges(["skipTimes": skips]).map(\.isIntro), [true, false])
    }

    // Next Episode saves this episode's position before the next one starts
    func testNextEpisodeSavesTheCurrentOneFirst() {
        let item = PlaybackItem(url: URL(string: "http://127.0.0.1:9545/api/stream/m3u8?url=a")!, resumeSec: 0, skipTimes: [],
                                subtitlesNote: "side-loaded by the m3u8 proxy")
        let history = HistoryInfo(mediaId: "show", type: "Anime", title: "Show", number: 1, image: "", provider: "p", malid: "")
        let controller = PlayerController(item: item, history: history, speed: 1)
        var saved: [Double] = []
        controller.saveHistory = { saved.append($0["number"] as? Double ?? -1) }
        controller.position = { (current: 600, duration: 1440) }
        let next = HistoryInfo(mediaId: "show", type: "Anime", title: "Show", number: 2, image: "", provider: "p", malid: "")
        controller.load(item.replacing(url: URL(string: "http://127.0.0.1:9545/api/stream/m3u8?url=b")!, resumeSec: 0),
                        history: next)
        XCTAssertEqual(saved, [1])
        XCTAssertFalse(controller.started)
        controller.position = { (current: 30, duration: 1440) }
        controller.close()
        XCTAssertEqual(saved, [1, 2])
    }

    // The cookie string /api/cf-bypass/save takes (main.js): the cookies the page's host gets, HttpOnly ones too
    func testCookieStringFormat() {
        func cookie(_ name: String, _ domain: String, httpOnly: Bool = false) -> HTTPCookie {
            var properties: [HTTPCookiePropertyKey: Any] = [.name: name, .value: name + "-value", .domain: domain, .path: "/"]
            if httpOnly { properties[HTTPCookiePropertyKey("HttpOnly")] = "TRUE" }
            return HTTPCookie(properties: properties)!
        }
        let cookies = [cookie("cf_clearance", "example.com", httpOnly: true), cookie("__cf_bm", ".example.com"),
                       cookie("other", "other.com"), cookie("cdn", "cdn.example.com"), cookie("look", ".notexample.com")]
        XCTAssertEqual(VerificationViewController.cookieString(cookies, host: "example.com"),
                       "cf_clearance=cf_clearance-value; __cf_bm=__cf_bm-value")
        // A subdomain gets its parent's .example.com cookies, not example.com's own
        XCTAssertEqual(VerificationViewController.cookieString(cookies, host: "www.example.com"), "__cf_bm=__cf_bm-value")
        XCTAssertEqual(VerificationViewController.cookieString(cookies, host: "example.org"), "")
    }

    // One sheet at a time: a second call for a domain waits on its sheet and gets the same answer;
    // another domain waits its turn
    func testOneVerificationSheetPerDomain() {
        var queue = VerificationQueue<String>()
        XCTAssertTrue(queue.add("a1", for: "a.com"))
        XCTAssertFalse(queue.add("a2", for: "a.com"))
        XCTAssertFalse(queue.add("b1", for: "b.com"))
        let first = queue.finish()
        XCTAssertEqual(first.done, ["a1", "a2"])
        XCTAssertEqual(first.next, "b1")
        let second = queue.finish()
        XCTAssertEqual(second.done, ["b1"])
        XCTAssertNil(second.next)
        XCTAssertTrue(queue.finish().done.isEmpty)
        XCTAssertTrue(queue.add("a3", for: "a.com"))
    }

    // The sheet's cookies for the request's host (and its referer's, as on Android), the request's own Cookie
    // header over them but for Cloudflare's own cookies, and the sheet's user agent
    func testNativeRequestSendsTheSheetCookiesAndUserAgent() async throws {
        let cookies = CookieJar([cookie("cf_clearance", "site.test", "sheet"), cookie("__cf_bm", ".site.test", "bm"),
                                 cookie("other", "other.test", "no"), cookie("ref", "ref.test", "r"),
                                 cookie("secure", "site.test", "s", secure: true)])
        let requests = NativeRequests(cookies: cookies.store, userAgent: { "Sheet UA" }, protocolClasses: [StubProtocol.self])
        StubProtocol.answer { _ in (200, [:], Data("ok".utf8)) }

        _ = try await requests.send(id: "1", ["url": "http://site.test/a?b=1", "method": "GET",
                                              "headers": ["Cookie": "cf_clearance=node; mine=1", "Accept-Encoding": "identity",
                                                          "Referer": "http://ref.test/", "_strip": ["referer"]]])
        var seen = try XCTUnwrap(StubProtocol.requests.last)
        XCTAssertEqual(seen.url?.absoluteString, "http://site.test/a?b=1")
        XCTAssertEqual(seen.value(forHTTPHeaderField: "Cookie"), "ref=r; cf_clearance=sheet; __cf_bm=bm; mine=1")
        XCTAssertEqual(seen.value(forHTTPHeaderField: "User-Agent"), "Sheet UA")
        XCTAssertEqual(seen.value(forHTTPHeaderField: "Referer"), "http://ref.test/")
        XCTAssertEqual(seen.value(forHTTPHeaderField: "Accept"), "*/*")
        XCTAssertEqual(seen.value(forHTTPHeaderField: "Accept-Language"), "en-US,en;q=0.9")
        XCTAssertNotEqual(seen.value(forHTTPHeaderField: "Accept-Encoding"), "identity")
        XCTAssertNil(seen.value(forHTTPHeaderField: "_strip"))

        // The backend's user agent (the one the sheet passed with) wins; https gets the Secure cookie; a body goes out
        _ = try await requests.send(id: "2", ["url": "https://site.test/post", "method": "post", "body": "x=1",
                                              "headers": ["user-agent": "Saved UA"]])
        seen = try XCTUnwrap(StubProtocol.requests.last)
        XCTAssertEqual(seen.httpMethod, "POST")
        XCTAssertEqual(seen.value(forHTTPHeaderField: "User-Agent"), "Saved UA")
        XCTAssertEqual(seen.value(forHTTPHeaderField: "Cookie"), "cf_clearance=sheet; __cf_bm=bm; secure=s")
        XCTAssertEqual(StubProtocol.bodies.last, "x=1")
    }

    // Cloudflare's own cookies (cf_clearance, __cf_bm, cf_chl_*, __cflb): the sheet store's current one for the URL
    // wins over the request's (Node's may be older); other names, and Cloudflare ones the store has none of for the
    // URL, keep the request's. The answer says whether the cf_clearance sent was the store's, never which.
    func testNativeRequestSendsTheSheetsCloudflareCookies() async throws {
        let cookies = CookieJar([cookie("__cf_bm", "ref.test", "ref-bm"), cookie("cf_clearance", "site.test", "sheet"),
                                 cookie("__cf_bm", ".site.test", "bm"), cookie("cf_chl_rc_m", "site.test", "chl"),
                                 cookie("__cflb", "site.test", "lb"), cookie("mine", "site.test", "sheet-mine")])
        let requests = NativeRequests(cookies: cookies.store, userAgent: { "UA" }, protocolClasses: [StubProtocol.self])
        StubProtocol.answer { _ in (200, [:], Data()) }

        var answer = try await requests.send(id: "1", ["url": "https://site.test/a", "headers": [
            "Cookie": "mine=node; cf_clearance=node; __cf_bm=node; cf_chl_rc_m=node; __cflb=node; cf_chl_other=node",
            "Referer": "https://ref.test/"]])
        XCTAssertEqual(StubProtocol.requests.last?.value(forHTTPHeaderField: "Cookie"),
                       "__cf_bm=bm; cf_clearance=sheet; cf_chl_rc_m=chl; __cflb=lb; mine=node; cf_chl_other=node")
        XCTAssertEqual(answer["clearanceFromSheet"] as? Bool, true)
        XCTAssertEqual(answer["via"] as? String, "session", "no browser: URLSession")

        // The store has no cf_clearance for this host: the request's own goes out, and it is not the sheet's
        answer = try await requests.send(id: "2", ["url": "https://other.test/", "headers": ["Cookie": "cf_clearance=node"]])
        XCTAssertEqual(StubProtocol.requests.last?.value(forHTTPHeaderField: "Cookie"), "cf_clearance=node")
        XCTAssertEqual(answer["clearanceFromSheet"] as? Bool, false)
        answer = try await requests.send(id: "3", ["url": "https://other.test/"])
        XCTAssertNil(StubProtocol.requests.last?.value(forHTTPHeaderField: "Cookie"))
        XCTAssertEqual(answer["clearanceFromSheet"] as? Bool, false)
    }

    // Android's answer: status, headers and the body as base64; Set-Cookie goes back into the sheet's store
    func testNativeRequestAnswersWithBase64AndKeepsNewCookies() async throws {
        let cookies = CookieJar([])
        let requests = NativeRequests(cookies: cookies.store, userAgent: { "UA" }, protocolClasses: [StubProtocol.self])
        let bytes = Data([0, 255, 1, 128, 10, 13])
        StubProtocol.answer { _ in (403, ["Set-Cookie": "fresh=1; Path=/", "Content-Type": "image/png", "cf-ray": "x"], bytes) }
        let answer = try await requests.send(id: "1", ["url": "https://site.test/img.png"])
        XCTAssertEqual(answer["status"] as? Int, 403)
        XCTAssertEqual(answer["isBase64"] as? Bool, true)
        XCTAssertEqual(answer["data"] as? String, bytes.base64EncodedString())
        let headers = try XCTUnwrap(answer["headers"] as? [String: String])
        func header(_ name: String) -> String? { headers.first { $0.key.lowercased() == name }?.value }
        XCTAssertEqual(header("content-type"), "image/png")
        XCTAssertEqual(header("cf-ray"), "x")
        let saved = await cookies.store.all()
        XCTAssertEqual(saved.map { "\($0.name)=\($0.value)@\($0.domain)" }, ["fresh=1@site.test"])
    }

    func testNativeRequestIsCancelledByItsRequestId() async throws {
        let requests = NativeRequests(cookies: CookieJar([]).store, userAgent: { "UA" }, protocolClasses: [StubProtocol.self])
        StubProtocol.answer { _ in nil } // never answers
        let started = Date()
        let pending = Task { try await requests.send(id: "7", ["url": "https://site.test/slow"]) }
        while StubProtocol.requests.isEmpty && Date().timeIntervalSince(started) < 5 { try await Task.sleep(nanoseconds: 50_000_000) }
        requests.cancel(["8"]) // another request: no effect
        requests.cancel(["7"])
        do {
            _ = try await pending.value
            XCTFail("a cancelled request answered")
        } catch {
            XCTAssertEqual(NativeRequests.message(error), "Native request cancelled")
        }
        XCTAssertLessThan(Date().timeIntervalSince(started), 10)
    }

    private func cookie(_ name: String, _ domain: String, _ value: String, secure: Bool = false) -> HTTPCookie {
        var properties: [HTTPCookiePropertyKey: Any] = [.name: name, .value: value, .domain: domain, .path: "/"]
        if secure { properties[.secure] = "TRUE" }
        return HTTPCookie(properties: properties)!
    }

    private func object(_ text: String) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])
    }

    /// Runs a plugin method and reports how it answered: "resolved", "rejected: <message>" or "unanswered".
    private func outcome(_ method: (CAPPluginCall) -> Void, _ options: [String: Any] = [:]) -> String {
        var result = "unanswered"
        let call: CAPPluginCall = CAPPluginCall(callbackId: "test", methodName: "test", options: options,
                                                success: { _, _ in result = "resolved" },
                                                error: { error in result = "rejected: \(error?.message ?? "")" })
        method(call)
        return result
    }
}

/// The hidden browser page (BrowserFetch) against the stand-in check page (capacitor/ios/scripts/cf-test-page.py),
/// which the workflow serves on 127.0.0.1:18547 while these run; never a real site.
/// The hidden page's content rules as data, without WebKit (runs where BrowserFetchTests are skipped)
final class BrowserFetchRulesTests: XCTestCase {
    func testTheHiddenPageBlocksEverythingFromChallengesCloudflareCom() throws {
        let rules = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(BrowserFetch.ruleList.utf8)) as? [[String: Any]])
        // A block of every resource type: no resource-type list
        let filters = rules.compactMap { rule -> String? in
            guard (rule["action"] as? [String: Any])?["type"] as? String == "block",
                  let trigger = rule["trigger"] as? [String: Any], trigger["resource-type"] == nil else { return nil }
            return trigger["url-filter"] as? String
        }
        func blocked(_ url: String) -> Bool { filters.contains { url.range(of: $0, options: .regularExpression) != nil } }
        XCTAssertTrue(blocked("https://challenges.cloudflare.com/turnstile/v0/api.js"))
        XCTAssertTrue(blocked("http://challenges.cloudflare.com:8080/turnstile/v0/api.js"))
        XCTAssertTrue(blocked("https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"))
        XCTAssertFalse(blocked("https://challenges.cloudflare.com.example/x"))
        XCTAssertFalse(blocked("https://animepahe.example/cdn-cgi/challenge-platform/scripts/jsd/main.js"),
                       "a passive detection script on the site's own page is not a challenge")
        XCTAssertFalse(blocked("http://127.0.0.1:18547/page-script-ran"))
        // Images, media and fonts stay unloaded
        XCTAssertTrue(rules.contains { (($0["trigger"] as? [String: Any])?["resource-type"] as? [String])?.sorted() == ["font", "image", "media"] })
    }
}

final class BrowserFetchTests: XCTestCase {
    private let page = "http://127.0.0.1:18547"
    /// The cf_clearance the test page set for "Test UA", as the sheet's check does
    private var clearance = ""

    /// Whether WebKit loads a page in this bundle: the first test warms its processes up (their start can take
    /// minutes on a CI runner, past the homepage load's timeout). This bundle has no app, and on some runners WebKit
    /// then never loads at all; these tests are skipped there, and VerificationUITests covers the hidden page in the app.
    @MainActor private static var webKitLoads: Bool?

    override func setUp() async throws {
        if await Self.webKitLoads == nil {
            let loads = try await warmUp()
            await MainActor.run { Self.webKitLoads = loads }
        }
        if await Self.webKitLoads == false {
            throw XCTSkip("WebKit does not load pages in this test bundle without an app on this runner")
        }
        try await post("/reset")
        await clearCookies()
        await MainActor.run { BrowserFetch.userAgents = [:] }
        clearance = try await passTheCheck()
        await setCookie("cf_clearance", clearance)
    }

    override func tearDown() async throws {
        await clearCookies()
    }

    // A host whose check passed (a cf_clearance in the sheet's store) is sent from the hidden page, once it loaded the
    // site's homepage and that page's script ran: status, headers and bytes as they came, a challenge answer as it is
    func testBrowserRequestAnswersStatusHeadersAndBytes() async throws {
        let browser = BrowserFetch()
        let requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: browser)
        let answer = try await requests.send(id: "1", ["url": page + "/bytes?status=403", "headers": ["User-Agent": "Test UA"]])
        XCTAssertEqual(answer["via"] as? String, "browser", "the hidden page did not send it")
        XCTAssertEqual(answer["status"] as? Int, 403)
        XCTAssertEqual((answer["headers"] as? [String: String])?["cf-mitigated"], "challenge")
        XCTAssertEqual(answer["data"].flatMap { $0 as? String }.flatMap { Data(base64Encoded: $0) }, Data((0...255).map { UInt8($0) }))
        XCTAssertEqual(answer["clearanceFromSheet"] as? Bool, true)
        let allowed = await browser.allowedNavigations
        XCTAssertEqual(allowed, 1, "only the homepage load")
        let hits = try await stats()
        XCTAssertEqual(hits["root"], 1, "the hidden page did not load the homepage once")
        XCTAssertGreaterThanOrEqual(hits["page_script_ran"] ?? 0, 1, "the homepage's script did not run")
        XCTAssertEqual(hits["challenge_ran"], 0)
        XCTAssertEqual(hits["turnstile"], 0, "the homepage's Turnstile script was not blocked")
    }

    // An endpoint that wants the homepage's scripts to have run (as Cloudflare does) answers the hidden page; the page
    // is reused, and loaded again once the host's check passed in the sheet anew
    func testBrowserRequestComesFromTheLoadedHomepage() async throws {
        let browser = BrowserFetch()
        let requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: browser)
        var answer = try await requests.send(id: "1", ["url": page + "/protected", "headers": ["User-Agent": "Test UA"]])
        XCTAssertEqual(answer["via"] as? String, "browser")
        XCTAssertEqual(answer["status"] as? Int, 200, "the protected endpoint did not answer the hidden page")
        answer = try await requests.send(id: "2", ["url": page + "/protected", "headers": ["User-Agent": "Test UA"]])
        XCTAssertEqual(answer["status"] as? Int, 200)
        var hits = try await stats()
        XCTAssertEqual(hits["root"], 1, "the hidden page was not reused")
        await browser.forget(host: "127.0.0.1")
        answer = try await requests.send(id: "3", ["url": page + "/protected", "headers": ["User-Agent": "Test UA"]])
        XCTAssertEqual(answer["status"] as? Int, 200)
        hits = try await stats()
        XCTAssertEqual(hits["root"], 2, "the homepage was not loaded again after forget")
    }

    // The only request for a slow homepage is cancelled: the page still loads, then goes idle and is dropped, as a
    // page whose requests ended does
    func testAPageWhoseOnlyRequestEndedWhileItLoadedGoesIdle() async throws {
        try await post("/slow-root?ms=2000")
        let browser = BrowserFetch(idleTimeout: 2)
        let requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: browser)
        let request = Task { try await requests.send(id: "1", ["url": page + "/bytes", "headers": ["User-Agent": "Test UA"]]) }
        try await Task.sleep(nanoseconds: 500_000_000)
        requests.cancel(["1"])
        _ = try? await request.value
        let loading = await browser.view(for: URL(string: page + "/")!)
        XCTAssertNotNil(loading, "the cancel dropped the loading page")
        // 2 s load, then 2 s idle
        try await Task.sleep(nanoseconds: 6_000_000_000)
        let view = await browser.view(for: URL(string: page + "/")!)
        XCTAssertNil(view, "the page outlived its idle time with nobody using it")
    }

    // A homepage load that ends as a challenge with nobody waiting drops its page: a later request loads the homepage
    // again rather than getting the old answer
    func testAChallengedPageWithNobodyWaitingIsDropped() async throws {
        await setCookie("cf_clearance", "stale")
        try await post("/slow-root?ms=1500")
        let browser = BrowserFetch()
        let requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: browser)
        let options: [AnyHashable: Any] = ["url": page + "/bytes", "headers": ["User-Agent": "Test UA"]]
        let request = Task { try await requests.send(id: "1", options) }
        try await Task.sleep(nanoseconds: 300_000_000)
        requests.cancel(["1"])
        _ = try? await request.value
        try await Task.sleep(nanoseconds: 3_000_000_000)
        let view = await browser.view(for: URL(string: page + "/")!)
        XCTAssertNil(view, "the challenged page was kept with nobody waiting")
        try await post("/slow-root?ms=0")
        let answer = try await requests.send(id: "2", options)
        XCTAssertEqual(answer["status"] as? Int, 403)
        let hits = try await stats()
        XCTAssertEqual(hits["root"], 2, "the later request did not load the homepage again")
    }

    // A cf_clearance the site no longer takes: the homepage answers with a challenge, which the hidden page stops before
    // it runs; the request answers as a challenge (for the user's sheet), and the page is dropped
    func testHiddenPageStopsAChallengeBeforeItRuns() async throws {
        await setCookie("cf_clearance", "stale")
        let browser = BrowserFetch()
        let requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: browser)
        let answer = try await requests.send(id: "1", ["url": page + "/bytes", "headers": ["User-Agent": "Test UA"]])
        XCTAssertEqual(answer["via"] as? String, "browser")
        XCTAssertEqual(answer["status"] as? Int, 403)
        XCTAssertEqual((answer["headers"] as? [String: String])?["cf-mitigated"], "challenge")
        XCTAssertEqual(answer["data"] as? String, "")
        // Let a script that slipped through reach the page before it is counted
        try await Task.sleep(nanoseconds: 1_000_000_000)
        let hits = try await stats()
        XCTAssertEqual(hits["root"], 1)
        XCTAssertEqual(hits["challenge_ran"], 0, "the challenge page's script ran")
        let view = await browser.view(for: URL(string: page + "/")!)
        XCTAssertNil(view, "the challenged page was kept")
    }

    // The store's cookies go out (not the request's own Cookie header), and Set-Cookie lands in the store
    func testBrowserRequestSendsAndKeepsTheStoreCookies() async throws {
        let requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: BrowserFetch())
        let answer = try await requests.send(id: "1", ["url": page + "/cookies", "headers": ["Cookie": "node=1", "User-Agent": "Test UA"]])
        XCTAssertEqual(answer["via"] as? String, "browser")
        let sent = answer["data"].flatMap { $0 as? String }.flatMap { Data(base64Encoded: $0) }.map { String(decoding: $0, as: UTF8.self) }
        XCTAssertTrue(sent?.contains("cf_clearance=" + clearance) == true, "the store's cf_clearance was not sent")
        XCTAssertFalse(sent?.contains("node=1") == true, "the request's own Cookie header was sent")
        let names = await cookieNames()
        XCTAssertTrue(names.contains("browser_set"), "Set-Cookie did not reach the store")
    }

    // Once the homepage loaded, every main-frame navigation of the hidden page is cancelled, and reaches no site
    func testHiddenPageCancelsEveryOtherNavigation() async throws {
        let browser = BrowserFetch()
        let requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: browser)
        _ = try await requests.send(id: "1", ["url": page + "/bytes", "headers": ["User-Agent": "Test UA"]])
        let view = await browser.view(for: URL(string: page + "/")!)
        XCTAssertNotNil(view, "no hidden page")
        // A Debug build's hidden page tries one navigation of its own once loaded (BrowserFetch): let it settle
        try await Task.sleep(nanoseconds: 1_000_000_000)
        let before = await browser.cancelledNavigations
        await MainActor.run {
            _ = view?.load(URLRequest(url: URL(string: self.page + "/")!))
        }
        try await Task.sleep(nanoseconds: 1_000_000_000)
        await MainActor.run { _ = view?.load(URLRequest(url: URL(string: "http://localhost:18547/")!)) }
        try await Task.sleep(nanoseconds: 2_000_000_000)
        let allowed = await browser.allowedNavigations
        let cancelled = await browser.cancelledNavigations
        XCTAssertEqual(allowed, 1)
        XCTAssertEqual(cancelled, before + 2)
        let hits = try await stats()
        XCTAssertEqual(hits["root"], 1, "a navigation reached the site")
    }

    // The timeout bounds the whole request, the homepage load included, from the app: it ends while the homepage still
    // loads (no script of ours has run), and while our fetch script still waits for the site
    func testBrowserRequestTimesOut() async throws {
        try await post("/slow-root?ms=6000")
        var requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: BrowserFetch(timeout: 1))
        var started = Date()
        do {
            _ = try await requests.send(id: "0", ["url": page + "/bytes", "headers": ["User-Agent": "Test UA"]])
            XCTFail("a request answered before its homepage loaded")
        } catch {
            XCTAssertEqual(NativeRequests.message(error), "Native request timeout")
        }
        XCTAssertLessThan(Date().timeIntervalSince(started), 3, "the timeout waited for the homepage")
        try await post("/slow-root?ms=0")

        requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: BrowserFetch(timeout: 3))
        _ = try await requests.send(id: "1", ["url": page + "/bytes", "headers": ["User-Agent": "Test UA"]])
        started = Date()
        do {
            _ = try await requests.send(id: "2", ["url": page + "/slow?ms=8000", "headers": ["User-Agent": "Test UA"]])
            XCTFail("a timed-out request answered")
        } catch {
            XCTAssertEqual(NativeRequests.message(error), "Native request timeout")
        }
        XCTAssertLessThan(Date().timeIntervalSince(started), 5)
    }

    // A cancel ends its own request only
    func testCancelEndsOnlyItsBrowserRequest() async throws {
        let requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: BrowserFetch())
        let options: [AnyHashable: Any] = ["url": page + "/slow?ms=3000", "headers": ["User-Agent": "Test UA"]]
        let first = Task { try await requests.send(id: "a", options) }
        let second = Task { try await requests.send(id: "b", options) }
        try await Task.sleep(nanoseconds: 1_000_000_000)
        let started = Date()
        requests.cancel(["a"])
        do {
            _ = try await first.value
            XCTFail("a cancelled request answered")
        } catch {
            XCTAssertEqual(NativeRequests.message(error), "Native request cancelled")
        }
        XCTAssertLessThan(Date().timeIntervalSince(started), 1.5, "the cancel did not end the request")
        var answer = try await second.value
        XCTAssertEqual(answer["status"] as? Int, 200)
        XCTAssertEqual(answer["via"] as? String, "browser")

        // Two requests waiting for a slow homepage: a cancel ends its own at once, and the page goes on loading for
        // the other
        try await post("/slow-root?ms=3000")
        let waiting = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: BrowserFetch())
        let bytes: [AnyHashable: Any] = ["url": page + "/bytes", "headers": ["User-Agent": "Test UA"]]
        let third = Task { try await waiting.send(id: "c", bytes) }
        let fourth = Task { try await waiting.send(id: "d", bytes) }
        try await Task.sleep(nanoseconds: 500_000_000)
        let cancelled = Date()
        waiting.cancel(["c"])
        do {
            _ = try await third.value
            XCTFail("a cancelled request answered")
        } catch {
            XCTAssertEqual(NativeRequests.message(error), "Native request cancelled")
        }
        XCTAssertLessThan(Date().timeIntervalSince(cancelled), 1, "the cancel waited for the homepage")
        answer = try await fourth.value
        XCTAssertEqual(answer["status"] as? Int, 200)
        XCTAssertEqual(answer["via"] as? String, "browser", "the cancel dropped the page the other request waited for")
    }

    // A script can't send another site's Referer (Kwik needs AnimePahe's): such a request goes through URLSession,
    // one with its own origin's Referer through the hidden page
    func testCrossOriginRefererUsesURLSession() async throws {
        let requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, browser: BrowserFetch())
        var answer = try await requests.send(id: "1", ["url": page + "/bytes", "headers": [
            "User-Agent": "Test UA", "Referer": "https://animepahe.example/anime/x"]])
        XCTAssertEqual(answer["via"] as? String, "session")
        XCTAssertEqual(answer["browser"] as? String, "cross-origin referer")
        XCTAssertEqual(answer["status"] as? Int, 200)
        answer = try await requests.send(id: "2", ["url": page + "/bytes", "headers": [
            "User-Agent": "Test UA", "Referer": page + "/somewhere"]])
        XCTAssertEqual(answer["via"] as? String, "browser")
    }

    // A host without a cf_clearance in the store goes through URLSession as before
    func testHostWithoutClearanceUsesURLSession() async throws {
        let browser = BrowserFetch()
        let requests = NativeRequests(cookies: .webView, userAgent: { "UA" }, protocolClasses: [StubProtocol.self],
                                      browser: browser)
        StubProtocol.answer { _ in (200, [:], Data("ok".utf8)) }
        let answer = try await requests.send(id: "1", ["url": "https://nocheck.test/a"])
        XCTAssertEqual(answer["via"] as? String, "session")
        XCTAssertEqual(answer["browser"] as? String, "no clearance")
        XCTAssertEqual(StubProtocol.requests.last?.url?.absoluteString, "https://nocheck.test/a")
        let view = await browser.view(for: URL(string: "https://nocheck.test/")!)
        XCTAssertNil(view)
    }

    @MainActor private func setCookie(_ name: String, _ value: String) async {
        let cookie = HTTPCookie(properties: [.name: name, .value: value, .domain: "127.0.0.1", .path: "/"])!
        let store = WKWebsiteDataStore.default().httpCookieStore
        await withCheckedContinuation { done in store.setCookie(cookie) { done.resume() } }
    }

    @MainActor private func cookieNames() async -> [String] {
        await WKWebsiteDataStore.default().httpCookieStore.allCookies().map(\.name)
    }

    @MainActor private func clearCookies() async {
        let store = WKWebsiteDataStore.default().httpCookieStore
        for cookie in await store.allCookies() where cookie.domain == "127.0.0.1" {
            await withCheckedContinuation { done in store.delete(cookie) { done.resume() } }
        }
    }

    private func post(_ path: String) async throws {
        var request = URLRequest(url: URL(string: page + path)!, timeoutInterval: 10)
        request.httpMethod = "POST"
        _ = try await URLSession.shared.data(for: request)
    }

    /// How often the test page was asked for /, /challenge-ran and /page-script-ran
    private func stats() async throws -> [String: Int] {
        let (data, _) = try await URLSession.shared.data(from: URL(string: page + "/stats")!)
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Int])
    }

    @MainActor private func warmUp() async throws -> Bool {
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: WKWebViewConfiguration())
        let loaded = WarmUp()
        view.navigationDelegate = loaded
        let started = Date()
        view.load(URLRequest(url: URL(string: page + "/stats")!))
        while !loaded.done, Date().timeIntervalSince(started) < 300 {
            try await Task.sleep(nanoseconds: 200_000_000)
        }
        print("WebKit warm-up: \(loaded.done ? "loaded" : "not loaded") in \(Int(Date().timeIntervalSince(started))) s")
        view.navigationDelegate = nil
        return loaded.done
    }

    /// The test page's check, passed for "Test UA" outside the store: its cf_clearance
    private func passTheCheck() async throws -> String {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        var request = URLRequest(url: URL(string: page + "/pass")!, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("Test UA", forHTTPHeaderField: "User-Agent")
        let (_, response) = try await URLSession(configuration: configuration).data(for: request)
        let http = try XCTUnwrap(response as? HTTPURLResponse)
        let fields = http.allHeaderFields as? [String: String] ?? [:]
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: fields, for: try XCTUnwrap(http.url))
        return try XCTUnwrap(cookies.first { $0.name == "cf_clearance" }?.value)
    }
}

private final class WarmUp: NSObject, WKNavigationDelegate {
    var done = false
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { done = true }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { done = true }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        done = true
    }
}

/// The sheet's cookie store, in memory
private final class CookieJar {
    private var cookies: [HTTPCookie]
    private let lock = NSLock()
    init(_ cookies: [HTTPCookie]) { self.cookies = cookies }

    var store: NativeRequests.Cookies {
        NativeRequests.Cookies(all: { [self] in lock.locked { cookies } },
                               save: { [self] cookie in lock.locked { cookies.append(cookie) } })
    }
}

/// Answers every request of a NativeRequests session from `answer`, and keeps what was sent; nil never answers.
private final class StubProtocol: URLProtocol {
    typealias Answer = (URLRequest) -> (status: Int, headers: [String: String], body: Data)?
    private static let lock = NSLock()
    private static var handler: Answer = { _ in nil }
    private static var sent: [URLRequest] = []
    private static var sentBodies: [String] = []

    static var requests: [URLRequest] { lock.locked { sent } }
    static var bodies: [String] { lock.locked { sentBodies } }

    /// Also forgets the requests of the test before
    static func answer(_ handler: @escaping Answer) {
        lock.locked { self.handler = handler; sent = []; sentBodies = [] }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        var body = Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count <= 0 { break }
                body.append(buffer, count: count)
            }
            stream.close()
        }
        let handler = Self.lock.locked { () -> Answer in
            Self.sent.append(request)
            if !body.isEmpty { Self.sentBodies.append(String(decoding: body, as: UTF8.self)) }
            return Self.handler
        }
        guard let answer = handler(request), let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: answer.status, httpVersion: "HTTP/1.1",
                                             headerFields: answer.headers) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: answer.body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
