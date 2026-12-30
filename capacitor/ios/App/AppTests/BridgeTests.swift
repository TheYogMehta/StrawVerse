import CryptoKit
import Network
import XCTest

/// Real TCP connections against a real Bridge listener on 127.0.0.1.
/// The expected macs are built here with CryptoKit, as bridge.js builds them with Node's crypto.
final class BridgeTests: XCTestCase {
    private var bridge: Bridge!
    private var port: UInt16 = 0
    private var secret = ""

    override func setUpWithError() throws {
        bridge = Bridge()
        (port, secret) = try bridge.start()
        bridge.on("ping") { [weak self] payload in self?.bridge.send("pong", payload) }
    }

    func testRejectsWrongMac() throws {
        let pinged = expectation(description: "ping handler")
        pinged.isInverted = true
        bridge.on("ping") { _ in pinged.fulfill() }

        let client = LineClient(port: port)
        try client.answerChallenge(key: String(repeating: "0", count: secret.count))
        client.send(["event": "ping", "payload": [String: Int]()])
        XCTAssertNil(client.readLine(), "the connection should be closed")
        wait(for: [pinged], timeout: 0.5)
    }

    func testWelcomesCorrectMacWithSwiftMac() throws {
        let client = LineClient(port: port)
        let nodeNonce = try client.answerChallenge(key: secret)
        let welcome = try client.readJSON()
        XCTAssertEqual(welcome["event"] as? String, "welcome")
        let mac = (welcome["payload"] as? [String: Any])?["mac"] as? String
        XCTAssertEqual(mac, hmacHex(key: secret, "strawverse-swift:" + nodeNonce))
        XCTAssertFalse(String(decoding: client.received, as: UTF8.self).contains(secret), "the secret must never be sent")

        client.send(["event": "ping", "payload": ["n": 1]])
        XCTAssertEqual(try client.readJSON()["event"] as? String, "pong")
    }

    // The protocol before the challenge: the secret itself in the hello.
    func testRejectsRawSecretHello() throws {
        let client = LineClient(port: port)
        client.send(["event": "hello", "payload": ["secret": secret]], ["event": "ping", "payload": ["n": 1]])
        XCTAssertEqual(try client.readJSON()["event"] as? String, "challenge")
        XCTAssertNil(client.readLine(), "a hello with the raw secret should be closed")
    }

    func testRejectsSecondClient() throws {
        let first = LineClient(port: port)
        try first.handshake(secret: secret)
        first.send(["event": "ping", "payload": ["n": 1]])
        XCTAssertEqual(try first.readJSON()["event"] as? String, "pong")

        let second = LineClient(port: port)
        second.send(["event": "ping", "payload": ["n": 2]])
        XCTAssertNil(second.readLine(), "a second client should be closed")

        first.send(["event": "ping", "payload": ["n": 3]])
        XCTAssertEqual(try first.readJSON()["payload"] as? [String: Int], ["n": 3])
    }

    func testRoundTripsEvent() throws {
        let client = LineClient(port: port)
        try client.handshake(secret: secret)
        let payload: [String: Any] = ["requestId": 7, "text": "é😀\nline two", "rows": [[1, "a"], [2, NSNull()]]]
        client.send(["event": "ping", "payload": payload])
        let reply = try client.readJSON()
        XCTAssertEqual(reply["event"] as? String, "pong")
        XCTAssertEqual(reply["payload"] as? NSDictionary, payload as NSDictionary)
    }

    func testRejectsLongLineBeforeHello() throws {
        let client = LineClient(port: port)
        client.sendRaw(Data(repeating: 0x41, count: Bridge.maxHelloBytes * 4))
        XCTAssertEqual(try client.readJSON()["event"] as? String, "challenge")
        XCTAssertNil(client.readLine(), "an endless first line should be closed")
    }

