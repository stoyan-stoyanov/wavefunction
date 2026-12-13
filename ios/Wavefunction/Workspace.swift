import SwiftUI

struct Workspace: View {
    static let bottomControlHeight: CGFloat = 56

    private enum Page: Hashable {
        case chat(String)
        case settings
    }

    let remote: Remote
    @State private var columns: NavigationSplitViewVisibility = .all
    @State private var selection: Page?
    @State private var searching = false
    @State private var query = ""
    @State private var archived: Set<String> = []
    @State private var expandedHelpers: Set<String> = []
    @FocusState private var searchFocused: Bool
    #if os(iOS)
    @Environment(\.scenePhase) private var scene
    @Environment(\.horizontalSizeClass) private var width
    private var split: Bool { width == .regular }
    private var sidebarVisible: Bool {
        scene == .active && !remote.reconnecting && (split || selection == nil)
    }
    private var sidebarInterval: Int {
        guard sidebarVisible else { return 0 }
        return remote.projects.contains { $0.chats.contains(where: \.active) } ? 4 : 25
    }
    #else
    private var split: Bool { true }
    #endif

    private var search: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var selected: Chat? {
        guard case let .chat(id) = selection else { return nil }
        return remote.projects.lazy.compactMap { $0.chats.first { $0.id == id } }.first
    }

