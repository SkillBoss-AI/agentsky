import Foundation

/// The commands the closed plugin helper answers. The official build bundles it beside this one; a build without it
/// answers each of them as not installed.
let pluginCommands: Set<String> = ["apps", "activity-history", "activity-history-selftest", "screen", "diarize", "calls", "wechat", "meeting"]

func runPluginCommand() -> Never {
    let own = (Bundle.main.executableURL ?? URL(fileURLWithPath: CommandLine.arguments[0])).resolvingSymlinksInPath()
    let plugin = own.deletingLastPathComponent().appendingPathComponent("agentsky-private-helper").path
    guard FileManager.default.isExecutableFile(atPath: plugin) else {
        emit(["type": "error", "code": "not_installed", "message": "The plugin behind `\(args.first ?? "")` is not installed in this \(Brand.productName)."])
        exit(69)
    }
    var argv: [UnsafeMutablePointer<CChar>?] = ([plugin] + args).map { strdup($0) } + [nil]
    execv(plugin, &argv)
    fail("plugin_unavailable", "The plugin helper could not start: \(String(cString: strerror(errno))).")
}

switch args.first {
case "authenticate":
    runDeviceAuthentication(reason: option("reason", "authorize this \(Brand.productName) action"))
case "check":
    emit(permissionsReport(locale: option("locale", "en-US")))
case "authorize":
    runAuthorize(locale: option("locale", "en-US"))
case "transcribe":
    runTranscribe(locale: option("locale", "en-US"), onDeviceOnly: args.contains("--on-device-only"))
case "capture":
    runCapture()
case "inputs":
    runInputs()
case "files":
    runSecureFiles(emitResult: emit)
case "files-stream":
    runSecureFileStream(emitResult: emit)
case let command? where pluginCommands.contains(command):
    runPluginCommand()
default:
    emit(["type": "error", "code": "usage", "message": "usage: agentsky-helper check|authorize|transcribe|capture|inputs|files|files-stream|authenticate|apps|activity-history|screen|calls|diarize|wechat|meeting [--locale xx-XX] [--device uid] [--file path]"])
    exit(64)
}
