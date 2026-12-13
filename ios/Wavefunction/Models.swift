import Foundation

struct Project: Decodable, Identifiable, Equatable {
    let id: String
    let name: String
    var icon: String?
    var icon_color: String?
    var chats: [Chat] = []
    enum CodingKeys: CodingKey { case id, name, icon, icon_color }

    func sidebar(viewing: String?, filter: String) -> (active: [Chat], archived: [Chat]) {
        // A finished helper is archived independently of its parent. Classify
        // descendants before applying search, which can hide their parent.
        let byID = Dictionary(uniqueKeysWithValues: chats.map { ($0.id, $0) })
        let children = Dictionary(grouping: chats, by: \.parent_thread_id)
        var hidden = Set<String>()
        var pending = chats.filter(\.archived)
        while let chat = pending.popLast() {
            if hidden.insert(chat.id).inserted {
                pending.append(contentsOf: children[chat.id] ?? [])
            }
        }
        func withParents(_ ids: [String]) -> Set<String> {
            var result = Set<String>()
            for id in ids {
                var current = byID[id]
                while let chat = current, result.insert(chat.id).inserted {
                    current = chat.parent_thread_id.flatMap { byID[$0] }
                }
            }
            return result
        }
        let viewingPath = withParents(viewing.map { [$0] } ?? [])
        let matches = filter.isEmpty ? chats : chats.filter { $0.title.localizedCaseInsensitiveContains(filter) }
        let archive = withParents(matches.filter { hidden.contains($0.id) }.map(\.id))
        let active = matches.filter { !hidden.contains($0.id) || viewingPath.contains($0.id) }
        return (active, chats.filter { archive.contains($0.id) })
    }
}

struct Chat: Decodable, Identifiable, Hashable {
    let id: String
    let title: String
    let project_id, project, parent_thread_id, status: String?
    let pinned, archived: Bool
    var active: Bool { status == "running" || status == "queued" || status?.hasPrefix("waiting") == true }

    enum CodingKeys: CodingKey { case id, title, project_id, project, parent_thread_id, status, pinned, archived }
    init(from decoder: Decoder) throws {
        let data = try decoder.container(keyedBy: CodingKeys.self)
        func flag(_ field: CodingKeys) -> Bool {
            // SQLite sidebar rows can expose integer flags.
            (try? data.decode(Bool.self, forKey: field)) ?? ((try? data.decode(Int.self, forKey: field)) == 1)
        }
        id = try data.decode(String.self, forKey: .id)
        title = try data.decode(String.self, forKey: .title)
        project_id = try data.decodeIfPresent(String.self, forKey: .project_id)
        project = try data.decodeIfPresent(String.self, forKey: .project)
        parent_thread_id = try data.decodeIfPresent(String.self, forKey: .parent_thread_id)
        status = try data.decodeIfPresent(String.self, forKey: .status)
        pinned = flag(.pinned)
        archived = flag(.archived)
    }
}

struct Listing: Decodable {
    let notifications: Bool?
    let media: Bool?
    let projects: [Project]?
    let chats: [Chat]
    let next: Int?

    static func group(_ pages: [Listing]) -> [Project] {
        var result = [Project]()
        var index = [String: Int]()
        for project in pages.flatMap({ $0.projects ?? [] }) where index[project.id] == nil {
            index[project.id] = result.count
            result.append(project)
        }
        var seen = Set<String>()
        for chat in pages.flatMap(\.chats) where seen.insert(chat.id).inserted {
            let id = chat.project_id ?? chat.project ?? ""
            if index[id] == nil {
                index[id] = result.count
                result.append(Project(id: id, name: chat.project ?? "Unassigned"))
            }
            if let i = index[id] { result[i].chats.append(chat) }
        }
        return result
    }
}

struct AlertPage: Decodable {
    struct Item: Decodable { let thread, kind: String }
    let cursor: String
    let items: [Item]
}

