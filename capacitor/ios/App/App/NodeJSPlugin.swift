import Capacitor
import Foundation
import UIKit

/// The `CapacitorNodeJS` plugin www/loader.js talks to: starts the bundled backend
/// (public/nodejs/main.bundle.js), forwards its `server-ready`/`boot-error` from the Bridge,
/// and sends `boot-error` when Node can't start or exits.
@objc(CapacitorNodeJSPlugin)
public class CapacitorNodeJSPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "CapacitorNodeJSPlugin"
    public let jsName = "CapacitorNodeJS"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "whenReady", returnType: CAPPluginReturnPromise)
    ]

    /// Node can't restart in-process, so a reloaded loader page gets this again from whenReady().
    /// Only touched on Capacitor's plugin-call queue.
    private var lastBootError: String?
    /// Answers the backend's `db-*` events (backend/utils/db.js) on SQLite in the data folder.
    private var database: DatabaseBridge?
    private let backgroundTime = DownloadBackgroundTime()

    override public func load() {
        guard let script = Bundle.main.path(forResource: "main.bundle", ofType: "js", inDirectory: "public/nodejs") else {
            emit("boot-error", ["message": "main.bundle.js is missing from the app"])
            return
        }
        let dataDir: URL
        var documents: URL
        do {
            dataDir = try FileManager.default
                .url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
                .appendingPathComponent("StrawVerse", isDirectory: true)
            try FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
            // Downloads go here (STRAWVERSE_PUBLIC_ROOT): Files shows it (Info.plist), iCloud backup skips it.
            documents = try FileManager.default
                .url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        } catch {
            emit("boot-error", ["message": "Can't create the data folder: \(error.localizedDescription)"])
            return
        }
        var noBackup = URLResourceValues()
        noBackup.isExcludedFromBackup = true
        try? documents.setResourceValues(noBackup)
        database = DatabaseBridge(directory: dataDir)
        for event in ["server-ready", "boot-error"] {
            Bridge.shared.on(event) { [weak self] payload in
                self?.emit(event, payload as? [String: Any] ?? [:])
            }
        }
        let link: (port: UInt16, secret: String)
        do {
            link = try Bridge.shared.start()
        } catch {
            emit("boot-error", ["message": "Can't start the Node bridge: \(error.localizedDescription)"])
            return
        }
        // iOS may reclaim the listener of a suspended app; the Bridge also restarts it when it fails.
        _ = NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification,
                                                   object: nil, queue: nil) { _ in Bridge.shared.restartIfNeeded() }
        backgroundTime.observe()
        var env = [
            "STRAWVERSE_DATA_DIR": dataDir.path,
            "STRAWVERSE_PUBLIC_ROOT": documents.path,
            "STRAWVERSE_BRIDGE_PORT": String(link.port),
            "STRAWVERSE_BRIDGE_SECRET": link.secret,
        ]
        #if DEBUG
        // main.js runs the CI JS remux self-test only with this; Release builds don't contain it.
        env["STRAWVERSE_SELFTEST_ALLOWED"] = "1"
        #endif
        NodeRunner.shared.start(scriptPath: script, env: env) { [weak self] code in
            self?.emit("boot-error", ["message": "Node exited with code \(code)"])
        }
    }

    /// Resolves when Node's thread runs (not when the backend has loaded: that is `server-ready`).
    /// After a boot failure it sends the `boot-error` again, since loader.js shows only that event.
    @objc func whenReady(_ call: CAPPluginCall) {
        if let message = lastBootError {
            notifyListeners("boot-error", data: ["args": [["message": message]]], retainUntilConsumed: true)
            call.reject(message)
        } else if NodeRunner.shared.isRunning {
            call.resolve()
        } else {
            call.reject("Node is not running")
        }
    }

    /// Sends an event shaped like capacitor-nodejs's (`{args: [payload]}`), kept until a listener takes it.
    /// Callable from any thread: it runs on the queue Capacitor uses for addListener and plugin calls.
    func emit(_ event: String, _ payload: [String: Any]) {
        guard let queue = (bridge as? CapacitorBridge)?.dispatchQueue else { return }
        queue.async { [self] in
            if event == "boot-error" {
                lastBootError = payload["message"] as? String ?? "Unknown engine error"
            }
            notifyListeners(event, data: ["args": [payload]], retainUntilConsumed: true)
        }
    }
}

/// Background time for a download that runs when the app leaves the screen, so it can get further or finish
/// before iOS suspends the app (iOS grants about 30 s). It ends when the download stops (checked every 5 s), when
/// the app comes back, or when the time runs out. Logs "bg-task begin" / "bg-task end" only. Main thread only.
final class DownloadBackgroundTime {
    private var task = UIBackgroundTaskIdentifier.invalid
    private var poll: Timer?
    private var inBackground = false

    func observe() {
        let center = NotificationCenter.default
        _ = center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil,
                               queue: .main) { [weak self] _ in
            self?.inBackground = true
            Task { @MainActor in
                // Checked again after the answer: the app may have come back meanwhile
                if await DownloadBackgroundTime.downloading(), let self, self.inBackground { self.begin() }
            }
        }
        _ = center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil,
                               queue: .main) { [weak self] _ in
            self?.inBackground = false
            self?.end()
        }
    }

    private func begin() {
        guard task == .invalid else { return }
        task = UIApplication.shared.beginBackgroundTask(withName: "download") { [weak self] in self?.end() }
        guard task != .invalid else { return }
        NSLog("bg-task begin")
        poll = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            Task { @MainActor in
                if !(await DownloadBackgroundTime.downloading()) { self?.end() }
            }
        }
    }

    /// Safe to call any number of times.
    private func end() {
        poll?.invalidate()
        poll = nil
        guard task != .invalid else { return }
        let ending = task
        task = .invalid
        UIApplication.shared.endBackgroundTask(ending)
        NSLog("bg-task end")
    }

    /// The backend's download progress (what Android's notification shows) has an episode and the queue runs.
    /// No answer counts as no download, so the task still ends.
    private static func downloading() async -> Bool {
        guard let progress = try? await BackendClient.get(path: "/api/internal/download-progress", query: [:]) else {
            return false
        }
        let epid = progress["epid"]
        return epid != nil && !(epid is NSNull) && progress["isPaused"] as? Bool != true
    }
}

/// Capacitor 6 only auto-registers plugins from npm packages; the app's own plugins are registered here.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(CapacitorNodeJSPlugin())
        bridge?.registerPluginInstance(CloudflareBypassPlugin())
    }
}
