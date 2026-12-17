import Foundation
import Observation

@MainActor @Observable final class Remote {
    enum Phase: Equatable {
        case start, connecting, choice, unlock, passkey, compare(String), connected, suspended, failed(String)
    }
    private(set) var phase = Phase.start
    private(set) var saved: Pairing?
    private(set) var guest = false
    private(set) var reconnecting = false
    private(set) var projects: [Project] = []
    private(set) var supportsMedia = false
    private(set) var refreshing = false
    private(set) var generation = 0
    var drafts: [String: String] = [:]
    var selectedChat: String?
    var notice: String?
    #if os(iOS)
    let alerts = TaskAlerts()
    #endif

    @ObservationIgnored private let passkeys = Passkeys()
    @ObservationIgnored private var channel: Channel?
    @ObservationIgnored private var hello: Reply?
    @ObservationIgnored private var pairing: Pairing?
    @ObservationIgnored private var worker: Task<Void, Never>?
    @ObservationIgnored private var heartbeat: Task<Void, Never>?
    @ObservationIgnored private var sequence = 0
    @ObservationIgnored private var touched = false
    @ObservationIgnored private var longChats = false
    @ObservationIgnored private var lastInput = Date()
    @ObservationIgnored private var lastResponse = Date()
    @ObservationIgnored private var sessionEnd = Date()
    @ObservationIgnored private var foreground = true
    @ObservationIgnored private var outstanding = 0
    @ObservationIgnored private var listingID = UUID()

    init(saved: Pairing? = DeviceStore.load()) { self.saved = saved }

    func scan(_ text: String) {
        guard let invitation = Pairing(invitation: text) else {
            notice = "Use the QR code from Settings → Remote Control on your computer."
            return
        }
        begin(invitation, fresh: true)
    }

    func unlock() {
        touched = true
        if let saved { begin(saved, fresh: false) }
    }

    func forget() {
        do {
            try DeviceStore.forget()
            saved = nil
        } catch { notice = error.localizedDescription }
    }

    private func begin(_ device: Pairing, fresh: Bool, resume: Bool = false) {
        channel?.close()
        channel = nil
        worker?.cancel()
        heartbeat?.cancel()
        hello = nil
        outstanding = 0
        if resume {
            reconnecting = true
        } else {
            phase = .connecting
            notice = nil
        }
        worker = Task {
            let deadline = Date().addingTimeInterval(fresh ? 95 : resume ? 60 : 15)
            var delay = 0.35
            while !Task.isCancelled {
                let link = Channel()
                channel = link
                do {
                    try await link.connect(device)
                    guard channel === link else { return }
                    let first = try await link.exchange().verifiedReply()
                    guard channel === link else { return }
                    if resume {
                        guard first.resumed == true, first.unlocked == true else { throw LinkError.closed }
                        open(link, reply: first, resuming: true)
                        return
                    }
                    guard first.challenge != nil, first.protocol == 1,
                          fresh ? first.once == true && first.credential == nil : first.credential != nil
                    else { throw LinkError.invalid }
                    pairing = device
                    if !fresh, let proof = device.resumeProof(for: first) {
                        let reply = try await link.exchange(Channel.encode(["resumeProof": proof])).verifiedReply()
                        guard channel === link else { return }
                        guard reply.unlocked == true, reply.sessionID == device.sessionID else { throw LinkError.invalid }
                        guest = false
                        open(link, reply: reply, resuming: true)
                        return
                    }
                    hello = first
                    phase = fresh ? .choice : .unlock
                    if !fresh {
                        if foreground { authorize(once: false) }
                        else { suspend() }
                    }
                    return
                } catch {
                    link.close()
                    guard channel === link, !Task.isCancelled else { return }
                    if case LinkError.offline = error, Date() < deadline {
                        try? await Task.sleep(for: .seconds(delay))
                        delay = min(delay * 2, 3)
                        continue
                    }
                    end(error.localizedDescription)
                    return
                }
            }
        }
    }

    func authorize(once: Bool) {
        guard let link = channel, let hello, let device = pairing,
              phase == .choice || phase == .unlock else { return }
        let fresh = phase == .choice
        guard fresh || !once else { return }
        phase = once ? .connecting : .passkey
        notice = nil
        worker = Task {
            var body: [String: Any] = ["once": true]
            if !once {
                do {
                    body = ["credential": try await passkeys.credential(hello)]
                    if hello.rolling == true { body["remember"] = true }
                } catch {
                    guard channel === link else { return }
                    phase = fresh ? .choice : .unlock
                    notice = "Passkey unavailable or cancelled. Try again."
                    return
                }
            }
            guard channel === link else { return }
            do {
                var reply = try await link.exchange(Channel.encode(body)).verifiedReply()
                guard channel === link else { return }
                if fresh {
                    guard let code = reply.compare, code.utf8.count == 6,
                          code.utf8.allSatisfy({ (48...57).contains($0) }) else { throw LinkError.invalid }
                    phase = .compare(code)
                    reply = try await link.exchange(seconds: 120).verifiedReply()
                    guard channel === link else { return }
                    guard let route = once ? reply.resume : reply.paired, let key = reply.secret,
                          reply.unlocked == true,
                          let rotated = Pairing(route: route, pin: device.pin, secret: key)
                    else { throw LinkError.invalid }
                    pairing = rotated
                }
                guard reply.unlocked == true else { throw LinkError.invalid }
                if !once, var current = pairing {
                    current.sessionID = reply.sessionID
                    current.sessionKey = reply.sessionKey
                    try DeviceStore.save(current)
                    pairing = current
                    saved = current
                }
                guest = once
                open(link, reply: reply, resuming: false)
            } catch {
                if channel === link { end(error.localizedDescription) }
            }
        }
    }

