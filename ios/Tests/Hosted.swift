// Run only via hosted.py. Its private pipe carries the synthetic invitation and comparison.
import Foundation

@main @MainActor struct Hosted {
    static func wait(_ session: Remote, _ condition: () -> Bool) async throws {
        for _ in 0..<350 {
            if condition() { return }
            if case .failed(let message) = session.phase { throw LinkError.refused(message) }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw LinkError.offline
    }

    static func main() async {
        do { try await verify() }
        catch { FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8)); exit(1) }
    }

    static func verify() async throws {
        guard let image = readLine(), let data = Data(base64Encoded: image), let text = try Pairing.invitation(in: data)
        else { throw LinkError.invalid }
        precondition(Pairing(invitation: text + ".") == nil)
        precondition(Pairing(invitation: text.replacingOccurrences(of: Pairing.host, with: "other.invalid")) == nil)
        var remembered = Pairing(invitation: text)!
        remembered.sessionID = "same-device"
        remembered.sessionKey = Data(repeating: 0, count: 32).base64URL
        let challenge = Reply(sessionID: "same-device", challenge: "hello")
        precondition(remembered.resumeProof(for: challenge) == "d8c32cc41bcff394ac1da7fb7d2ef8845918f42a48c6d80bed9a3b2100e03841")
        precondition(remembered.resumeProof(for: Reply(sessionID: "other", challenge: "hello")) == nil)
        let remote = Remote(saved: nil)
        remote.scan(text)
        try await wait(remote) { remote.phase == .choice }
        remote.authorize(once: true)
        try await wait(remote) { if case .compare = remote.phase { return true }; return false }
        guard case let .compare(code) = remote.phase else { throw LinkError.invalid }
        FileHandle.standardOutput.write(Data((code + "\n").utf8))
        try await wait(remote) { remote.projects.count >= 2 }
        let chats = remote.projects.flatMap(\.chats)
        guard let chat = chats.first(where: { $0.title == "Full Access" }),
              let codeChat = chats.first(where: { $0.title == "Welcome to Wavefunction" })
        else { throw LinkError.invalid }
        // The desktop expires silent guest sockets after 12 seconds.
        let generation = remote.generation
        remote.drafts[chat.id] = "Draft on this phone"
        remote.setActive(false)
        try await Task.sleep(for: .seconds(15))
        remote.setActive(true)
        try await wait(remote) { remote.generation > generation && !remote.refreshing }
        guard remote.drafts[chat.id] == "Draft on this phone" else { throw LinkError.invalid }
        // A rejected oversize message must leave the next request ID intact.
        do {
            _ = try await remote.request(["op": "send", "text": String(repeating: "🌊", count: 9000)])
            throw LinkError.invalid
        } catch LinkError.oversized {}
        func read(_ thread: Chat) async throws -> Transcript {
            guard let page = try await remote.transcript(thread: thread.id) else { throw LinkError.invalid }
            return page
        }
        let initial = try await read(chat)
        func alerts(after cursor: String) async throws -> AlertPage {
            try await remote.request(["op": "notifications", "revision": cursor]).decoded(AlertPage.self)
        }
        let start = try await alerts(after: "")
        guard start.items.isEmpty else { throw LinkError.invalid }
        guard initial.mode == "full", initial.sendRestriction == nil, initial.hasFiles,
              initial.models?.contains(where: { $0.selected }) == true,
              let command = initial.command(for: chat.id, .message("fixture: question")),
              let selected = initial.models?.first(where: { $0.selected }) else { throw LinkError.invalid }
        guard initial.command(for: chat.id, .model(selected.id)) != nil else { throw LinkError.invalid }
        try await remote.perform(command, files: [Remote.Upload(name: "from-phone.txt", bytes: Data(repeating: 65, count: 22000))])
        var current = try await read(chat)
        for _ in 0..<25 where current.questions.isEmpty {
            try await Task.sleep(for: .milliseconds(300))
            current = try await read(chat)
        }
        let waiting = try await alerts(after: start.cursor)
        guard waiting.items.contains(where: { $0.thread == chat.id && $0.kind == "input" }) else { throw LinkError.invalid }
        var answers = [String: String]()
        for group in current.questions {
            for q in group.questions { answers[group.id + ":" + q.id] = "Stop here for now" }
        }
        guard let answer = current.command(for: chat.id, .answer(answers)),
              try await remote.request(answer).verifiedReply().accepted == true else { throw LinkError.invalid }
        for _ in 0..<30 {
            current = try await read(chat)
            if current.run == nil { break }
            try await Task.sleep(for: .milliseconds(300))
        }
        let finished = try await alerts(after: waiting.cursor)
        guard finished.items.contains(where: { $0.thread == chat.id && $0.kind == "run_completed" }),
              try await alerts(after: finished.cursor).items.isEmpty,
              current.messages.contains(where: { $0.text.contains("Stop here for now") }) else { throw LinkError.invalid }
        guard current.messages.flatMap({ $0.files ?? [] }).contains(where: { $0.name == "from-phone.txt" && $0.size == 22000 }),
              let reduce = current.command(for: chat.id, .mode("auto")) else { throw LinkError.invalid }
        try await remote.perform(reduce)
        current = try await read(chat)
        guard current.mode == "auto", let prompt = current.command(for: chat.id, .message("fixture: approval")) else { throw LinkError.invalid }
        try await remote.perform(prompt)
        for _ in 0..<30 {
            current = try await read(chat)
            if current.approvals?.isEmpty == false { break }
            try await Task.sleep(for: .milliseconds(300))
        }
        guard let card = current.approvals?.first, card.requests.first?.command == "echo Ran outside the sandbox",
              try await alerts(after: finished.cursor).items.contains(where: { $0.kind == "approval" && $0.thread == chat.id }),
              let approve = current.command(for: chat.id, .decide(card, true)),
              try await remote.request(approve).verifiedReply().challenge != nil,
              let decline = current.command(for: chat.id, .decide(card, false)) else { throw LinkError.invalid }
        // System authentication can suspend heartbeats beyond the normal guest idle limit.
        remote.setActive(false)
        try await Task.sleep(for: .seconds(14))
        remote.setActive(true)
        try await remote.perform(decline)
        current = try await read(codeChat)
        guard current.hasFiles, let edit = current.command(for: codeChat.id, .message("fixture: sensor")),
              try await remote.request(edit).verifiedReply().accepted == true else { throw LinkError.invalid }
        for _ in 0..<30 {
            current = try await read(codeChat)
            if current.run == nil { break }
            try await Task.sleep(for: .milliseconds(300))
        }
        let state = try await remote.request(["op": "changes", "thread": codeChat.id, "scope": current.scope]).verifiedReply()
        guard state.paths?.contains("app.py") == true else { throw LinkError.invalid }
        let diff = try await remote.request(["op": "diff", "path": "app.py", "thread": codeChat.id, "scope": current.scope]).verifiedReply()
        guard diff.diff?.contains("{name[1:]}") == true else { throw LinkError.invalid }
        guard remote.supportsMedia else { throw LinkError.invalid }
        for prompt in ["fixture: files", "fixture: media", "fixture: transcript long"] {
            guard let command = current.command(for: codeChat.id, .message(prompt)),
                  try await remote.request(command).verifiedReply().accepted == true else { throw LinkError.invalid }
            for _ in 0..<30 {
                current = try await read(codeChat)
                if current.run == nil { break }
                try await Task.sleep(for: .milliseconds(300))
            }
        }
        guard let last = current.messages.last, last.text.utf8.count > 350_000,
              last.text.contains("System 30: scrolling verification"),
              last.text.hasSuffix("\n```") else { throw LinkError.invalid }
        let files = current.messages.flatMap { $0.files ?? [] }
        let source = ChatFiles(remote: remote, thread: codeChat.id, scope: current.scope)
        for (name, prefix) in [("dashboard.html", "<!doctype"), ("totals.csv", "region,"),
                               ("report.pdf", "%PDF"), ("chart.png", ""), ("demo.mp4", "")] {
            guard let file = files.first(where: { $0.name == name }) else { throw LinkError.invalid }
            var bytes = Data()
            try await source.read(file) { bytes.append($0) }
            guard bytes.count == file.size, !bytes.isEmpty, bytes.starts(with: prefix.utf8) else { throw LinkError.invalid }
            if file.picture {
                var preview = Data()
                try await source.read(file, preview: true) { preview.append($0) }
                guard preview.starts(with: [0xff, 0xd8]), bytes.starts(with: [0x89, 0x50, 0x4e, 0x47])
                else { throw LinkError.invalid }
            }
        }
        guard let transfers = chats.first(where: { $0.title == "Transfers" }) else { throw LinkError.invalid }
        let history = try await read(transfers)
        let generated = history.messages.flatMap { $0.files ?? [] }.filter(\.picture)
        guard history.mode == "full", history.hasFiles, generated.count == 3, Set(generated.map(\.id)).count == 3,
              let sample = history.messages.first?.files?.first, sample.name == "sample.txt"
        else { throw LinkError.invalid }
        var original = Data()
        let sent = ChatFiles(remote: remote, thread: transfers.id, scope: history.scope)
        for image in generated {
            var bytes = Data()
            try await sent.read(image, preview: true) { bytes.append($0) }
            guard bytes.starts(with: [0xff, 0xd8]) else { throw LinkError.invalid }
        }
        try await sent.read(sample) { original.append($0) }
        guard original == Data(String(repeating: "Wave\n", count: 200_000).utf8) else { throw LinkError.invalid }
        remote.end()
        try await Task.sleep(for: .milliseconds(600))
    }
}