    /// The first ready listener that is not `old`, or nil after `timeout` seconds.
    private func newListener(replacing old: NWListener?, timeout: TimeInterval = 10) -> NWListener? {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if let listener = bridge.currentListener, listener !== old, case .ready = listener.state { return listener }
            Thread.sleep(forTimeInterval: 0.05)
        }
        return nil
    }

    // After a reclaim iOS leaves the listener looking ready while it refuses connections, so the
    // bridge listens again whenever its client leaves; then a new client may say hello.
    func testListensAgainAndAcceptsNewClientAfterDisconnect() throws {
        let old = try XCTUnwrap(bridge.currentListener)
        let first = LineClient(port: port)
        try first.handshake(secret: secret)
        first.send(["event": "ping", "payload": ["n": 1]])
        XCTAssertEqual(try first.readJSON()["event"] as? String, "pong")
        first.close()

        let listener = try XCTUnwrap(newListener(replacing: old), "the bridge should listen again once its client left")
        XCTAssertEqual(listener.port?.rawValue, port)
        let next = LineClient(port: port)
        try next.handshake(secret: secret)
        next.send(["event": "ping", "payload": ["n": 2]])
        XCTAssertEqual(try next.readJSON()["payload"] as? [String: Int], ["n": 2])
    }

    func testClosesConnectionWithoutHello() throws {
        bridge.helloTimeout = 0.5
        let silent = LineClient(port: port)
        XCTAssertEqual(try silent.readJSON()["event"] as? String, "challenge")
        XCTAssertNil(silent.readLine(timeout: 3), "a connection that never says hello should be closed")
    }

    func testListensAgainOnSamePortAfterListenerStops() throws {
        let old = try XCTUnwrap(bridge.currentListener)
        old.cancel()
        let listener = try XCTUnwrap(newListener(replacing: old), "the bridge should listen again")
        XCTAssertEqual(listener.port?.rawValue, port)

        let client = LineClient(port: port)
        try client.handshake(secret: secret)
        client.send(["event": "ping", "payload": ["n": 1]])
        XCTAssertEqual(try client.readJSON()["event"] as? String, "pong")
    }

    func testRestartIfNeededKeepsWorkingListener() throws {
        let before = try XCTUnwrap(bridge.currentListener)
        bridge.restartIfNeeded()
        XCTAssertTrue(bridge.currentListener === before)
    }

    // A listener that stops each time it is ready must not be replaced in a tight loop: it waits
    // 0.1 s, doubling up to 2 s, and 0.1 s again once a client has said a valid hello.
    func testListenerThatKeepsStoppingBacksOff() throws {
        var current = try XCTUnwrap(bridge.currentListener)
        var waits: [TimeInterval] = []
        for _ in 0..<6 {
            let stoppedAt = Date()
            current.cancel()
            current = try XCTUnwrap(newListener(replacing: current), "the bridge should listen again")
            waits.append(Date().timeIntervalSince(stoppedAt))
        }
        XCTAssertLessThan(waits[0], 1, "waits: \(waits)")
        XCTAssertGreaterThan(waits[4], 1.5, "waits: \(waits)")
        XCTAssertGreaterThan(waits[5], 1.9, "waits: \(waits)")
        XCTAssertLessThan(waits[5], 3, "waits: \(waits)")

        let client = LineClient(port: port)
        try client.handshake(secret: secret)
        let stoppedAt = Date()
        current.cancel()
        XCTAssertNotNil(newListener(replacing: current), "the bridge should listen again")
        XCTAssertLessThan(Date().timeIntervalSince(stoppedAt), 1, "a valid hello should reset the wait")
    }

    // 12 failures take about 17 s with the 0.1 s to 2 s backoff.
    func testListenAgainKeepsRetryingPastTenFailures() throws {
        let old = try XCTUnwrap(bridge.currentListener)
        bridge.failingListens = 12
        old.cancel()
        let listener = try XCTUnwrap(newListener(replacing: old, timeout: 40), "the bridge should keep trying to listen again")
        XCTAssertEqual(bridge.failingListens, 0)
        XCTAssertEqual(listener.port?.rawValue, port)

        let client = LineClient(port: port)
        try client.handshake(secret: secret)
        client.send(["event": "ping", "payload": ["n": 1]])
        XCTAssertEqual(try client.readJSON()["event"] as? String, "pong")
    }

    // Two reasons to listen again at once (the listener failed, then the client left) must not
    // leave two retry chains, where the older one cancels the listener the newer one made.
    func testOverlappingRetriesKeepWorkingListener() throws {
        let client = LineClient(port: port)
        try client.handshake(secret: secret)
        let old = try XCTUnwrap(bridge.currentListener)
        bridge.failingListens = 1000
        old.cancel()
        let deadline = Date().addingTimeInterval(5)
        while bridge.currentListener != nil, Date() < deadline { Thread.sleep(forTimeInterval: 0.01) }
        XCTAssertNil(bridge.currentListener, "listening again should be failing")
        client.close()
        Thread.sleep(forTimeInterval: 1) // the bridge sees the client leave and listens again too
        bridge.failingListens = 0

        let working = try XCTUnwrap(newListener(replacing: old), "the bridge should listen again")
        Thread.sleep(forTimeInterval: 3)
        XCTAssertTrue(bridge.currentListener === working, "an older retry replaced a working listener")
        if case .ready = working.state {} else { XCTFail("the listener should still be ready, is \(working.state)") }
    }
}

