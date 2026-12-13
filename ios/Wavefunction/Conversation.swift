import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import PhotosUI
#endif

struct Conversation: View {
    let remote: Remote
    let chat: Chat
    @State private var transcript: Transcript?
    @State private var error: String?
    @State private var busy = false
    @State private var uploads = [Remote.Upload]()
    @State private var uploadProgress: Double?
    @State private var chooseFiles = false
    #if os(iOS)
    @State private var choosePhoto = false
    @State private var photo: PhotosPickerItem?
    #endif
    @State private var showComposer = false
    @State private var showChanges = false
    @State private var following = true
    @State private var showJump = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var showHeader = true
    @State private var scrolling = false
    @State private var fetchID = UUID()
    @FocusState private var editing: Bool
    @Environment(\.scenePhase) private var scene
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.dismiss) private var dismiss
    #endif

    private var draft: Binding<String> {
        Binding(get: { remote.drafts[chat.id] ?? "" }, set: { newValue in
            remote.interacted()
            remote.drafts[chat.id] = newValue
        })
    }

    var body: some View {
        VStack(spacing: 0) {
            if let transcript {
                timeline(transcript)
            } else if error == nil {
                ProgressView("Opening chat…").frame(maxWidth: .infinity, maxHeight: .infinity)
            } else { Spacer() }
            if let error {
                HStack {
                    Text(error).font(.footnote).foregroundStyle(.secondary)
                    Spacer()
                    Button("Refresh") { Task { await refresh(force: true) } }
                }.padding()
            }
            if let transcript {
                #if os(iOS)
                ComputerDock(
                    data: transcript,
                    source: ChatFiles(remote: remote, thread: chat.id, scope: transcript.scope),
                    composing: showComposer
                ) {
                    if showComposer { composer(transcript) } else { controls(transcript) }
                }
                #else
                if showComposer { composer(transcript) } else { controls(transcript) }
                #endif
            }
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.24), value: transcript?.computerActive == true)
        .background(Color.canvas)
        .navigationTitle(chat.title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarVisibility(showHeader ? .visible : .hidden, for: .navigationBar)
        #endif
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                if let transcript, transcript.hasFiles {
                    Button("Changes", systemImage: "doc.text.magnifyingglass") { showChanges = true }
                }
                Button("Refresh", systemImage: "arrow.clockwise") { Task { await refresh(force: true) } }
                    .disabled(busy)
            }
        }
        .sheet(isPresented: $showChanges) {
            if let data = transcript {
                Changes(remote: remote, thread: chat.id, scope: data.scope)
            }
        }
        .task(id: "\(remote.generation)-\(scene == .active)-\(showChanges)") {
            guard scene == .active, !showChanges else { return }
            while !Task.isCancelled {
                if !busy && !remote.reconnecting { await refresh() }
                do { try await Task.sleep(for: .milliseconds(transcript?.run == nil ? 10000 : 1300)) }
                catch { break }
            }
        }
        .fileImporter(isPresented: $chooseFiles, allowedContentTypes: [.data], allowsMultipleSelection: true) { result in
            do {
                let urls = try result.get()
                let current = uploads
                busy = true
                Task {
                    defer { busy = false }
                    do { uploads = try await Task.detached { try Self.importFiles(urls, addingTo: current) }.value }
                    catch { remote.notice = error.localizedDescription }
                }
            } catch { remote.notice = error.localizedDescription }
        }
        #if os(iOS)
        .photosPicker(isPresented: $choosePhoto, selection: $photo, matching: .images)
        .onChange(of: photo) {
            guard let photo else { return }
            busy = true
            Task {
                defer { self.photo = nil; busy = false }
                do {
                    guard let raw = try await photo.loadTransferable(type: Data.self),
                          let bytes = await Task.detached(operation: { UIImage(data: raw)?.jpegData(compressionQuality: 0.94) }).value
                    else { throw LinkError.invalid }
                    guard uploads.count < 8, uploads.reduce(bytes.count, { $0 + $1.bytes.count }) <= 20 * 1024 * 1024
                    else { throw LinkError.refused("Attach up to 8 files, 20 MB total.") }
                    uploads.append(Remote.Upload(name: "Photo-\(uploads.count + 1).jpg", bytes: bytes))
                } catch { remote.notice = error.localizedDescription }
            }
        }
        #endif
        .onDisappear { fetchID = UUID() }
        .onChange(of: showComposer) { remote.interacted() }
    }

    nonisolated private static func importFiles(_ urls: [URL], addingTo files: [Remote.Upload]) throws -> [Remote.Upload] {
        var result = files
        var remaining = files.reduce(20 * 1024 * 1024, { $0 - $1.bytes.count })
        let limit = LinkError.refused("Attach up to 8 files, 20 MB total.")
        guard result.count + urls.count <= 8 else { throw limit }
        for url in urls {
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            guard try handle.seekToEnd() <= remaining else { throw limit }
            try handle.seek(toOffset: 0)
            let bytes = try handle.read(upToCount: remaining + 1) ?? Data()
            remaining -= bytes.count
            guard remaining >= 0 else { throw limit }
            result.append(Remote.Upload(name: url.lastPathComponent, bytes: bytes))
        }
        return result
    }

    private func timeline(_ data: Transcript) -> some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 19) {
                    if data.messages.isEmpty && data.run == nil {
                        Text("No messages yet").foregroundStyle(.secondary)
                    }
                    let source = ChatFiles(remote: remote, thread: chat.id, scope: data.scope)
                    ForEach(data.messages.indices, id: \.self) { index in
                        Turn(message: data.messages[index], source: source)
                    }
                    if let activity = data.activityLabel, !data.computerActive || activity != data.computerAction {
                        HStack(spacing: 9) {
                            ProgressView().controlSize(.small)
                            Text(activity).contentTransition(.opacity)
                        }.font(.subheadline).foregroundStyle(.secondary)
                    }
                    ForEach(data.findings.indices, id: \.self) { index in
                        let finding = data.findings[index]
                        DisclosureGroup {
                            Text(finding.summary).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
                        } label: {
                            Label(finding.title, systemImage: "exclamationmark.shield")
                                .font(.subheadline.weight(.medium))
                                .accessibilityHint(finding.severity)
                        }
                        .padding(14).background(.quaternary, in: .rect(cornerRadius: 16))
                    }
                    if data.allowed && data.remote {
                        ForEach(data.approvals ?? []) { card in
                            ApprovalCard(card: card, busy: busy) { act(.decide(card, $0), on: data) }
                        }
                    }
                    if !data.questions.isEmpty {
                        Questions(data: data, busy: busy, touch: remote.interacted) { act(.answer($0), on: data) }
                            .id("\(data.run ?? "")-\(data.sequence ?? 0)")
                    }
                    Color.clear.frame(height: 19).id("bottom")
                }
                .frame(maxWidth: 760, alignment: .leading)
                .padding(.horizontal, 20).padding(.top, 18)
                .frame(maxWidth: .infinity)
            }
            .defaultScrollAnchor(.bottom, for: .initialOffset)
            .defaultScrollAnchor(following ? .bottom : nil, for: .sizeChanges)
            .scrollDismissesKeyboard(.interactively)
            #if os(iOS)
            .simultaneousGesture(DragGesture(minimumDistance: 20).onEnded { swipe in
                let translation = swipe.translation
                guard width == .compact, translation.width > 76,
                      translation.width > abs(translation.height) * 1.8 else { return }
                editing = false
                dismiss()
            })
            #endif
            .onScrollPhaseChange { _, phase in
                scrolling = phase == .interacting || phase == .decelerating
            }
            .onScrollGeometryChange(for: ChatScroll.self, of: ChatScroll.init) { previous, current in
                if current.nearEnd || (scrolling && previous.height == current.height) {
                    following = current.nearEnd
                }
                // Let someone read a few lines back without immediately covering them with a button.
                if following || current.nearEnd { showJump = false }
                else if current.farFromEnd { showJump = true }
                // Ignore rubber-banding and viewport changes caused by the keyboard or toolbar.
                if current.fits {
                    showHeader = true
                } else if scrolling && previous.height == current.height && previous.position != current.position {
                    showHeader = current.position < previous.position
                } else if !scrolling && current.atEnd && current.hasRoomForHeader {
                    showHeader = false
                }
            }
            .onChange(of: data.messages) { _, _ in
                if following && !scrolling { reader.scrollTo("bottom", anchor: .bottom) }
            }
            .overlay(alignment: .bottomTrailing) {
                if showJump {
                    glassButton("Jump to latest", icon: "arrow.down", diameter: 44) {
                        following = true
                        showJump = false
                        showHeader = false
                        withAnimation(reduceMotion ? nil : .smooth(duration: 0.24)) {
                            reader.scrollTo("bottom", anchor: .bottom)
                        }
                    }
                    .padding(.trailing, 26).padding(.bottom, 10)
                }
            }
        }
    }

    private func composer(_ data: Transcript) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 8) {
                TextField(data.canWrite && data.run != nil ? "Steer the current task…" : "Message Wavefunction",
                          text: draft, axis: .vertical)
                    .lineLimit(2...7).textFieldStyle(.plain).focused($editing).padding(6).disabled(busy)
                Button("Close message input", systemImage: "xmark") {
                    showComposer = false
                }.buttonStyle(.plain).labelStyle(.iconOnly)
                    .frame(width: 34, height: 34).contentShape(Circle())
            }
            if let uploadProgress {
                ProgressView(value: uploadProgress).accessibilityLabel("Uploading attachments")
            }
            ForEach(uploads) { file in
                HStack {
                    Image(systemName: "doc")
                    Text(file.name).lineLimit(1)
                    Spacer()
                    Button("Remove " + file.name, systemImage: "xmark.circle.fill") {
                        uploads.removeAll { $0.id == file.id }
                    }.labelStyle(.iconOnly).disabled(busy)
                }.font(.footnote).padding(.horizontal, 6)
            }
            if let reason = data.sendRestriction {
                HStack {
                    Text(reason).frame(maxWidth: .infinity, alignment: .leading)
                    Button("Check again") { Task { await refresh() } }.disabled(busy)
                }.font(.footnote).padding(.horizontal, 6)
            }
            HStack(spacing: 9) {
                ChatPickers(data: data) { act($0, on: data) }
                    .disabled(busy || data.run != nil || data.models?.isEmpty != false)
                Spacer(minLength: 0)
                if data.models?.isEmpty == false {
                    Menu {
                        Button("Choose files", systemImage: "folder") { chooseFiles = true }
                        #if os(iOS)
                        Button("Choose photo", systemImage: "photo") { choosePhoto = true }
                        #endif
                    } label: {
                        Image(systemName: "paperclip").frame(width: 32, height: 40)
                    }.accessibilityLabel("Attach files").disabled(busy)
                }
                if data.canStop { stop(data) }
                Button(data.run == nil ? "Send" : "Steer", systemImage: "arrow.up") {
                    act(.message(draft.wrappedValue), on: data)
                }
                .labelStyle(.iconOnly).buttonStyle(.glassProminent).buttonBorderShape(.circle)
                .controlSize(.large)
                .disabled(!data.canWrite || busy || draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                          draft.wrappedValue.unicodeScalars.count > 12000)
            }
            .font(.subheadline).padding(.leading, 6)
            if draft.wrappedValue.unicodeScalars.count > 12000 {
                Text("Limit your message to 12,000 characters.").font(.caption).foregroundStyle(.red)
            }
        }
        .padding(12)
        .glassEffect(.regular, in: .rect(cornerRadius: 26))
        .shadow(color: .black.opacity(0.09), radius: 15, y: -3)
        .frame(maxWidth: 790)
        .onAppear { editing = true }
    }

    private func controls(_ data: Transcript) -> some View {
        GlassEffectContainer {
            HStack {
                if data.canStop { stop(data) }
                glassButton("Message Wavefunction", icon: "square.and.pencil", diameter: 56) {
                    showComposer = true
                    if !data.canWrite { Task { await refresh() } }
                }
            }
        }
    }

    private func glassButton(_ title: String, icon: String, diameter: CGFloat, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: diameter * 0.4, weight: .medium))
                .offset(x: icon == "square.and.pencil" ? -1 : 0, y: -1)
                .frame(width: diameter, height: diameter)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: Circle())
        .accessibilityLabel(title)
    }

    private func stop(_ data: Transcript) -> some View {
        Button("Stop task", systemImage: "stop.fill") { act(.stop, on: data) }
            .labelStyle(.iconOnly).buttonStyle(.glass).buttonBorderShape(.circle)
            .controlSize(.large).disabled(busy)
    }

    private func refresh(force: Bool = false) async {
        if force { remote.interacted() }
        let id = UUID()
        fetchID = id
        do {
            let result = try await remote.transcript(thread: chat.id, revision: force ? "" : transcript?.revision ?? "")
            guard !Task.isCancelled, fetchID == id else { return }
            if let result { transcript = result }
            error = nil
        } catch is CancellationError {} catch {
            guard fetchID == id, !Task.isCancelled else { return }
            self.error = error.localizedDescription
        }
    }

    private func act(_ action: Transcript.Action, on data: Transcript) {
        guard !busy, let command = data.command(for: chat.id, action) else { return }
        remote.interacted()
        busy = true
        fetchID = UUID()
        Task {
            defer { uploadProgress = nil; busy = false }
            do {
                if case .message = action {
                    try await remote.perform(command, files: uploads) { uploadProgress = $0 }
                    uploads = []
                } else {
                    try await remote.perform(command)
                }
                if case .message(let text) = action, remote.drafts[chat.id] == text {
                    remote.drafts[chat.id] = nil
                    showComposer = false
                }
                following = true
                showJump = false
                await refresh()
            } catch {
                if remote.phase == .connected {
                    await refresh()
                    remote.notice = remote.reconnecting
                        ? "Connection interrupted. Check the chat before trying again."
                        : error.localizedDescription
                }
            }
        }
    }
}

