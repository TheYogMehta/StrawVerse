import Foundation
import SQLite3

/// Swift port of capacitor/android/app/DatabaseBridge.java. Answers every `db-*` event from Node
/// (backend/utils/db.js) with `db-response` `{requestId, result}` or `{requestId, error}`, with the
/// same result shapes as Java. Database "mapping" is mapping.db; any other name is database.db.
/// All SQLite work runs on this class's serial queue. Logs event names and SQLite result codes only:
/// never SQL, parameters, rows or SQLite's messages (those go back to Node, as in Java).
final class DatabaseBridge {
    private let queue = DispatchQueue(label: "app.strawverse.database")
    private let bridge: Bridge
    private let directory: URL
    private var folder: URL
    private var mainDb: OpaquePointer?
    private var mappingDb: OpaquePointer?

    private struct Failure: Error {
        let message: String
        var code: Int32?
    }

    private static let ok: [String: Any] = ["ok": true]
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    /// `directory` holds the files when `db-init` brings no `dataDir` (the app passes
    /// <Application Support>/StrawVerse). With a `dataDir`, Java's `<dataDir>/data` is used.
    init(directory: URL, bridge: Bridge = .shared) {
        self.directory = directory
        self.bridge = bridge
        folder = directory
        bridge.on(prefix: "db-") { event, payload in self.queue.async { self.handle(event, payload) } }
    }

    deinit {
        close("main")
        close("mapping")
    }

    private func handle(_ event: String, _ payload: Any?) {
        // Java can't answer without a requestId either; db.js always sends one.
        guard let request = payload as? [String: Any], let requestId = (request["requestId"] as? NSNumber)?.intValue else {
            return print("[db] dropped \(event): no requestId")
        }
        do {
            let result: [String: Any]
            switch event {
            case "db-init": result = try initDatabases(request)
            case "db-open": try open(string(request, "db")); result = Self.ok
            case "db-close": try close(string(request, "db")); result = Self.ok
            case "db-exec": try exec(connection(request), string(request, "sql")); result = Self.ok
            case "db-run": result = try run(request)
            case "db-query-all": result = try ["rows": rows(connection(request), string(request, "sql"), textArgs(request["params"]))]
            case "db-query-one":
                let row = try rows(connection(request), string(request, "sql"), textArgs(request["params"]), limit: 1).first
                result = ["row": row.map { $0 as Any } ?? NSNull()]
            case "db-pragma": result = try pragma(connection(request), string(request, "sql"))
            case "db-batch-run": result = try batchRun(request)
            default: throw Failure(message: "Unknown db event: \(event)")
            }
            bridge.send("db-response", ["requestId": requestId, "result": result])
        } catch {
            let failure = error as? Failure ?? Failure(message: error.localizedDescription)
            print("[db] \(event) failed" + (failure.code.map { " (SQLite code \($0))" } ?? ""))
            bridge.send("db-response", ["requestId": requestId, "error": failure.message])
        }
    }

    private func initDatabases(_ request: [String: Any]) throws -> [String: Any] {
        if let dataDir = request["dataDir"] as? String, !dataDir.isEmpty {
            folder = URL(fileURLWithPath: dataDir, isDirectory: true).appendingPathComponent("data", isDirectory: true)
        } else {
            folder = directory
        }
        try open("main")
        try open("mapping")
        return Self.ok
    }

    private func run(_ request: [String: Any]) throws -> [String: Any] {
        let db = try connection(request)
        try execute(db, string(request, "sql"), objectArgs(request["params"]))
        return ["changes": Int64(sqlite3_changes(db)), "lastInsertRowid": sqlite3_last_insert_rowid(db)]
    }

    private func pragma(_ db: OpaquePointer, _ pragma: String) throws -> [String: Any] {
        if pragma.contains("=") {
            try execute(db, "PRAGMA " + pragma, [])
            return Self.ok
        }
        let statement = try prepare(db, "PRAGMA " + pragma, [])
        defer { sqlite3_finalize(statement) }
        var result: [String: Any] = [:]
        switch sqlite3_step(statement) {
        case SQLITE_ROW:
            // Java's cursor.getString(0): every type as text, no key for NULL.
            if let text = Self.columnText(statement, 0) { result["value"] = text }
        case SQLITE_DONE: break
        default: throw failure(db)
        }
        return result
    }

