// Apple Vision OCR for MDoScan's Mac reader (built into macOS, free, runs offline).
// Usage: ocr <image>   prints a first line "#score <n> <orientation>" and then the text, one printed line per output line;
// words on the same printed line (e.g. a table row) are joined by " | ". If the photo reads poorly upright,
// the three other quarter turns are tried and the best is kept.
import Vision
import AppKit

guard CommandLine.arguments.count > 1, let img = NSImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])) else {
  FileHandle.standardError.write("usage: ocr <image>\n".data(using: .utf8)!); exit(2)
}
var rect = CGRect(origin: .zero, size: img.size)
guard let cg = img.cgImage(forProposedRect: &rect, context: nil, hints: nil) else { exit(3) }

func read(_ o: CGImagePropertyOrientation) -> (Double, [String]) {
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  req.usesLanguageCorrection = false
  try? VNImageRequestHandler(cgImage: cg, orientation: o).perform([req])
  var items: [(y: Double, x: Double, h: Double, s: String)] = []
  var score = 0.0, wide = 0.0, total = 0.0
  // in this orientation the image is W x H; upright text gives boxes wider than tall
  let (W, H) = (o == .right || o == .left) ? (Double(cg.height), Double(cg.width)) : (Double(cg.width), Double(cg.height))
  for r in req.results ?? [] {
    guard let t = r.topCandidates(1).first else { continue }
    let b = r.boundingBox
    items.append((1 - b.midY, b.minX, b.height, t.string))
    score += Double(t.confidence) * Double(t.string.count)
    // upright, left-to-right text: wide box, and its top edge runs to the right (upside-down text runs the other way)
    if t.string.count >= 3 { total += 1; if b.width * W > b.height * H && r.topRight.x > r.topLeft.x && r.topLeft.y > r.bottomLeft.y { wide += 1 } }
  }
  if total > 0 { score *= wide / total }   // text read across the lines scores low
  items.sort { $0.y < $1.y }
  var lines: [[(y: Double, x: Double, h: Double, s: String)]] = []
  for it in items {
    if let first = lines.last?.first, abs(first.y - it.y) < first.h * 0.6 { lines[lines.count - 1].append(it) } else { lines.append([it]) }
  }
  return (score, lines.map { $0.sorted { $0.x < $1.x }.map { $0.s }.joined(separator: " | ") })
}

var best = read(.up), bestName = "up"
if best.0 < 150 || best.0 < Double(best.1.joined().count) * 0.8 {
  for (o, n) in [(CGImagePropertyOrientation.right, "right"), (.left, "left"), (.down, "down")] {
    let r = read(o)
    if r.0 > best.0 { best = r; bestName = n }
  }
}
print("#score \(Int(best.0)) \(bestName)")
for l in best.1 { print(l) }