    private func open(_ link: Channel, reply: Reply, resuming: Bool) {
        hello = nil
        sequence = 0
        longChats = reply.longChats == true
        // The desktop owns the inactivity deadline across channels and app launches.
        if reply.sessionID != nil {
            sessionEnd = .distantFuture
        } else if !resuming {
            lastInput = Date()
            sessionEnd = Date().addingTimeInterval(1800)
        }
        lastResponse = Date()
        phase = .connected
        reconnecting = false
        generation += 1
        heartbeat = Task {
            await refreshProjects()
            while !Task.isCancelled, channel === link {
                try? await Task.sleep(for: .seconds(guest ? 4 : 25))
                guard channel === link, foreground else { continue }
                await checkConnection()
            }
        }
    }

    func interacted() {
        guard phase == .connected, foreground else { return }
        if guest { lastInput = Date() }
        else { touched = true }
    }

    private var expired: Bool { Date() >= sessionEnd || (guest && Date().timeIntervalSince(lastInput) >= 300) }

    // Keep only navigation and drafts while authenticating the replacement channel.
    private func suspend() {
        phase = .suspended
        channel?.close()
        channel = nil
        heartbeat?.cancel()
        passkeys.cancel()
        hello = nil
        listingID = UUID()
        refreshing = false
        projects = []
        notice = nil
    }

    private func renewSession() {
        guard !guest, let saved, pairing == saved else {
            end("Session expired. Connect again to continue.")
            return
        }
        suspend()
        if foreground { begin(saved, fresh: false) }
    }

    func setActive(_ active: Bool) {
        if active && !foreground { touched = true }
        foreground = active
        guard active else { return }
        if phase == .suspended { unlock(); return }
        guard phase == .connected else { return }
        // The desktop closes a silent remembered channel after two minutes.
        if expired || (!guest && Date().timeIntervalSince(lastResponse) >= 120) {
            renewSession()
        } else if reconnecting, channel == nil, let pairing {
            begin(pairing, fresh: false, resume: true)
        } else {
            Task { await checkConnection() }
        }
    }

    private func checkConnection() async {
        if expired { renewSession(); return }
        guard !reconnecting, outstanding == 0,
              Date().timeIntervalSince(lastResponse) > (guest ? 3 : 20) else { return }
        _ = try? await request(["op": "ping"])
    }

    func request(_ body: [String: Any]) async throws -> Data {
        guard let link = channel, phase == .connected, !reconnecting else { throw CancellationError() }
        if expired { renewSession(); throw CancellationError() }
        var command = body
        command["id"] = sequence + 1
        let ping = body["op"] as? String == "ping"
        let large = longChats && body["op"] as? String == "chat"
        if large { command["longChats"] = true }
        if touched && pairing?.sessionID != nil { command["active"] = true }
        // Reject an oversize message before consuming a request number.
        let encoded = try Channel.encode(command)
        if command["active"] != nil { touched = false }
        sequence += 1
        outstanding += 1
        defer { if channel === link { outstanding -= 1 } }
        do {
            let data = try await link.exchange(encoded, seconds: ping ? 5 : (large ? 100 : 15))
            guard channel === link else { throw CancellationError() }
            lastResponse = Date()
            _ = try data.verifiedReply()
            return data
        } catch {
            guard channel === link else { throw CancellationError() }
            if case LinkError.refused = error { throw error }
            if case LinkError.offline = error, !guest {
                // The peer may have received the request. Never replay it.
                renewSession()
            } else if case LinkError.offline = error, guest, let pairing, !expired {
                reconnecting = true
                link.close()
                channel = nil
                heartbeat?.cancel()
                if foreground { begin(pairing, fresh: false, resume: true) }
            } else {
                end(error.localizedDescription)
            }
            throw error
        }
    }

    struct Upload: Identifiable {
        let id = UUID()
        let name: String
        let bytes: Data
    }

