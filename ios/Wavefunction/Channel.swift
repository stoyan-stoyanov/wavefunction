import Foundation

struct Pairing: Codable, Equatable, Sendable {
    static let host = "remote.wavefunction.si"
    static let prefix = "https://" + host + "/#pair="
    let route: String
    let pin: String
    let secret: String
    var sessionID: String?
    var sessionKey: String?

    init?(invitation: String) {
        guard invitation.hasPrefix(Self.prefix) else { return nil }
        let fields = invitation.dropFirst(Self.prefix.count).split(separator: ".", omittingEmptySubsequences: false)
        guard fields.count == 3 else { return nil }
        self.init(route: String(fields[0]), pin: String(fields[1]), secret: String(fields[2]))
    }

    init?(route: String, pin: String, secret: String) {
        for field in [route, pin, secret] {
            guard field.utf8.count == 64, field.utf8.allSatisfy({
                (48...57).contains($0) || (97...102).contains($0)
            }) else { return nil }
        }
        self.route = route
        self.pin = pin
        self.secret = secret
    }
}

enum LinkError: Error, LocalizedError {
    case offline, unverified, closed, invalid, oversized, refused(String)
    var errorDescription: String? {
        switch self {
        case .offline: "Check that Wavefunction is open and Remote Control is on."
        case .unverified: "Couldn’t verify the computer. Scan a new code."
        case .closed: "The computer ended this session."
        case .invalid: "Unexpected reply. Check that Wavefunction is up to date."
        case .oversized: "The message is too large. Try sending less text."
        case let .refused(text): text
        }
    }
}

struct Reply: Decodable, Sendable {
    var error: String?
    var closed: Bool?
    var rolling: Bool?
    var sessionID: String?
    var sessionKey: String?
    var longChats: Bool?
    var challenge: String?
    var credential: String?
    var once: Bool?
    var `protocol`: Int?
    var compare: String?
    var paired: String?
    var resume: String?
    var secret: String?
    var unlocked: Bool?
    var resumed: Bool?
    var unchanged: Bool?
    var accepted: Bool?
    var pong: Bool?
    var paths: [String]?
    var total: Int?
    var diff: String?
}

// The Go transport blocks on encrypted I/O. One serial queue preserves the
// request/reply order and keeps all network work off the main thread.
final class Channel: @unchecked Sendable {
    private let id = WFCreate()
    private let queue = DispatchQueue(label: "si.wavefunction.remote.tls", qos: .userInitiated)

    func connect(_ pairing: Pairing) async throws {
        let result = await withCheckedContinuation { continuation in
            queue.async { [self] in
                continuation.resume(returning: WFConnect(id, pairing.route, pairing.pin, pairing.secret))
            }
        }
        guard result == 1 else { throw result == 0 ? LinkError.offline : LinkError.unverified }
    }

    static func encode(_ request: [String: Any]) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: request, options: .withoutEscapingSlashes)
        guard data.count < 32768 else { throw LinkError.oversized }
        return String(decoding: data, as: UTF8.self)
    }

    @MainActor func exchange(_ text: String? = nil, seconds: Int32 = 15) async throws -> Data {
        return try await withCheckedThrowingContinuation { continuation in
            queue.async { [self] in
                guard let line = WFExchange(id, text, seconds) else {
                    close()
                    continuation.resume(throwing: LinkError.offline)
                    return
                }
                defer { WFFree(line) }
                continuation.resume(returning: Data(bytes: line, count: strlen(line)))
            }
        }
    }

    func close() { WFClose(id) }
    deinit { close() }
}

extension Data {
    func decoded<T: Decodable>(_ type: T.Type) throws -> T {
        try JSONDecoder().decode(type, from: self)
    }
    func verifiedReply() throws -> Reply {
        let value = try decoded(Reply.self)
        if value.closed == true { throw LinkError.closed }
        if let message = value.error { throw LinkError.refused(message) }
        return value
    }
}