/// hex(HMAC-SHA256(key: the key's UTF-8, message)), as bridge.js and Bridge.swift compute it.
func hmacHex(key: String, _ message: String) -> String {
    HMAC<SHA256>.authenticationCode(for: Data(message.utf8), using: SymmetricKey(data: Data(key.utf8)))
        .map { String(format: "%02x", $0) }.joined()
}

extension LineClient {
    /// Reads the bridge's challenge and answers it as bridge.js does, with a mac keyed by `key`.
    /// Returns the nonce sent as Node's.
    @discardableResult
    func answerChallenge(key: String) throws -> String {
        let challenge = try readJSON()
        XCTAssertEqual(challenge["event"] as? String, "challenge")
        let nonce = try XCTUnwrap((challenge["payload"] as? [String: Any])?["nonce"] as? String, "a challenge has a nonce")
        XCTAssertEqual(nonce.count, 64)
        let nodeNonce = (UUID().uuidString + UUID().uuidString).replacingOccurrences(of: "-", with: "").lowercased()
        send(["event": "hello", "payload": ["nonce": nodeNonce, "mac": hmacHex(key: key, "strawverse-node:" + nonce)]])
        return nodeNonce
    }

    /// The whole handshake with the right secret, checking the welcome's mac.
    func handshake(secret: String) throws {
        let nodeNonce = try answerChallenge(key: secret)
        let welcome = try readJSON()
        XCTAssertEqual(welcome["event"] as? String, "welcome")
        XCTAssertEqual((welcome["payload"] as? [String: Any])?["mac"] as? String,
                       hmacHex(key: secret, "strawverse-swift:" + nodeNonce))
    }
}

/// Minimal newline-delimited JSON client over NWConnection (also used by DatabaseBridgeTests).
final class LineClient {
    private let connection: NWConnection
    private var buffer = Data()
    private var closed = false
    /// Every byte read so far.
    private(set) var received = Data()

    init(port: UInt16) {
        connection = NWConnection(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!, using: .tcp)
        connection.start(queue: DispatchQueue(label: "test-client"))
    }

    func send(_ messages: [String: Any]...) {
        var data = Data()
        for message in messages {
            data.append(try! JSONSerialization.data(withJSONObject: message))
            data.append(0x0A)
        }
        sendRaw(data)
    }

    func sendRaw(_ data: Data) {
        connection.send(content: data, completion: .idempotent)
    }

    /// The next line, or nil once the server has closed the connection.
    func readLine(timeout: TimeInterval = 5) -> String? {
        let deadline = Date().addingTimeInterval(timeout)
        while true {
            if let newline = buffer.firstIndex(of: 0x0A) {
                let line = String(decoding: buffer[buffer.startIndex..<newline], as: UTF8.self)
                buffer.removeSubrange(buffer.startIndex...newline)
                return line
            }
            if closed { return nil }
            let got = DispatchSemaphore(value: 0)
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, isComplete, error in
                if let data {
                    self.buffer.append(data)
                    self.received.append(data)
                }
                if isComplete || error != nil { self.closed = true }
                got.signal()
            }
            if got.wait(timeout: .now() + deadline.timeIntervalSinceNow) == .timedOut {
                XCTFail("timed out waiting for the bridge")
                return nil
            }
        }
    }

    func readJSON() throws -> [String: Any] {
        let line = try XCTUnwrap(readLine(), "connection closed")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any])
    }

    func close() {
        connection.cancel()
    }
}
