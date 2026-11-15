import Foundation
import LocalAuthentication

/// Asks macOS to authenticate the device owner with biometrics or the Mac login password.
func runDeviceAuthentication(reason: String) {
    let context = LAContext()
    context.localizedCancelTitle = "Deny"
    var error: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { exit(1) }
    context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { success, _ in
        exit(success ? 0 : 1)
    }
    RunLoop.main.run()
}
