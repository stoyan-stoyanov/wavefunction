import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import PhotosUI
#endif

private extension EnvironmentValues {
    var verticalToolbar: Bool {
        if #available(iOS 27.1, macOS 27.1, *) { return toolbarVerticalEdge != nil }
        return false
    }
}

struct Conversation: View {
    let remote: Remote
    let chat: Chat
    let split: Bool
    @State private var transcript: Transcript?
    @State private var error: String?
    @State private var busy = false
    @State private var uploads = [Remote.Upload]()
    @State private var uploadProgress: Double?
    @State private var chooseFiles = false
    #if os(iOS)
    @State private var images = ChatImages()
    @State private var choosePhoto = false
    @State private var photo: PhotosPickerItem?
    #endif
    @State private var showComposer = false
    @State private var showChanges = false
    @State private var following = true
    @State private var showJump = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var showHeader = true
    @State private var scrollPhase: ScrollPhase = .idle
    @State private var position = ScrollPosition()
    @State private var pendingJump = false
    @State private var headerOrigin: Int?
    @State private var fetchID = UUID()
    @FocusState private var editing: Bool
    @Environment(\.scenePhase) private var scene
    @Environment(\.verticalToolbar) private var verticalToolbar
    @Environment(\.dismiss) private var dismiss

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
        }
        .background(Color.canvas)
        .navigationTitle(split ? chat.title : "")
        #if os(iOS)
        .environment(\.chatImages, images)
        .onChange(of: remote.generation) { images = ChatImages() }
        .onChange(of: transcript?.run) { _, run in
            if split && !remote.refreshing && (run != nil) != chat.active {
                Task { await remote.refreshProjects() }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbarVisibility(split || verticalToolbar ? .visible : .hidden, for: .navigationBar)
        .overlay(alignment: .top) {
            if !split && (showHeader || transcript == nil) {
                compactHeader.transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: showHeader)
        #endif
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) { chatActions }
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

    @ViewBuilder private var chatActions: some View {
        if transcript?.hasFiles == true {
            Button("Changes", systemImage: "doc.text.magnifyingglass") { showChanges = true }
        }
        Button("Refresh", systemImage: "arrow.clockwise") { Task { await refresh(force: true) } }
            .disabled(busy)
    }

    #if os(iOS)
    // A floating header never resizes the scroll view that controls its visibility.
    private var compactHeader: some View {
        HStack(spacing: 10) {
            if !verticalToolbar {
                Button("Projects", systemImage: "chevron.backward") { dismiss() }
                    .buttonStyle(.glass).buttonBorderShape(.circle)
            }
            Text(chat.title.isEmpty ? "New chat" : chat.title)
                .font(.headline).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
            if !verticalToolbar {
                HStack(spacing: 0) { chatActions }
                    .buttonStyle(HeaderButton())
                    .glassEffect(.regular, in: .capsule)
            }
        }
        .labelStyle(.iconOnly).controlSize(.large)
        .padding(.horizontal, verticalToolbar ? 20 : 12).frame(height: verticalToolbar ? 44 : 60)
        .background {
            // The closed Duo reserves a side inset for system indicators.
            Rectangle().fill(.ultraThinMaterial)
                .overlay(alignment: .bottom) { Divider() }
                .ignoresSafeArea(.container, edges: [.top, .horizontal])
        }
    }

    private struct HeaderButton: ButtonStyle {
        func makeBody(configuration: Configuration) -> some View {
            configuration.label.frame(width: 44, height: 44).contentShape(Rectangle())
                .opacity(configuration.isPressed ? 0.5 : 1)
        }
    }
    #endif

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
        ZStack {
            ScrollView {
                // The desktop sends at most 16 messages. Measure the actual Markdown
                // heights even on rotation instead of estimating offscreen rows.
                VStack(alignment: .leading, spacing: 19) {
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
                }
                .frame(maxWidth: 760, alignment: .leading)
                .padding(.horizontal, 20).padding(.top, split ? 18 : verticalToolbar ? 62 : 78)
                .padding(.bottom, 20)
                .frame(maxWidth: .infinity)
            }
            .defaultScrollAnchor(.bottom, for: .initialOffset)
            .defaultScrollAnchor(following ? .bottom : nil, for: .sizeChanges)
            .scrollPosition($position)
            .scrollDismissesKeyboard(.interactively)
            .onScrollPhaseChange { _, phase, context in
                scrollPhase = phase
                if phase == .interacting {
                    remote.interacted()
                    pendingJump = false
                }
                // A release during momentum can override the first scroll command.
                if phase == .idle && pendingJump {
                    pendingJump = false
                    if !ChatScroll(context.geometry).atEnd { position.scrollTo(edge: .bottom) }
                }
                if phase != .interacting { headerOrigin = nil }
            }
            .onScrollGeometryChange(for: ChatScroll.self, of: ChatScroll.init) { previous, current in
                let resized = previous.viewport != current.viewport || previous.end != current.end
                let moved = !pendingJump && !resized && previous.position != current.position
                    && (scrollPhase == .interacting || scrollPhase == .decelerating)
                // Restoring the detail column can briefly lay out the chat at a
                // different width. Keep the last reply visible through that resize.
                if resized && following && scrollPhase == .idle && current.viewport.height > 0 && !current.atEnd {
                    position.scrollTo(edge: .bottom)
                }
                if current.nearEnd || moved {
                    following = current.nearEnd
                }
                // Layout changes (dock, keyboard, images) never summon the jump button.
                if following || current.closeToEnd { showJump = false }
                else if moved && current.position < previous.position && current.farFromEnd { showJump = true }
                guard !split else { return }
                if !current.hasRoomForHeader || current.position <= 1 {
                    showHeader = true
                    headerOrigin = nil
                } else if current.atEnd {
                    showHeader = false
                    headerOrigin = nil
                } else if moved && scrollPhase == .interacting {
                    let origin = headerOrigin ?? previous.position
                    let distance = current.position - origin
                    if showHeader ? distance > 28 : distance < -24 {
                        showHeader.toggle()
                        headerOrigin = current.position
                    } else {
                        headerOrigin = showHeader ? min(origin, current.position) : max(origin, current.position)
                    }
                } else if previous.viewport != current.viewport {
                    headerOrigin = nil
                }
            }
            .scrollEdgeEffectHidden(true, for: .bottom)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            dock(data)
                .overlay(alignment: .topTrailing) {
                    if showJump {
                        glassButton("Jump to latest", icon: "arrow.down", diameter: 44, action: jumpToLatest)
                            .padding(.trailing, 26).offset(y: -54)
                    }
                }
                .padding(.top, 8)
        }
    }

    private func jumpToLatest() {
        remote.interacted()
        following = true
        showJump = false
        showHeader = false
        pendingJump = scrollPhase != .idle
        withAnimation(reduceMotion || pendingJump ? nil : .smooth(duration: 0.24)) {
            position.scrollTo(edge: .bottom)
        }
    }

    @ViewBuilder private func dock(_ data: Transcript) -> some View {
        #if os(iOS)
        ComputerDock(
            data: data,
            source: ChatFiles(remote: remote, thread: chat.id, scope: data.scope),
            composing: showComposer
        ) {
            if showComposer { composer(data) } else { controls(data) }
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.24), value: data.computerActive)
        #else
        if showComposer { composer(data) } else { controls(data) }
        #endif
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
                glassButton("Message Wavefunction", icon: "square.and.pencil", diameter: Workspace.bottomControlHeight) {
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
        if force {
            remote.interacted()
            #if os(iOS)
            images = ChatImages()
            #endif
        }
        let id = UUID()
        fetchID = id
        do {
            let result = try await remote.transcript(thread: chat.id, revision: force ? "" : transcript?.revision ?? "")
            guard !Task.isCancelled, fetchID == id else { return }
            if let result {
                #if os(iOS)
                if let transcript, transcript.scope != result.scope { images = ChatImages() }
                #endif
                transcript = result
            }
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
    let end: Int
    let viewport: CGSize
    let hasRoomForHeader: Bool
    let nearEnd: Bool
    let closeToEnd: Bool
    let farFromEnd: Bool
    let atEnd: Bool

    init(_ geometry: ScrollGeometry) {
        // Bars can change the insets without changing the container size.
        // Ignore that movement when deciding which way the user is scrolling.
        let height = geometry.containerSize.height - geometry.contentInsets.top - geometry.contentInsets.bottom
        viewport = CGSize(width: geometry.containerSize.width, height: height)
        end = Int(max(0, geometry.contentSize.height - height))
        position = min(end, Int(max(0, geometry.contentOffset.y + geometry.contentInsets.top)))
        hasRoomForHeader = end > 60
        let remaining = CGFloat(end - position)
        nearEnd = remaining <= 128
        closeToEnd = remaining <= max(320, geometry.containerSize.height * 0.6)
        farFromEnd = remaining >= max(760, geometry.containerSize.height * 1.5)
        atEnd = remaining <= 4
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