private struct ChatPickers: View {
    let data: Transcript
    let act: (Transcript.Action) -> Void
    var body: some View {
        Menu {
            ForEach(data.models ?? []) { model in
                Button {
                    act(.model(model.id))
                } label: {
                    if model.selected { Label(model.label, systemImage: "checkmark") }
                    else { Text(model.label) }
                    Text(model.provider)
                }
            }
        } label: {
            HStack(spacing: 3) {
                Text(data.model ?? "Wavefunction").lineLimit(1)
                Image(systemName: "chevron.down").font(.caption2)
            }
        }.accessibilityLabel("Model, " + (data.model ?? "Wavefunction"))
        Menu {
            Button("Code", systemImage: "chevron.left.forwardslash.chevron.right") { act(.mode("auto")) }
            Button("Plan", systemImage: "checklist") { act(.mode("plan")) }
            Button("Full access", systemImage: "shield.slash") { act(.mode("full")) }
        } label: {
            HStack(spacing: 3) {
                Text(data.mode == "full" ? "Full access" : data.mode == "plan" ? "Plan" : "Code")
                Image(systemName: "chevron.down").font(.caption2)
            }.fixedSize()
        }.accessibilityHint("Change access mode")
    }
}

private struct ApprovalCard: View {
    let card: Transcript.Card
    var items: [Transcript.Approval] { card.requests }
    let busy: Bool
    let decide: (Bool) -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if items.contains(where: { $0.kind == "irreversible" }) {
                Text("This can’t be undone").bold().foregroundStyle(.red)
            } else { Text("Approval required").bold() }
            if let title = card.title { Text("Helper · " + title).foregroundStyle(.secondary) }
            ForEach(items.indices, id: \.self) { index in
                let item = items[index]
                if let command = item.command {
                    if let danger = item.danger { Text(danger) }
                    if item.kind == "outside_sandbox" || item.outside_sandbox == true {
                        Text("Runs outside the sandbox on your Mac.")
                    }
                    if let reason = item.reason { Text(reason).foregroundStyle(.secondary) }
                    Text(verbatim: command).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                        .background(.quaternary, in: .rect(cornerRadius: 10))
                    if let folder = item.cwd { Text(verbatim: folder).foregroundStyle(.secondary).font(.caption) }
                } else if let description = item.description { Text(verbatim: description) }
            }
            HStack {
                Button("Approve") { decide(true) }.buttonStyle(.glassProminent)
                Button("Decline") { decide(false) }.buttonStyle(.glass)
                if busy { ProgressView() }
            }.disabled(busy)
        }
        .font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
        .padding(16).background(.quaternary, in: .rect(cornerRadius: 18))
    }
}