    var body: some View {
        NavigationSplitView(columnVisibility: $columns) {
            List(selection: $selection) {
                if searching {
                    searchBox
                }
                ForEach(remote.projects) { project in
                    let match = search.isEmpty || project.name.localizedCaseInsensitiveContains(search)
                    if match || project.chats.contains(where: { $0.title.localizedCaseInsensitiveContains(search) }) {
                        group(project, filter: match ? "" : search)
                    }
                }
                if remote.projects.isEmpty && !remote.refreshing {
                    ContentUnavailableView("No projects", systemImage: "folder", description: Text("Open a project on your computer."))
                } else if !search.isEmpty && !remote.projects.contains(where: { project in
                    project.name.localizedCaseInsensitiveContains(search) ||
                    project.chats.contains(where: { $0.title.localizedCaseInsensitiveContains(search) })
                }) {
                    ContentUnavailableView.search(text: search)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(Color.canvas)
            .navigationLinkIndicatorVisibility(.hidden)
            .navigationTitle("Projects")
            #if os(iOS)
            .toolbarTitleDisplayMode(split ? .inline : .inlineLarge)
            #endif
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    Button(searching ? "Close search" : "Search", systemImage: searching ? "xmark" : "magnifyingglass") {
                        withAnimation { searching.toggle(); query = "" }
                        searchFocused = searching
                    }
                }.sharedBackgroundVisibility(.hidden)
            }
            .overlay { if remote.refreshing && remote.projects.isEmpty { ProgressView("Loading projects…") } }
            .refreshable { await remote.refreshProjects() }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Button { selection = .settings } label: {
                    HStack {
                        Label("Settings", systemImage: "gearshape").font(.body.weight(.medium))
                        Spacer()
                        Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.secondary)
                    }
                    .frame(minHeight: Self.bottomControlHeight).contentShape(Rectangle())
                    .padding(.horizontal, 20)
                }
                .buttonStyle(.plain)
                .background(Color.canvas)
            }
            .navigationSplitViewColumnWidth(min: 230, ideal: 266, max: 300)
            .overlay(alignment: .trailing) {
                if split {
                    Rectangle().fill(.secondary.opacity(0.28)).frame(width: 1)
                        .ignoresSafeArea().allowsHitTesting(false)
                }
            }
        } detail: {
            Group {
                if selection == .settings {
                    Preferences(remote: remote)
                } else if let chat = selected {
                    Conversation(remote: remote, chat: chat, split: split).id(chat.id)
                } else {
                    VStack(spacing: 18) {
                        Mark()
                        Text("Choose a chat").font(.title2.bold())
                        Text("Select a conversation from Projects.").foregroundStyle(.secondary)
                    }
                }
            }
            .navigationSplitViewColumnWidth(min: 320, ideal: 390, max: .infinity)
        }
        .navigationSplitViewStyle(.balanced)
        .simultaneousGesture(DragGesture(minimumDistance: 20).onEnded { swipe in
            remote.interacted()
            let translation = swipe.translation
            guard !split, case .chat = selection, translation.width > 76,
                  translation.width > abs(translation.height) * 1.8 else { return }
            selection = nil
        })
        .onChange(of: selection) {
            guard remote.phase == .connected else { return }
            remote.interacted()
            if case let .chat(id) = selection { remote.selectedChat = id }
            else { remote.selectedChat = nil }
        }
        .onChange(of: query) { remote.interacted() }
        #if os(iOS)
        .task(id: sidebarVisible) {
            // Returning from a chat should reveal helpers started while it was open.
            if sidebarVisible && !remote.refreshing && !remote.projects.isEmpty {
                await remote.refreshProjects()
            }
        }
        .task(id: sidebarInterval) {
            let seconds = sidebarInterval
            guard seconds > 0 else { return }
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(seconds)) }
                catch { return }
                if !remote.refreshing { await remote.refreshProjects() }
            }
        }
        .task(id: "\(remote.generation)-\(scene == .active)-\(remote.alerts.enabled)-\(remote.alerts.supported)") {
            guard scene == .active else { return }
            await remote.alerts.checkPermission()
            await remote.alerts.watch(remote)
        }
        .onChange(of: remote.alerts.selection) { _, thread in
            guard let thread else { return }
            remote.alerts.selection = nil
            query = ""
            selection = .chat(thread)
            if selected == nil { Task { await remote.refreshProjects() } }
        }
        #endif
        .onChange(of: remote.projects.flatMap { $0.chats.map(\.id) }, initial: true) { _, ids in
            guard remote.phase == .connected else { return }
            if case let .chat(id) = selection, !ids.contains(id) {
                self.selection = nil
                remote.drafts[id] = nil
            } else if selection == nil, let id = remote.selectedChat, ids.contains(id) {
                selection = .chat(id)
            }
        }
    }

    private var searchBox: some View {
        HStack {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("Search projects and chats", text: $query)
                .textFieldStyle(.plain).focused($searchFocused)
            if !query.isEmpty {
                Button("Clear", systemImage: "xmark.circle.fill") { query = "" }
                    .labelStyle(.iconOnly).buttonStyle(.plain).foregroundStyle(.secondary)
            }
        }
        .padding(10).background(.quaternary, in: .rect(cornerRadius: 13))
        .listRowSeparator(.hidden)
    }

    @ViewBuilder private func group(_ project: Project, filter: String) -> some View {
        let sidebar = project.sidebar(viewing: remote.selectedChat, filter: filter)
        let showArchive = !sidebar.archived.isEmpty && archived.contains(project.id)
        HStack(spacing: 9) {
            Image(systemName: project.symbol).foregroundStyle(project.color).frame(width: 20)
            Text(project.name).font(.headline).lineLimit(1).accessibilityAddTraits(.isHeader)
            if showArchive {
                Text("Archived").font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            if !sidebar.archived.isEmpty {
                Menu {
                    Button {
                        remote.interacted()
                        if !archived.insert(project.id).inserted { archived.remove(project.id) }
                    } label: {
                        Label(showArchive ? "Show active" : "Show archived",
                              image: showArchive ? "MessagesSquare" : "Archive")
                    }
                } label: {
                    Image(systemName: "ellipsis").frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.borderless).foregroundStyle(.secondary)
                .accessibilityLabel("Options for \(project.name)")
            }
        }
        .frame(minHeight: 44).listRowInsets(.vertical, 0)
        .listRowSeparator(.hidden).listRowBackground(Color.clear)
        if project.chats.isEmpty {
            Text("No chats yet").font(.subheadline).foregroundStyle(.secondary).padding(.leading, 29)
        }
        rows(ordered(showArchive ? sidebar.archived : sidebar.active, showAll: showArchive || !search.isEmpty))
    }

    private func rows(_ items: [ChatRow]) -> some View {
        ForEach(items) { row in
            let chat = row.chat
            HStack(spacing: 0) {
                NavigationLink(value: Page.chat(chat.id)) {
                    chatLabel(chat)
                }
                if row.hasPastHelpers {
                    let expanded = expandedHelpers.contains(chat.id)
                    Button {
                        remote.interacted()
                        if !expandedHelpers.insert(chat.id).inserted { expandedHelpers.remove(chat.id) }
                    } label: {
                        Image("Workflow").resizable().frame(width: 16, height: 16)
                            .frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless).foregroundStyle(.secondary)
                    .accessibilityLabel("\(expanded ? "Hide" : "Show") past helpers for \(chat.title)")
                }
            }
            .padding(.leading, 29 + CGFloat(min(max(row.depth - 1, 0), 4)) * 12)
            .listRowSeparator(.hidden).listRowBackground(Color.clear)
            .listRowInsets(.vertical, 4)
        }
    }

    private func chatLabel(_ chat: Chat) -> some View {
        HStack(spacing: 8) {
            if chat.parent_thread_id != nil {
                Image("CornerDownRight").resizable().frame(width: 12, height: 12)
                    .opacity(0.4).accessibilityHidden(true)
            }
            Text(chat.title.isEmpty ? "New chat" : chat.title)
                .font(.body).lineLimit(1)
            Spacer(minLength: 0)
            if chat.status?.hasPrefix("waiting") == true {
                Image(systemName: "exclamationmark.circle").foregroundStyle(.orange)
                    .accessibilityLabel("Needs your input")
            } else if ["running", "queued"].contains(chat.status ?? "") {
                ProgressView().controlSize(.small)
            } else if chat.pinned { Image(systemName: "pin.fill").font(.caption).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
    }

    private struct ChatRow: Identifiable {
        let chat: Chat
        let depth: Int
        let hasPastHelpers: Bool
        var id: String { chat.id }
    }

    private func ordered(_ items: [Chat], showAll: Bool) -> [ChatRow] {
        let byID = Dictionary(uniqueKeysWithValues: items.map { ($0.id, $0) })
        let groups = Dictionary(grouping: items) { chat in
            chat.parent_thread_id.flatMap { byID[$0] == nil ? nil : $0 } ?? ""
        }
        // A running or selected helper keeps its whole chain of parents visible.
        var visible = Set<String>()
        for chat in items where chat.active || chat.pinned || selection == .chat(chat.id) {
            var current: Chat? = chat
            while let row = current, visible.insert(row.id).inserted {
                current = row.parent_thread_id.flatMap { byID[$0] }
            }
        }
        var result = [ChatRow]()
        var pending = (groups[""] ?? []).reversed().map { ($0, 0) }
        while let (next, depth) = pending.popLast() {
            let children = groups[next.id] ?? []
            let past = !showAll && children.contains { !visible.contains($0.id) }
            result.append(ChatRow(chat: next, depth: depth, hasPastHelpers: past))
            for child in children.reversed() where !past || visible.contains(child.id) || expandedHelpers.contains(next.id) {
                pending.append((child, depth + 1))
            }
        }
        return result
    }
}

private extension Project {
    var symbol: String {
        let symbols = [
            "terminal":"terminal", "code":"chevron.left.forwardslash.chevron.right", "globe":"globe",
            "rocket":"paperplane", "app":"macwindow", "box":"shippingbox", "layers":"square.3.layers.3d",
            "database":"cylinder", "server":"server.rack", "shield":"checkmark.shield", "zap":"bolt",
            "gear":"gearshape", "bug":"ladybug", "flask":"flask", "test-tube":"testtube.2",
            "git-branch":"arrow.triangle.branch", "cpu":"cpu", "chip":"memorychip", "file":"doc.text",
            "brush":"paintbrush", "music":"music.note", "palette":"paintpalette", "gamepad":"gamecontroller"
        ]
        let name = icon ?? "folder"
        return symbols[name] ?? (["heart","cloud","camera","key","lock","lightbulb","wrench","book"].contains(name) ? name : "folder")
    }
    var color: Color {
        guard let hex = icon_color?.trimmingCharacters(in: CharacterSet(charactersIn: "#")),
              hex.count == 6, let n = Int(hex, radix: 16) else { return .secondary }
        return Color(red: Double(n >> 16) / 255, green: Double(n >> 8 & 255) / 255, blue: Double(n & 255) / 255)
    }
}

private struct Preferences: View {
    let remote: Remote
    @AppStorage("appearance") private var appearance = "System"

    var body: some View {
        Form {
            Section("Appearance") {
                Picker("Theme", selection: $appearance) {
                    ForEach(["System", "Light", "Dark"], id: \.self) { Text($0) }
                }.pickerStyle(.segmented)
            }
            #if os(iOS)
            NotificationSettings(alerts: remote.alerts)
            #endif
            Section {
                Button(role: .destructive) {
                    remote.end()
                } label: { Label("Disconnect", systemImage: "rectangle.portrait.and.arrow.right") }
            } header: { Text("Connection") } footer: {
                Text(remote.guest ? "Scan a new code to connect again." : "Your device stays paired. Use your passkey to reconnect.")
            }
        }
        .formStyle(.grouped)
        .navigationTitle("Settings")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
    }
}
