#if os(iOS)
import SwiftUI

/// Keep the screen mounted when the input opens, and between frames of the same task.
struct ComputerDock<Controls: View>: View {
    let data: Transcript
    let source: ChatFiles
    let composing: Bool
    @ViewBuilder let controls: () -> Controls
    @State private var expandedOverride: Bool?
    @Environment(\.verticalSizeClass) private var height
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var expanded: Bool { expandedOverride ?? data.computerActive }
    private var hasScreen: Bool { data.computerFrame != nil || data.computerActive }
    private var owner: String { data.screen_run ?? data.run ?? "previous" }

    var body: some View {
        let stacked = composing || (hasScreen && expanded)
        let layout = stacked ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 10))
        layout {
            if hasScreen {
                ScreenPanel(source: source, file: data.computerFrame, expanded: expanded,
                            active: data.computerActive, action: data.computerAction,
                            maxHeight: height == .compact ? 96 : composing ? 145 : 230) {
                    source.remote.interacted()
                    withAnimation(reduceMotion ? nil : .smooth(duration: 0.24)) { expandedOverride = !expanded }
                }
                .id(owner)
            }
            controls().frame(maxWidth: stacked ? .infinity : nil, alignment: .trailing)
        }
        .frame(maxWidth: stacked ? 790 : .infinity, alignment: .trailing)
        .padding(.horizontal, composing ? 12 : 20).padding(.bottom, composing ? 8 : 0)
        .onChange(of: owner) { expandedOverride = nil }
        .onChange(of: data.computerActive) { expandedOverride = nil }
    }
}

private struct ScreenPanel: View {
    let source: ChatFiles
    let file: Transcript.File?
    let expanded: Bool
    let active: Bool
    let action: String?
    let maxHeight: CGFloat
    let toggle: () -> Void
    @State private var image: UIImage?
    @State private var failed = false
    @State private var viewing = false
    @State private var retry = 0

    var body: some View {
        VStack(spacing: 0) {
            Button(action: toggle) {
                HStack(spacing: 10) {
                    if !expanded, let image {
                        Image(uiImage: image).resizable().scaledToFill()
                            .frame(width: 48, height: 36).clipShape(.rect(cornerRadius: 9))
                            .accessibilityHidden(true)
                    } else {
                        Image(systemName: "desktopcomputer").font(.title3)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Computer Use").font(.subheadline.weight(.medium))
                        if active {
                            HStack(spacing: 5) {
                                Circle().fill(.green).frame(width: 6, height: 6)
                                Text(action ?? "Using the desktop").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }.lineLimit(1)
                    Spacer(minLength: 0)
                    Image(systemName: expanded ? "chevron.down" : "chevron.up")
                        .font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                }
                .padding(.leading, expanded ? 15 : 10).padding(.trailing, 16)
                .frame(height: expanded ? 50 : Workspace.bottomControlHeight)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(expanded ? "Collapse Computer Use" : "Expand Computer Use")
            .accessibilityValue(active ? action ?? "Using the desktop" : "Last screen")

            if expanded {
                // Reserve the screen before its first frame arrives so loading never resizes the chat.
                ZStack {
                    if let image {
                        Button { viewing = true } label: {
                            Image(uiImage: image).resizable().scaledToFit()
                                .clipShape(.rect(cornerRadius: 12))
                        }
                        .buttonStyle(.plain).accessibilityLabel("View screen")
                    } else if failed {
                        Button("Reload screen", systemImage: "arrow.clockwise") { retry += 1 }
                    } else {
                        ProgressView()
                    }
                }
                .frame(maxWidth: .infinity)
                .frame(height: maxHeight)
                .padding([.horizontal, .bottom], 9)
            }
        }
        .frame(maxWidth: .infinity)
        .background {
            if expanded {
                RoundedRectangle(cornerRadius: 23).fill(Color(uiColor: .secondarySystemBackground))
            } else {
                Capsule().fill(.clear).glassEffect(.regular, in: .capsule)
            }
        }
        .task(id: "\(file?.id ?? "")-\(source.remote.generation)-\(retry)") {
            guard let file else { return }
            failed = false
            do {
                var bytes = Data()
                try await source.read(file, preview: true) { bytes.append($0) }
                guard let next = UIImage(data: bytes) else { throw LinkError.invalid }
                let decoded = await next.byPreparingForDisplay()
                try Task.checkCancellation()
                image = decoded ?? next
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }
        .sheet(isPresented: $viewing) {
            NavigationStack {
                if let image {
                    Image(uiImage: image).resizable().scaledToFit()
                        .navigationTitle("Computer Use").navigationBarTitleDisplayMode(.inline)
                        .toolbar { Button("Done") { viewing = false } }
                }
            }
        }
    }
}
#endif