private struct ChatScroll: Equatable {
    let position: Int
    let height: Int
    let fits: Bool
    let hasRoomForHeader: Bool
    let nearEnd: Bool
    let farFromEnd: Bool
    let atEnd: Bool

    init(_ geometry: ScrollGeometry) {
        // Bars can change the insets without changing the container size.
        // Ignore that movement when deciding which way the user is scrolling.
        let viewport = geometry.containerSize.height - geometry.contentInsets.top - geometry.contentInsets.bottom
        let end = max(0, geometry.contentSize.height - viewport)
        let offset = min(end, max(0, geometry.contentOffset.y + geometry.contentInsets.top))
        position = Int(offset / 8)
        height = Int(viewport)
        fits = end < 1
        // Hiding the header must leave enough content to scroll it back into view.
        hasRoomForHeader = end > 90
        nearEnd = end - offset <= 128
        farFromEnd = end - offset > min(360, max(200, viewport * 0.55))
        atEnd = end - offset < 1
    }
}

private struct Questions: View {
    let data: Transcript
    let busy: Bool
    let touch: () -> Void
    let send: ([String: String]) -> Void
    @State private var answers = [String: String]()

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(data.questions) { group in
                ForEach(group.questions) { question in
                    let key = group.id + ":" + question.id
                    Text(question.title).font(.headline)
                    ForEach(question.options, id: \.label) { option in
                        Button {
                            answers[key] = option.label
                        } label: {
                            HStack {
                                Text(option.label).multilineTextAlignment(.leading)
                                Spacer()
                                if answers[key] == option.label { Image(systemName: "checkmark") }
                            }.padding(5)
                        }.buttonStyle(.glass).disabled(!data.allowed || !data.remote || busy)
                    }
                    if data.allowed && data.remote {
                        TextField("Your answer", text: Binding(get: { answers[key] ?? "" },
                                  set: { answers[key] = String($0.prefix(4000)); touch() }), axis: .vertical)
                            .textFieldStyle(.roundedBorder)
                    }
                }
            }
            if data.allowed && data.remote {
                Button("Send answers") { send(answers) }.buttonStyle(.glassProminent)
                    .disabled(busy || answers.isEmpty)
            } else {
                Text("Continue on your computer.").font(.subheadline).foregroundStyle(.secondary)
            }
        }.padding().background(.quaternary, in: .rect(cornerRadius: 20))
    }
}
