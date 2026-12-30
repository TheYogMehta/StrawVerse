import XCTest

// Needs the episode the workflow's download step leaves in Documents (a 60 s Big Buck Bunny MP4,
// title "CI Test") and the CI-only extension (capacitor/ios/scripts/ci-test-extension.js), which gives
// episode 2 a stream of the runner's local HLS with an SRT and episode 3 no working server.
// The workflow runs this after that step and reads the saved history back.
final class PlayerUITests: XCTestCase {
    func testPlayDownloadedEpisode() throws {
        let app = XCUIApplication()
        app.launch()
        showDownloadedTitle(app).tap()

        tapPlay(app)
        // The saved second must land past the 5 s a resume goes back and before the last 15 s of the
        // 60 s episode, which start over. No screenshots here (each takes about 5 s); the close's tap
        // pauses about 2 s after the position is read.
        let time = waitForPlayer(app, screenshot: false)
        XCTAssertTrue(waitForPosition(time, above: 7, within: 30), "playback did not pass 7 s within 30 s")
        closePlayer(app)

        // The next Play resumes where it was closed
        tapPlay(app)
        _ = waitForPlayer(app)
        let start = Double(app.staticTexts["player-start"].label)
        print("start position after reopening: \(start.map { String(format: "%.1f", $0) } ?? "none") s")
        XCTAssertGreaterThan(start ?? 0, 0, "the player did not resume from the saved position")
        attachScreenshot(of: app, named: "player-resumed")
        checkSidecarSubtitles(app)
        closePlayer(app)
        // The history save on close is a request to the backend; give it time before the app is stopped
        sleep(3)
    }

    /// The library card's remove and tag buttons each take a tap of at least 44 x 44 pt (Apple's minimum)
    /// and do not overlap; their icons stay small. The download step's CI Badge title has 12 of 24 episodes:
    /// its "12/24 Eps" badge shows in full and stays out of both buttons' tap boxes.
    func testLibraryCardButtons() throws {
        let app = XCUIApplication()
        app.launch()
        _ = showDownloadedTitle(app)
        let badge = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS '12/24'")).firstMatch
        XCTAssertTrue(badge.waitForExistence(timeout: 30), "no 12/24 badge: the CI Badge title is not in the library")
        let (remove, tag) = cardButtons(app, of: badge.frame)
        XCTAssertTrue(remove.exists, "no remove button on the library card")
        XCTAssertTrue(tag.exists, "no tag button on the library card")
        attachScreenshot(of: app, named: "player-layout-card")
        // The badge itself, if WebKit exposes it (its title attribute); else its text
        let box = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS[c] '12 of 24'")).firstMatch
        let badgeFrame = box.exists ? box.frame : badge.frame
        let buttons = [("remove", remove.frame), ("tag", tag.frame)]
        print("layout check library card: badge text \(badge.frame), badge \(box.exists ? "\(box.frame)" : "not exposed"), \(buttons)")
        for (name, frame) in buttons {
            XCTAssertGreaterThanOrEqual(frame.width, 44, "the \(name) button is narrower than 44 pt")
            XCTAssertGreaterThanOrEqual(frame.height, 44, "the \(name) button is shorter than 44 pt")
            for (what, other) in [("badge", badgeFrame), ("badge text", badge.frame)] {
                XCTAssertFalse(frame.insetBy(dx: 0.5, dy: 0.5).intersects(other.insetBy(dx: 0.5, dy: 0.5)),
                               "the \(what) sits under the \(name) button")
            }
        }
        // Not cut off: the badge holds all its text, and the text ends inside the card (whose right edge is the remove box's)
        XCTAssertTrue(badgeFrame.insetBy(dx: -1, dy: -1).contains(badge.frame), "the badge is narrower than its text")
        XCTAssertLessThanOrEqual(badge.frame.maxX, remove.frame.maxX - 1, "the badge text runs past the card")
        XCTAssertFalse(buttons[0].1.insetBy(dx: 0.5, dy: 0.5).intersects(buttons[1].1.insetBy(dx: 0.5, dy: 0.5)),
                       "the remove and tag buttons overlap")
        XCTAssertTrue(remove.isHittable && tag.isHittable, "a card button cannot be tapped")
    }

