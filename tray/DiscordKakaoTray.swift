import AppKit
import Foundation

struct TrayConfig: Decodable {
  let projectRoot: String
  let nodePath: String
}

struct DotEnvSettings {
  let statusUiEnabled: Bool
  let statusHost: String
  let statusPort: Int

  var statusBaseURL: URL? {
    guard statusUiEnabled else {
      return nil
    }

    return URL(string: "http://\(statusHost):\(statusPort)")
  }

  var statusApiURL: URL? {
    statusBaseURL?.appendingPathComponent("api/status")
  }
}

struct StatusSnapshot: Decodable {
  struct CounterSummary: Decodable {
    let observed: Int
    let filtered: Int
    let suppressed: Int
    let forwarded: Int
    let duplicates: Int
    let ignored: Int
    let errors: Int
  }

  struct ConfigSummary: Decodable {
    let guildFilterCount: Int
    let channelFilterCount: Int
    let allowDm: Bool
    let selfUserCount: Int
    let activeUserCount: Int
    let activeWindowMs: Int
  }

  let phase: String
  let startedAt: String
  let readyAt: String?
  let discordUserTag: String
  let config: ConfigSummary
  let counters: CounterSummary
}

enum BridgeMenuState {
  case starting
  case runningManaged
  case runningExternal
  case stopped
  case error(String)

  var title: String {
    switch self {
    case .starting:
      return "Bridge: Starting"
    case .runningManaged:
      return "Bridge: Running (Tray)"
    case .runningExternal:
      return "Bridge: Running (External)"
    case .stopped:
      return "Bridge: Stopped"
    case .error:
      return "Bridge: Error"
    }
  }

  var statusItemTitle: String {
    switch self {
    case .starting:
      return "DK..."
    case .runningManaged:
      return "DK"
    case .runningExternal:
      return "DK ext"
    case .stopped:
      return "DK off"
    case .error:
      return "DK err"
    }
  }
}

func parseBoolean(_ value: String?, defaultValue: Bool) -> Bool {
  guard let value else {
    return defaultValue
  }

  let normalized = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  if normalized.isEmpty {
    return defaultValue
  }

  return ["1", "true", "yes", "on"].contains(normalized)
}

func parseNumber(_ value: String?, defaultValue: Int) -> Int {
  guard let value else {
    return defaultValue
  }

  let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
  if trimmed.isEmpty {
    return defaultValue
  }

  return Int(trimmed) ?? defaultValue
}

func loadTrayConfig() throws -> TrayConfig {
  guard let url = Bundle.main.url(forResource: "TrayConfig", withExtension: "plist") else {
    throw NSError(domain: "DiscordKakaoTray", code: 1, userInfo: [
      NSLocalizedDescriptionKey: "TrayConfig.plist is missing from the app bundle.",
    ])
  }

  let data = try Data(contentsOf: url)
  return try PropertyListDecoder().decode(TrayConfig.self, from: data)
}

func loadDotEnvSettings(projectRoot: String) -> DotEnvSettings {
  let envURL = URL(fileURLWithPath: projectRoot).appendingPathComponent(".env")
  let defaults = DotEnvSettings(statusUiEnabled: true, statusHost: "127.0.0.1", statusPort: 4782)

  guard let text = try? String(contentsOf: envURL, encoding: .utf8) else {
    return defaults
  }

  var values: [String: String] = [:]
  for line in text.split(whereSeparator: \.isNewline) {
    let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty || trimmed.hasPrefix("#") {
      continue
    }

    guard let separator = trimmed.firstIndex(of: "=") else {
      continue
    }

    let key = String(trimmed[..<separator]).trimmingCharacters(in: .whitespaces)
    var value = String(trimmed[trimmed.index(after: separator)...]).trimmingCharacters(in: .whitespaces)
    if value.hasPrefix("\""), value.hasSuffix("\""), value.count >= 2 {
      value = String(value.dropFirst().dropLast())
    } else if value.hasPrefix("'"), value.hasSuffix("'"), value.count >= 2 {
      value = String(value.dropFirst().dropLast())
    }

    values[key] = value
  }

  return DotEnvSettings(
    statusUiEnabled: parseBoolean(values["STATUS_UI_ENABLED"], defaultValue: defaults.statusUiEnabled),
    statusHost: values["STATUS_UI_HOST"]?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
      ? values["STATUS_UI_HOST"]!.trimmingCharacters(in: .whitespacesAndNewlines)
      : defaults.statusHost,
    statusPort: parseNumber(values["STATUS_UI_PORT"], defaultValue: defaults.statusPort)
  )
}

