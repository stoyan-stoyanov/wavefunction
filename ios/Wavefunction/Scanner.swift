import SwiftUI
import PhotosUI
import UniformTypeIdentifiers
import Vision
#if os(iOS)
import UIKit
import VisionKit
import AVFoundation
#endif

struct Scanner: View {
    let onScan: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var image: PhotosPickerItem?
    @State private var camera = false
    @State private var error: String?
    @State private var finished = false
    @State private var processing = false

    var body: some View {
        NavigationStack {
            ScrollView {
                scanner
            }
            .scrollBounceBehavior(.basedOnSize)
            .navigationTitle("Scan QR code")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
            }
            .task {
                #if os(iOS) && !targetEnvironment(simulator)
                guard DataScannerViewController.isSupported,
                      await AVCaptureDevice.requestAccess(for: .video) else { return }
                camera = DataScannerViewController.isAvailable
                #endif
            }
            .task(id: image) {
                guard let image else { return }
                await decode(try? await image.loadTransferable(type: Data.self))
            }
        }
        #if os(macOS)
        .frame(width: 390, height: 540)
        #endif
    }

    private var scanner: some View {
        VStack(spacing: 20) {
            ZStack {
                RoundedRectangle(cornerRadius: 28).fill(.black.opacity(0.9))
                Image(systemName: "qrcode.viewfinder").font(.system(size: 84, weight: .thin)).foregroundStyle(.white)
                #if os(iOS)
                if camera {
                    Camera(receive: receive, failed: { camera = false })
                        .clipShape(.rect(cornerRadius: 28))
                }
                #endif
            }.aspectRatio(1, contentMode: .fit).frame(maxWidth: 420)
            if processing {
                ProgressView("Reading QR code…")
            } else if let error {
                Text(error).foregroundStyle(.red).multilineTextAlignment(.center)
            } else {
                Text(camera ? "Point your camera at the QR code on your computer." :
                    "Paste or choose a screenshot of the pairing code from your computer.")
                    .foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
            HStack {
                PhotosPicker(selection: $image, matching: .images) {
                    Label("Choose image", systemImage: "photo")
                }.buttonStyle(.glass)
                #if os(macOS)
                Button("Paste image") {
                    if let data = NSPasteboard.general.data(forType: .png) ?? NSPasteboard.general.data(forType: .tiff) {
                        Task { await decode(data) }
                    } else { error = "Copy a QR image first." }
                }.buttonStyle(.glass)
                #else
                PasteButton(supportedContentTypes: [.image]) { providers in
                    guard let source = providers.first,
                          let type = source.registeredContentTypes.first(where: { $0.conforms(to: .image) })
                    else { error = "Copy a QR image first."; return }
                    source.loadDataRepresentation(forTypeIdentifier: type.identifier) { data, _ in
                        Task { @MainActor in await decode(data) }
                    }
                }
                #endif
            }.controlSize(.large).disabled(processing)
        }.padding(24)
    }

    private func receive(_ text: String) {
        guard !finished else { return }
        guard Pairing(invitation: text) != nil else {
            error = "Use a Wavefunction pairing code from Remote Control."
            return
        }
        finished = true
        onScan(text)
    }

    private func decode(_ data: Data?) async {
        guard let data else { error = "Couldn’t load the image. Try another screenshot."; return }
        error = nil
        processing = true
        defer { processing = false }
        do {
            let result = try await Task.detached(priority: .userInitiated) {
                try Pairing.invitation(in: data)
            }.value
            guard !Task.isCancelled else { return }
            if let result { receive(result) } else { error = "No Wavefunction QR code found. Include the white border." }
        } catch {
            if !Task.isCancelled { self.error = "The QR reader couldn’t process this image. Try another screenshot." }
        }
    }
}

#if os(iOS)
private struct Camera: UIViewControllerRepresentable {
    let receive: (String) -> Void
    let failed: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(parent: self) }
    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])],
                                                qualityLevel: .accurate, isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        Task { @MainActor in
            do { try scanner.startScanning() } catch { failed() }
        }
        return scanner
    }
    func updateUIViewController(_ view: DataScannerViewController, context: Context) {}
    static func dismantleUIViewController(_ view: DataScannerViewController, coordinator: Coordinator) {
        view.stopScanning()
    }

    @MainActor final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let parent: Camera
        init(parent: Camera) { self.parent = parent }
        func dataScanner(_ scanner: DataScannerViewController, didAdd added: [RecognizedItem],
                         allItems: [RecognizedItem]) {
            for case .barcode(let item) in added {
                if let code = item.payloadStringValue { parent.receive(code) }
            }
        }
        func dataScanner(_ scanner: DataScannerViewController,
                         becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
            parent.failed()
        }
    }
}
#endif