    func perform(_ command: [String: Any], files: [Upload] = [], progress: (Double) -> Void = { _ in }) async throws {
        guard let owner = channel else { throw LinkError.offline }
        var body = command
        if !files.isEmpty {
            let batch = UUID().uuidString
            let total = files.reduce(0, { $0 + $1.bytes.count })
            var sent = 0
            guard files.count <= 8, total <= 20 * 1024 * 1024,
                  let op = command["op"] as? String, op == "send" || op == "steer" else { throw LinkError.invalid }
            body["batch"] = batch
            var part = body
            part["op"] = "upload"
            part["text"] = nil
            progress(0)
            let step = 18 * 1024
            for (index, file) in files.enumerated() {
                part["index"] = index
                part["name"] = file.name
                part["size"] = file.bytes.count
                for offset in stride(from: 0, to: max(1, file.bytes.count), by: step) {
                    guard channel === owner else { throw LinkError.offline }
                    part["offset"] = offset
                    part["chunk"] = file.bytes[offset..<min(file.bytes.count, offset + step)].base64EncodedString()
                    guard try await request(part).verifiedReply().accepted == true else { throw LinkError.invalid }
                    sent += min(step, file.bytes.count - offset)
                    progress(Double(sent) / Double(max(1, total)))
                }
            }
        }
        guard channel === owner else { throw LinkError.offline }
        var reply = try await request(body).verifiedReply()
        if reply.challenge != nil {
            guard let op = body["op"] as? String, op == "approve" || op == "configure" else { throw LinkError.invalid }
            do { body["credential"] = try await passkeys.credential(reply) }
            catch {
                let fallback = op == "approve" ? "Review the request on your Mac." : "Change access on your Mac."
                throw LinkError.refused("Verification cancelled or unavailable. " + fallback)
            }
            guard channel === owner else { throw LinkError.offline }
            reply = try await request(body).verifiedReply()
        }
        guard reply.accepted == true else { throw LinkError.invalid }
    }

    func transcript(thread: String, revision: String = "") async throws -> Transcript? {
        var body: [String: Any] = ["op": "chat", "thread": thread, "revision": revision]
        if supportsMedia { body["rich"] = true }
        let data = try await request(body)
        if try data.decoded(Reply.self).unchanged == true { return nil }
        return try data.decoded(Transcript.self)
    }

    func refreshProjects() async {
        let token = UUID()
        listingID = token
        refreshing = true
        defer { if listingID == token { refreshing = false } }
        do {
            var pages = [Listing]()
            var offset = 0
            while true {
                let page = try await request(["op": "list", "offset": offset]).decoded(Listing.self)
                guard listingID == token else { return }
                pages.append(page)
                guard let next = page.next, next > offset else { break }
                offset = next
            }
            supportsMedia = pages.first?.media == true
            let updated = Listing.group(pages)
            if updated != projects { projects = updated }
            #if os(iOS)
            alerts.supported = pages.first?.notifications == true
            #endif
        } catch is CancellationError {} catch {
            if listingID == token && !reconnecting && phase == .connected { notice = error.localizedDescription }
        }
    }

    func end(_ reason: String? = nil) {
        let link = channel
        let disconnect = reason == nil && phase == .connected && !reconnecting
        if reason == nil, !guest, var current = saved, current == pairing, current.sessionID != nil {
            current.sessionID = nil
            current.sessionKey = nil
            do {
                try DeviceStore.save(current)
                saved = current
            } catch {
                notice = error.localizedDescription
                return
            }
        }
        touched = false
        let next = sequence + 1
        channel = nil
        if disconnect, let link {
            Task {
                _ = try? await link.exchange(Channel.encode(["op": "disconnect", "id": next]), seconds: 2)
                link.close()
            }
        } else { link?.close() }
        worker?.cancel()
        worker = nil
        heartbeat?.cancel()
        heartbeat = nil
        passkeys.cancel()
        listingID = UUID()
        #if os(iOS)
        alerts.supported = false
        alerts.reset()
        #endif
        projects = []
        supportsMedia = false
        drafts = [:]
        selectedChat = nil
        pairing = nil
        hello = nil
        guest = false
        reconnecting = false
        notice = nil
        phase = reason.map(Phase.failed) ?? .start
    }
}

@MainActor struct ChatFiles {
    let remote: Remote
    let thread, scope: String

    private struct Part: Decodable {
        let data: Data
        let total: Int?
    }

    func read(_ file: Transcript.File, preview: Bool = false, receive: (Data) throws -> Void) async throws {
        let generation = remote.generation
        var offset = 0
        var size = file.size
        repeat {
            try Task.checkCancellation()
            guard remote.generation == generation else { throw LinkError.offline }
            let part = try await remote.request([
                "op": "file", "thread": thread, "scope": scope, "file": file.id,
                "offset": offset, "preview": preview
            ]).decoded(Part.self)
            try Task.checkCancellation()
            if file.web == true, !preview {
                guard let total = part.total, total > 0, total <= 25 * 1024 * 1024,
                      offset == 0 || size == total else { throw LinkError.invalid }
                size = total
            }
            guard preview || (part.data.count <= size - offset && (!part.data.isEmpty || size == 0))
            else { throw LinkError.invalid }
            try receive(part.data)
            offset += part.data.count
        } while !preview && offset < size
    }
}
