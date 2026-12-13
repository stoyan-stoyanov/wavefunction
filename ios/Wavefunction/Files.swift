#if os(iOS)
import QuickLook
import SwiftUI

// The conversation owns this cache. The desktop versions local file IDs
// when their contents change. A manual refresh also drops web originals.
@MainActor final class ChatImages {
    private struct Entry {
        let file: Transcript.File
        let download: Download
        let bytes: Int
    }
    private var entries: [Entry] = []

    fileprivate func original(_ file: Transcript.File) -> Download? {
        guard let index = entries.firstIndex(where: { $0.file == file }) else { return nil }
        let entry = entries.remove(at: index)
        entries.append(entry)
        return entry.download
    }

    fileprivate func keep(_ download: Download, for file: Transcript.File, bytes: Int) {
        let budget = 48 * 1024 * 1024
        guard file.picture, bytes > 0, bytes <= budget else { return }
        entries.removeAll { $0.file.id == file.id }
        while entries.count >= 6 || entries.reduce(bytes, { $0 + $1.bytes }) > budget {
            entries.removeFirst()
        }
        entries.append(Entry(file: file, download: download, bytes: bytes))
    }
}

extension EnvironmentValues {
    @Entry var chatImages: ChatImages?
}

struct FileCard: View {
    let source: ChatFiles
    let file: Transcript.File
    @Environment(\.chatImages) private var images
    @State private var thumbnail: UIImage?
    @State private var visual: Visual?
    @State private var selected: Transcript.File?
    @State private var requestedPreview = false
    @State private var loading = false
    @State private var previewFailed = false
    @State private var retry = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                source.remote.interacted()
                selected = file
            } label: {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 10) {
                        Image(systemName: file.picture ? "photo" : "doc")
                            .font(.title3).foregroundStyle(.secondary)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(verbatim: file.name)
                                .font(.subheadline.weight(.medium)).lineLimit(1).truncationMode(.middle)
                            Text(file.detail).font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                        if loading { ProgressView().controlSize(.small) }
                        Image(systemName: "arrow.up.left.and.arrow.down.right")
                            .font(.subheadline).foregroundStyle(.secondary)
                    }.padding(.horizontal, 14).padding(.vertical, 11)
                    if let thumbnail {
                        Image(uiImage: thumbnail).resizable().scaledToFit().frame(maxWidth: .infinity)
                    } else if let visual {
                        VisualView(visual: visual).frame(height: 230).allowsHitTesting(false)
                    }
                }.contentShape(Rectangle())
            }
            .buttonStyle(.plain).accessibilityLabel("Preview \(file.name)")
            if previewFailed {
                Button("Retry preview", systemImage: "arrow.clockwise") { retry += 1 }
                    .font(.subheadline).padding([.horizontal, .bottom], 14)
            }
        }
        .background(.quaternary.opacity(0.65)).clipShape(.rect(cornerRadius: 16))
        .sheet(item: $selected) { item in
            FileSheet(source: source, file: item, thumbnail: thumbnail)
        }
        .onScrollVisibilityChange(threshold: 0.01) { visible in
            if visible { requestedPreview = true }
        }
        .task(id: requestedPreview ? "\(file.id)-\(source.remote.generation)-\(retry)" : nil) {
            guard requestedPreview else { return }
            thumbnail = nil
            visual = nil
            previewFailed = false
            loading = false
            let diagram = Visual.supports(file.suffix) && file.size <= 256 * 1024
            guard file.picture || diagram else { return }
            loading = true
            defer { if !Task.isCancelled { loading = false } }
            do {
                if ["heic", "heif"].contains(file.suffix) {
                    // HEIC previews already require the original from the desktop.
                    let result = try await Download.fetch(file, from: source, images: images) { _ in }
                    thumbnail = UIImage(contentsOfFile: result.url.path)
                    previewFailed = thumbnail == nil
                    return
                }
                var bytes = Data()
                try await source.read(file, preview: file.picture) { bytes.append($0) }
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
}

private final class Download {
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

    @MainActor static func fetch(_ file: Transcript.File, from source: ChatFiles, images: ChatImages?,
                                 progress: (Int) -> Void) async throws -> Download {
        if file.picture, let cached = images?.original(file) { return cached }
        let result = try Download(name: file.name)
        try Data().write(to: result.url, options: .completeFileProtection)
        let handle = try FileHandle(forWritingTo: result.url)
        defer { try? handle.close() }
        var bytes = 0
        try await source.read(file) { part in
            try handle.write(contentsOf: part)
            bytes += part.count
            progress(part.count)
        }
        try Task.checkCancellation()
        try handle.synchronize()
        images?.keep(result, for: file, bytes: bytes)
        return result
    }
}

struct FileSheet: View {
    private enum Artifact {
        case file(ChatFiles, Transcript.File)
        case inline(Visual)
    }
    private let artifact: Artifact

    private let thumbnail: UIImage?
    @Environment(\.chatImages) private var images

    init(source: ChatFiles, file: Transcript.File, thumbnail: UIImage? = nil) {
        artifact = .file(source, file)
        self.thumbnail = thumbnail
    }
    init(visual: Visual) {
        artifact = .inline(visual)
        thumbnail = nil
    }
    @State private var transfer: Download?
    @State private var received = 0
    @State private var failure: String?
    @State private var retry = 0
    @State private var visual: Visual?
    @State private var markdown: String?
    @Environment(\.dismiss) private var dismiss

    private var title: String {
        switch artifact {
        case let .inline(value): value.title
        case let .file(_, file): file.name
        }
    }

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
                    } else if !Visual.supports(transfer.url.pathExtension),
                              QLPreviewController.canPreview(transfer.url as NSURL) {
                        Preview(url: transfer.url)
                    } else {
                        ContentUnavailableView("Preview unavailable", systemImage: "doc",
                                               description: Text("Use Share to save this file or open it in another app."))
                    }
                } else if let failure {
                    ContentUnavailableView {
                        Label("Couldn’t open file", systemImage: "exclamationmark.triangle")
                    } description: { Text(failure) } actions: { Button("Try again") { retry += 1 } }
                } else if let thumbnail {
                    Image(uiImage: thumbnail).resizable().scaledToFit()
                } else if case let .file(_, file) = artifact {
                    ProgressView(value: file.web == true ? nil : Double(received), total: Double(max(file.size, 1)))
                        .padding(30)
                } else {
                    ProgressView()
                }
            }
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
                if let transfer {
                    ToolbarItem(placement: .primaryAction) { ShareLink(item: transfer.url) }
                }
            }
            .task(id: retry) { await open() }
        }
    }

    private func open() async {
        guard transfer == nil else { return }
        received = 0
        failure = nil
        do {
            switch artifact {
            case let .inline(value):
                let result = try Download(name: "Wavefunction.\(value.format)")
                try Data(value.text.utf8).write(to: result.url, options: .completeFileProtection)
                visual = value
                transfer = result
            case let .file(source, file):
                let result = try await Download.fetch(file, from: source, images: images) { received += $0 }
                if Visual.supports(file.suffix), file.size <= 5 * 1024 * 1024,
                   let text = try? String(contentsOf: result.url, encoding: .utf8) {
                    visual = Visual(language: file.suffix, text: text)
                } else if ["md", "markdown"].contains(file.suffix), file.size <= 256 * 1024 {
                    markdown = try? String(contentsOf: result.url, encoding: .utf8)
                }
                transfer = result
            }
        } catch {
            if !Task.isCancelled { failure = error.localizedDescription }
        }
    }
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