struct Transcript: Decodable {
    struct File: Decodable, Equatable, Identifiable {
        let id, name: String
        let size: Int
        let web: Bool?
        var suffix: String { (name as NSString).pathExtension.lowercased() }
        var picture: Bool { ["png", "jpeg", "jpg", "gif", "webp", "bmp", "avif", "heic", "heif"].contains(suffix) }
        var detail: String {
            web == true ? "Web image" : ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file)
        }
    }
    struct Message: Decodable, Equatable {
        let role, text: String
        let files: [File]?
        let screen: File?
    }
    struct Model: Decodable, Identifiable {
        let id, label, provider: String
        let selected: Bool
    }
    struct Approval: Decodable {
        let kind, description, command, cwd, reason, danger: String?
        let outside_sandbox: Bool?
    }
    let models: [Model]?
    struct Card: Decodable, Identifiable {
        let target: String
        let title: String?
        let sequence: Int
        let requests: [Approval]
        var id: String { target + ":" + String(sequence) }
    }
    let approvals: [Card]?
    struct Finding: Decodable { let title, severity, summary: String }
    struct Group: Decodable, Identifiable {
        struct Question: Decodable, Identifiable {
            struct Option: Decodable { let label: String }
            let id, title: String
            let options: [Option]
        }
        let id: String
        let questions: [Question]
    }
    struct Event: Decodable {
        struct Detail: Decodable { let id, tool: String? }
        let event_type: String
        let payload: Detail
    }

    let revision, scope, mode: String
    let messages: [Message]
    let screen: File?
    let screen_run: String?
    let questions: [Group]
    let findings: [Finding]
    let status, run, latest, model: String?
    let sequence: Int?
    let remote, view_only, control: Bool
    let chat_only: Bool?
    let compacting: Bool?
    let activity: [Event]?

    // Earlier desktops included a finished frame in the message list.
    var computerFrame: File? { screen ?? messages.reversed().compactMap(\.screen).first }
    var computerActive: Bool {
        guard let run else { return false }
        if status == "waiting_computer" { return true }
        return screen != nil && (screen_run == nil || screen_run == run)
    }

    var allowed: Bool { control && !view_only }
    var hasFiles: Bool { !view_only && chat_only != true }
    var canStop: Bool { allowed && run != nil && (hasFiles || remote) }
    var canWrite: Bool { allowed && (run == nil || (remote && status == "running")) }

    var sendRestriction: String? {
        if !control { return "Enable control for this device in Remote Control on your Mac." }
        if view_only { return "Restore this chat or continue in its parent chat." }
        if canWrite { return nil }
        if !questions.isEmpty { return "Answer the pending question before sending." }
        return "You can send this draft when the current task finishes."
    }

    var computerAction: String? {
        guard run != nil else { return nil }
        if status == "waiting_computer" { return "Waiting for you on the Mac" }
        for event in (activity ?? []).reversed() where event.event_type == "tool_started" {
            switch event.payload.tool {
            case "computer_screenshot": return "Looking at the screen"
            case "computer_click", "computer_double_click": return "Clicking"
            case "computer_type": return "Typing"
            case "computer_key": return "Pressing keys"
            case "computer_scroll": return "Scrolling"
            case "computer_drag": return "Dragging"
            case "computer_move": return "Moving the pointer"
            case "computer_wait": return "Waiting for the page"
            default: return nil
            }
        }
        return nil
    }

    var activityLabel: String? {
        guard run != nil else { return nil }
        if status == "queued" { return "Queued" }
        if status?.hasPrefix("waiting") == true { return "Waiting for you" }
        if compacting == true { return "Compacting conversation" }
        var finished = Set<String>()
        for event in (activity ?? []).reversed() {
            switch event.event_type {
            case "tool_completed", "tool_failed": finished.insert(event.payload.id ?? "")
            case "model_call_started": return "Thinking"
            case "model_retry": return "Retrying the model"
            case "summarization_started": return "Compacting conversation"
            case "summarization_finished", "summarization_failed": return "Working"
            case "tool_started":
                if finished.contains(event.payload.id ?? "") { continue }
                switch event.payload.tool {
                case "edit_file", "write_file": return "Editing files"
                case "read_file": return "Reading files"
                case "find_files", "search_files": return "Searching the code"
                case "run_command": return "Running a command"
                case "calculator": return "Calculating"
                case "web_search": return "Searching the web"
                default: return computerAction ?? "Working"
                }
            default: continue
            }
        }
        return "Working"
    }

    enum Action {
        case message(String), stop, answer([String: String]), decide(Card, Bool), model(String), mode(String)
    }

    func command(for thread: String, _ action: Action) -> [String: Any]? {
        guard allowed else { return nil }
        var result: [String: Any] = ["thread": thread, "scope": scope, "sequence": sequence ?? 0]
        if let current = run ?? latest { result["run"] = current }
        switch action {
        case .message(let text):
            guard canWrite, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  text.unicodeScalars.count <= 12000 else { return nil }
            result["op"] = run == nil ? "send" : "steer"
            result["text"] = text
        case .decide(let card, let allow):
            guard remote, run != nil, approvals?.contains(where: { $0.id == card.id }) == true else { return nil }
            result["target"] = card.target
            result["sequence"] = card.sequence
            result["op"] = allow ? "approve" : "decline"
        case .mode(let mode):
            guard run == nil, ["auto", "plan", "full"].contains(mode) else { return nil }
            result["op"] = "configure"
            result["mode"] = mode
        case .model(let choice):
            guard run == nil, models?.contains(where: { $0.id == choice }) == true else { return nil }
            result["op"] = "configure"
            result["choice"] = choice
        case .stop:
            guard canStop else { return nil }
            result["op"] = "stop"
        case .answer(let answers):
            guard remote, run != nil, !questions.isEmpty, sequence != nil else { return nil }
            result["op"] = "answer"
            result["answers"] = answers
        }
        return result
    }
}
