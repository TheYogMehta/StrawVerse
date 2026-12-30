import XCTest

// Phone layout of the Settings pages under the floating tab bar. Each test opens its page through the
// Debug-only STRAWVERSE_UITEST_VIEW hook (CloudflareBypassPlugin.swift) instead of tapping through the GUI.
final class LayoutUITests: XCTestCase {
    /// The tab bar floats over the page: the last Settings row must scroll fully above it and take a tap.
    func testSettingsLastRowClearsTabBar() throws {
        let app = launch(view: #"{"view":"settings","params":{}}"#)
        let about = app.webViews.buttons.matching(NSPredicate(format: "label == 'About'")).firstMatch
        XCTAssertTrue(about.waitForExistence(timeout: 300), "Settings did not open")
        let more = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == 'More'")).firstMatch
        XCTAssertTrue(more.waitForExistence(timeout: 30), "no tab bar")
        // The tab items sit 7 pt inside the bar (tab-bar.tsx p-[7px]), plus its 1 pt rim
        let barTop = more.frame.minY - 8
        for _ in 0..<4 { app.webViews.firstMatch.swipeUp() }
        sleep(2)
        attachScreenshot(of: app, named: "layout-settings-bottom")
        print("layout check Settings: About \(about.frame), tab bar top \(barTop)")
        XCTAssertLessThanOrEqual(about.frame.maxY, barTop, "the last Settings row ends under the tab bar")
        // A tap on a covered row lands on the tab bar instead
        guard about.frame.maxY <= barTop else { return }
        about.tap()
        let back = app.webViews.buttons.matching(NSPredicate(format: "label == 'Back to Settings menu'")).firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 10), "tapping About did not open it")
        attachScreenshot(of: app, named: "layout-settings-about")
    }

    /// The Appearance header holds the back button, the title and the save status without crowding them:
    /// none overlaps another, wraps inside itself or sits above the safe area, and the page starts below
    /// them; still so with the page scrolled under the sticky header.
    func testAppearanceHeaderFits() throws {
        let app = launch(view: #"{"view":"settings","params":{"tab":"appearance"}}"#)
        let back = app.webViews.buttons.matching(NSPredicate(format: "label == 'Back to Settings menu'")).firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 300), "Appearance did not open")
        let title = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label == 'App Settings'")).firstMatch
        let status = app.webViews.staticTexts.matching(NSPredicate(format: "label == 'All changes saved'")).firstMatch
        let firstRow = app.webViews.staticTexts.matching(NSPredicate(format: "label == 'Glass Translucency'")).firstMatch
        XCTAssertTrue(status.waitForExistence(timeout: 30), "no save status in the header")
        XCTAssertTrue(firstRow.waitForExistence(timeout: 30), "no Glass Translucency row")
        attachScreenshot(of: app, named: "layout-appearance")
        let items = [("back button", back), ("title", title), ("save status", status)]
        checkHeader(items, "Appearance")
        let headerBottom = items.map { $0.1.frame.maxY }.max() ?? 0
        print("layout check Appearance: first row \(firstRow.frame)")
        XCTAssertGreaterThanOrEqual(firstRow.frame.minY, headerBottom, "the first Appearance row starts inside the header")

        app.webViews.firstMatch.swipeUp()
        sleep(2)
        attachScreenshot(of: app, named: "layout-appearance-scrolled")
        checkHeader(items, "Appearance scrolled")
    }

    /// Settings shows no control that does nothing on iOS: Android's download notification, the FFmpeg rows
    /// (container, remux jobs, Cast encoder, binary path) and the app update check. Downloads are in Files.
    func testSettingsHidesAndroidRows() throws {
        let pages: [(tab: String, shown: String, hidden: [String])] = [
            ("general", "Save Log Files", ["Download Notifications"]),
            ("player", "Merge Soft Subtitles",
             ["Video Engine & FFmpeg", "Engine Diagnostics", "Download Container", "Remux Concurrency",
              "Cast Hardware Encoder", "Custom FFmpeg Binary Path"]),
            ("anime", "Files › StrawVerse", ["Browse"]),
            ("about", "Version", ["Check for Updates"]),
        ]
        for page in pages {
            // On a phone the General tab opens as the Settings menu (SettingsView's mobileSubmenuOpen); its row opens it
            let tab = page.tab == "general" ? "" : #""tab":"\#(page.tab)""#
            let app = launch(view: #"{"view":"settings","params":{\#(tab)}}"#)
            if page.tab == "general" {
                let general = app.webViews.buttons.matching(NSPredicate(format: "label == 'General'")).firstMatch
                XCTAssertTrue(general.waitForExistence(timeout: 300), "Settings did not open")
                general.tap()
            }
            let texts = app.webViews.descendants(matching: .any)
            let shown = texts.matching(NSPredicate(format: "label == %@", page.shown)).firstMatch
            XCTAssertTrue(shown.waitForExistence(timeout: page.tab == "general" ? 30 : 300), "\(page.tab): no \(page.shown)")
            // Settings shows "Loading configurations..." again when the backend's "mal" event comes in, a second or so
            // after the page loads; the rows are checked once it is back, in one snapshot of the page, so a page that
            // is loading can't pass for one without the rows. A hidden row is not in the page at all, scrolled or not.
            sleep(5)
            XCTAssertTrue(shown.waitForExistence(timeout: 60), "\(page.tab): no \(page.shown) after the reload")
            let labels = try allLabels(app.webViews.firstMatch.snapshot())
            attachScreenshot(of: app, named: "layout-settings-ios-\(page.tab)")
            XCTAssertTrue(labels.contains(page.shown), "\(page.tab): the page was not drawn when it was checked")
            for label in page.hidden {
                XCTAssertFalse(labels.contains(label), "\(page.tab): \(label) shows on iOS")
            }
            app.terminate()
        }
    }

    private func allLabels(_ snapshot: XCUIElementSnapshot) -> [String] {
        [snapshot.label] + snapshot.children.flatMap { allLabels($0) }
    }

    private func checkHeader(_ items: [(String, XCUIElement)], _ what: String) {
        let safeTop = safeAreaTop()
        let frames = items.map { ($0.0, $0.1.frame) }
        print("layout check \(what): \(frames), safe area top \(safeTop)")
        for (i, (name, frame)) in frames.enumerated() {
            XCTAssertGreaterThanOrEqual(frame.minY, safeTop, "\(what): the \(name) sits above the safe area")
            for (other, otherFrame) in frames[(i + 1)...] {
                XCTAssertFalse(frame.insetBy(dx: 0.5, dy: 0.5).intersects(otherFrame.insetBy(dx: 0.5, dy: 0.5)),
                               "\(what): the \(name) overlaps the \(other)")
            }
        }
        // The header's top edge is about 8 pt under the status bar (the page's safe-area inset); the back button
        // keeps at least 6 pt below it
        XCTAssertGreaterThanOrEqual(frames[0].1.minY - safeTop, 14, "\(what): the back button touches the header's top edge")
        // One line each (26 px title, 13 px status); a wrapped one is twice as tall. A title box under 32 pt
        // (line-height 1.25) cuts off its descenders, such as the "g" of "Settings".
        XCTAssertGreaterThanOrEqual(frames[1].1.height, 32, "\(what): the title's descenders are cut off")
        XCTAssertLessThan(frames[1].1.height, 40, "\(what): the title wraps")
        XCTAssertLessThan(frames[2].1.height, 26, "\(what): the save status wraps")
    }

    /// The status bar's bottom edge; SpringBoard draws it.
    private func safeAreaTop() -> CGFloat {
        let bar = XCUIApplication(bundleIdentifier: "com.apple.springboard").statusBars.firstMatch
        return bar.exists ? bar.frame.maxY : 20
    }

    private func launch(view: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["STRAWVERSE_UITEST_VIEW"] = view
        app.launch()
        return app
    }

    private func attachScreenshot(of app: XCUIApplication, named name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
