import XCTest

// The Cloudflare verification sheet against our own stand-in page (capacitor/ios/scripts/cf-test-page.py),
// which the workflow serves on port 18547; never a real Cloudflare page. The test asks the backend for a
// check the way the GUI's ensureCfBypass does (POST /api/cf-bypass), so the request takes the real path:
// backend → GUI (cf-bypass-request) → CloudflareBypass.bypass → the sheet. The workflow reads the saved
// cookies back afterwards. The testWhen… ones run after it (XCTest goes in name order), each on a fresh app.
final class VerificationUITests: XCTestCase {
    private let backend = "http://127.0.0.1:9545"
    private let page = "http://127.0.0.1:18547"

    func testVerificationSheet() throws {
        let app = XCUIApplication()
        app.launch()
        // The GUI listens for cf-bypass-request once its UI is up
        let discover = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label == 'Discover'")).firstMatch
        XCTAssertTrue(discover.waitForExistence(timeout: 300), "the StrawVerse UI did not appear")

        // Passing the page's check closes the sheet, and the backend's wait ends with the new cookie
        var check = openSheet(app, for: "http://127.0.0.1:18547/")
        let button = app.webViews.buttons["Pass the check"]
        let loaded = button.waitForExistence(timeout: 30)
        attachScreenshot(of: app, named: "verification-sheet")
        XCTAssertTrue(loaded, "the check page did not load in the sheet")
        check = keepWaiting(check, for: "http://127.0.0.1:18547/")
        button.tap()
        XCTAssertTrue(waitUntilGone(app.navigationBars["Verification"], timeout: 30), "the sheet did not close after the check")
        let passed = check.result(timeout: 30)
        print("check passed: \(passed?["success"] as? Bool ?? false)")
        XCTAssertEqual(passed?["success"] as? Bool, true, "the backend did not get the cookie")

        // Close cancels: the backend's wait ends at once with "cancelled", and nothing is saved
        check = openSheet(app, for: "http://localhost:18547/")
        attachScreenshot(of: app, named: "verification-sheet-close")
        check = keepWaiting(check, for: "http://localhost:18547/")
        app.navigationBars["Verification"].buttons["Close"].tap()
        XCTAssertTrue(waitUntilGone(app.navigationBars["Verification"], timeout: 10), "the sheet did not close")
        let cancelled = check.result(timeout: 10)
        print("check after Close: \(cancelled?["reason"] as? String ?? "no answer")")
        XCTAssertEqual(cancelled?["reason"] as? String, "cancelled", "the backend's wait did not end with cancelled")
        XCTAssertFalse(app.navigationBars["Verification"].exists, "a sheet is open after Close")
        // The cookie save is a request to the backend; give it time before the app is stopped
        sleep(3)
    }

