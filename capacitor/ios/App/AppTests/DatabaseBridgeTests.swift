import XCTest

/// `db-*` requests from a real TCP client through a real Bridge to DatabaseBridge on real SQLite files.
/// Expected shapes are the Java DatabaseBridge's (capacitor/android/app/DatabaseBridge.java).
/// One Bridge and client for the whole class (a Bridge takes one client at a time); each test gets
/// a new DatabaseBridge, which replaces the previous one's `db-` handler, in a new folder.
final class DatabaseBridgeTests: XCTestCase {
    private static var link: (bridge: Bridge, client: LineClient)?
    private static var nextId = 0
    private var database: DatabaseBridge!
    private var client: LineClient!
    private var directory: URL!

    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        if Self.link == nil {
            let bridge = Bridge()
            let (port, secret) = try bridge.start()
            let client = LineClient(port: port)
            try client.handshake(secret: secret)
            Self.link = (bridge, client)
        }
        let link = try XCTUnwrap(Self.link)
        client = link.client
        database = DatabaseBridge(directory: directory, bridge: link.bridge)
    }

    override func tearDownWithError() throws {
        if let directory { try? FileManager.default.removeItem(at: directory) }
    }

    /// Sends one request and returns its `db-response` payload.
    @discardableResult
    private func request(_ event: String, _ data: [String: Any] = [:]) throws -> [String: Any] {
        Self.nextId += 1
        let id = Self.nextId
        var payload = data
        payload["requestId"] = id
        client.send(["event": event, "payload": payload])
        let line = try XCTUnwrap(client.readLine(), "no reply to \(event)")
        XCTAssertTrue(line.contains("\"requestId\":\(id)"), "requestId must come back as a JSON number")
        let message = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any])
        XCTAssertEqual(message["event"] as? String, "db-response")
        let response = try XCTUnwrap(message["payload"] as? [String: Any])
        XCTAssertEqual(response["requestId"] as? Int, id)
        return response
    }

    /// The `result` of a request that must succeed.
    @discardableResult
    private func result(_ event: String, _ data: [String: Any] = [:]) throws -> [String: Any] {
        let response = try request(event, data)
        XCTAssertNil(response["error"], "\(event) failed: \(response["error"] ?? "")")
        return try XCTUnwrap(response["result"] as? [String: Any], "\(event) has no result")
    }

    /// The `error` of a request that must fail.
    private func error(_ event: String, _ data: [String: Any] = [:]) throws -> String {
        let response = try request(event, data)
        XCTAssertNil(response["result"])
        return try XCTUnwrap(response["error"] as? String, "\(event) should have failed")
    }

    private func initDatabases() throws {
        XCTAssertEqual(try result("db-init") as NSDictionary, ["ok": true])
    }

    func testInitWithoutDataDirUsesTheDirectory() throws {
        try initDatabases()
        for name in ["database.db", "mapping.db"] {
            XCTAssertTrue(FileManager.default.fileExists(atPath: directory.appendingPathComponent(name).path), name)
        }
        // Java opens both with enableWriteAheadLogging().
        XCTAssertEqual(try result("db-pragma", ["db": "main", "sql": "journal_mode"]) as NSDictionary, ["value": "wal"])
        XCTAssertEqual(try result("db-pragma", ["db": "mapping", "sql": "journal_mode"]) as NSDictionary, ["value": "wal"])
    }

    func testInitWithDataDirAppendsData() throws {
        let root = directory.appendingPathComponent("root", isDirectory: true)
        XCTAssertEqual(try result("db-init", ["dataDir": root.path]) as NSDictionary, ["ok": true])
        XCTAssertTrue(FileManager.default.fileExists(atPath: root.appendingPathComponent("data/database.db").path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: root.appendingPathComponent("data/mapping.db").path))
    }

    func testColumnTypesAndNull() throws {
        try initDatabases()
        XCTAssertEqual(try result("db-exec", ["db": "main", "sql": "CREATE TABLE t (i INTEGER, r REAL, s TEXT, n TEXT, b BLOB); CREATE TABLE u (x)"]) as NSDictionary, ["ok": true])
        let big: Int64 = 9_007_199_254_740_993 // not exact as a Double
        try result("db-run", ["db": "main", "sql": "INSERT INTO t VALUES (?, ?, ?, ?, X'0102')", "params": [big, 1.5, "é😀", NSNull()]])

        let rows = try XCTUnwrap(try result("db-query-all", ["db": "main", "sql": "SELECT * FROM t", "params": []])["rows"] as? [[String: Any]])
        XCTAssertEqual(rows.count, 1)
        let row = rows[0]
        XCTAssertEqual((row["i"] as? NSNumber)?.int64Value, big)
        XCTAssertEqual(String(cString: (row["i"] as! NSNumber).objCType), "q", "INTEGER must come back as an integer")
        XCTAssertEqual(row["r"] as? Double, 1.5)
        XCTAssertEqual(row["s"] as? String, "é😀")
        XCTAssertTrue(row["n"] is NSNull, "NULL must come back as null")
        XCTAssertEqual(row["b"] as? String, "AQI=", "BLOB comes back as base64 like Java")

        let one = try result("db-query-one", ["db": "main", "sql": "SELECT i, r FROM t WHERE s = ?", "params": ["é😀"]])
        XCTAssertEqual((one["row"] as? [String: Any])?["r"] as? Double, 1.5)
        let none = try result("db-query-one", ["db": "main", "sql": "SELECT i FROM t WHERE s = ?", "params": ["missing"]])
        XCTAssertTrue(none["row"] is NSNull, "no row is row: null")
        XCTAssertEqual((try result("db-query-all", ["db": "main", "sql": "SELECT * FROM u", "params": []])["rows"] as? [Any])?.count, 0)
    }

    func testRunReturnsChangesAndLastInsertRowid() throws {
        try initDatabases()
        try result("db-exec", ["db": "main", "sql": "CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)"])
        let first = try result("db-run", ["db": "main", "sql": "INSERT INTO t (v) VALUES (?)", "params": ["a"]])
        XCTAssertEqual(first as NSDictionary, ["changes": 1, "lastInsertRowid": 1])
        // A boolean is not a Number in Java, so it is bound as its text.
        let second = try result("db-run", ["db": "main", "sql": "INSERT INTO t (v) VALUES (?)", "params": [true]])
        XCTAssertEqual(second as NSDictionary, ["changes": 1, "lastInsertRowid": 2])
        let update = try result("db-run", ["db": "main", "sql": "UPDATE t SET v = 'x' WHERE id <= 2"])
        XCTAssertEqual(update["changes"] as? Int, 2)
        let kinds = try result("db-query-all", ["db": "main", "sql": "SELECT typeof(id) AS k FROM t WHERE id = 2", "params": []])
        XCTAssertEqual((kinds["rows"] as? [[String: Any]])?.first?["k"] as? String, "integer")
    }

    func testQueryParamsBindAsTextLikeJava() throws {
        try initDatabases()
        // Java's rawQuery takes String[]: numbers become their text and null becomes "".
        let row = try result("db-query-one", ["db": "main", "sql": "SELECT typeof(?) AS a, ? AS b, ? AS c", "params": [5, 5, NSNull()]])["row"] as? [String: Any]
        XCTAssertEqual(row?["a"] as? String, "text")
        XCTAssertEqual(row?["b"] as? String, "5")
        XCTAssertEqual(row?["c"] as? String, "")
        XCTAssertTrue(try error("db-query-one", ["db": "main", "sql": "SELECT ?", "params": [1, 2]]).contains("Too many bind arguments"))
    }

    func testPragmaSetAndGet() throws {
        try initDatabases()
        XCTAssertEqual(try result("db-pragma", ["db": "main", "sql": "user_version = 7"]) as NSDictionary, ["ok": true])
        XCTAssertEqual(try result("db-pragma", ["db": "main", "sql": "user_version"]) as NSDictionary, ["value": "7"])
    }

    func testBatchRunCommitsOrRollsBack() throws {
        try initDatabases()
        try result("db-exec", ["db": "main", "sql": "CREATE TABLE t (v TEXT)"])
        let ok = try result("db-batch-run", ["db": "main", "operations": [
            ["sql": "INSERT INTO t VALUES (?)", "params": ["a"]],
            ["sql": "INSERT INTO t VALUES ('b')"],
        ]])
        XCTAssertEqual(ok["ok"] as? Bool, true)
        XCTAssertEqual(ok["totalChanges"] as? Int, 2, "Java returns total_changes() of the connection")

        let message = try error("db-batch-run", ["db": "main", "operations": [
            ["sql": "INSERT INTO t VALUES (?)", "params": ["c"]],
            ["sql": "INSERT INTO missing VALUES (?)", "params": ["d"]],
        ]])
        XCTAssertTrue(message.contains("no such table"), message)
        let count = try result("db-query-one", ["db": "main", "sql": "SELECT count(*) AS n FROM t", "params": []])
        XCTAssertEqual((count["row"] as? [String: Any])?["n"] as? Int, 2, "the failed batch must be rolled back")
    }

    func testMappingIsASeparateDatabase() throws {
        try initDatabases()
        try result("db-exec", ["db": "mapping", "sql": "CREATE TABLE only_mapping (x)"])
        let tables = "SELECT name FROM sqlite_master WHERE type='table'"
        let mapping = try result("db-query-all", ["db": "mapping", "sql": tables, "params": []])["rows"] as? [[String: Any]]
        // android_metadata: Android's SQLiteDatabase makes it in every database, and db.js relies on it.
        XCTAssertEqual(mapping?.compactMap { $0["name"] as? String }, ["android_metadata", "only_mapping"])
        let main = try result("db-query-all", ["db": "main", "sql": tables, "params": []])["rows"] as? [[String: Any]]
        XCTAssertEqual(main?.compactMap { $0["name"] as? String }, ["android_metadata"])
    }

    func testCloseAndOpenKeepData() throws {
        try initDatabases()
        try result("db-exec", ["db": "main", "sql": "CREATE TABLE t (v TEXT)"])
        try result("db-run", ["db": "main", "sql": "INSERT INTO t VALUES ('kept')"])
        XCTAssertEqual(try result("db-close", ["db": "main"]) as NSDictionary, ["ok": true])
        XCTAssertEqual(try error("db-query-all", ["db": "main", "sql": "SELECT * FROM t", "params": []]),
                       "Database 'main' is not open. Call db-init first.")
        XCTAssertEqual(try result("db-open", ["db": "main"]) as NSDictionary, ["ok": true])
        let rows = try result("db-query-all", ["db": "main", "sql": "SELECT v FROM t", "params": []])["rows"] as? [[String: Any]]
        XCTAssertEqual(rows?.first?["v"] as? String, "kept")
    }

    func testErrorsAreAnswered() throws {
        XCTAssertEqual(try error("db-query-all", ["db": "main", "sql": "SELECT 1", "params": []]),
                       "Database 'main' is not open. Call db-init first.")
        try initDatabases()
        XCTAssertTrue(try error("db-query-all", ["db": "main", "sql": "SELECT * FROM missing", "params": []]).contains("no such table"))
        XCTAssertEqual(try error("db-bogus"), "Unknown db event: db-bogus")
    }

    func testTextKeepsEmbeddedNul() throws {
        try initDatabases()
        try result("db-exec", ["db": "main", "sql": "CREATE TABLE t (s TEXT)"])
        let value = "a\u{0000}b"
        try result("db-run", ["db": "main", "sql": "INSERT INTO t VALUES (?)", "params": [value]])
        let row = try result("db-query-one", ["db": "main", "sql": "SELECT s, length(CAST(s AS BLOB)) AS n FROM t WHERE s = ?", "params": [value]])["row"] as? [String: Any]
        XCTAssertEqual(row?["n"] as? Int, 3, "all three bytes must be stored")
        XCTAssertEqual(row?["s"] as? String, value, "the text must come back whole")
    }

    func testRunBindsNumbersAsNumbers() throws {
        try initDatabases()
        try result("db-exec", ["db": "main", "sql": "CREATE TABLE u (x)"]) // no type: values keep their own
        try result("db-run", ["db": "main", "sql": "INSERT INTO u VALUES (?), (?)", "params": [5, 1.5]])
        let rows = try result("db-query-all", ["db": "main", "sql": "SELECT typeof(x) AS k FROM u ORDER BY rowid", "params": []])["rows"] as? [[String: Any]]
        XCTAssertEqual(rows?.compactMap { $0["k"] as? String }, ["integer", "real"])
    }
}
