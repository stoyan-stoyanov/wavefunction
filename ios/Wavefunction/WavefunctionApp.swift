import SwiftUI

@main struct WavefunctionApp: App {
    @State private var remote = Remote()
    @AppStorage("appearance") private var appearance = "System"
    @Environment(\.scenePhase) private var scene

    var body: some Scene {
        WindowGroup {
            Root(remote: remote)
                .task {
                    if remote.phase == .start, remote.saved?.sessionKey != nil {
                        remote.unlock()
                    }
                }
                .preferredColorScheme(appearance == "System" ? nil : appearance == "Light" ? .light : .dark)
                .onChange(of: scene) { _, phase in remote.setActive(phase == .active) }
                .overlay {
                    if scene != .active {
                        ZStack {
                            Color.canvas.ignoresSafeArea()
                            Mark()
                        }
                    }
                }
        }
        #if os(macOS)
        .defaultSize(width: 930, height: 750)
        #endif
    }
}

extension Color {
    static var canvas: Color {
        #if os(iOS)
        Color(uiColor: .systemBackground)
        #else
        Color(nsColor: .windowBackgroundColor)
        #endif
    }
}

struct Mark: View {
    var body: some View {
        #if os(iOS)
        Image("Mark").renderingMode(.template).resizable().scaledToFit()
            .frame(width: 58, height: 55).accessibilityHidden(true)
        #else
        if let url = Bundle.main.url(forResource: "mark", withExtension: "svg"),
           let image = NSImage(contentsOf: url) {
            Image(nsImage: image).renderingMode(.template).resizable().scaledToFit()
                .frame(width: 58, height: 55).accessibilityHidden(true)
        }
        #endif
    }
}

struct Root: View {
    @Bindable var remote: Remote
    @State private var scanner = false
    @State private var forgetting = false
    @State private var replacing = false

    var body: some View {
        Group {
            if remote.phase == .connected {
                Workspace(remote: remote)
                    .disabled(remote.reconnecting)
                    .overlay(alignment: .top) {
                        if remote.reconnecting {
                            HStack { ProgressView(); Text("Reconnecting…") }
                                .font(.subheadline).padding().glassEffect().padding()
                        }
                    }
            } else {
                GeometryReader { frame in
                    ScrollView {
                        VStack(spacing: 23) {
                            Mark().padding(.bottom, 5)
                            connection
                        }
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 352)
                        .padding(.horizontal, 30)
                        .padding(.vertical, 34)
                        .frame(maxWidth: .infinity, minHeight: frame.size.height)
                    }.scrollBounceBehavior(.basedOnSize)
                }
            }
        }
        .alert("Wavefunction", isPresented: Binding(get: { remote.notice != nil }, set: { if !$0 { remote.notice = nil } })) {
            Button("OK") { remote.notice = nil }
        } message: { Text(remote.notice ?? "") }
        .confirmationDialog("Forget this computer?", isPresented: $forgetting, titleVisibility: .visible) {
            Button("Forget this computer", role: .destructive) { remote.forget() }
        } message: { Text("You’ll need a new QR code to reconnect.") }
        .confirmationDialog("Replace the saved computer?", isPresented: $replacing, titleVisibility: .visible) {
            Button("Replace pairing") { remote.authorize(once: false) }
        }
        .sheet(isPresented: $scanner) {
            Scanner { code in
                scanner = false
                remote.scan(code)
            }
        }
    }

    @ViewBuilder private var connection: some View {
        switch remote.phase {
        case .start:
            if remote.saved != nil {
                title("Unlock Wavefunction")
                Text("Use your passkey to open your chats.").foregroundStyle(.secondary)
                primary("Unlock", "person.badge.key", remote.unlock)
                Button("Scan a new code") { scanner = true }.buttonStyle(.glass)
                Button("Forget this computer", role: .destructive) { forgetting = true }.buttonStyle(.plain)
            } else {
                title("Pair a device")
                VStack(alignment: .leading, spacing: 14) {
                    Text("On your computer").font(.headline)
                    VStack(alignment: .leading, spacing: 0) {
                        step(1, "Open Settings in Wavefunction.")
                        Divider().padding(.leading, 51)
                        step(2, "Turn on Remote Control.")
                        Divider().padding(.leading, 51)
                        step(3, "Choose Add a device.")
                    }
                    .background(.quaternary.opacity(0.55), in: .rect(cornerRadius: 22))
                }
                .multilineTextAlignment(.leading)
                .padding(.top, 6)
                primary("Scan QR code", "qrcode.viewfinder") { scanner = true }
            }
        case .choice:
            title("Pair this device")
            #if os(iOS)
            Text("Save a passkey to reconnect later, or use this device just once.").foregroundStyle(.secondary)
            primary("Remember this device", "person.badge.key") {
                if remote.saved != nil { replacing = true } else { remote.authorize(once: false) }
            }
            Button("Connect once") { remote.authorize(once: true) }.buttonStyle(.glass).controlSize(.large)
            #else
            Text("This Mac preview connects for one session.").foregroundStyle(.secondary)
            primary("Connect once", "arrow.right") { remote.authorize(once: true) }
            #endif
            cancel
        case .compare(let digits):
            title("Check this code")
            Text(digits).font(.system(size: 45, weight: .medium, design: .monospaced))
                .tracking(5).minimumScaleFactor(0.55).lineLimit(1).privacySensitive()
                .accessibilityLabel(digits.map(String.init).joined(separator: " "))
            Text("If the numbers match, choose Codes match on your computer.").foregroundStyle(.secondary)
            cancel
        case .unlock:
            title("Unlock Wavefunction")
            primary("Use passkey", "person.badge.key") { remote.authorize(once: false) }
            cancel
        case .connecting, .passkey, .suspended:
            title(remote.phase == .passkey ? "Waiting for passkey" : "Connecting…")
            ProgressView()
            cancel
        case .failed(let detail):
            title("Disconnected")
            Text(detail).foregroundStyle(.secondary)
            if remote.saved != nil {
                primary("Sign in with passkey", "person.badge.key", remote.unlock)
                Button("Scan a new code") { remote.end(); scanner = true }.buttonStyle(.glass)
            } else {
                primary("Scan QR code", "qrcode.viewfinder") { remote.end(); scanner = true }
            }
        case .connected: EmptyView()
        }
    }

    private func title(_ text: String) -> some View {
        Text(text).font(.largeTitle.bold()).tracking(-1).accessibilityAddTraits(.isHeader)
    }
    private func step(_ number: Int, _ text: String) -> some View {
        HStack(spacing: 12) {
            Text(String(number)).font(.subheadline.weight(.semibold)).frame(width: 25, height: 25)
                .background(.background, in: Circle())
            Text(text).font(.body).frame(maxWidth: .infinity, alignment: .leading)
        }.padding(15)
    }
    private func primary(_ text: String, _ icon: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(text, systemImage: icon).font(.headline).frame(maxWidth: .infinity, minHeight: 30)
        }.buttonStyle(.glassProminent).controlSize(.large)
    }
    private var cancel: some View { Button("Cancel") { remote.end() }.buttonStyle(.plain).foregroundStyle(.secondary) }
}
