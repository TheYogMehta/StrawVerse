import AVFoundation
import Capacitor
import UIKit
import WebKit

/// The plugin the GUI calls as `CloudflareBypass`, named after the Android one so the GUI needs no iOS branch
/// (gui/src/utils/nativePlayer.js, nativeBridge.js). Every method answers: the Android-only ones resolve as
/// no-ops or reject with "unsupported", which the GUI's callers catch.
@objc(CloudflareBypassPlugin)
public class CloudflareBypassPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentInteractionControllerDelegate {
    public let identifier = "CloudflareBypassPlugin"
    public let jsName = "CloudflareBypass"
    public let pluginMethods: [CAPPluginMethod] = [
        "playVideo", "bypass", "openSystemBrowser", "openFile", "nativeRequest", "cancelNativeRequests",
        "updateDownloadNotification", "setDownloadNotificationEnabled", "requestBatteryOptimizationExclusion",
        "updateApkDownloadProgress", "showApkDownloadedNotification", "installApk",
    ].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    // Main thread only
    private var player: PlayerController?
    private var playRequest = 0
    private var document: UIDocumentInteractionController?
    private var verifications = VerificationQueue<CAPPluginCall>()
    private static let browser = BrowserFetch()
    private let requests = NativeRequests(cookies: .webView, userAgent: { await VerificationViewController.defaultUserAgent },
                                          browser: CloudflareBypassPlugin.browser)

    /// Opens an episode in the native player, with the options PlayerActivity takes. A downloaded episode is
    /// the backend's `/video` route; a stream tries the episode's servers in order until one plays.
    @objc func playVideo(_ call: CAPPluginCall) {
        let options = PlayOptions(call.options ?? [:])
        Task { @MainActor in
            open(options, resolve: { call.resolve() }, reject: { call.reject($0) })
        }
    }

    @MainActor private func open(_ options: PlayOptions, resolve: @escaping () -> Void,
                                 reject: @escaping (String) -> Void) {
        let episode = options.episode
        playRequest += 1
        let request = playRequest
        player?.close()
        Task { @MainActor in
            do {
                let opened = try await resolveEpisode(episode)
                // A second Play while this one resolved: that one opens
                guard request == playRequest else { return reject("Replaced by a newer Play") }
                guard let (item, servers) = opened else {
                    showMessage(episode.downloaded ? "No video sources found for this episode." : "No working server found")
                    return reject(episode.downloaded ? "No video sources found" : "No working server found")
                }
                guard let presenter = topViewController() else { return reject("No view to show the player on") }
                let controller = PlayerController(item: item, history: episode.history, speed: options.speed)
                controller.autoSkipIntro = options.autoSkipIntro
                controller.autoPlayNext = options.autoPlayNext
                controller.subtitleLanguages = episode.languages
                wire(controller, episode, servers, options.episodes)
                controller.onClose = { [weak self, weak controller] in
                    if let self, self.player === controller { self.player = nil }
                }
                player = controller
                // A player that is still closing must be gone before the next one is presented
                if let transition = presenter.transitionCoordinator {
                    transition.animate(alongsideTransition: nil) { _ in controller.present(from: presenter) }
                } else {
                    controller.present(from: presenter)
                }
                resolve()
            } catch let reason as NoSourcesReason {
                guard request == playRequest else { return reject("Replaced by a newer Play") }
                showMessage(reason.message)
                reject(reason.message)
            } catch {
                NSLog("[player] the backend did not answer: %@", String(describing: type(of: error)))
                guard request == playRequest else { return reject("Replaced by a newer Play") }
                showMessage("The episode could not be loaded.")
                reject(error.localizedDescription)
            }
        }
    }

