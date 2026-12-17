import SwiftUI

// Foundation retains inline formatting in each block and supplies the structure
// separately as presentation intents. Text alone only draws the inline part.
struct MarkdownBody: View, Equatable {
    let text: String
    var streaming = false

    struct Block {
        var text: AttributedString
        var heading = 0
        var quote = false
        var indent = 0
        var marker = ""
        var language: String?
        var tableID: Int?
        var rows: [[AttributedString]] = []
        var divider = false
    }

    static func parse(_ text: String) -> [Block] {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("<svg") && trimmed.hasSuffix("</svg>") {
            return [Block(text: AttributedString(trimmed), language: "svg")]
        }
        if trimmed.lowercased().hasPrefix("<!doctype html") || trimmed.lowercased().hasPrefix("<html") {
            return [Block(text: AttributedString(trimmed), language: "html")]
        }
        let parsed = (try? AttributedString(markdown: text)) ?? AttributedString(text)
        var blocks = [Block]()
        for (intent, range) in parsed.runs[\.presentationIntent] {
            var block = Block(text: AttributedString(parsed[range]))
            var ordinal = 1
            var row = 0, column = 0
            for component in intent?.components ?? [] {
                switch component.kind {
                case .header(let level): block.heading = level
                case .blockQuote: block.quote = true
                case .listItem(let index): ordinal = index
                case .unorderedList, .orderedList:
                    if block.marker.isEmpty {
                        block.marker = component.kind == .orderedList ? "\(ordinal)." : "•"
                    }
                    block.indent += 1
                case .thematicBreak: block.divider = true
                case .codeBlock(let language): block.language = language ?? ""
                case .table: block.tableID = component.identity
                case .tableCell(let index): column = index
                case .tableRow(let index): row = index
                default: break
                }
            }
            // Inline images carry alt text. Local images are fetched by their
            // scoped file IDs in the cards below, never from a URL in Markdown.
            for run in block.text.runs {
                if let url = run.imageURL { block.text[run.range].link = url }
                if run.inlinePresentationIntent?.contains(.code) == true {
                    block.text[run.range].font = .system(.callout, design: .monospaced)
                    block.text[run.range].backgroundColor = Color.secondary.opacity(0.12)
                }
            }
            if let id = block.tableID {
                if blocks.last?.tableID != id { blocks.append(Block(text: "", tableID: id)) }
                let i = blocks.count - 1
                while blocks[i].rows.count <= row { blocks[i].rows.append([]) }
                while blocks[i].rows[row].count <= column { blocks[i].rows[row].append("") }
                blocks[i].rows[row][column] = block.text
            } else {
                if block.marker == "•" {
                    let start = String(block.text.characters.prefix(4)).lowercased()
                    if start == "[ ] " || start == "[x] " {
                        block.marker = start == "[ ] " ? "☐" : "☑"
                        block.text = AttributedString(block.text[block.text.index(block.text.startIndex, offsetByCharacters: 4)...])
                    }
                }
                blocks.append(block)
            }
        }
        return blocks.isEmpty && !text.isEmpty ? [Block(text: AttributedString(text))] : blocks
    }

    var body: some View {
        let blocks = Self.parse(text)
        VStack(alignment: .leading, spacing: 10) {
            ForEach(blocks.indices, id: \.self) { index in
                let block = blocks[index]
                if block.divider {
                    Divider().padding(.vertical, 4)
                } else if let language = block.language {
                    let code = String(block.text.characters).trimmingCharacters(in: .newlines)
                    let snippet = CodeBlock(code: code, title: language)
                    #if os(iOS)
                    if !streaming, let visual = Visual(language: language, text: code) {
                        InlineVisual(visual: visual)
                        DisclosureGroup("Source") { snippet }.font(.subheadline)
                    } else { snippet }
                    #else
                    snippet
                    #endif
                } else if !block.rows.isEmpty {
                    table(block.rows)
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        if !block.marker.isEmpty {
                            Text(verbatim: block.marker).foregroundStyle(.secondary).monospacedDigit()
                        }
                        Text(block.text)
                            .font(font(level: block.heading))
                            .lineSpacing(3).textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(block.heading > 0 ? .isHeader : [])
                    }
                    .padding(.top, block.heading > 0 && index > 0 ? 6 : 0)
                    .padding(.leading, CGFloat(max(0, block.indent - 1)) * 17 + (block.quote ? 14 : 0))
                    .overlay(alignment: .leading) {
                        if block.quote { Capsule().fill(.secondary.opacity(0.4)).frame(width: 3) }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func font(level: Int) -> Font {
        switch level {
        case 0: .body
        case 1: .title2.bold()
        case 2: .title3.bold()
        default: .headline
        }
    }

    private func table(_ rows: [[AttributedString]]) -> some View {
        ScrollView(.horizontal) {
            Grid(alignment: .topLeading, horizontalSpacing: 0, verticalSpacing: 0) {
                ForEach(rows.indices, id: \.self) { i in
                    GridRow {
                        ForEach(rows[i].indices, id: \.self) { j in
                            Text(rows[i][j])
                                .font(i == 0 ? .subheadline.weight(.semibold) : .subheadline)
                                .frame(maxWidth: 245, alignment: .leading)
                                .padding(.vertical, 9).padding(.horizontal, 12)
                        }
                    }
                    if i < rows.count - 1 { Divider().gridCellUnsizedAxes(.horizontal) }
                }
            }
            .textSelection(.enabled)
            .background(.quaternary.opacity(0.4), in: .rect(cornerRadius: 12))
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .clipShape(.rect(cornerRadius: 12))
    }
}
