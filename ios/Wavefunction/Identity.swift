import AuthenticationServices
import CryptoKit
import Foundation
import Security
#if os(iOS)
import UIKit
#endif

extension Pairing {
    func resumeProof(for hello: Reply) -> String? {
        guard let sessionID, sessionID == hello.sessionID, let sessionKey,
              let key = Data(base64URL: sessionKey), key.count == 32,
              let challenge = hello.challenge else { return nil }
        let message = Data("wavefunction/resume/\(challenge)".utf8)
        let mac = HMAC<SHA256>.authenticationCode(for: message, using: SymmetricKey(data: key))
        return mac.map { String(format: "%02x", $0) }.joined()
    }
}

enum DeviceStore {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "si.wavefunction.remote",
        kSecAttrAccount as String: "desktop"
    ]

    static func load() -> Pairing? {
        var item: CFTypeRef?
        var read = query
        read[kSecReturnData as String] = true
        guard SecItemCopyMatching(read as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return try? data.decoded(Pairing.self)
    }

    static func save(_ pairing: Pairing) throws {
        let attributes: [String: Any] = [
            kSecValueData as String: try JSONEncoder().encode(pairing),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let updated = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if updated == errSecSuccess { return }
        let add = query.merging(attributes) { _, new in new }
        guard updated == errSecItemNotFound, SecItemAdd(add as CFDictionary, nil) == errSecSuccess else {
            throw LinkError.refused("Couldn’t save this pairing. Remove it on the computer and try again.")
        }
    }

    static func forget() throws {
        let result = SecItemDelete(query as CFDictionary)
        guard result == errSecSuccess || result == errSecItemNotFound else {
            throw LinkError.refused("Couldn’t forget this computer. Try again after unlocking your device.")
        }
    }
}

extension Data {
    init?(base64URL: String) {
        let value = base64URL.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        self.init(base64Encoded: value + String(repeating: "=", count: (4 - value.count % 4) % 4))
    }

    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}

@MainActor final class Passkeys: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private var pending: CheckedContinuation<[String: Any], Error>?
    private var controller: ASAuthorizationController?

    func credential(_ hello: Reply) async throws -> [String: Any] {
        guard let raw = hello.challenge, let challenge = Data(base64URL: raw), challenge.count == 32,
              pending == nil else { throw LinkError.invalid }
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: Pairing.host)
        let request: ASAuthorizationRequest
        if let saved = hello.credential {
            guard let id = Data(base64URL: saved) else { throw LinkError.invalid }
            let assertion = provider.createCredentialAssertionRequest(challenge: challenge)
            assertion.allowedCredentials = [ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: id)]
            assertion.userVerificationPreference = .required
            request = assertion
        } else {
            let id = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
            let registration = provider.createCredentialRegistrationRequest(
                challenge: challenge, name: "Wavefunction Remote", userID: id)
            registration.userVerificationPreference = .required
            request = registration
        }
        return try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            let auth = ASAuthorizationController(authorizationRequests: [request])
            controller = auth
            auth.delegate = self
            auth.presentationContextProvider = self
            auth.performRequests()
        }
    }

    func cancel() {
        controller?.cancel()
        pending?.resume(throwing: CancellationError())
        pending = nil
        controller = nil
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        #if os(iOS)
        return UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .compactMap(\.keyWindow).first ?? ASPresentationAnchor()
        #else
        return NSApplication.shared.keyWindow ?? ASPresentationAnchor()
        #endif
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization auth: ASAuthorization) {
        guard self.controller === controller else { return }
        defer { pending = nil; self.controller = nil }
        let response: [String: String]
        let id: String
        if let result = auth.credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration,
           let object = result.rawAttestationObject {
            id = result.credentialID.base64URL
            response = ["clientDataJSON": result.rawClientDataJSON.base64URL,
                        "attestationObject": object.base64URL]
        } else if let result = auth.credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion {
            id = result.credentialID.base64URL
            response = ["clientDataJSON": result.rawClientDataJSON.base64URL,
                        "authenticatorData": result.rawAuthenticatorData.base64URL,
                        "signature": result.signature.base64URL, "userHandle": result.userID.base64URL]
        } else {
            pending?.resume(throwing: LinkError.invalid)
            return
        }
        pending?.resume(returning: ["id": id, "rawId": id, "type": "public-key", "response": response])
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        guard self.controller === controller else { return }
        pending?.resume(throwing: error)
        pending = nil
        self.controller = nil
    }
}