    #if DEBUG
    /// UI tests only: STRAWVERSE_UITEST_PLAY holds playVideo's options as JSON (gui/src/utils/nativePlayer.js),
    /// played once the backend answers. STRAWVERSE_UITEST_VIEW holds a GUI history entry as JSON, such as
    /// {"view":"settings","params":{"tab":"appearance"}}, which App.jsx opens first instead of Home.
    /// Debug builds alone contain this, as with STRAWVERSE_SELFTEST_ALLOWED.
    override public func load() {
        if let view = ProcessInfo.processInfo.environment["STRAWVERSE_UITEST_VIEW"] {
            bridge?.webView?.configuration.userContentController.addUserScript(WKUserScript(
                source: "window.__STRAWVERSE_UITEST_VIEW__ = \(view);", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        guard let json = ProcessInfo.processInfo.environment["STRAWVERSE_UITEST_PLAY"],
              let options = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] else { return }
        Task { @MainActor in
            // /health answers once the server listens, after the extensions have loaded (main.js)
            for _ in 0..<150 {
                if (try? await BackendClient.get(path: "/health", query: [:])) != nil { break }
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
            NSLog("[player] UI test play")
            open(PlayOptions(options), resolve: {}, reject: { _ in })
        }
    }
    #endif

    /// The item to open, and for a stream the servers left to fall back on; nil when nothing plays.
    @MainActor private func resolveEpisode(_ episode: EpisodeRequest) async throws -> (PlaybackItem, StreamServers?)? {
        let watch = try await BackendClient.post(path: "/api/watch", json: episode.watchBody)
        let progress = try? await BackendClient.get(path: "/api/history/progress",
                                                    query: ["mediaId": episode.animeId, "type": episode.type])
        if episode.downloaded {
            guard let item = PlaybackItem.downloaded(watch: watch, progress: progress, episodeNumber: episode.number) else {
                NSLog("[player] no local file for this episode")
                return nil
            }
            return (item, nil)
        }
        // No sources, and the backend says why (e.g. none of the user's dub languages): show that
        if let reason = watch["message"] as? String, !reason.isEmpty,
           (watch["sources"] as? [Any])?.isEmpty ?? true {
            throw NoSourcesReason(message: reason)
        }
        let servers = StreamServers(watch: watch, episode: episode)
        guard let url = await servers.next() else {
            NSLog("[player] no working server")
            return nil
        }
        return (PlaybackItem.stream(url: url, watch: watch, progress: progress, episodeNumber: episode.number), servers)
    }

    /// A failed stream moves on to the next server; Next Episode resolves the next episode the same way and plays
    /// it in the same player, after this one's history is saved.
    @MainActor private func wire(_ controller: PlayerController, _ episode: EpisodeRequest, _ servers: StreamServers?,
                                 _ episodes: [[String: Any]]) {
        controller.onItemFailed = nil
        if let servers {
            controller.onItemFailed = { [weak controller] in
                guard let controller else { return }
                Task { @MainActor in
                    guard let url = await servers.next() else {
                        NSLog("[player] no working server left")
                        return controller.fail("No working server found")
                    }
                    controller.load(controller.item.replacing(url: url, resumeSec: controller.retryPoint))
                }
            }
        }
        controller.onNext = nil
        guard let next = episode.next(in: episodes) else { return }
        controller.onNext = { [weak self, weak controller] in
            guard let self, let controller else { return }
            controller.onNext = nil // one switch at a time
            Task { @MainActor in
                do {
                    guard let (item, servers) = try await self.resolveEpisode(next) else {
                        return controller.fail(next.downloaded ? "No video sources found for this episode."
                                                               : "No working server found")
                    }
                    guard !controller.isClosed else { return }
                    controller.load(item, history: next.history)
                    self.wire(controller, next, servers, episodes)
                } catch let reason as NoSourcesReason {
                    controller.fail(reason.message)
                } catch {
                    NSLog("[player] the backend did not answer: %@", String(describing: type(of: error)))
                    controller.fail("The episode could not be loaded.")
                }
            }
        }
    }

    /// The Cloudflare check: the page in a sheet the user passes themselves, then that host's cookies and the
    /// sheet's UA for /api/cf-bypass/save (nativeBridge.js). One sheet at a time; a second call for a domain
    /// gets the first one's answer. Close rejects, and ends the backend's wait for the cookie.
    @objc func bypass(_ call: CAPPluginCall) {
        guard let text = call.getString("url"), !text.isEmpty else { return call.reject("URL is required") }
        guard let url = URL(string: text), ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
              let host = url.host?.lowercased(), !host.isEmpty else {
            return call.reject("Only http and https pages can be checked")
        }
        // The backend's domain (main.js normalizeHostname)
        let domain = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        Task { @MainActor in
            if verifications.add(call, for: domain) { showVerification(call) }
        }
    }

    @MainActor private func showVerification(_ call: CAPPluginCall) {
        guard let url = URL(string: call.getString("url") ?? ""), let presenter = topViewController() else {
            return finishVerification(nil, url: call.getString("url"), error: "No view to show the verification on")
        }
        let sheet = VerificationViewController(url: VerificationViewController.challengeURL(url), referer: call.getString("referer"),
                                               userAgent: call.getString("userAgent")) { [weak self] result in
            self?.finishVerification(result, url: url.absoluteString)
        }
        let navigation = UINavigationController(rootViewController: sheet)
        navigation.modalPresentationStyle = .fullScreen
        NSLog("[cf] sheet opened")
        // A sheet UIKit does not show fails its check, so the next domain's can show
        let show = { [weak self] in
            CloudflareBypassPlugin.present(navigation, on: presenter) {
                NSLog("[cf] sheet not shown")
                self?.finishVerification(nil, url: url.absoluteString, error: "The verification could not be shown")
            }
        }
        if let transition = presenter.transitionCoordinator {
            transition.animate(alongsideTransition: nil) { _ in show() }
        } else {
            show()
        }
    }

    /// Presents `controller`, or calls `failed` when UIKit did not (it only logs that): `presenter` is outside any
    /// window, or presents something else already.
    static func present(_ controller: UIViewController, on presenter: UIViewController, failed: @escaping () -> Void) {
        guard presenter.viewIfLoaded?.window != nil else { return failed() }
        presenter.present(controller, animated: true)
        DispatchQueue.main.async {
            if controller.presentingViewController == nil { failed() }
        }
    }

    @MainActor private func finishVerification(_ result: VerificationViewController.Result?, url: String?,
                                               error: String = "Cloudflare verification cancelled") {
        let (calls, next) = verifications.finish()
        if let result {
            NSLog("[cf] verified: %ld cookies", result.cookies.components(separatedBy: "; ").count)
            // The hidden page sends this host's requests with the user agent that passed, from a homepage loaded
            // with the new cf_clearance (BrowserFetch)
            if let host = url.flatMap({ URL(string: $0)?.host?.lowercased() }) {
                BrowserFetch.userAgents[host] = result.userAgent
                Self.browser.forget(host: host)
            }
            calls.forEach { $0.resolve(["cookies": result.cookies, "userAgent": result.userAgent, "clientHints": [String: String]()]) }
        } else {
            NSLog("[cf] cancelled")
            calls.forEach { $0.reject(error) }
            // The backend waits up to two minutes for the cookie otherwise (main.js)
            if let url { Task { _ = try? await BackendClient.post(path: "/api/cf-bypass/cancel", json: ["args": [url]]) } }
        }
        if let next { showVerification(next) }
    }

    @objc func openSystemBrowser(_ call: CAPPluginCall) {
        guard let text = call.getString("url") else { return call.reject("URL is required") }
        // Links can come from provider text (App.jsx); nothing but web pages leaves the app
        guard let url = URL(string: text), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else {
            return call.reject("Only http and https links open")
        }
        DispatchQueue.main.async {
            UIApplication.shared.open(url) { opened in
                opened ? call.resolve() : call.reject("Failed to open system browser")
            }
        }
    }

    /// A file under Documents opens in a preview with Open In; a folder opens in Files.
    @objc func openFile(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), !path.isEmpty else { return call.reject("File path is required") }
        guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?
            .resolvingSymlinksInPath().standardizedFileURL else { return call.reject("No Documents folder") }
        let target = URL(fileURLWithPath: path).resolvingSymlinksInPath().standardizedFileURL
        guard target.path == documents.path || target.path.hasPrefix(documents.path + "/") else {
            return call.reject("Only files in the app's Documents folder open")
        }
        var isFolder: ObjCBool = false
        guard FileManager.default.fileExists(atPath: target.path, isDirectory: &isFolder) else {
            return call.reject("File does not exist")
        }
        DispatchQueue.main.async { [self] in
            if isFolder.boolValue {
                openInFiles(target) { opened in
                    if opened { return call.resolve() }
                    self.openInFiles(documents) { opened in opened ? call.resolve() : call.reject("Files did not open") }
                }
                return
            }
            let controller = UIDocumentInteractionController(url: target)
            controller.delegate = self
            document = controller
            if controller.presentPreview(animated: true) { return call.resolve() }
            guard let view = bridge?.viewController?.view else { return call.reject("No view to show the file on") }
            let anchor = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            controller.presentOptionsMenu(from: anchor, in: view, animated: true)
                ? call.resolve() : call.reject("No app can open this file")
        }
    }

    /// A backend request to a Cloudflare host (main.js, nativeBridge.js), sent by the app with the verification
    /// sheet's cookies (NativeRequests; once its check passed, by the hidden browser page, BrowserFetch). The call and
    /// its answer are Android's.
    @objc func nativeRequest(_ call: CAPPluginCall) {
        let options = call.options ?? [:]
        guard NativeRequests.url(options) != nil else { return call.reject("Invalid URL for native request") }
        let id = call.getString("requestId") ?? call.callbackId ?? ""
        Task {
            do {
                call.resolve(try await requests.send(id: id, options))
            } catch {
                NSLog("[cf] native request failed")
                call.reject(NativeRequests.message(error))
            }
        }
    }

    @objc func cancelNativeRequests(_ call: CAPPluginCall) {
        requests.cancel((call.getArray("requestIds") ?? []).compactMap { $0 as? String })
        call.resolve()
    }

    // Android's download notification and battery settings have no iOS counterpart.
    @objc func updateDownloadNotification(_ call: CAPPluginCall) {
        call.resolve()
    }

    @objc func setDownloadNotificationEnabled(_ call: CAPPluginCall) {
        call.resolve()
    }

    @objc func requestBatteryOptimizationExclusion(_ call: CAPPluginCall) {
        call.resolve()
    }

    // APK updates: the iOS backend answers the update routes with "not available" (main.js).
    @objc func updateApkDownloadProgress(_ call: CAPPluginCall) {
        call.reject("unsupported")
    }

    @objc func showApkDownloadedNotification(_ call: CAPPluginCall) {
        call.reject("unsupported")
    }

    @objc func installApk(_ call: CAPPluginCall) {
        call.reject("unsupported")
    }

    public func documentInteractionControllerViewControllerForPreview(_ controller: UIDocumentInteractionController)
        -> UIViewController {
        topViewController() ?? UIViewController()
    }

    public func documentInteractionControllerDidEndPreview(_ controller: UIDocumentInteractionController) {
        document = nil
    }

    private func openInFiles(_ folder: URL, then: @escaping (Bool) -> Void) {
        let path = folder.path.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? ""
        guard let url = URL(string: "shareddocuments://" + path) else { return then(false) }
        UIApplication.shared.open(url, completionHandler: then)
    }

    /// The view on top, skipping one that is being dismissed.
    private func topViewController() -> UIViewController? {
        var top = bridge?.viewController
        while let presented = top?.presentedViewController, !presented.isBeingDismissed { top = presented }
        return top
    }

    /// An alert on the view on top, once any transition there has finished (UIKit drops it otherwise).
    private func showMessage(_ message: String) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        guard let top = topViewController() else { return }
        if let transition = top.transitionCoordinator ?? top.presentedViewController?.transitionCoordinator {
            transition.animate(alongsideTransition: nil) { [weak self] _ in self?.topViewController()?.present(alert, animated: true) }
        } else {
            top.present(alert, animated: true)
        }
    }
}

/// No sources for an episode, with the backend's reason (`message` in `/api/watch`)
struct NoSourcesReason: Error {
    let message: String
}

/// The servers of one streamed episode from `/api/watch`, tried in order (PlayerActivity.resolveServerWithFallback).
/// A server without a URL is resolved by `/api/watch/server`; a server counts when AVFoundation finds its stream
/// playable. Main thread only.
final class StreamServers {
    private var servers: [[String: Any]]
    private let subtitles: [[String: Any]]
    private let episode: EpisodeRequest
    private var tried = 0

