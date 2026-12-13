#if os(iOS)
import QuickLook
import SwiftUI
import UniformTypeIdentifiers

struct FileCard: View {
    let source: ChatFiles
    let file: Transcript.File
    @State private var thumbnail: UIImage?
    @State private var visual: Visual?
    @State private var selected: Transcript.File?
    @State private var pending: Transcript.File?
    @State private var exported: Download?
    @State private var received = 0
    @State private var failure: String?
    @State private var loading = false
    @State private var previewFailed = false
    @State private var retry = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                Button {
                    open()
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: file.picture ? "photo" : "doc")
                            .font(.title3).foregroundStyle(.secondary)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(verbatim: file.name)
                                .font(.subheadline.weight(.medium)).lineLimit(1).truncationMode(.middle)
                            Text(file.detail)
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                    }.contentShape(Rectangle())
                }.buttonStyle(.plain)
                if loading { ProgressView().controlSize(.small) }
                if pending != nil {
                    Button("Cancel download", systemImage: "xmark.circle") { pending = nil }
                        .labelStyle(.iconOnly).font(.title2).frame(width: 44, height: 44)
                } else {
                    Button("Save \(file.name) to Files", systemImage: "arrow.down.circle") {
                        source.remote.interacted()
                        failure = nil
                        received = 0
                        pending = file
                    }.labelStyle(.iconOnly).font(.title2).frame(width: 44, height: 44)
                }
            }.padding(.leading, 14).padding(.trailing, 5).padding(.vertical, 7)
            if let pending {
                ProgressView(value: pending.web == true ? nil : Double(received), total: Double(max(1, pending.size)))
                    .padding(.horizontal, 14).padding(.bottom, 10)
            }
            if let failure { Text(failure).font(.caption).padding(12) }
            if let thumbnail {
                Button { open() } label: {
                    Image(uiImage: thumbnail).resizable().scaledToFit().frame(maxWidth: .infinity)
                }.buttonStyle(.plain).accessibilityLabel("Open \(file.name)")
            } else if let visual {
                VisualView(visual: visual).frame(height: 230).allowsHitTesting(false)
                    .overlay { Color.clear.contentShape(Rectangle()).onTapGesture { open() } }
            } else if previewFailed {
                Button("Retry preview", systemImage: "arrow.clockwise") { retry += 1 }
                    .font(.subheadline).padding([.horizontal, .bottom], 14)
            }
        }
        .background(.quaternary.opacity(0.65)).clipShape(.rect(cornerRadius: 16))
        .sheet(item: $selected) { item in FileSheet(source: source, file: item) }
        .sheet(item: $exported) { result in Export(url: result.url).ignoresSafeArea() }
        .task(id: pending?.id) {
            guard let pending else { return }
            defer { if !Task.isCancelled { self.pending = nil } }
            do {
                exported = try await Download.fetch(pending, from: source) { received += $0 }
            } catch {
                if !Task.isCancelled { failure = error.localizedDescription }
            }
        }
        .task(id: "\(file.id)-\(source.remote.generation)-\(retry)") {
            thumbnail = nil
            visual = nil
            previewFailed = false
            loading = false
            let diagram = Visual.supports(file.suffix) && file.size <= 256 * 1024
            guard file.picture || diagram else { return }
            loading = true
            defer { if !Task.isCancelled { loading = false } }
            do {
                var bytes = Data()
                let native = ["heic", "heif"].contains(file.suffix)
                try await source.read(file, preview: file.picture && !native) { bytes.append($0) }
                if file.picture {
                    thumbnail = UIImage(data: bytes)
                    previewFailed = thumbnail == nil
                } else if let text = String(data: bytes, encoding: .utf8) {
                    visual = Visual(language: file.suffix, text: text)
                }
            } catch {
                if !Task.isCancelled { previewFailed = true }
            }
        }
    }

    private func open() {
        guard pending == nil else { return }
        source.remote.interacted()
        selected = file
    }
}

private final class Download: Identifiable {
    let url: URL
    private let directory: URL

