import Foundation
#if targetEnvironment(simulator)
import CoreImage
#else
import Vision
#endif

extension Pairing {
    static func invitation(in image: Data) throws -> String? {
        #if targetEnvironment(simulator)
        // Vision can't create its inference context on some Simulator runtimes.
        let context = CIContext(options: [.useSoftwareRenderer: true])
        guard let input = CIImage(data: image),
              let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: context,
                                        options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
        else { throw CocoaError(.fileReadCorruptFile) }
        let codes = detector.features(in: input).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
        #else
        let request = VNDetectBarcodesRequest()
        request.symbologies = [.qr]
        try VNImageRequestHandler(data: image).perform([request])
        let codes = request.results?.compactMap(\.payloadStringValue) ?? []
        #endif
        return codes.first { Pairing(invitation: $0) != nil }
    }
}