final class BridgeController {
  let config: TrayConfig
  let logFileURL: URL

  private(set) var managedProcess: Process?
  private(set) var lastSnapshot: StatusSnapshot?
  private(set) var lastErrorMessage: String?

  init(config: TrayConfig) throws {
    self.config = config

    let logsDirectory = FileManager.default.homeDirectoryForCurrentUser
      .appendingPathComponent("Library")
      .appendingPathComponent("Logs")
      .appendingPathComponent("discord-kakao-translator")

    try FileManager.default.createDirectory(at: logsDirectory, withIntermediateDirectories: true)
    self.logFileURL = logsDirectory.appendingPathComponent("bridge.log")
    if !FileManager.default.fileExists(atPath: logFileURL.path) {
      FileManager.default.createFile(atPath: logFileURL.path, contents: Data())
    }
  }

  var isManagedRunning: Bool {
    managedProcess?.isRunning == true
  }

  var envSettings: DotEnvSettings {
    loadDotEnvSettings(projectRoot: config.projectRoot)
  }

  func refreshStatus(completion: @escaping (StatusSnapshot?) -> Void) {
    guard let statusApiURL = envSettings.statusApiURL else {
      lastSnapshot = nil
      completion(nil)
      return
    }

    var request = URLRequest(url: statusApiURL)
    request.timeoutInterval = 1.5
    request.cachePolicy = .reloadIgnoringLocalCacheData

    URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
      DispatchQueue.main.async {
        guard let self else {
          completion(nil)
          return
        }

        guard
          error == nil,
          let httpResponse = response as? HTTPURLResponse,
          httpResponse.statusCode == 200,
          let data
        else {
          self.lastSnapshot = nil
          completion(nil)
          return
        }

        do {
          let snapshot = try JSONDecoder().decode(StatusSnapshot.self, from: data)
          self.lastSnapshot = snapshot
          self.setLastErrorMessage(nil)
          completion(snapshot)
        } catch {
          self.lastSnapshot = nil
          self.setLastErrorMessage("Status decode failed: \(error.localizedDescription)")
          completion(nil)
        }
      }
    }.resume()
  }

  func setLastErrorMessage(_ message: String?) {
    lastErrorMessage = message
  }

  func startManagedBridge() throws {
    if isManagedRunning {
      throw NSError(domain: "DiscordKakaoTray", code: 2, userInfo: [
        NSLocalizedDescriptionKey: "The bridge is already running under the tray app.",
      ])
    }

    if lastSnapshot != nil {
      throw NSError(domain: "DiscordKakaoTray", code: 3, userInfo: [
        NSLocalizedDescriptionKey: "Another bridge instance is already serving the local status API.",
      ])
    }

    let logHandle = try FileHandle(forWritingTo: logFileURL)
    try logHandle.seekToEnd()
    try logHandle.write(contentsOf: Data(("\n==== Tray launch \(Date()) ====\n").utf8))

    let process = Process()
    process.executableURL = URL(fileURLWithPath: config.nodePath)
    process.arguments = ["src/index.js"]
    process.currentDirectoryURL = URL(fileURLWithPath: config.projectRoot)

    var environment = ProcessInfo.processInfo.environment
    let pathPrefix = URL(fileURLWithPath: config.nodePath).deletingLastPathComponent().path
    let currentPath = environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
    environment["PATH"] = "\(pathPrefix):/opt/homebrew/bin:/usr/local/bin:\(currentPath)"
    process.environment = environment
    process.standardOutput = logHandle
    process.standardError = logHandle
    process.terminationHandler = { [weak self] terminatedProcess in
      DispatchQueue.main.async {
        self?.managedProcess = nil
        self?.setLastErrorMessage(terminatedProcess.terminationStatus == 0
          ? nil
          : "Bridge exited with status \(terminatedProcess.terminationStatus)")
      }

      _ = try? logHandle.seekToEnd()
      try? logHandle.write(contentsOf: Data(("==== Tray exit status \(terminatedProcess.terminationStatus) ====\n").utf8))
      try? logHandle.close()
    }

    do {
      try process.run()
      managedProcess = process
      setLastErrorMessage(nil)
    } catch {
      _ = try? logHandle.seekToEnd()
      try? logHandle.write(contentsOf: Data(("==== Tray failed to start bridge: \(error.localizedDescription) ====\n").utf8))
      try? logHandle.close()
      throw error
    }
  }

  func stopManagedBridge() {
    guard let process = managedProcess, process.isRunning else {
      managedProcess = nil
      return
    }

    process.terminate()
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
  private var trayConfig: TrayConfig!
  private var bridgeController: BridgeController!

  private var statusItem: NSStatusItem!
  private let menu = NSMenu()
  private let stateItem = NSMenuItem(title: "Bridge: Starting", action: nil, keyEquivalent: "")
  private let detailItem = NSMenuItem(title: "Loading...", action: nil, keyEquivalent: "")
  private let countsItem = NSMenuItem(title: "", action: nil, keyEquivalent: "")
  private let startStopItem = NSMenuItem(title: "Start Bridge", action: #selector(toggleBridge), keyEquivalent: "")
  private let openStatusItem = NSMenuItem(title: "Open Status UI", action: #selector(openStatusUI), keyEquivalent: "")
  private let openLogItem = NSMenuItem(title: "Open Bridge Log", action: #selector(openLogFile), keyEquivalent: "")
  private let openProjectItem = NSMenuItem(title: "Open Project Folder", action: #selector(openProjectFolder), keyEquivalent: "")
  private let quitItem = NSMenuItem(title: "Quit", action: #selector(quitApp), keyEquivalent: "q")

  private var refreshTimer: Timer?
  private var didAttemptAutoStart = false

  func applicationDidFinishLaunching(_ notification: Notification) {
    do {
      trayConfig = try loadTrayConfig()
      bridgeController = try BridgeController(config: trayConfig)
    } catch {
      showFatalError(error.localizedDescription)
      return
    }

    setupMenu()
    updateMenu(state: .starting)
    refreshStatus(autoStartIfNeeded: true)

    refreshTimer = Timer.scheduledTimer(withTimeInterval: 3.0, repeats: true) { [weak self] _ in
      self?.refreshStatus(autoStartIfNeeded: false)
    }
  }

  func applicationWillTerminate(_ notification: Notification) {
    refreshTimer?.invalidate()
  }

  private func setupMenu() {
    stateItem.isEnabled = false
    detailItem.isEnabled = false
    countsItem.isEnabled = false

    startStopItem.target = self
    openStatusItem.target = self
    openLogItem.target = self
    openProjectItem.target = self
    quitItem.target = self

    menu.addItem(stateItem)
    menu.addItem(detailItem)
    menu.addItem(countsItem)
    menu.addItem(.separator())
    menu.addItem(startStopItem)
    menu.addItem(openStatusItem)
    menu.addItem(openLogItem)
    menu.addItem(openProjectItem)
    menu.addItem(.separator())
    menu.addItem(quitItem)

    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    statusItem.menu = menu
    statusItem.button?.title = "DK..."
    statusItem.button?.font = NSFont.monospacedSystemFont(ofSize: 13, weight: .semibold)
  }

  private func refreshStatus(autoStartIfNeeded: Bool) {
    bridgeController.refreshStatus { [weak self] snapshot in
      guard let self else {
        return
      }

      if let snapshot {
        let state: BridgeMenuState = self.bridgeController.isManagedRunning ? .runningManaged : .runningExternal
        self.updateMenu(state: state, snapshot: snapshot)
        return
      }

      if autoStartIfNeeded && !self.didAttemptAutoStart && !self.bridgeController.isManagedRunning {
        self.didAttemptAutoStart = true
        do {
          try self.bridgeController.startManagedBridge()
          self.updateMenu(state: .starting)
          return
        } catch {
          self.bridgeController.setLastErrorMessage(error.localizedDescription)
        }
      }

      if self.bridgeController.isManagedRunning {
        self.updateMenu(state: .starting)
      } else if let errorMessage = self.bridgeController.lastErrorMessage {
        self.updateMenu(state: .error(errorMessage))
      } else {
        self.updateMenu(state: .stopped)
      }
    }
  }

  private func updateMenu(state: BridgeMenuState, snapshot: StatusSnapshot? = nil) {
    statusItem.button?.title = state.statusItemTitle
    statusItem.button?.toolTip = state.title
    stateItem.title = state.title

    switch state {
    case .runningManaged, .starting:
      startStopItem.title = "Stop Bridge"
      startStopItem.isEnabled = bridgeController.isManagedRunning
    case .runningExternal:
      startStopItem.title = "Bridge Managed Outside Tray"
      startStopItem.isEnabled = false
    case .stopped, .error:
      startStopItem.title = "Start Bridge"
      startStopItem.isEnabled = true
    }

    let envSettings = bridgeController.envSettings
    openStatusItem.isEnabled = envSettings.statusUiEnabled

    if let snapshot {
      detailItem.title = snapshot.discordUserTag.isEmpty
        ? "Discord login pending"
        : "Bot: \(snapshot.discordUserTag)"
      countsItem.title =
        "Forwarded \(snapshot.counters.forwarded) | Suppressed \(snapshot.counters.suppressed) | Errors \(snapshot.counters.errors)"
      return
    }

    switch state {
    case .starting:
      detailItem.title = "Starting bridge and waiting for local status API"
      countsItem.title = "Status URL: \(envSettings.statusBaseURL?.absoluteString ?? "disabled")"
    case .runningManaged, .runningExternal:
      detailItem.title = "Waiting for a fresh status snapshot"
      countsItem.title = "Status URL: \(envSettings.statusBaseURL?.absoluteString ?? "disabled")"
    case .stopped:
      detailItem.title = "Bridge is not running"
      countsItem.title = "Status URL: \(envSettings.statusBaseURL?.absoluteString ?? "disabled")"
    case let .error(message):
      detailItem.title = message
      countsItem.title = "Open the bridge log for details"
    }
  }

  @objc private func toggleBridge() {
    if bridgeController.isManagedRunning {
      bridgeController.stopManagedBridge()
      updateMenu(state: .stopped)
      return
    }

    do {
      try bridgeController.startManagedBridge()
      updateMenu(state: .starting)
    } catch {
      bridgeController.setLastErrorMessage(error.localizedDescription)
      updateMenu(state: .error(error.localizedDescription))
    }
  }

  @objc private func openStatusUI() {
    guard let url = bridgeController.envSettings.statusBaseURL else {
      return
    }

    NSWorkspace.shared.open(url)
  }

  @objc private func openLogFile() {
    NSWorkspace.shared.open(bridgeController.logFileURL)
  }

  @objc private func openProjectFolder() {
    let url = URL(fileURLWithPath: trayConfig.projectRoot)
    NSWorkspace.shared.activateFileViewerSelecting([url])
  }

  @objc private func quitApp() {
    NSApp.terminate(nil)
  }

  private func showFatalError(_ message: String) {
    let alert = NSAlert()
    alert.messageText = "Discord Kakao Tray"
    alert.informativeText = message
    alert.runModal()
    NSApp.terminate(nil)
  }
}

@main
struct DiscordKakaoTrayApp {
  static func main() {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.setActivationPolicy(.accessory)
    app.delegate = delegate
    app.run()
  }
}
