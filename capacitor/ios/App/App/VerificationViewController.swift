import UIKit
import WebKit

/// The Cloudflare check, shown to the user as it is: a full-screen web view of the page with a Close button,
/// as Android's dialog (CloudflareBypassPlugin.java). The user passes the check; nothing on the page is clicked,
/// filled in or scripted by the app. A new cf_clearance for the page's host closes it with that host's cookies, once the
/// site's own page loaded with it: a check that asks for more after its first step stays on screen for the user.
final class VerificationViewController: UIViewController, WKNavigationDelegate, WKHTTPCookieStoreObserver {
    struct Result {
        let cookies: String
        let userAgent: String
    }

    private let url: URL
    private let host: String
    private let referer: String?
    private let userAgent: String?
    private var webView: WKWebView!
    /// Set until the sheet answers, so it answers once
    private var onFinish: ((Result?) -> Void)?
    /// The last page shown was the site's own, not a check (Cloudflare marks its checks with cf-mitigated); the site's own
    /// 403 or 429 counts, as the check is over and the request gets that answer
    private var onSitePage = false

    init(url: URL, referer: String?, userAgent: String?, onFinish: @escaping (Result?) -> Void) {
        self.url = url
        host = url.host?.lowercased() ?? ""
        self.referer = referer
        self.userAgent = userAgent
        self.onFinish = onFinish
        super.init(nibName: nil, bundle: nil)
        title = "Verification"
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Close", style: .plain, target: self, action: #selector(close))
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func loadView() {
        webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        webView.navigationDelegate = self
        if let userAgent, !userAgent.isEmpty { webView.customUserAgent = userAgent }
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // The old cf_clearance goes first, as on Android, so the one the check sets is new
        let store = webView.configuration.websiteDataStore.httpCookieStore
        let host = host
        Task { @MainActor [weak self] in
            for cookie in await store.allCookies() where cookie.name == "cf_clearance" && Self.matches(cookie, host: host) {
                await withCheckedContinuation { done in store.delete(cookie) { done.resume() } }
            }
            guard let self, self.onFinish != nil else { return }
            store.add(self)
            var request = URLRequest(url: self.url)
            if let referer = self.referer, !referer.isEmpty { request.setValue(referer, forHTTPHeaderField: "Referer") }
            self.webView.load(request)
        }
    }

    nonisolated func cookiesDidChange(in cookieStore: WKHTTPCookieStore) {
        Task { @MainActor [weak self] in self?.checkForClearance() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async
        -> WKNavigationResponsePolicy {
        guard navigationResponse.isForMainFrame else { return .allow }
        let http = navigationResponse.response as? HTTPURLResponse
        let status = http?.statusCode ?? 0
        onSitePage = http?.value(forHTTPHeaderField: "cf-mitigated") == nil
        NSLog("[cf] sheet page: %@ %ld", onSitePage ? "site" : "check", status)
        // The site answered with the cookie: no need to wait for the rest of its page
        if onSitePage { checkForClearance() }
        return .allow
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        checkForClearance()
    }

    @objc private func close() {
        finish(nil)
    }

    private func checkForClearance() {
        let store = webView.configuration.websiteDataStore.httpCookieStore
        Task { @MainActor [weak self] in
            let cookies = await store.allCookies()
            guard let self, self.onFinish != nil, self.onSitePage,
                  cookies.contains(where: { $0.name == "cf_clearance" && Self.matches($0, host: self.host) }) else { return }
            self.finish(Result(cookies: Self.cookieString(cookies, host: self.host), userAgent: self.effectiveUserAgent))
        }
    }

    private func finish(_ result: Result?) {
        guard let onFinish else { return }
        self.onFinish = nil
        webView.configuration.websiteDataStore.httpCookieStore.remove(self)
        webView.stopLoading()
        guard presentingViewController != nil else { return onFinish(result) }
        // The next sheet is shown from here, so this one must be gone first
        dismiss(animated: true) { onFinish(result) }
    }

    /// The UA the backend sent, or WKWebView's own.
    private var effectiveUserAgent: String {
        if let agent = webView.customUserAgent, !agent.isEmpty { return agent }
        return Self.userAgent(of: webView)
    }

    /// WKWebView's own UA, which has no public getter.
    static func userAgent(of webView: WKWebView) -> String {
        if webView.responds(to: Selector(("_userAgent"))) || webView.responds(to: Selector(("userAgent"))),
           let agent = webView.value(forKey: "userAgent") as? String, !agent.isEmpty {
            return agent
        }
        let version = UIDevice.current.systemVersion.replacingOccurrences(of: ".", with: "_")
        return "Mozilla/5.0 (iPhone; CPU iPhone OS \(version) like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148"
    }

    @MainActor private static var cachedUserAgent: String?

    /// The UA of a sheet the backend sent none for
    @MainActor static var defaultUserAgent: String {
        if let cachedUserAgent { return cachedUserAgent }
        let agent = userAgent(of: WKWebView())
        cachedUserAgent = agent
        return agent
    }

    /// Android checks an AnimePahe API URL on the site's root page instead (CloudflareBypassPlugin.java).
    static func challengeURL(_ url: URL) -> URL {
        guard url.host?.lowercased().contains("animepahe") == true, url.path.hasPrefix("/api"),
              var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        components.path = "/"
        components.query = nil
        components.fragment = nil
        return components.url ?? url
    }

    /// The cookies `host` gets as "name=value; …", the format /api/cf-bypass/save takes (main.js).
    static func cookieString(_ cookies: [HTTPCookie], host: String) -> String {
        cookies.filter { matches($0, host: host) }.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
    }

    /// The host's own cookies and its parent domains' (".example.com") ones.
    static func matches(_ cookie: HTTPCookie, host: String) -> Bool {
        let domain = cookie.domain.lowercased()
        return domain == host || domain == "." + host || (domain.hasPrefix(".") && host.hasSuffix(domain))
    }
}

/// The checks waiting for a sheet, one entry per domain in the order they came; the first one's sheet is on
/// screen. A call for a domain that is already waiting joins it and gets the same answer.
struct VerificationQueue<Waiter> {
    private var entries: [(domain: String, waiters: [Waiter])] = []

    /// True when this waiter's sheet is to show now: nothing else is waiting.
    mutating func add(_ waiter: Waiter, for domain: String) -> Bool {
        if let index = entries.firstIndex(where: { $0.domain == domain }) {
            entries[index].waiters.append(waiter)
            return false
        }
        entries.append((domain, [waiter]))
        return entries.count == 1
    }

    /// Ends the check on screen: its waiters, and the first waiter of the next check to show, if any.
    mutating func finish() -> (done: [Waiter], next: Waiter?) {
        guard !entries.isEmpty else { return ([], nil) }
        let done = entries.removeFirst().waiters
        return (done, entries.first?.waiters.first)
    }
}

/// The backend's requests to Cloudflare hosts (main.js, nodejs-ios/cf-route.js), sent with Apple's network stack and
/// the verification sheet's cookies and UA: Cloudflare ties a passed check to more than its cookie, so the same
/// request from Node stays challenged. As Android's nativeRequest (CloudflareBypassPlugin.java): the sheet's cookies
/// for the URL and its referer under the request's own Cookie header (but Cloudflare's own cookies: the sheet's win),
/// Set-Cookie back into the sheet's store, 30 s, at most 5 redirects, at most 30 MB, the body as base64. The answer
/// also has the HTTP protocol used and whether the cf_clearance sent was the sheet's (`clearanceFromSheet`), for
/// main.js's log. A host with a cf_clearance in the sheet's store goes through `browser` instead (BrowserFetch: the
/// engine that passed the check), URLSession when the browser could not send it; `via` says which. Logs events and
/// status codes only.
final class NativeRequests {
    struct Cookies {
        var all: () async -> [HTTPCookie]
        var save: (HTTPCookie) async -> Void

        /// The sheet's store: its WKWebViewConfiguration has the default data store
        static let webView = Cookies(
            all: { @MainActor in await WKWebsiteDataStore.default().httpCookieStore.allCookies() },
            save: { @MainActor cookie in
                let store = WKWebsiteDataStore.default().httpCookieStore
                await withCheckedContinuation { done in store.setCookie(cookie) { done.resume() } }
            })
    }

    struct Failure: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }

    static let timeout: TimeInterval = 30
    static let maxRedirects = 5
    static let maxBytes = 30 * 1024 * 1024

    private let cookies: Cookies
    private let userAgent: () async -> String
    private let session: URLSession
    private let browser: BrowserFetch?
    private let lock = NSLock()
    private var running: [String: Task<Answer, Error>] = [:]

    private struct Answer: @unchecked Sendable { let value: [String: Any] }

    init(cookies: Cookies, userAgent: @escaping () async -> String, protocolClasses: [AnyClass]? = nil,
         browser: BrowserFetch? = nil) {
        self.cookies = cookies
        self.userAgent = userAgent
        self.browser = browser
        let configuration = URLSessionConfiguration.ephemeral
        // Cookies come from the sheet's store alone
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        if let protocolClasses { configuration.protocolClasses = protocolClasses }
        session = URLSession(configuration: configuration)
    }

    /// The request's http(s) URL, nil when it has none
    static func url(_ options: [AnyHashable: Any]) -> URL? {
        guard let text = options["url"] as? String, let url = URL(string: text), url.host != nil,
              ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return nil }
        return url
    }

    /// Sends nativeBridge.js's request (url, method, headers, body); `cancel` with its id ends it.
    func send(id: String, _ options: [AnyHashable: Any]) async throws -> [String: Any] {
        guard let url = Self.url(options) else { throw Failure("Invalid URL for native request") }
        // Kept under the lock from its start, so a cancel never misses it
        let task = lock.locked { () -> Task<Answer, Error> in
            let task = Task { Answer(value: try await self.load(url, options)) }
            running[id] = task
            return task
        }
        defer { lock.locked { _ = running.removeValue(forKey: id) } }
        return try await task.value.value
    }

    func cancel(_ ids: [String]) {
        let tasks = lock.locked { ids.compactMap { running.removeValue(forKey: $0) } }
        tasks.forEach { $0.cancel() }
    }

    /// The rejection message; Android's wording
    static func message(_ error: Error) -> String {
        if error is CancellationError || (error as? URLError)?.code == .cancelled { return "Native request cancelled" }
        if let failure = error as? Failure { return failure.errorDescription ?? "Native request failed" }
        return "Native request failed: " + error.localizedDescription
    }

    private func load(_ url: URL, _ options: [AnyHashable: Any]) async throws -> [String: Any] {
        let method = (options["method"] as? String)?.uppercased() ?? "GET"
        var request = URLRequest(url: url, timeoutInterval: Self.timeout)
        request.httpMethod = method
        var explicitCookies: String?
        var agent: String?
        var texts: [String: String] = [:]
        for (key, value) in options["headers"] as? [String: Any] ?? [:] where !(value is NSNull) {
            let text = value as? String ?? "\(value)"
            texts[key] = text
            switch key.lowercased() {
            case "cookie": explicitCookies = text
            case "user-agent": agent = text
            // URLSession sets these itself (and decodes the body); "_strip" and such are the backend's own notes
            case "accept-encoding", "content-length", "host", "connection": break
            default: if !key.hasPrefix("_") { request.setValue(text, forHTTPHeaderField: key) }
            }
        }
        let referer = request.value(forHTTPHeaderField: "Referer").flatMap { URL(string: $0) }
            .flatMap { ["http", "https"].contains($0.scheme?.lowercased() ?? "") ? $0 : nil }
        let body = method != "GET" && method != "HEAD" ? Self.body(options["body"]) : nil
        // A script can't send another site's Referer (Kwik's AnimePahe one): those stay on URLSession
        let ownReferer = referer.map { BrowserFetch.origin($0) == BrowserFetch.origin(url) } ?? true
        // Why it went through URLSession, in fixed words (main.js's app.log line)
        var skipped: String
        if browser == nil { skipped = "none" }
        else if BrowserFetch.origin(url) == nil { skipped = "not http(s)" }
        else if !ownReferer { skipped = "cross-origin referer" }
        else if !(await hasClearance(url)) { skipped = "no clearance" }
        else { skipped = "" }
        if let browser, skipped.isEmpty {
            do {
                let answer = try await browser.fetch(url, method: method, headers: texts, body: body, userAgent: agent,
                                                     referer: referer)
                NSLog("[cf] browser request answered %ld", answer.status)
                return ["status": answer.status, "data": answer.body.base64EncodedString(), "isBase64": true,
                        "headers": answer.headers.filter { !["content-encoding", "content-length"].contains($0.key.lowercased()) },
                        "clearanceFromSheet": true, "via": "browser"]
            } catch let error where error is CancellationError || error is Failure {
                throw error
            } catch {
                // A cross-origin redirect, or a hidden page WebKit could not use: once more through URLSession
                let error = error as NSError
                skipped = "failed (\(error.domain) \(error.code))"
                NSLog("[cf] browser request failed, sending it with URLSession")
            }
        }
        NSLog("[cf] browser path: %@", skipped)
        let sheetAgent: String
        if let agent, !agent.isEmpty { sheetAgent = agent } else { sheetAgent = await userAgent() }
        request.setValue(sheetAgent, forHTTPHeaderField: "User-Agent")
        if request.value(forHTTPHeaderField: "Accept") == nil { request.setValue("*/*", forHTTPHeaderField: "Accept") }
        if request.value(forHTTPHeaderField: "Accept-Language") == nil {
            request.setValue("en-US,en;q=0.9", forHTTPHeaderField: "Accept-Language")
        }
        request.httpBody = body
        let hops = Hops(owner: self, explicitCookies: explicitCookies, referer: referer)
        let cookieHeader = await hops.cookieHeader(for: url)
        request.setValue(cookieHeader.isEmpty ? nil : cookieHeader, forHTTPHeaderField: "Cookie")

        let (data, response) = try await session.data(for: request, delegate: hops)
        guard let http = response as? HTTPURLResponse else { throw Failure("Native request failed: no HTTP answer") }
        guard data.count <= Self.maxBytes else { throw Failure("Native request failed: the answer is over 30 MB") }
        await keepCookies(http)
        var headers: [String: String] = [:]
        for (key, value) in http.allHeaderFields {
            // The body is decoded already
            guard let key = key as? String, !["content-encoding", "content-length"].contains(key.lowercased()) else { continue }
            headers[key] = "\(value)"
        }
        NSLog("[cf] native request answered %ld", http.statusCode)
        var answer: [String: Any] = ["status": http.statusCode, "data": data.base64EncodedString(), "isBase64": true,
                                     "headers": headers, "clearanceFromSheet": hops.clearanceFromSheet, "via": "session",
                                     "browser": skipped]
        if let name = hops.networkProtocol { answer["protocol"] = name }
        return answer
    }

    /// The sheet's store has a cf_clearance `url` gets: its check passed in the sheet
    private func hasClearance(_ url: URL) async -> Bool {
        let all = await cookies.all()
        return !Self.cookieString(all.filter { $0.name == "cf_clearance" }, for: url).isEmpty
    }

    fileprivate func keepCookies(_ response: HTTPURLResponse) async {
        guard let url = response.url, let fields = response.allHeaderFields as? [String: String] else { return }
        for cookie in HTTPCookie.cookies(withResponseHeaderFields: fields, for: url) { await cookies.save(cookie) }
    }

    static func body(_ value: Any?) -> Data? {
        guard let value, !(value is NSNull) else { return nil }
        if let text = value as? String { return Data(text.utf8) }
        if JSONSerialization.isValidJSONObject(value) { return try? JSONSerialization.data(withJSONObject: value) }
        return Data("\(value)".utf8)
    }

    /// The cookies `url` gets from `all`, as "name=value; …"
    static func cookieString(_ all: [HTTPCookie], for url: URL) -> String {
        guard let host = url.host?.lowercased() else { return "" }
        let path = url.path.isEmpty ? "/" : url.path
        let secure = url.scheme?.lowercased() == "https"
        let now = Date()
        return all.filter { cookie in
            // A host-only cookie goes to its host alone, a ".example.com" one to example.com and its subdomains
            let domain = cookie.domain.lowercased()
            let domainMatches: Bool
            if domain.hasPrefix(".") {
                domainMatches = host == String(domain.dropFirst()) || host.hasSuffix(domain)
            } else {
                domainMatches = host == domain
            }
            return domainMatches && path.hasPrefix(cookie.path) && (secure || !cookie.isSecure)
                && (cookie.expiresDate.map { $0 > now } ?? true)
        }.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
    }

    /// Cloudflare's own cookies, which the sheet's store has newest: the request's (Node's saved ones) may be older
    static func isCloudflare(_ name: String) -> Bool {
        ["cf_clearance", "__cf_bm", "__cflb"].contains(name) || name.hasPrefix("cf_chl_")
    }

    /// Android's AppDatabase.mergeCookies: `base`'s cookies, each replaced or followed by `over`'s of that name
    static func merge(_ base: String?, _ over: String?) -> String {
        var pairs: [(name: String, value: String)] = []
        for text in [base, over] {
            for part in (text ?? "").split(separator: ";") {
                guard let equals = part.firstIndex(of: "=") else { continue }
                let name = part[..<equals].trimmingCharacters(in: .whitespaces)
                let value = part[part.index(after: equals)...].trimmingCharacters(in: .whitespaces)
                if let index = pairs.firstIndex(where: { $0.name == name }) {
                    pairs[index].value = value
                } else {
                    pairs.append((name, value))
                }
            }
        }
        return pairs.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
    }

    /// One request's cookies for each hop, and its redirects: at most five, Set-Cookie kept on the way
    private final class Hops: NSObject, URLSessionTaskDelegate {
        private let owner: NativeRequests
        private let explicitCookies: String?
        private let referer: URL?
        private var redirects = 0
        /// The last hop's: whether its cf_clearance was the sheet store's current one for its URL
        private(set) var clearanceFromSheet = false
        /// The HTTP protocol of the last transaction (h2, h3, http/1.1), when URLSession reports one
        private(set) var networkProtocol: String?

        init(owner: NativeRequests, explicitCookies: String?, referer: URL?) {
            self.owner = owner
            self.explicitCookies = explicitCookies
            self.referer = referer
        }

        /// The referer's cookies, the URL's over them, the request's own over both (as on Android), and the URL's
        /// Cloudflare cookies over all: a check's cookies are the sheet's
        func cookieHeader(for url: URL) async -> String {
            let all = await owner.cookies.all()
            let browser = NativeRequests.merge(referer.map { NativeRequests.cookieString(all, for: $0) },
                                               NativeRequests.cookieString(all, for: url))
            let cloudflare = NativeRequests.cookieString(all.filter { NativeRequests.isCloudflare($0.name) }, for: url)
            let header = NativeRequests.merge(NativeRequests.merge(browser, explicitCookies), cloudflare)
            // merge keeps a name's last value, as the header does
            let sheet = NativeRequests.merge(nil, NativeRequests.cookieString(all.filter { $0.name == "cf_clearance" }, for: url))
            clearanceFromSheet = !sheet.isEmpty && header.split(separator: ";").contains {
                $0.trimmingCharacters(in: .whitespaces) == sheet
            }
            return header
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didFinishCollecting metrics: URLSessionTaskMetrics) {
            networkProtocol = metrics.transactionMetrics.last?.networkProtocolName
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            redirects += 1
            guard redirects <= NativeRequests.maxRedirects, let url = request.url else { return completionHandler(nil) }
            Task {
                await owner.keepCookies(response)
                var next = request
                let header = await cookieHeader(for: url)
                next.setValue(header.isEmpty ? nil : header, forHTTPHeaderField: "Cookie")
                completionHandler(next)
            }
        }
    }
}

extension NSLock {
    /// NSLock.withLock needs iOS 16
    func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock()
        defer { unlock() }
        return try body()
    }
}
