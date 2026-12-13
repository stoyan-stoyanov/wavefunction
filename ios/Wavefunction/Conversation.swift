import SwiftUI

struct Conversation: View {
    let remote: Remote
    let chat: Chat
    @State private var transcript: Transcript?
    @State private var error: String?
    @State private var busy = false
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
        .onDisappear { fetchID = UUID() }
        .onChange(of: showComposer) { remote.interacted() }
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
                    .lineLimit(2...7).textFieldStyle(.plain).focused($editing).padding(6)
                Button("Close message input", systemImage: "xmark") {
                    showComposer = false
                }.buttonStyle(.plain).labelStyle(.iconOnly)
                    .frame(width: 34, height: 34).contentShape(Circle())
            }
            if let reason = data.sendRestriction {
                HStack {
                    Text(reason).frame(maxWidth: .infinity, alignment: .leading)
                    Button("Check again") { Task { await refresh() } }.disabled(busy)
                }.font(.footnote).padding(.horizontal, 6)
            }
            HStack(spacing: 9) {
                Group {
                    Image(systemName: "cpu")
                    Text(data.model ?? "Wavefunction").lineLimit(1)
                    Text(data.chat_only == true ? "Chat" : data.mode == "plan" ? "Plan" : "Code")
                }.foregroundStyle(.secondary)
                Spacer()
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
            defer { busy = false }
            do {
                let response = try await remote.request(command).verifiedReply()
                guard response.accepted == true else { throw LinkError.invalid }
                if case .message(let text) = action, remote.drafts[chat.id] == text {
                    remote.drafts[chat.id] = nil
                    showComposer = false
                }
                following = true
                showJump = false
                await refresh()
            } catch {
                if remote.phase == .connected {
                    remote.notice = remote.reconnecting
                        ? "Connection interrupted. Check the chat before trying again."
                        : error.localizedDescription
                }
            }
        }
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