    init(watch: [String: Any], episode: EpisodeRequest) {
        servers = watch["sources"] as? [[String: Any]] ?? []
        subtitles = watch["subtitles"] as? [[String: Any]] ?? []
        self.episode = episode
    }

    /// The next server's stream on the backend's proxy; nil when none is left.
    @MainActor func next() async -> URL? {
        while !servers.isEmpty {
            let server = servers.removeFirst()
            tried += 1
            guard let url = await resolve(server) else {
                NSLog("[player] server %ld did not resolve", tried)
                continue
            }
            if (try? await AVURLAsset(url: url).load(.isPlayable)) == true { return url }
            NSLog("[player] server %ld is not playable", tried)
        }
        return nil
    }

    @MainActor private func resolve(_ server: [String: Any]) async -> URL? {
        var stream = server["url"] as? String ?? ""
        var headers = server["headers"] as? [String: Any] ?? [:]
        var subs = subtitles
        var isM3U8 = server["isM3U8"] as? Bool ?? false
        if stream.isEmpty || server["isUnresolved"] as? Bool == true {
            var body: [String: Any] = ["type": episode.type, "server": server, "subdub": episode.subdub]
            if let provider = episode.providerOption { body["provider"] = provider }
            guard let resolved = try? await BackendClient.post(path: "/api/watch/server", json: body),
                  resolved["error"] as? Bool != true, let url = resolved["url"] as? String, !url.isEmpty else { return nil }
            stream = url
            headers = resolved["headers"] as? [String: Any] ?? headers
            isM3U8 = resolved["isM3U8"] as? Bool ?? isM3U8
            if let resolvedSubs = resolved["subtitles"] as? [[String: Any]], !resolvedSubs.isEmpty { subs = resolvedSubs }
        }
        return PlaybackItem.proxyURL(stream: stream, isM3U8: isM3U8, headers: headers,
                                     subtitles: subs, languages: episode.languages)
    }
}

/// playVideo's options as the GUI sends them (gui/src/utils/nativePlayer.js, InfoView.jsx playOnAndroid).
struct PlayOptions {
    let episode: EpisodeRequest
    let speed: Float
    let episodes: [[String: Any]]
    let autoSkipIntro: Bool
    let autoPlayNext: Bool

    init(_ options: [AnyHashable: Any]) {
        func string(_ key: String) -> String? { options[key] as? String }
        func number(_ key: String) -> Double? { (options[key] as? NSNumber)?.doubleValue }
        func flag(_ key: String) -> Bool? { (options[key] as? NSNumber)?.boolValue }
        episode = EpisodeRequest(
            type: string("type") ?? "Anime", animeId: string("animeId") ?? "",
            episodeId: string("episodeId") ?? "", number: number("episodeNumber") ?? 0,
            downloaded: flag("downloaded") ?? false, subdub: string("subdub") ?? "sub",
            provider: string("provider") ?? "", title: string("animeTitle") ?? "",
            image: string("image") ?? "", malid: string("malid") ?? "",
            languages: options["preferredSubtitleLanguages"] as? [String] ?? ["English"])
        speed = Float(number("playerSpeed") ?? 1)
        // nativePlayer.js sends the list as a JSON string
        episodes = (string("episodesList")?.data(using: .utf8))
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [[String: Any]] }
            ?? options["episodesList"] as? [[String: Any]] ?? []
        autoSkipIntro = flag("autoSkipIntro") ?? false
        autoPlayNext = flag("autoPlayNextEpisode") ?? true
    }
}
