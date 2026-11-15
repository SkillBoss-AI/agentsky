// Draws resources/background.tiff, the picture behind the DMG window, at 1x and 2x
// (1x first: electron-builder sizes the window from the first image):
// `swift scripts/render-dmg-background.swift`. The arrow sits between the two icon
// positions in electron-builder.yml's dmg.contents (x 130 and 410, y 190).

import AppKit

let width: CGFloat = 540
let height: CGFloat = 380
let resources = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
  .appendingPathComponent("../resources").standardized

func centered(_ text: String, y: CGFloat, font: NSFont, color: NSColor) {
  let attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color]
  let size = (text as NSString).size(withAttributes: attributes)
  (text as NSString).draw(at: NSPoint(x: (width - size.width) / 2, y: height - y - size.height), withAttributes: attributes)
}

func render(scale: CGFloat) -> NSBitmapImageRep {
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: Int(width * scale), pixelsHigh: Int(height * scale),
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  rep.size = NSSize(width: width, height: height)
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

  NSGradient(starting: NSColor(srgbRed: 0.984, green: 0.984, blue: 0.992, alpha: 1),
             ending: NSColor(srgbRed: 0.945, green: 0.949, blue: 0.965, alpha: 1))!
    .draw(in: NSRect(x: 0, y: 0, width: width, height: height), angle: -90)

  let ink = NSColor(srgbRed: 0.114, green: 0.114, blue: 0.122, alpha: 1)
  let muted = NSColor(srgbRed: 0.431, green: 0.431, blue: 0.451, alpha: 1)
  centered("Drag AgentSky to Applications", y: 36, font: .systemFont(ofSize: 19, weight: .semibold), color: ink)
  centered("Install it once, and it keeps itself up to date.", y: 66, font: .systemFont(ofSize: 12.5), color: muted)
  centered("Then open AgentSky from Applications or Launchpad.", y: 306, font: .systemFont(ofSize: 12.5), color: muted)

  let arrow = NSBezierPath()
  let mid = height - 190
  arrow.move(to: NSPoint(x: 224, y: mid))
  arrow.line(to: NSPoint(x: 314, y: mid))
  arrow.move(to: NSPoint(x: 300, y: mid + 14))
  arrow.line(to: NSPoint(x: 316, y: mid))
  arrow.line(to: NSPoint(x: 300, y: mid - 14))
  arrow.lineWidth = 5
  arrow.lineCapStyle = .round
  arrow.lineJoinStyle = .round
  NSColor(srgbRed: 0.557, green: 0.557, blue: 0.576, alpha: 1).setStroke()
  arrow.stroke()

  NSGraphicsContext.restoreGraphicsState()
  return rep
}

let work = URL(fileURLWithPath: NSTemporaryDirectory())
let one = work.appendingPathComponent("agentsky-dmg-background.png")
let two = work.appendingPathComponent("agentsky-dmg-background@2x.png")
try! render(scale: 1).representation(using: .png, properties: [:])!.write(to: one)
try! render(scale: 2).representation(using: .png, properties: [:])!.write(to: two)
let tiff = resources.appendingPathComponent("background.tiff")
let tiffutil = Process()
tiffutil.executableURL = URL(fileURLWithPath: "/usr/bin/tiffutil")
tiffutil.arguments = ["-cathidpicheck", one.path, two.path, "-out", tiff.path]
try! tiffutil.run()
tiffutil.waitUntilExit()
print(tiff.path)
