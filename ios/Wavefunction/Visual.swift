#if os(iOS)
import SwiftUI
import WebKit

struct Visual: Equatable {
    let format: String
    let text: String
    static func supports(_ language: String) -> Bool {
        ["html", "htm", "svg", "mermaid", "mmd"].contains(language.lowercased())
    }
    init?(language: String, text: String) {
        guard Self.supports(language), !text.isEmpty else { return nil }
        switch language.lowercased() {
        case "html", "htm": format = "html"
        case "svg": format = "svg"
        default: format = "mmd"
        }
        self.text = text
    }
    var title: String { format == "mmd" ? "Diagram" : format.uppercased() + " preview" }
}

struct InlineVisual: View {
    let visual: Visual
    @State private var expanded = false
    @State private var visible = false

    var body: some View {
        Button { expanded = true } label: {
            VStack(spacing: 0) {
                HStack {
                    Label(visual.title, systemImage: "chart.xyaxis.line")
                    Spacer()
                    Image(systemName: "arrow.up.left.and.arrow.down.right").foregroundStyle(.secondary)
                }
                .font(.subheadline.weight(.medium)).padding(14)
                Color.clear.frame(height: 240)
                    .overlay { if visible { VisualView(visual: visual).allowsHitTesting(false) } }
                    .onScrollVisibilityChange(threshold: 0.01) { visible = $0 }
            }
            .background(.quaternary.opacity(0.65)).clipShape(.rect(cornerRadius: 16))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel(visual.title)
        .sheet(isPresented: $expanded) { FileSheet(visual: visual) }
    }
}

struct VisualView: View {
    let visual: Visual
    var expanded = false
    @State private var interactive = false
    var body: some View {
        VStack(spacing: 0) {
            if expanded && visual.format == "html" && visual.text.localizedCaseInsensitiveContains("<script") {
                Toggle("Run embedded scripts offline", isOn: $interactive)
                    .font(.subheadline).padding()
            }
            IsolatedPreview(visual: visual, interactive: interactive)
                .id(interactive)
        }
    }
}

// Never give a preview a local base URL, persistent cookies, a native bridge,
// or access to the paired connection. Scripts in HTML require an explicit tap
// and run only inside a sandboxed, opaque-origin frame.
private struct IsolatedPreview: UIViewRepresentable {
    let visual: Visual
    let interactive: Bool

    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = interactive
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.scrollView.showsHorizontalScrollIndicator = false
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        guard context.coordinator.visual != visual else { return }
        context.coordinator.visual = visual
        let policy = "default-src 'none'; base-uri 'none'; form-action 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; " +
            (interactive ? "script-src 'unsafe-inline'; frame-src 'self' about:;" : "")
        let header = """
        <!doctype html><meta http-equiv="Content-Security-Policy" content="\(policy)">
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=6">
        <meta name="referrer" content="no-referrer">
        <style>body{margin:0;background:white;color:#18181b;font:15px -apple-system}
        img,iframe,#diagram{border:none;display:block;width:100%;height:100vh;object-fit:contain}
        #diagram{display:grid;place-items:center}#diagram svg{width:100%;height:100%;max-height:100vh}</style>
        """
        let content: String
        switch visual.format {
        case "mmd": content = "<div id='diagram'>Rendering diagram…</div>"
        case "svg": content = "<img src='data:image/svg+xml;base64,\(Data(visual.text.utf8).base64EncodedString())'>"
        default:
            if interactive {
                let escaped = visual.text.replacingOccurrences(of: "&", with: "&amp;")
                    .replacingOccurrences(of: "\"", with: "&quot;")
                content = "<iframe sandbox='allow-scripts' srcdoc=\"\(escaped)\"></iframe>"
            } else {
                content = visual.text
            }
        }
        view.loadHTMLString(header + content, baseURL: nil)
    }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
        var visual: Visual?
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let target = action.request.url?.absoluteString
            decisionHandler(target == "about:blank" || target == "about:srcdoc" ? .allow : .cancel)
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard let visual, visual.format == "mmd" else { return }
            Task {
                do {
                    guard let url = Bundle.main.url(forResource: "mermaid.min", withExtension: "js")
                    else { throw LinkError.invalid }
                    let renderer = try String(contentsOf: url, encoding: .utf8)
                    _ = try await webView.evaluateJavaScript(renderer + "\n;void 0", contentWorld: .defaultClient)
                    guard self.visual == visual else { return }
                    _ = try await webView.callAsyncJavaScript("""
                        mermaid.initialize({startOnLoad:false, securityLevel:'strict', theme:'neutral',
                                            suppressErrorRendering:true, maxEdges:500});
                        const result = await mermaid.render('chart', source);
                        document.getElementById('diagram').innerHTML = result.svg;
                        """, arguments: ["source": visual.text], contentWorld: .defaultClient)
                } catch {
                    guard self.visual == visual else { return }
                    _ = try? await webView.evaluateJavaScript(
                        "document.getElementById('diagram').textContent='Couldn’t render this diagram.'",
                        contentWorld: .defaultClient)
                }
            }
        }
    }
}
#endif
