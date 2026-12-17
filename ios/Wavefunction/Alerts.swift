#if os(iOS)
import SwiftUI
import UserNotifications

@MainActor @Observable final class TaskAlerts: NSObject, UNUserNotificationCenterDelegate {
    private(set) var enabled = UserDefaults.standard.bool(forKey: "alerts.enabled") {
        didSet {
            UserDefaults.standard.set(enabled, forKey: "alerts.enabled")
            if !enabled { reset() }
        }
    }
    var finished = UserDefaults.standard.object(forKey: "alerts.finished") as? Bool ?? true {
        didSet { UserDefaults.standard.set(finished, forKey: "alerts.finished") }
    }
    var input = UserDefaults.standard.object(forKey: "alerts.input") as? Bool ?? true {
        didSet { UserDefaults.standard.set(input, forKey: "alerts.input") }
    }
    var sound = UserDefaults.standard.object(forKey: "alerts.sound") as? Bool ?? true {
        didSet { UserDefaults.standard.set(sound, forKey: "alerts.sound") }
    }
    var supported = false
    private(set) var denied = false
    private(set) var requesting = false
    var selection: String?
    @ObservationIgnored private var session = UUID().uuidString
    @ObservationIgnored private var cursor = ""

    func reset() {
        session = UUID().uuidString
        cursor = ""
        selection = nil
    }

    func checkPermission() async {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let settings = await center.notificationSettings()
        denied = settings.authorizationStatus == .denied
        if denied { enabled = false }
    }

    func setEnabled(_ value: Bool) async {
        guard value else { enabled = false; return }
        requesting = true
        defer { requesting = false }
        let granted = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
        enabled = granted == true
        await checkPermission()
    }

    func watch(_ remote: Remote) async {
        let owner = session
        while !Task.isCancelled, owner == session, supported, enabled, !remote.reconnecting {
            do {
                let page = try await remote.request(["op": "notifications", "revision": cursor]).decoded(AlertPage.self)
                guard !Task.isCancelled, owner == session, enabled else { return }
                cursor = page.cursor
                for item in page.items {
                    guard !Task.isCancelled, owner == session, enabled else { return }
                    let content = UNMutableNotificationContent()
                    switch item.kind {
                    case "approval" where input: content.body = "A task needs your approval."
                    case "input" where input: content.body = "A task needs your input."
                    case "run_completed" where finished: content.body = "A task finished."
                    case "run_failed" where finished: content.body = "A task failed."
                    default: continue
                    }
                    content.title = "Wavefunction"
                    if sound { content.sound = .default }
                    let request = UNNotificationRequest(identifier: owner + "." + item.thread, content: content, trigger: nil)
                    try? await UNUserNotificationCenter.current().add(request)
                }
            } catch is CancellationError { return }
            catch { if remote.phase != .connected { return } }
            do { try await Task.sleep(for: .seconds(5)) } catch { return }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completion: @escaping (UNNotificationPresentationOptions) -> Void) {
        completion([.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completion: @escaping () -> Void) {
        let id = response.notification.request.identifier
        Task { @MainActor in
            if id.hasPrefix(session + ".") { selection = String(id.dropFirst(session.count + 1)) }
            completion()
        }
    }
}

struct NotificationSettings: View {
    @Bindable var alerts: TaskAlerts
    @Environment(\.openURL) private var openURL

    var body: some View {
        Section {
            Toggle("Allow notifications", isOn: Binding(get: { alerts.enabled }, set: { value in
                Task { await alerts.setEnabled(value) }
            }))
            .disabled(alerts.requesting || alerts.denied || !alerts.supported)
            if alerts.denied {
                Button("Open iOS Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
            } else if alerts.enabled {
                Toggle("Task finished or failed", isOn: $alerts.finished)
                Toggle("Questions and approvals", isOn: $alerts.input)
                Toggle("Sound", isOn: $alerts.sound)
            }
        } header: { Text("Notifications") } footer: {
            if !alerts.supported {
                Text("Update Wavefunction on your Mac and reconnect to use notifications.")
            } else {
                Text("Alerts arrive while connected. If iOS pauses the app, alerts catch up when you return to the same session.")
            }
        }
    }
}
#endif