    private func batchRun(_ request: [String: Any]) throws -> [String: Any] {
        let db = try connection(request)
        guard let operations = request["operations"] as? [Any] else { throw Failure(message: "No value for operations") }
        try exec(db, "BEGIN EXCLUSIVE") // what Android's beginTransaction() runs
        do {
            for operation in operations {
                guard let operation = operation as? [String: Any] else { throw Failure(message: "An operation is not an object") }
                try execute(db, string(operation, "sql"), objectArgs(operation["params"]))
            }
            try exec(db, "COMMIT")
        } catch {
            sqlite3_exec(db, "ROLLBACK", nil, nil, nil)
            throw error
        }
        return ["totalChanges": Int64(sqlite3_total_changes(db)), "ok": true]
    }

    // MARK: - Databases

    private func connection(_ request: [String: Any]) throws -> OpaquePointer {
        let name = try string(request, "db")
        guard let db = name == "mapping" ? mappingDb : mainDb else {
            throw Failure(message: "Database '\(name)' is not open. Call db-init first.")
        }
        return db
    }

    private func open(_ name: String) throws {
        close(name)
        let filename = name == "mapping" ? "mapping.db" : "database.db"
        var db: OpaquePointer?
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let status = sqlite3_open_v2(folder.appendingPathComponent(filename).path, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, nil)
            guard status == SQLITE_OK, let opened = db else {
                throw Failure(message: db.map { String(cString: sqlite3_errmsg($0)) } ?? "out of memory", code: status)
            }
            try exec(opened, "PRAGMA journal_mode=WAL") // Java: enableWriteAheadLogging()
            // Android's SQLiteDatabase always adds this table. db.js skips every mapping statement
            // while mapping.db has no table at all, so without it the mapping tables never get made.
            // Only the table: a row would count in total_changes, which db-batch-run reports.
            try exec(opened, "CREATE TABLE IF NOT EXISTS android_metadata (locale TEXT)")
        } catch {
            sqlite3_close(db)
            let failure = error as? Failure ?? Failure(message: error.localizedDescription)
            throw Failure(message: "Failed to open database '\(name)': \(failure.message)", code: failure.code)
        }
        if name == "mapping" { mappingDb = db } else { mainDb = db }
        print("[db] opened \(filename)")
    }

    private func close(_ name: String) {
        if name == "mapping" {
            sqlite3_close_v2(mappingDb)
            mappingDb = nil
        } else {
            sqlite3_close_v2(mainDb)
            mainDb = nil
        }
    }

    // MARK: - Statements

    /// Runs all statements in `sql`. Java splits on ";" and runs each; SQLite's own parser also
    /// handles a ";" inside a string literal.
    private func exec(_ db: OpaquePointer, _ sql: String) throws {
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw failure(db) }
    }

    /// Runs one statement to completion, ignoring any rows (Java's execSQL).
    private func execute(_ db: OpaquePointer, _ sql: String, _ args: [Any]) throws {
        let statement = try prepare(db, sql, args)
        defer { sqlite3_finalize(statement) }
        var status: Int32
        repeat { status = sqlite3_step(statement) } while status == SQLITE_ROW
        guard status == SQLITE_DONE else { throw failure(db) }
    }

    /// Rows as objects keyed by column name, typed like Java's cursorRowToJson.
    private func rows(_ db: OpaquePointer, _ sql: String, _ args: [Any], limit: Int = .max) throws -> [[String: Any]] {
        let statement = try prepare(db, sql, args)
        defer { sqlite3_finalize(statement) }
        var rows: [[String: Any]] = []
        while rows.count < limit {
            let status = sqlite3_step(statement)
            if status == SQLITE_DONE { break }
            guard status == SQLITE_ROW else { throw failure(db) }
            var row: [String: Any] = [:]
            for i in 0..<sqlite3_column_count(statement) {
                let name = String(cString: sqlite3_column_name(statement, i))
                switch sqlite3_column_type(statement, i) {
                case SQLITE_INTEGER:
                    row[name] = sqlite3_column_int64(statement, i)
                case SQLITE_FLOAT:
                    let value = sqlite3_column_double(statement, i)
                    // Java's JSONObject.put throws on these too; JSON can't carry them.
                    guard value.isFinite else { throw Failure(message: "Forbidden numeric value: \(value)") }
                    row[name] = value
                case SQLITE_TEXT:
                    row[name] = Self.columnText(statement, i) ?? ""
                case SQLITE_BLOB:
                    let count = Int(sqlite3_column_bytes(statement, i))
                    let bytes = sqlite3_column_blob(statement, i)
                    row[name] = (bytes.map { Data(bytes: $0, count: count) } ?? Data()).base64EncodedString()
                default:
                    row[name] = NSNull()
                }
            }
            rows.append(row)
        }
        return rows
    }

    private func prepare(_ db: OpaquePointer, _ sql: String, _ args: [Any]) throws -> OpaquePointer {
        var prepared: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &prepared, nil) == SQLITE_OK else { throw failure(db) }
        guard let statement = prepared else { throw Failure(message: "Not an SQL statement") }
        let needed = Int(sqlite3_bind_parameter_count(statement))
        guard args.count <= needed else {
            sqlite3_finalize(statement)
            // Android's SQLiteProgram message.
            throw Failure(message: "Too many bind arguments.  \(args.count) arguments were provided but the statement needs \(needed) arguments.")
        }
        for (offset, arg) in args.enumerated() {
            let index = Int32(offset + 1)
            switch arg {
            case let value as Int64: sqlite3_bind_int64(statement, index, value)
            case let value as Double: sqlite3_bind_double(statement, index, value)
            // By byte length, not -1: -1 would stop at an embedded NUL.
            case let value as String: sqlite3_bind_text(statement, index, value, Int32(value.utf8.count), Self.transient)
            default: sqlite3_bind_null(statement, index)
            }
        }
        return statement
    }

    /// Column text by its byte length, so an embedded NUL doesn't cut it short. nil for NULL.
    private static func columnText(_ statement: OpaquePointer, _ column: Int32) -> String? {
        guard let text = sqlite3_column_text(statement, column) else { return nil }
        return String(decoding: UnsafeBufferPointer(start: text, count: Int(sqlite3_column_bytes(statement, column))), as: UTF8.self)
    }

    private func failure(_ db: OpaquePointer) -> Failure {
        Failure(message: String(cString: sqlite3_errmsg(db)), code: sqlite3_extended_errcode(db))
    }

    // MARK: - Request values, converted the way Java's org.json helpers do

    private func string(_ request: [String: Any], _ key: String) throws -> String {
        guard let value = request[key] as? String else { throw Failure(message: "No value for \(key)") }
        return value
    }

    /// jsonArrayToObjectArray: null, whole numbers as Int64, other numbers as Double, anything else as text.
    private func objectArgs(_ params: Any?) -> [Any] {
        (params as? [Any] ?? []).map { (value: Any) -> Any in
            if value is NSNull { return NSNull() }
            if let number = value as? NSNumber, !Self.isBool(number) {
                if Double(number.int64Value) == number.doubleValue { return number.int64Value }
                return number.doubleValue
            }
            return Self.text(value)
        }
    }

    /// jsonArrayToStringArray (rawQuery's String[]): every value as text, null as "".
    private func textArgs(_ params: Any?) -> [Any] {
        (params as? [Any] ?? []).map { $0 is NSNull ? "" : Self.text($0) }
    }

    /// A value's text as Java's `toString()` gives it.
    private static func text(_ value: Any) -> String {
        switch value {
        case let value as String: return value
        case let number as NSNumber where isBool(number): return number.boolValue ? "true" : "false"
        case let number as NSNumber:
            return Double(number.int64Value) == number.doubleValue ? String(number.int64Value) : String(number.doubleValue)
        default:
            let json = try? JSONSerialization.data(withJSONObject: value)
            return json.map { String(decoding: $0, as: UTF8.self) } ?? "\(value)"
        }
    }

    /// JSON `true`/`false` arrive as NSNumber; Java's org.json keeps them as Boolean, not Number.
    private static func isBool(_ number: NSNumber) -> Bool {
        CFGetTypeID(number) == CFBooleanGetTypeID()
    }
}