    // The backend's own request (the Debug-only probe route, main.js) to the page's protected endpoint: the challenge
    // opens the sheet, the page passes itself there (nothing in the sheet is touched), and the retried request goes
    // through the app with the sheet's cookies and gets the content.
    func testWhenTheCheckPassesTheRequestGoesThroughTheApp() throws {
        let app = launchAndResetThePage()
        let request = Probe(backend, page + "/protected")
        let sheet = app.navigationBars["Verification"]
        let shown = sheet.waitForExistence(timeout: 60)
        attachScreenshot(of: app, named: "verification-challenge")
        XCTAssertTrue(shown, "the challenge did not open the sheet")
        XCTAssertTrue(waitUntilGone(sheet, timeout: 60), "the sheet did not close after the page passed itself")
        let answer = request.result(timeout: 60)
        print("protected after the check: status \(answer?["status"] ?? "none"), through the app \(answer?["native"] ?? "none")")
        XCTAssertEqual(answer?["status"] as? Int, 200, "the retried request did not get the content: \(answer?["error"] ?? "")")
        XCTAssertEqual(answer?["native"] as? Bool, true, "the retried request did not go through the app")
        // The hidden browser page that sent it (BrowserFetch) loaded the homepage, whose script ran (the protected
        // endpoint wants that), and never ran a challenge page's script
        let hits = stats()
        print("requests since the reset: / \(hits["root"] ?? -1), homepage script \(hits["page_script_ran"] ?? -1), "
              + "challenge script \(hits["challenge_ran"] ?? -1)")
        XCTAssertGreaterThanOrEqual(hits["root"] ?? 0, 1, "the hidden browser page did not load the homepage")
        XCTAssertGreaterThanOrEqual(hits["page_script_ran"] ?? 0, 1, "the homepage's script did not run")
        XCTAssertEqual(hits["challenge_ran"], 0, "a challenge page's script ran")
        XCTAssertEqual(hits["turnstile"], 0, "the homepage's Turnstile script was not blocked")

        // A request the page answers slowly: the backend's bridge timeout (10 s) cancels it in the app, which ends it
        // at once (the CI step checks the app's log), and the backend then sends it itself
        let started = Date()
        let slow = Probe(backend, page + "/slow?ms=15000").result(timeout: 90)
        print("slow after the check: status \(slow?["status"] ?? "none"), through the app \(slow?["native"] ?? "none"), "
              + "\(Int(Date().timeIntervalSince(started))) s")
        XCTAssertEqual(slow?["status"] as? Int, 200, "the slow request got no answer: \(slow?["error"] ?? "")")
        XCTAssertEqual(slow?["native"] as? Bool, false, "the slow request was not ended in the app")

        // Referer rule (c): a request with another site's stored stream Referer can't come from the hidden page (a
        // script sends only its own origin's), so it goes through URLSession with that Referer (the CI step checks the
        // app's log for the reason)
        let other = Probe(backend, page + "/bytes?status=200", referer: "https://megaplay.buzz/").result(timeout: 60)
        print("cross-origin referer after the check: status \(other?["status"] ?? "none"), through the app "
              + "\(other?["native"] ?? "none"), via \(other?["via"] ?? "none")")
        XCTAssertEqual(other?["status"] as? Int, 200, "the request got no answer: \(other?["error"] ?? "")")
        XCTAssertEqual(other?["native"] as? Bool, true)
        XCTAssertEqual(other?["via"] as? String, "session", "a request with another site's Referer went through the hidden page")
    }

    // The site no longer takes the stored cf_clearance (as Cloudflare drops an old one): a fresh app's hidden page
    // loads the homepage with it, gets the challenge and stops it before it runs; the request answers as a challenge,
    // which opens the user's sheet, and after that check the request goes through the hidden page.
    func testWhenTheClearanceIsStaleTheHiddenPageStopsTheChallenge() throws {
        var app = launchAndResetThePage()
        var request = Probe(backend, page + "/protected")
        XCTAssertTrue(app.navigationBars["Verification"].waitForExistence(timeout: 60), "the first challenge did not open the sheet")
        XCTAssertTrue(waitUntilGone(app.navigationBars["Verification"], timeout: 60), "the sheet did not close after the first check")
        XCTAssertEqual(request.result(timeout: 60)?["status"] as? Int, 200, "the first check did not get the content")
        // The store writes the new cookie to disk
        sleep(3)

        // A fresh app, with no hidden page and no recent check; the page forgets the cookie (launchAndResetThePage)
        app = launchAndResetThePage()
        request = Probe(backend, page + "/protected")
        let sheet = app.navigationBars["Verification"]
        let shown = sheet.waitForExistence(timeout: 60)
        attachScreenshot(of: app, named: "verification-stale-clearance")
        XCTAssertTrue(shown, "the stopped challenge did not open the sheet")
        XCTAssertTrue(waitUntilGone(sheet, timeout: 60), "the sheet did not close after the check")
        let answer = request.result(timeout: 60)
        let hits = stats()
        print("stale clearance: status \(answer?["status"] ?? "none"), through the app \(answer?["native"] ?? "none"), "
              + "/ \(hits["root"] ?? -1), challenge script \(hits["challenge_ran"] ?? -1), "
              + "homepage script \(hits["page_script_ran"] ?? -1)")
        XCTAssertEqual(answer?["status"] as? Int, 200, "the request after the check did not get the content: \(answer?["error"] ?? "")")
        XCTAssertEqual(answer?["native"] as? Bool, true)
        XCTAssertEqual(hits["challenge_ran"], 0, "the challenge page's script ran in the hidden page")
        XCTAssertGreaterThanOrEqual(hits["root"] ?? 0, 2, "the hidden page did not load the homepage with the stale cookie, then the new one")
        XCTAssertGreaterThanOrEqual(hits["page_script_ran"] ?? 0, 1)
    }

