import UIKit
import WebKit

/// The backend's requests to a host whose Cloudflare check passed in the sheet, sent by the browser engine that
/// passed it (NativeRequests): Cloudflare accepts that check's cf_clearance only from WebKit, not from URLSession.
/// One hidden WKWebView per origin, on the sheet's cookie store, loads the site's homepage (Cloudflare wants the
/// request to come from a real page of the site whose own scripts ran, as the desktop app's hidden window does) and
/// then runs only our own fetch script, in our own script world. A request with another site's Referer stays on
/// URLSession (NativeRequests): a script can only send its own origin's. The hidden view never runs a challenge: a
/// challenge answer to the homepage is cancelled before it renders, and every request for that page answers as a
/// challenge, for the sheet to show to the user. It is never shown, clicked, filled in or submitted; any navigation
/// but the homepage load (and its same-origin redirects) and the page's non-challenge frames is cancelled.
final class BrowserFetch {
    struct Answer {
        let status: Int
        let headers: [String: String]
        let body: Data
    }

    /// The hidden page could not be used (it did not load, or WebKit ended it); URLSession sends the request instead
    struct Unavailable: Error {}

    /// The answer to every request of a page whose homepage load was a challenge: the sheet's cue (main.js)
    static let challenge = Answer(status: 403, headers: ["cf-mitigated": "challenge"], body: Data())

    /// Nothing from these loads in the hidden page (all resource types): Turnstile has no part in it
    static let blockedURLs: [String] = {
        var urls = [#"^https?://challenges\.cloudflare\.com[:/]"#]
        #if DEBUG
        // VerificationUITests: the runner's stand-in for Turnstile (cf-test-page.py), blocked the same way
        urls.append(#"^http://localhost:18547/turnstile/"#)
        #endif
        return urls
    }()

    /// The hidden page's content rules: images, media and fonts stay unloaded, and nothing from `blockedURLs` loads; the
    /// page's own scripts load. A passive detection script on a page that is not a challenge (/cdn-cgi/challenge-platform
    /// on a 200 page) is not a challenge; challenge pages (403/429/503/cf-mitigated) and challenge frames stay cancelled.
    static let ruleList: String = {
        let media: [String: Any] = ["trigger": ["url-filter": ".*", "resource-type": ["image", "media", "font"]],
                                    "action": ["type": "block"]]
        let blocks = blockedURLs.map { url -> [String: Any] in ["trigger": ["url-filter": url], "action": ["type": "block"]] }
        let rules = [media] + blocks
        return String(decoding: (try? JSONSerialization.data(withJSONObject: rules)) ?? Data("[]".utf8), as: UTF8.self)
    }()

    @MainActor private static let blocking: Task<WKContentRuleList?, Never> = Task { @MainActor in
        let rules = ruleList
        return await withCheckedContinuation { done in
            WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "strawverse-hidden-page",
                                                                    encodedContentRuleList: rules) { list, _ in
                done.resume(returning: list)
            }
        }
    }

    /// The user agent the sheet passed its check with, per host (CloudflareBypassPlugin.finishVerification)
    @MainActor static var userAgents: [String: String] = [:]

    /// Headers WebKit sets itself or refuses from a script; cookies come from the store
    static let browserHeaders: Set<String> = ["cookie", "user-agent", "accept-encoding", "host", "connection",
                                              "content-length", "referer"]

    private let timeout: TimeInterval
    private let idleTimeout: TimeInterval
    @MainActor private var pages: [String: Page] = [:]
    /// Every navigation a hidden page allowed (its homepage load, redirects and frames) or cancelled
    @MainActor private(set) var allowedNavigations = 0
    @MainActor private(set) var cancelledNavigations = 0

    init(timeout: TimeInterval = NativeRequests.timeout, idleTimeout: TimeInterval = 300) {
        self.timeout = timeout
        self.idleTimeout = idleTimeout
    }

    /// "scheme://host[:port]", the page a request is sent from
    static func origin(_ url: URL) -> URL? {
        guard let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme), let host = url.host?.lowercased()
        else { return nil }
        var components = URLComponents()
        components.scheme = scheme
        components.host = host
        components.port = url.port
        components.path = "/"
        return components.url
    }

