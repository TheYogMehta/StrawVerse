import Foundation
import NodeMobile

/// Runs the embedded Node.js (nodejs-mobile) on its own thread. Node can start only once per process.
final class NodeRunner {
    static let shared = NodeRunner()

    private let lock = NSLock()
    private var started = false
    private var running = false

    var isRunning: Bool {
        lock.lock()
        defer { lock.unlock() }
        return running
    }

    /// Runs `node <scriptPath>` with `env` added to the process environment. Calls after the first do nothing.
    /// `onExit` gets Node's exit code, on the Node thread.
    func start(scriptPath: String, env: [String: String], onExit: ((Int32) -> Void)? = nil) {
        lock.lock()
        defer { lock.unlock() }
        guard !started else { return }
        started = true

        for (name, value) in env {
            setenv(name, value, 1)
        }
        let thread = Thread { [self] in
            let code = Self.nodeStart(["node", scriptPath])
            lock.lock()
            running = false
            lock.unlock()
            onExit?(code)
        }
        thread.name = "nodejs"
        thread.stackSize = 4 * 1024 * 1024
        running = true
        thread.start()
    }

    /// nodejs-mobile needs all argv strings in one contiguous block of memory.
    private static func nodeStart(_ args: [String]) -> Int32 {
        let block = args.flatMap { $0.utf8CString }
        // Never freed: Node (libuv's process title) may still point into it.
        let buffer = UnsafeMutablePointer<CChar>.allocate(capacity: block.count)
        buffer.initialize(from: block, count: block.count)

        var argv: [UnsafeMutablePointer<CChar>?] = []
        var offset = 0
        for arg in args {
            argv.append(buffer + offset)
            offset += arg.utf8CString.count
        }
        argv.append(nil)
        return node_start(Int32(args.count), &argv)
    }
}
