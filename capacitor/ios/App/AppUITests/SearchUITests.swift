import XCTest

// Needs the extension the workflow installs through the backend API before this runs.
final class SearchUITests: XCTestCase {
    // A public anime title; the latest-episodes list Discover opens with is unlikely to hold it.
    private let term = "Cowboy Bebop"

    func testSearchShowsResults() throws {
        let app = XCUIApplication()
        app.launch()

        // The tab bar appears once the backend is up and the start page has handed over to the UI.
        let discover = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label == 'Discover'")).firstMatch
        XCTAssertTrue(discover.waitForExistence(timeout: 300), "the StrawVerse UI did not appear")
        attachScreenshot(of: app, named: "home")
        let homeField = app.webViews.textFields
            .matching(NSPredicate(format: "placeholderValue BEGINSWITH 'Search'")).firstMatch
        let statLabel = app.webViews.staticTexts
            .matching(NSPredicate(format: "label ==[c] 'Time Watched'")).firstMatch
        XCTAssertTrue(homeField.waitForExistence(timeout: 30), "no search field on Home")
        XCTAssertTrue(statLabel.waitForExistence(timeout: 30), "no library stats on Home")
        assertClear(of: homeField, statLabel, "Home: the first stat card")
        discover.tap()

        let field = app.webViews.textFields
            .matching(NSPredicate(format: "placeholderValue BEGINSWITH 'Search'")).firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 60), "no search field on Discover")
        attachScreenshot(of: app, named: "discover")
        field.tap()
        field.typeText(term + "\n")

        // A result card (its poster's alt text or its title), not the search field holding the term
        let result = app.webViews.descendants(matching: .any).matching(NSPredicate(
            format: "label CONTAINS[c] 'bebop' AND elementType != %d",
            XCUIElement.ElementType.textField.rawValue
        )).firstMatch
        let found = result.waitForExistence(timeout: 120)
        attachScreenshot(of: app, named: "search")
        XCTAssertTrue(found, "no search result card appeared")

        // The results without the keyboard, then Settings (behind More), for the layout checks
        let done = app.buttons["Done"]
        if done.waitForExistence(timeout: 5) { done.tap() }
        sleep(1)
        attachScreenshot(of: app, named: "discover-results")
        // The card's tag button sits on top of its poster; the title text is too far down to tell
        let cardTop = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label == 'Add tag to Library'")).firstMatch
        XCTAssertTrue(cardTop.waitForExistence(timeout: 10), "no tag button on the result cards")
        assertClear(of: field, cardTop, "Discover: the first result card")
        tapWebElement(app, labeled: "More")
        tapWebElement(app, labeled: "Settings")
        // Settings shows "Loading configurations..." first; its section list comes after
        let section = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label == 'Appearance'")).firstMatch
        XCTAssertTrue(section.waitForExistence(timeout: 60), "Settings did not finish loading")
        attachScreenshot(of: app, named: "settings")
    }

    // The header must hold the search row: content below it may not start inside the field.
    private func assertClear(of field: XCUIElement, _ below: XCUIElement, _ what: String) {
        let f = field.frame, b = below.frame
        print("layout check \(what): field \(f), element \(b)")
        XCTAssertGreaterThanOrEqual(b.minY, f.maxY, "\(what) overlaps the search field")
    }

    private func tapWebElement(_ app: XCUIApplication, labeled label: String) {
        let element = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", label)).firstMatch
        XCTAssertTrue(element.waitForExistence(timeout: 30), "no \(label) in the UI")
        element.tap()
    }

    private func attachScreenshot(of app: XCUIApplication, named name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