    // An endpoint that stays challenged after its check opens the sheet once, then fails with a clear error the GUI
    // shows; the next request within the minute opens no sheet.
    func testWhenTheSiteStaysBlockedTheErrorShowsAndNoSecondSheet() throws {
        let app = launchAndResetThePage()
        let message = "127.0.0.1 is still blocked after verification. Try again in a minute."
        let first = Probe(backend, page + "/always-403")
        let sheet = app.navigationBars["Verification"]
        XCTAssertTrue(sheet.waitForExistence(timeout: 60), "the challenge did not open the sheet")
        XCTAssertTrue(waitUntilGone(sheet, timeout: 60), "the sheet did not close after the page passed itself")
        let toast = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS 'still blocked after verification'")).firstMatch
        let shown = toast.waitForExistence(timeout: 15)
        // The toast card starts at least 16 px (its padding) above its title, and must sit below the status bar.
        // Its title is read first: the toast is gone 5 s after it shows (App.jsx), and the screenshot and the
        // status bar query can take longer than that on the runner.
        let title = app.webViews.staticTexts.matching(NSPredicate(format: "label == 'Verification'")).firstMatch
        let titleFrame: CGRect? = shown && title.exists ? title.frame : nil
        attachScreenshot(of: app, named: "verification-still-blocked")
        XCTAssertTrue(shown, "the GUI did not show the error")
        let statusBar = XCUIApplication(bundleIdentifier: "com.apple.springboard").statusBars.firstMatch
        let safeTop = statusBar.exists ? statusBar.frame.maxY : 20
        print("toast title \(String(describing: titleFrame)), status bar bottom \(safeTop)")
        XCTAssertNotNil(titleFrame, "the toast has no Verification title")
        XCTAssertGreaterThanOrEqual((titleFrame?.minY ?? 0) - 16, safeTop, "the toast sits under the status bar")
        let answer = first.result(timeout: 60)
        print("always-403 after the check: \(answer?["error"] ?? "no error")")
        XCTAssertEqual(answer?["error"] as? String, message)

        let second = Probe(backend, page + "/always-403")
        XCTAssertFalse(sheet.waitForExistence(timeout: 15), "the sheet opened again within the minute")
        let again = second.result(timeout: 30)
        print("always-403 again: \(again?["error"] ?? "no error")")
        XCTAssertEqual(again?["error"] as? String, message)
    }

    // A check that asks for more after its first step (cf-test-page.py /two-step): that step's cookie is one the site
    // does not take yet, and the page it goes back to is still the challenge. The sheet stays until the site's own page
    // loads, so the cookie the backend gets is the one the site takes, and the retried request gets the content.
    func testWhenTheCheckTakesTwoStepsTheSheetWaitsForTheSite() throws {
        let app = launchAndResetThePage()
        XCTAssertEqual(post("/two-step"), 204, "the check page did not switch to two steps")
        let request = Probe(backend, page + "/protected")
        let sheet = app.navigationBars["Verification"]
        let shown = sheet.waitForExistence(timeout: 60)
        attachScreenshot(of: app, named: "verification-two-steps")
        XCTAssertTrue(shown, "the challenge did not open the sheet")
        XCTAssertTrue(waitUntilGone(sheet, timeout: 60), "the sheet did not close after the second step")
        let answer = request.result(timeout: 60)
        print("two-step check: status \(answer?["status"] ?? "none"), through the app \(answer?["native"] ?? "none")")
        XCTAssertEqual(answer?["status"] as? Int, 200, "the request after the check did not get the content: \(answer?["error"] ?? "")")
        XCTAssertEqual(answer?["native"] as? Bool, true)
    }

    // A site that answers the reloaded page with its own 403 once the check passed (cf-test-page.py /embed): that is
    // not a check, so the sheet closes by itself with the cookie, and the request gets the site's own answer.
    // Its name sorts it before the tests whose app.log lines ios.yml checks: the app keeps only its last two launches' logs.
    func testWhenTheCheckPassesButTheSiteRefusesThePageTheSheetStillCloses() throws {
        let app = launchAndResetThePage()
        let request = Probe(backend, page + "/embed")
        let sheet = app.navigationBars["Verification"]
        XCTAssertTrue(sheet.waitForExistence(timeout: 60), "the challenge did not open the sheet")
        XCTAssertTrue(waitUntilGone(sheet, timeout: 60), "the sheet stayed open on the site's own 403")
        let answer = request.result(timeout: 60)
        // The probe reports an error status without "native" (axios throws on a 403)
        print("site 403 after the check: status \(answer?["status"] ?? "none")")
        XCTAssertEqual(answer?["status"] as? Int, 403, "the request did not get the site's own answer: \(answer?["error"] ?? "")")
    }