    init(name: String) throws {
        let component = (name as NSString).lastPathComponent
        guard !component.isEmpty, component == name, name != ".", name != "..",
              !name.contains("/"), !name.contains("\0") else { throw LinkError.invalid }
        directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        url = directory.appendingPathComponent(component)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    }

    deinit { try? FileManager.default.removeItem(at: directory) }

    @MainActor static func fetch(_ file: Transcript.File, from source: ChatFiles,
                                 progress: (Int) -> Void) async throws -> Download {
        let result = try Download(name: file.name)
        try Data().write(to: result.url, options: .completeFileProtection)
        let handle = try FileHandle(forWritingTo: result.url)
        defer { try? handle.close() }
        try await source.read(file) { part in
            try handle.write(contentsOf: part)
            progress(part.count)
        }
        try handle.synchronize()
        return result
    }
}

struct FileSheet: View {
    let source: ChatFiles
    let file: Transcript.File
    @State private var transfer: Download?
    @State private var received = 0
    @State private var failure: String?
    @State private var save = false
    @State private var retry = 0
    @State private var visual: Visual?
    @State private var markdown: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if let transfer {
                    if let visual {
                        VisualView(visual: visual, expanded: true)
                    } else if let markdown {
                        ScrollView { MarkdownBody(text: markdown).padding(20) }
                            .environment(\.openURL, OpenURLAction { url in
                                ["http", "https"].contains(url.scheme?.lowercased() ?? "") ? .systemAction : .discarded
                            })
                    } else if !Visual.supports(file.suffix), QLPreviewController.canPreview(transfer.url as NSURL) {
                        Preview(url: transfer.url)
                    } else {
                        ContentUnavailableView("Ready to save", systemImage: "doc", description: Text(verbatim: file.name))
                    }
                } else if let failure {
                    ContentUnavailableView {
                        Label("Couldn’t download file", systemImage: "exclamationmark.arrow.trianglehead.2.clockwise.rotate.90")
                    } description: { Text(failure) } actions: { Button("Try again") { retry += 1 } }
                } else {
                    VStack(spacing: 12) {
                        ProgressView(value: file.web == true ? nil : Double(received), total: Double(max(file.size, 1)))
                        Text("Downloading \(file.detail)")
                            .font(.subheadline).foregroundStyle(.secondary)
                        Button("Cancel") { dismiss() }
                    }.padding(30)
                }
            }
            .navigationTitle(file.name).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
                if let transfer {
                    ToolbarItem(placement: .primaryAction) { ShareLink(item: transfer.url) }
                    ToolbarItem(placement: .bottomBar) {
                        Button { save = true } label: {
                            Label("Save to Files", systemImage: "arrow.down.to.line").labelStyle(.titleAndIcon)
                        }
                    }
                }
            }
            .sheet(isPresented: $save) {
                if let transfer { Export(url: transfer.url).ignoresSafeArea() }
            }
            .task(id: retry) {
                guard transfer == nil else { return }
                received = 0
                failure = nil
                do {
                    let result = try await Download.fetch(file, from: source) { received += $0 }
                    if Visual.supports(file.suffix), file.size <= 5 * 1024 * 1024,
                       let text = try? String(contentsOf: result.url, encoding: .utf8) {
                        visual = Visual(language: file.suffix, text: text)
                    } else if ["md", "markdown"].contains(file.suffix), file.size <= 256 * 1024 {
                        markdown = try? String(contentsOf: result.url, encoding: .utf8)
                    }
                    transfer = result
                } catch {
                    if !Task.isCancelled { failure = error.localizedDescription }
                }
            }
        }
    }
}

private struct Export: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        UIDocumentPickerViewController(forExporting: [url], asCopy: true)
    }
    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}
}

private struct Preview: UIViewControllerRepresentable {
    let url: URL
    final class Coordinator: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(_ url: URL) { self.url = url }
        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { url as NSURL }
    }
    func makeCoordinator() -> Coordinator { Coordinator(url) }
    func makeUIViewController(context: Context) -> QLPreviewController {
        let preview = QLPreviewController()
        preview.dataSource = context.coordinator
        return preview
    }
    func updateUIViewController(_ controller: QLPreviewController, context: Context) {}
}
#endif
