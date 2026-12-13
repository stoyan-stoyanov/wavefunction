import SwiftUI

struct Turn: View {
    let message: Transcript.Message
    let source: ChatFiles
    @State private var selected: Transcript.File?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            bubble
            #if os(iOS)
            ForEach(message.files ?? []) { file in
                FileCard(source: source, file: file)
            }
            #endif
        }
        #if os(iOS)
        .sheet(item: $selected) { file in
            FileSheet(source: source, file: file)
        }
        #endif
    }

    @ViewBuilder private var bubble: some View {
        switch message.role {
        case "user":
            HStack {
                Spacer(minLength: 36)
                Text(verbatim: message.text)
                    .textSelection(.enabled).padding(.horizontal, 15).padding(.vertical, 11)
                    .background(.quaternary, in: .rect(cornerRadius: 19))
            }.accessibilityLabel("Your message, " + message.text)
        case "status":
            Label(message.text, systemImage: "exclamationmark.circle").font(.subheadline).foregroundStyle(.secondary)
        case "compaction":
            HStack {
                Divider().frame(height: 1)
                Label(message.text == "done" ? "Conversation compacted" : "Compaction failed", systemImage: "text.line.first.and.arrowtriangle.forward")
            }.font(.caption).foregroundStyle(.secondary)
        case "media": EmptyView()
        default:
            MarkdownBody(text: message.text, streaming: message.role == "stream").equatable()
                .environment(\.openURL, OpenURLAction { url in
                    if ["http", "https"].contains(url.scheme?.lowercased() ?? "") { return .systemAction }
                    guard url.scheme == nil else { return .discarded }
                    let matches = message.files?.filter { $0.name == url.lastPathComponent }
                    guard matches?.count == 1 else { return .discarded }
                    selected = matches?.first
                    return .handled
                })
        }
    }
}

struct CodeBlock: View {
    let code: String
    let title: String
    @State private var copied = false
    var body: some View {
        VStack(alignment: .leading) {
            HStack {
                Text(title.isEmpty ? "Code" : title).lineLimit(1)
                Spacer()
                Button(copied ? "Copied" : "Copy code", systemImage: copied ? "checkmark" : "doc.on.doc") {
                    #if os(iOS)
                    UIPasteboard.general.string = code
                    #else
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(code, forType: .string)
                    #endif
                    copied = true
                }.buttonStyle(.plain).labelStyle(.iconOnly)
            }.font(.caption).foregroundStyle(.secondary)
            ScrollView(.horizontal) {
                Text(verbatim: code).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
            }
        }.padding(14).background(.quaternary, in: .rect(cornerRadius: 15))
    }
}

struct Changes: View {
    let remote: Remote
    let thread: String
    let scope: String
    @State private var state: Reply?
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Group {
                if let error {
                    ContentUnavailableView(error, systemImage: "exclamationmark.triangle")
                } else if let state {
                    if let paths = state.paths, !paths.isEmpty {
                        List {
                            ForEach(paths, id: \.self) { path in
                                NavigationLink {
                                    Patch(remote: remote, thread: thread, scope: scope, path: path)
                                } label: {
                                    Label(path, systemImage: "doc.text").font(.subheadline).lineLimit(2)
                                }
                            }
                            if let total = state.total, total > paths.count {
                                Text("Showing \(paths.count) of \(total) files").foregroundStyle(.secondary)
                            }
                        }
                    } else { ContentUnavailableView("No file changes", systemImage: "doc.text") }
                } else { ProgressView("Checking files…") }
            }
            .navigationTitle("Changes")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task(id: remote.generation) {
                do {
                    state = try await remote.request(["op": "changes", "thread": thread, "scope": scope]).verifiedReply()
                    error = nil
                } catch { self.error = error.localizedDescription }
            }
        }
        #if os(macOS)
        .frame(minWidth: 390, minHeight: 540)
        #endif
    }
}

private struct Patch: View {
    let remote: Remote
    let thread, scope, path: String
    @State private var lines: [String]?
    var body: some View {
        Group {
            if let lines {
                ScrollView([.vertical, .horizontal]) {
                    LazyVStack(alignment: .leading, spacing: 2) {
                        ForEach(lines.indices, id: \.self) { i in
                            let line = lines[i]
                            Text(verbatim: line.isEmpty ? " " : line)
                                .foregroundStyle(tint(line)).fixedSize()
                        }
                    }.font(.system(.footnote, design: .monospaced)).textSelection(.enabled).padding()
                }
            } else { ProgressView("Loading diff…") }
        }
        .navigationTitle((path as NSString).lastPathComponent)
        .task(id: remote.generation) {
            do {
                let answer = try await remote.request(["op": "diff", "thread": thread, "scope": scope, "path": path])
                    .verifiedReply()
                lines = answer.diff?.components(separatedBy: "\n") ?? ["No text changes."]
            } catch { lines = [error.localizedDescription] }
        }
    }
    private func tint(_ line: String) -> Color {
        if line.hasPrefix("+") { return .green }
        if line.hasPrefix("-") { return .red }
        if line.hasPrefix("@@") { return .blue }
        return .primary
    }
}