    /// A fresh app (its backend forgets earlier checks) and a page that forgets the cf_clearance it set before.
    private func launchAndResetThePage() -> XCUIApplication {
        let app = XCUIApplication()
        app.launch()
        let discover = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label == 'Discover'")).firstMatch
        XCTAssertTrue(discover.waitForExistence(timeout: 300), "the StrawVerse UI did not appear")
        // The GUI connects to the backend's events a second after it loads (nativeBridge.js)
        sleep(5)
        XCTAssertEqual(post("/reset"), 204, "the check page did not reset")
        return app
    }

    /// POST `path` to the check page; its status
    private func post(_ path: String) -> Int {
        var request = URLRequest(url: URL(string: page + path)!, timeoutInterval: 10)
        request.httpMethod = "POST"
        let done = DispatchSemaphore(value: 0)
        var status = 0
        URLSession.shared.dataTask(with: request) { _, response, _ in
            status = (response as? HTTPURLResponse)?.statusCode ?? 0
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + 15)
        return status
    }

    /// How often the check page was asked for /, /page-script-ran and /challenge-ran since its reset
    /// (cf-test-page.py /stats)
    private func stats() -> [String: Int] {
        let done = DispatchSemaphore(value: 0)
        var hits: [String: Int] = [:]
        URLSession.shared.dataTask(with: URL(string: page + "/stats")!) { data, _, _ in
            hits = (data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Int]) ?? [:]
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + 15)
        return hits
    }

    /// Asks the backend for a check until the sheet shows (the GUI may still be connecting).
    private func openSheet(_ app: XCUIApplication, for url: String) -> Check {
        let sheet = app.navigationBars["Verification"]
        var check = Check(backend, url)
        for _ in 0..<6 where !sheet.waitForExistence(timeout: 20) {
            check = Check(backend, url)
        }
        if !sheet.exists { attachScreenshot(of: app, named: "verification-no-sheet") }
        XCTAssertTrue(sheet.exists, "the verification sheet did not appear")
        return check
    }

    /// The backend waits 15 s per request; a new request while the sheet is open shows no second sheet
    /// (one per domain) and waits on the same check.
    private func keepWaiting(_ check: Check, for url: String) -> Check {
        check.isDone ? Check(backend, url) : check
    }

    private func waitUntilGone(_ element: XCUIElement, timeout: TimeInterval) -> Bool {
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
        return XCTWaiter().wait(for: [gone], timeout: timeout) == .completed
    }

    private func attachScreenshot(of app: XCUIApplication, named name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

/// One POST /api/cf-bypass, answered when the backend's wait ends: its `result` object.
private final class Check {
    private let done = DispatchSemaphore(value: 0)
    private var answer: [String: Any]?
    private(set) var isDone = false

    init(_ backend: String, _ url: String) {
        var request = URLRequest(url: URL(string: backend + "/api/cf-bypass")!, timeoutInterval: 60)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["args": [url]])
        URLSession.shared.dataTask(with: request) { [self] data, _, _ in
            answer = (data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any])?["result"] as? [String: Any]
            isDone = true
            done.signal()
        }.resume()
    }

    func result(timeout: TimeInterval) -> [String: Any]? {
        guard done.wait(timeout: .now() + timeout) == .success else { return nil }
        done.signal()
        return answer
    }
}

/// One POST /api/cf-bypass/probe: the backend's own GET of `url` (main.js, Debug builds only), answered with its
/// `result`: the status and whether it went through the app, or the error.
private final class Probe {
    private let done = DispatchSemaphore(value: 0)
    private var answer: [String: Any]?

    init(_ backend: String, _ url: String, referer: String? = nil) {
        var request = URLRequest(url: URL(string: backend + "/api/cf-bypass/probe")!, timeoutInterval: 180)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["args": [url] + (referer.map { [$0] } ?? [])])
        URLSession.shared.dataTask(with: request) { [self] data, _, _ in
            answer = (data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any])?["result"] as? [String: Any]
            done.signal()
        }.resume()
    }

    func result(timeout: TimeInterval) -> [String: Any]? {
        guard done.wait(timeout: .now() + timeout) == .success else { return nil }
        done.signal()
        return answer
    }
}