    /// At the narrowest card setting (12 per row) the two buttons shrink to fit: both hit boxes stay inside
    /// their own card, so a tap never lands on a neighbouring card's button, and they still do not overlap.
    /// A 25 pt card has no room for a readable badge, so it shows none rather than a sliver.
    func testLibraryCardButtonsOnNarrowCards() throws {
        let app = XCUIApplication()
        app.launch()
        _ = showDownloadedTitle(app)
        setSetting("catalogColumns", "12")
        addTeardownBlock { self.setSetting("catalogColumns", "auto") }
        app.terminate()
        app.launch()
        _ = showDownloadedTitle(app)
        // The poster (its alt text is the title) is the card's top part, where the buttons sit
        let poster = app.webViews.images.matching(NSPredicate(format: "label == 'CI Test'")).firstMatch
        XCTAssertTrue(poster.waitForExistence(timeout: 10), "no poster on the library card")
        let (remove, tag) = cardButtons(app, of: poster.frame)
        XCTAssertTrue(remove.exists && tag.exists, "no remove or tag button on the library card")
        attachScreenshot(of: app, named: "player-layout-card-narrow")
        let card = poster.frame.insetBy(dx: -1, dy: -1) // frames are rounded to whole points
        let buttons = [("remove", remove.frame), ("tag", tag.frame)]
        print("layout check narrow library card: poster \(poster.frame), \(buttons)")
        for (name, frame) in buttons {
            XCTAssertTrue(card.contains(frame), "the \(name) button reaches outside its card")
        }
        XCTAssertFalse(buttons[0].1.insetBy(dx: 0.5, dy: 0.5).intersects(buttons[1].1.insetBy(dx: 0.5, dy: 0.5)),
                       "the remove and tag buttons overlap")
        let badge = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS '12/24'")).firstMatch
        XCTAssertFalse(badge.exists, "a badge shows on a 25 pt card: \(badge.exists ? "\(badge.frame)" : "")")
    }

    /// The remove and tag buttons of the card that holds `frame` (its poster or a badge): of the buttons in that
    /// row that start at or right of it, the nearest. The other library card's buttons are a card further on.
    private func cardButtons(_ app: XCUIApplication, of frame: CGRect) -> (remove: XCUIElement, tag: XCUIElement) {
        func nearest(_ format: String) -> XCUIElement {
            let query = app.webViews.buttons.matching(NSPredicate(format: format))
            return query.allElementsBoundByIndex
                .filter { $0.frame.minX >= frame.minX - 1 && abs($0.frame.minY - frame.minY) < 80 }
                .min { $0.frame.minX < $1.frame.minX } ?? query.firstMatch
        }
        return (nearest("label == 'Remove from Library'"), nearest("label BEGINSWITH 'Tagged' OR label == 'Add tag to Library'"))
    }

    /// Saves one setting through the app's backend (the GUI's update-setting route, nativeBridge.js).
    private func setSetting(_ key: String, _ value: String) {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:9545/api/settings/update")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["args": [key, value]])
        let done = DispatchSemaphore(value: 0)
        var status = 0
        URLSession.shared.dataTask(with: request) { _, response, _ in
            status = (response as? HTTPURLResponse)?.statusCode ?? 0
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + 30)
        XCTAssertEqual(status, 200, "the backend did not save \(key)")
    }

    /// Home is the library and opens on its Watching tag; the title is under Downloads, the last tag,
    /// which may sit past the right edge of the tag row. Returns the title's card.
    private func showDownloadedTitle(_ app: XCUIApplication) -> XCUIElement {
        let downloads = app.webViews.buttons.matching(NSPredicate(format: "label == 'Downloads'")).firstMatch
        XCTAssertTrue(downloads.waitForExistence(timeout: 300), "no Downloads tag on Home")
        let scrollRight = app.webViews.buttons.matching(NSPredicate(format: "label == 'Scroll right'")).firstMatch
        for _ in 0..<5 where !downloads.isHittable && scrollRight.exists {
            scrollRight.tap()
            sleep(1)
        }
        downloads.tap()
        let card = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS[c] 'CI Test'")).firstMatch
        let shown = card.waitForExistence(timeout: 60)
        attachScreenshot(of: app, named: "player-home")
        XCTAssertTrue(shown, "the downloaded title is not in the library")
        return card
    }