    /// Sends one request from `url`'s origin; throws CancellationError when its task is cancelled,
    /// NativeRequests.Failure on a timeout or an answer over 30 MB, any other error when the browser could not send it.
    /// The timeout (homepage load included) and the cancel end the request here, whether or not the page's script runs.
    @MainActor func fetch(_ url: URL, method: String, headers: [String: String], body: Data?, userAgent: String?,
                          referer: URL?) async throws -> Answer {
        guard let origin = Self.origin(url) else { throw Unavailable() }
        let id = UUID().uuidString
        let once = Once<Answer>()
        let nanoseconds = UInt64(timeout * 1_000_000_000)
        let work = Task { @MainActor in
            do {
                once.resume(.success(try await self.send(url, origin: origin, id: id, method: method, headers: headers,
                                                         body: body, userAgent: userAgent, referer: referer)))
            } catch {
                once.resume(.failure(error))
            }
        }
        let timer = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: nanoseconds)
            guard !Task.isCancelled, once.resume(.failure(NativeRequests.Failure("Native request timeout"))) else { return }
            NSLog("[cf] browser request ended: timeout")
            self?.abort(id, origin: origin, why: "timeout")
        }
        defer {
            timer.cancel()
            work.cancel()
        }
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { once.wait($0) }
        } onCancel: {
            guard once.resume(.failure(CancellationError())) else { return }
            Task { @MainActor [weak self] in
                NSLog("[cf] browser request ended: cancelled")
                self?.abort(id, origin: origin, why: nil)
            }
        }
    }

    /// The page's script stops its fetch, if the page still runs it (best effort: the request already ended)
    @MainActor private func abort(_ id: String, origin: URL, why: String?) {
        guard let page = pages[origin.absoluteString], page.isLoaded else { return }
        let reason: Any = why ?? NSNull()
        // The Objective-C method (in WebKit.framework): the Swift overlay's form links libswiftWebKit, which iOS 15-18 lack
        page.view.__callAsyncJavaScript("globalThis.__strawverseAborts?.[id]?.abort(why);", arguments: ["id": id, "why": reason],
                                        inFrame: nil, in: .defaultClient, completionHandler: nil)
    }

    @MainActor private func send(_ url: URL, origin: URL, id: String, method: String, headers: [String: String],
                                 body: Data?, userAgent: String?, referer: URL?) async throws -> Answer {
        let host = url.host?.lowercased() ?? ""
        let agent: String
        if let sheet = Self.userAgents[host], !sheet.isEmpty {
            agent = sheet
        } else if let userAgent, !userAgent.isEmpty {
            agent = userAgent
        } else {
            agent = VerificationViewController.defaultUserAgent
        }
        guard let page = try await self.page(origin, userAgent: agent) else { return Self.challenge }
        page.running += 1
        page.idle?.cancel()
        defer {
            page.running -= 1
            if page.running == 0 { scheduleIdle(page, origin: origin) }
        }
        try Task.checkCancellation()

        let null: Any = NSNull()
        // A script may only name its own origin as referrer
        let referrer = referer.flatMap { Self.origin($0) == origin ? $0.absoluteString : nil }
        let arguments: [String: Any] = [
            "id": id,
            "url": url.absoluteString,
            "method": method,
            "headers": headers.filter { name, _ in !name.hasPrefix("_") && !Self.browserHeaders.contains(name.lowercased()) },
            "body": body.map { $0.base64EncodedString() as Any } ?? null,
            "referrer": referrer.map { $0 as Any } ?? null,
            "timeoutMs": Int(timeout * 1000),
            "maxBytes": NativeRequests.maxBytes,
        ]
        let view = page.view
        // Ends with fetch's timeout or cancel even if the page never answers
        let value: [String: Any] = try await Self.cancellable { done in
            // Objective-C method, as in abort(_:origin:why:)
            view.__callAsyncJavaScript(Self.script, arguments: arguments, inFrame: nil, in: .defaultClient) { value, error in
                if let error { return done(.failure(error)) }
                done(.success(value as? [String: Any] ?? [:]))
            }
        }
        switch value["error"] as? String {
        case "cancelled"?: throw CancellationError()
        case "timeout"?: throw NativeRequests.Failure("Native request timeout")
        case "too large"?: throw NativeRequests.Failure("Native request failed: the answer is over 30 MB")
        default: break
        }
        guard let status = value["status"] as? Int, let text = value["body"] as? String,
              let data = Data(base64Encoded: text) else { throw Unavailable() }
        return Answer(status: status, headers: value["headers"] as? [String: String] ?? [:], body: data)
    }

    /// Tests: the hidden view of `url`'s origin, if there is one
    @MainActor func view(for url: URL) -> WKWebView? {
        Self.origin(url).flatMap { pages[$0.absoluteString]?.view }
    }

    /// The hidden views of `host`, dropped once its check passed in the sheet: the next request loads the homepage
    /// with the new cf_clearance
    @MainActor func forget(host: String) {
        for (key, page) in pages where URL(string: key)?.host == host.lowercased() {
            drop(page, origin: page.origin)
        }
    }

    /// `origin`'s loaded page; nil when its homepage load was a challenge (that page is dropped)
    @MainActor private func page(_ origin: URL, userAgent: String) async throws -> Page? {
        let key = origin.absoluteString
        let page: Page
        if let existing = pages[key] {
            page = existing
            if page.view.customUserAgent != userAgent { page.view.customUserAgent = userAgent }
        } else {
            let configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = .default()
            configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
            if let blocking = await Self.blocking.value { configuration.userContentController.add(blocking) }
            if let existing = pages[key] { return try await ready(existing, origin: origin) }
            let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: configuration)
            view.customUserAgent = userAgent
            // In the app's window, so WebKit doesn't throttle it as a page out of sight, yet never visible,
            // tappable or read out
            view.alpha = 0.01
            view.isUserInteractionEnabled = false
            view.accessibilityElementsHidden = true
            Self.keyWindow()?.addSubview(view)
            page = Page(view: view, origin: origin, owner: self, timeout: NativeRequests.timeout)
            pages[key] = page
            page.start()
        }
        return try await ready(page, origin: origin)
    }

    @MainActor private func ready(_ page: Page, origin: URL) async throws -> Page? {
        page.waiters += 1
        page.idle?.cancel()
        let result: Result<Bool, Error>
        do {
            result = .success(try await page.ready())
        } catch {
            result = .failure(error)
        }
        page.waiters -= 1
        switch result {
        case .success(true):
            return page
        case .success(false):
            drop(page, origin: origin)
            return nil
        case .failure(let error as CancellationError):
            // This request only: the page goes on loading for the others; with nobody left it goes idle, or is
            // dropped when its load already ended as a challenge
            if page.waiters == 0, page.running == 0 {
                if page.isChallenged { drop(page, origin: origin) } else { scheduleIdle(page, origin: origin) }
            }
            throw error
        case .failure(let error):
            drop(page, origin: origin)
            throw error
        }
    }

    @MainActor private func scheduleIdle(_ page: Page, origin: URL) {
        let delay = UInt64(idleTimeout * 1_000_000_000)
        page.idle = Task { @MainActor [weak self, weak page] in
            try? await Task.sleep(nanoseconds: delay)
            guard !Task.isCancelled, let self, let page, page.running == 0, page.waiters == 0 else { return }
            self.drop(page, origin: origin)
        }
    }

    @MainActor fileprivate func drop(_ page: Page, origin: URL) {
        guard pages[origin.absoluteString] === page else { return }
        pages[origin.absoluteString] = nil
        page.close()
        page.view.stopLoading()
        page.view.navigationDelegate = nil
        page.view.removeFromSuperview()
    }

    /// The app's key window; none in a test bundle without an app, where `UIApplication.shared` is nil
    @MainActor private static func keyWindow() -> UIWindow? {
        guard let app = (UIApplication.self as AnyObject).value(forKey: "sharedApplication") as? UIApplication else { return nil }
        return app.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).first { $0.isKeyWindow }
    }

    @MainActor fileprivate func counted(allowed: Bool) {
        if allowed { allowedNavigations += 1 } else { cancelledNavigations += 1 }
    }

    /// Our own fetch, run in our own script world of the empty page: the answer's bytes as base64, never parsed or
    /// run. Aborted by its timeout or by a cancel (`__strawverseAborts[id]`); a failed fetch (a cross-origin
    /// redirect, the network) throws.
    static let script = """
    const aborts = (globalThis.__strawverseAborts ||= {});
    const ctrl = new AbortController();
    let timedOut = false;
    const stop = { abort(why) { if (why === "timeout") timedOut = true; ctrl.abort(); } };
    aborts[id] = stop;
    const timer = setTimeout(() => stop.abort("timeout"), timeoutMs);
    try {
      const init = { method, headers, credentials: "include", redirect: "follow", signal: ctrl.signal };
      if (body !== null) init.body = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
      if (referrer !== null) init.referrer = referrer;
      const res = await fetch(url, init);
      const chunks = [];
      let size = 0;
      const reader = res.body ? res.body.getReader() : null;
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) { ctrl.abort(); return { error: "too large" }; }
        chunks.push(value);
      }
      let binary = "";
      for (const chunk of chunks) {
        for (let i = 0; i < chunk.length; i += 0x8000) {
          binary += String.fromCharCode.apply(null, chunk.subarray(i, i + 0x8000));
        }
      }
      const answer = {};
      res.headers.forEach((value, name) => { answer[name] = value; });
      return { status: res.status, headers: answer, body: btoa(binary) };
    } catch (e) {
      if (timedOut) return { error: "timeout" };
      if (ctrl.signal.aborted) return { error: "cancelled" };
      throw e;
    } finally {
      clearTimeout(timer);
      delete aborts[id];
    }
    """

    /// Awaits the answer `start` hands to its callback, or ends with CancellationError as soon as the task is cancelled,
    /// whether or not that answer ever comes
    @MainActor fileprivate static func cancellable<T>(_ start: (@escaping (Result<T, Error>) -> Void) -> Void) async throws -> T {
        let once = Once<T>()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { done in
                once.wait(done)
                start { once.resume($0) }
            }
        } onCancel: {
            once.resume(.failure(CancellationError()))
        }
    }

    /// A continuation resumed by whichever answer comes first, from any thread; later ones are dropped
    fileprivate final class Once<T> {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<T, Error>?
        private var early: Result<T, Error>?
        private var resumed = false

        func wait(_ continuation: CheckedContinuation<T, Error>) {
            let early: Result<T, Error>? = lock.locked {
                if self.early == nil { self.continuation = continuation }
                return self.early
            }
            if let early { continuation.resume(with: early) }
        }

        /// False when an answer came before
        @discardableResult func resume(_ result: Result<T, Error>) -> Bool {
            let waiting: CheckedContinuation<T, Error>?? = lock.locked {
                guard !resumed else { return nil }
                resumed = true
                if continuation == nil { early = result }
                defer { continuation = nil }
                return .some(continuation)
            }
            guard let waiting else { return false }
            waiting?.resume(with: result)
            return true
        }
    }

    /// One origin's hidden view: the homepage, stopped before it renders when it is a challenge
    fileprivate final class Page: NSObject, WKNavigationDelegate {
        private enum State { case loading, loaded, challenged, failed }
        let view: WKWebView
        let origin: URL
        var running = 0
        /// Requests waiting for the homepage load (BrowserFetch.ready)
        var waiters = 0
        var idle: Task<Void, Never>?
        private weak var owner: BrowserFetch?
        private let timeout: TimeInterval
        private var navigation: WKNavigation?
        private var timer: Task<Void, Never>?
        private var state = State.loading
        private var waiting: [(Result<Bool, Error>) -> Void] = []

        init(view: WKWebView, origin: URL, owner: BrowserFetch, timeout: TimeInterval) {
            self.view = view
            self.origin = origin
            self.owner = owner
            self.timeout = timeout
            super.init()
            view.navigationDelegate = self
        }

        func start() {
            let store = view.configuration.websiteDataStore.httpCookieStore
            let host = origin.host ?? ""
            Task { @MainActor in
                let clearance = await store.allCookies().contains {
                    $0.name == "cf_clearance" && VerificationViewController.matches($0, host: host)
                }
                NSLog("[cf] hidden page: loading, clearance in store: %@", clearance ? "yes" : "no")
            }
            navigation = view.load(URLRequest(url: origin, timeoutInterval: timeout))
            let nanoseconds = UInt64(timeout * 1_000_000_000)
            timer = Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: nanoseconds)
                guard let self, !Task.isCancelled, self.state == .loading else { return }
                NSLog("[cf] hidden page: failed (timeout)")
                self.view.stopLoading()
                self.settle(.failed)
            }
        }

        /// True once the homepage loaded, false when it was a challenge; throws when it did not load
        func ready() async throws -> Bool {
            switch state {
            case .loaded: return true
            case .challenged: return false
            case .failed: throw Unavailable()
            case .loading: return try await BrowserFetch.cancellable { waiting.append($0) }
            }
        }

        var isLoaded: Bool { state == .loaded }
        var isChallenged: Bool { state == .challenged }

        private func settle(_ next: State) {
            guard state == .loading else { return }
            state = next
            timer?.cancel()
            let done = waiting
            waiting = []
            done.forEach { $0(next == .failed ? .failure(Unavailable()) : .success(next == .loaded)) }
            // A load that ended as a challenge or failed, with nobody waiting: a later request loads the homepage again
            if next != .loaded, waiters == 0 { owner?.drop(self, origin: origin) }
        }

        /// Dropped: a request still waiting for the load goes through URLSession
        func close() {
            settle(.failed)
        }

        static func isChallenge(_ url: URL?) -> Bool {
            url?.host?.lowercased() == "challenges.cloudflare.com" || url?.path.hasPrefix("/cdn-cgi/challenge-platform") == true
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async
            -> WKNavigationActionPolicy {
            let url = navigationAction.request.url
            let allowed: Bool
            if let frame = navigationAction.targetFrame, !frame.isMainFrame {
                // The page's own frames, never a challenge widget
                allowed = !Self.isChallenge(url)
            } else if navigationAction.targetFrame == nil {
                allowed = false // a new window
            } else {
                // The homepage load and its same-origin redirects, while it loads
                allowed = state == .loading && url.flatMap(BrowserFetch.origin) == origin && !Self.isChallenge(url)
            }
            owner?.counted(allowed: allowed)
            if !allowed { NSLog("[cf] hidden page: navigation cancelled") }
            return allowed ? .allow : .cancel
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async
            -> WKNavigationResponsePolicy {
            let http = navigationResponse.response as? HTTPURLResponse
            let challenge = [403, 429, 503].contains(http?.statusCode ?? 0)
                || http?.value(forHTTPHeaderField: "cf-mitigated") != nil || Self.isChallenge(navigationResponse.response.url)
            if navigationResponse.isForMainFrame, state == .loading {
                NSLog("[cf] hidden page: homepage %ld, challenge: %@", http?.statusCode ?? 0, challenge ? "yes" : "no")
            }
            guard challenge else { return .allow }
            if navigationResponse.isForMainFrame, state == .loading {
                NSLog("[cf] hidden page: challenge stopped")
                settle(.challenged)
            }
            return .cancel
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard navigation === self.navigation, state == .loading else { return }
            NSLog("[cf] hidden page: loaded")
            settle(.loaded)
            #if DEBUG
            // Debug builds (VerificationUITests): one navigation to another origin, which the policy above must cancel
            _ = view.load(URLRequest(url: URL(string: "https://cross-origin.invalid/")!))
            #endif
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            failed(navigation, error)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            failed(navigation, error)
        }

        private func failed(_ navigation: WKNavigation!, _ error: Error) {
            guard navigation === self.navigation, state == .loading else { return }
            let error = error as NSError
            NSLog("[cf] hidden page: failed (%@ %ld)", error.domain, error.code)
            settle(.failed)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            NSLog("[cf] hidden page: failed (ended)")
            settle(.failed)
            owner?.drop(self, origin: origin)
        }
    }
}