    /// The download step saved the episode's subtitles as subs/1Ep.en.srt and subs/1Ep.eng.vtt, each one cue
    /// "CI <i>sidecar</i> subtitle" from 0.5 s to 59 s. The player draws it over the video, offers English once
    /// (en and eng are one language) and Off, and Off hides it.
    private func checkSidecarSubtitles(_ app: XCUIApplication) {
        let time = app.staticTexts["player-time"]
        let subtitle = app.staticTexts["player-subtitle"]
        let shown = subtitle.waitForExistence(timeout: 20)
        let at = position(time)
        print("downloaded subtitle shown: \(shown) at \(at.map { String(format: "%.1f", $0) } ?? "none") s")
        attachScreenshot(of: app, named: "player-subtitle")
        XCTAssertTrue(shown, "no subtitle over the downloaded episode")
        guard shown else { return }
        XCTAssertEqual(subtitle.label, "CI sidecar subtitle")
        XCTAssertTrue((0.5..<59).contains(at ?? -1), "the subtitle showed outside its cue")

        let menu = app.buttons["player-subtitles-menu"]
        XCTAssertTrue(menu.waitForExistence(timeout: 5), "no subtitle picker")
        menu.tap()
        let off = app.buttons["Off"]
        XCTAssertTrue(off.waitForExistence(timeout: 5), "no Off in the subtitle picker")
        let english = app.buttons.matching(NSPredicate(format: "label == 'English'")).count
        print("subtitle picker English entries: \(english)")
        XCTAssertEqual(english, 1, "the picker does not list English once")
        attachScreenshot(of: app, named: "player-subtitle-menu")
        off.tap()
        let hidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: subtitle)
        XCTAssertEqual(XCTWaiter().wait(for: [hidden], timeout: 5), .completed, "Off did not hide the subtitle")
    }

    // Opens the streams through the Debug-only STRAWVERSE_UITEST_PLAY hook (CloudflareBypassPlugin.swift) with
    // the options the GUI's Play button sends; testPlayDownloadedEpisode and the options unit test
    // (AppTests) cover the GUI side.
    func testPlayStreamedEpisode() throws {
        // Episode 2: its first server does not resolve, the second is the local HLS, with an SRT and an
        // intro from 0 to 5 s. Skip Intro shows until 4.5 s; at half speed (playerSpeed) that is 9 s, and
        // the button is looked for at once, as each look at the app takes seconds.
        let app = launchPlaying(episodeId: "ci-stream-2", number: 2, subdub: "softsub")
        let skip = app.buttons["Skip Intro"]
        let shown = skip.waitForExistence(timeout: 300)
        if !shown {
            attachScreenshot(of: app, named: "player-no-skip")
            print(app.debugDescription)
        }
        XCTAssertTrue(shown, "no Skip Intro action")
        skip.tap()
        let time = waitForPlayer(app, screenshot: false)
        let after = waitForPosition(time, above: 4.99, within: 3)
        print("position after Skip Intro: \(position(time).map { String(format: "%.1f", $0) } ?? "none") s")
        XCTAssertTrue(after, "Skip Intro did not move playback to 5 s")
        XCTAssertTrue(waitForPosition(time, above: (position(time) ?? 5) + 0.5, within: 10), "playback did not go on")

        // The side-loaded subtitle is in the player's legible group (Debug label, PlayerController.swift)
        let subtitles = app.staticTexts["player-subs"]
        let listed = NSPredicate(format: "label CONTAINS 'English'")
        let hasTrack = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: listed, object: subtitles)], timeout: 15)
        print("legible options: \(subtitles.exists ? subtitles.label : "none")")
        attachScreenshot(of: app, named: "player-stream")
        XCTAssertEqual(hasTrack, .completed, "the side-loaded subtitle is not a legible option")
        closePlayer(app)
        sleep(3)

        // Episode 3: no server works. The message shows and no player stays open.
        let failing = launchPlaying(episodeId: "ci-fail-3", number: 3, subdub: "softdub")
        let message = failing.alerts.staticTexts["No working server found"]
        let failed = message.waitForExistence(timeout: 300)
        attachScreenshot(of: failing, named: "player-no-server")
        XCTAssertTrue(failed, "no message when every server fails")
        XCTAssertFalse(failing.otherElements["native-player"].exists, "a player opened although no server works")
        failing.alerts.buttons["OK"].tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: message)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 10), .completed, "the message did not close")
        XCTAssertFalse(failing.otherElements["native-player"].exists, "a player is open after the message")
    }

    /// Launches the app so it plays this CI extension episode as soon as its backend answers, with the
    /// options InfoView.jsx and nativePlayer.js send for it (autoSkipIntro off, so Skip Intro shows; half speed).
    private func launchPlaying(episodeId: String, number: Int, subdub: String) -> XCUIApplication {
        let episodes: [[String: Any]] = [
            ["id": "ci-local-1", "number": 1, "title": "Episode 1", "langs": ["sub"]],
            ["id": "ci-stream-2", "number": 2, "title": "Episode 2", "langs": ["softsub"]],
            ["id": "ci-fail-3", "number": 3, "title": "Episode 3", "langs": ["softdub"]],
        ]
        let list = String(decoding: try! JSONSerialization.data(withJSONObject: episodes), as: UTF8.self)
        let options: [String: Any] = [
            "type": "Anime", "animeId": "ci-local", "episodeId": episodeId, "episodeNumber": number,
            "downloaded": false, "subdub": subdub, "provider": "@CITest/citest", "animeTitle": "CI Test",
            "malid": "", "image": "", "episodesList": list, "autoSkipIntro": false, "autoPlayNextEpisode": true,
            "playerSpeed": 0.5, "preferredSubtitleLanguages": ["English"],
        ]
        let app = XCUIApplication()
        app.launchEnvironment["STRAWVERSE_UITEST_PLAY"] =
            String(decoding: try! JSONSerialization.data(withJSONObject: options), as: UTF8.self)
        app.launch()
        return app
    }

    private func tapPlay(_ app: XCUIApplication) {
        let play = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label ==[c] 'PLAY' OR label == 'Play Downloaded Episode'")).firstMatch
        let found = play.waitForExistence(timeout: 60)
        if !found { attachScreenshot(of: app, named: "player-no-play-button") }
        XCTAssertTrue(found, "no Play button for the downloaded episode")
        // On a retry the episode has history, and the title's card is Continue Watching, which plays it by itself
        if app.staticTexts["player-time"].waitForExistence(timeout: 3) {
            print("the episode started without Play")
            return
        }
        play.tap()
    }

    private func waitForPlayer(_ app: XCUIApplication, screenshot: Bool = true, timeout: TimeInterval = 40) -> XCUIElement {
        let time = app.staticTexts["player-time"]
        let appeared = time.waitForExistence(timeout: timeout)
        if screenshot || !appeared { attachScreenshot(of: app, named: "player-opened") }
        if !appeared { print(app.debugDescription) }
        XCTAssertTrue(appeared, "the native player did not appear")
        return time
    }

    private func position(_ time: XCUIElement) -> Double? {
        time.exists ? Double(time.label) : nil
    }

    private func waitForPosition(_ time: XCUIElement, above seconds: Double, within timeout: TimeInterval) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end {
            if let now = position(time), now > seconds { return true }
            usleep(250_000)
        }
        print("position after \(Int(timeout)) s: \(position(time).map { String(format: "%.1f", $0) } ?? "none")")
        return false
    }

    /// Taps the player to show its controls, then its close button; a swipe down if there is none.
    private func closePlayer(_ app: XCUIApplication) {
        let player = app.otherElements["native-player"]
        let close = app.buttons.matching(NSPredicate(format: "label IN {'Close', 'Done', 'Dismiss'}")).firstMatch
        var closed = false
        for _ in 0..<3 where !closed {
            if !(close.exists && close.isHittable) { player.tap() }
            if close.waitForExistence(timeout: 3), close.isHittable {
                close.tap()
                closed = true
            }
        }
        if !closed {
            print(app.debugDescription)
            player.swipeDown(velocity: .fast)
        }
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: player)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 10), .completed, "the player did not close")
        attachScreenshot(of: app, named: "player-closed")
    }

    private func attachScreenshot(of app: XCUIApplication, named name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
