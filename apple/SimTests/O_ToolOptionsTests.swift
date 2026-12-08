import XCTest

/// The options of a tool on the bar, in Mobile Safari with one finger. The first pen button,
/// pressed again, opens its options: blue and the thickest size are chosen, and a wavy line is
/// written over the first paragraph. The eraser, pressed twice, opens its own: "Part of a stroke"
/// and a large size. One pass across the middle of the line leaves ink on both sides of the pass
/// and none under it. After a reload the line is still blue and still cut. The test reads the
/// screen: the page is light, so the blue of the pen is #1f5fd1.
final class O_ToolOptionsTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    if Sim.safari.state != .runningForeground { Sim.safari.activate() }
  }

  override func tearDown() {
    attach(self, name)
  }

  static var web: XCUIElement { Sim.safari.webViews.firstMatch }

  /// A control in the page's layer, by its label.
  static func control(_ label: String) -> XCUIElement {
    web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
  }

  /// Taps a control of the bar or of the options, waking the bar first if it hid itself.
  @discardableResult
  static func tap(_ label: String) -> Bool {
    var c = control(label)
    if !c.waitForExistence(timeout: 5) {
      let handle = control("Show ink tools")
      if handle.exists { handle.tap() }
      c = control(label)
      guard c.waitForExistence(timeout: 5) else { return false }
    }
    if c.isHittable { c.tap() } else { c.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    return true
  }

  /// Opens the options of a bar button: the first press picks its tool when another is in use.
  static func options(of button: String, first sample: String) -> Bool {
    if control(sample).exists { return true }
    guard tap(button) else { return false }
    if control(sample).waitForExistence(timeout: 3) { return true }
    guard tap(button) else { return false }
    return control(sample).waitForExistence(timeout: 8)
  }

  /// Closes the options with a press on their button, as a reader would.
  static func close(_ button: String, _ sample: String) -> Bool {
    tap(button)
    return waitFor(5) { !control(sample).exists }
  }

  static let blue = (0x1f, 0x5f, 0xd1)

  static func isBlue(_ c: (Int, Int, Int)?) -> Bool {
    guard let c else { return false }
    return abs(c.0 - blue.0) <= 40 && abs(c.1 - blue.1) <= 40 && abs(c.2 - blue.2) <= 40
  }

  /// Blue points in a rectangle, one sample per point.
  static func bluePoints(_ s: Shot, in rect: CGRect) -> [CGPoint] {
    var out: [CGPoint] = []
    for y in stride(from: rect.minY, through: rect.maxY, by: 1) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 1) {
        if let (px, py) = s.pixel(CGPoint(x: x, y: y)), isBlue(s.rgb(px, py)) { out.append(CGPoint(x: x, y: y)) }
      }
    }
    return out
  }

  /// One finger along a wave: not straight, so it stays a drawing over the text.
  static func wave(from x0: CGFloat, to x1: CGFloat, at y: CGFloat) throws {
    let path: [NSValue] = (0...40).map { i in
      let x = x0 + (x1 - x0) * CGFloat(i) / 40
      return NSValue(cgPoint: CGPoint(x: x, y: y + 14 * sin(CGFloat(i) / 2.5)))
    }
    var error: NSError?
    if !SynthTouches([path], 1.2, Touch.orientation, &error) {
      throw error ?? NSError(domain: "SimTests", code: 4, userInfo: [NSLocalizedDescriptionKey: "The wave failed."])
    }
  }

  func test01_OptionsColourSizeCuttingEraserAndReload() throws {
    Page.currentPath = "sim.html"
    Page.open("sim.html")
    Page.showWords()
    XCTAssertTrue(Popup.setDraw(true), "Draw on this page did not turn on in the popup")
    XCTAssertTrue(Fingers.write(), "The bar's finger button did not let one finger write")

    // The first pen is in use, so a press on it opens its options.
    XCTAssertTrue(Self.options(of: "Pen, first colour", first: "Blue"), "The pen's options did not open")
    attach(self, "pen options")
    XCTAssertTrue(Self.control("Extra thick").exists, "The pen's options have no sizes")
    Self.tap("Blue")
    Self.tap("Extra thick")
    XCTAssertTrue(Self.close("Pen, first colour", "Blue"), "The pen's options did not close")

    // A wavy line over the first paragraph, well above the marker words.
    guard let r = Page.report(within: 5, where: { $0.word != nil }), let w = r.word else {
      return XCTFail("The marker words are not on the screen")
    }
    let y = w.minY - 75
    let x0: CGFloat = 120
    let x1: CGFloat = 620
    try Self.wave(from: x0, to: x1, at: y)
    let band = CGRect(x: x0 - 20, y: y - 30, width: x1 - x0 + 40, height: 60)
    var drawn: [CGPoint] = []
    let wrote = waitFor(8, poll: 0.5) {
      drawn = Self.bluePoints(Shot(), in: band)
      return drawn.count > 300
    }
    attach(self, "blue line")
    XCTAssertTrue(wrote, "No thick blue line on the page (\(drawn.count) blue points)")

    // The eraser's options: the eraser that cuts, at a large size.
    XCTAssertTrue(Self.options(of: "Eraser", first: "Part of a stroke"), "The eraser's options did not open")
    attach(self, "eraser options")
    Self.tap("Part of a stroke")
    Self.tap("Large")
    XCTAssertTrue(Self.close("Eraser", "Part of a stroke"), "The eraser's options did not close")

    // One pass down the middle of the line.
    let mid = (x0 + x1) / 2
    Touch.drag(CGPoint(x: mid, y: y - 50), CGPoint(x: mid, y: y + 50))
    let gap = CGRect(x: mid - 12, y: y - 30, width: 24, height: 60)
    let left = CGRect(x: x0 - 20, y: y - 30, width: mid - 40 - x0 + 20, height: 60)
    let right = CGRect(x: mid + 40, y: y - 30, width: x1 + 20 - mid - 40, height: 60)
    var under = -1
    var l = 0
    var rr = 0
    let cut = waitFor(8, poll: 0.5) {
      let s = Shot()
      under = Self.bluePoints(s, in: gap).count
      l = Self.bluePoints(s, in: left).count
      rr = Self.bluePoints(s, in: right).count
      return under == 0 && l > 100 && rr > 100
    }
    attach(self, "cut")
    XCTAssertTrue(cut, "The eraser did not cut the line where it passed (under it \(under), left \(l), right \(rr))")

    // After a reload the line is still blue, and still cut.
    Page.reload()
    Page.showWords()
    var after = (under: -1, l: 0, r: 0)
    let kept = waitFor(15, poll: 1) {
      let s = Shot()
      after = (Self.bluePoints(s, in: gap).count, Self.bluePoints(s, in: left).count, Self.bluePoints(s, in: right).count)
      return after.under == 0 && after.l > 100 && after.r > 100
    }
    attach(self, "after reload")
    XCTAssertTrue(kept, "After a reload the cut blue line is not as it was (under \(after.under), left \(after.l), right \(after.r))")
    note("options", "pen options: Blue, Extra thick; \(drawn.count) blue points; eraser options: Part of a stroke, Large; after the pass \(l) blue points left of it, \(rr) right, \(under) under it; after a reload \(after.l), \(after.r) and \(after.under)")

    // Leave the settings as a new device has them: the first pen in its first colour, the
    // eraser taking whole strokes, fingers scrolling and Draw off.
    _ = Popup.setDraw(true)
    if Self.options(of: "Eraser", first: "Whole stroke") {
      Self.tap("Whole stroke")
      Self.tap("Small")
      _ = Self.close("Eraser", "Whole stroke")
    }
    if Self.options(of: "Pen, first colour", first: "Navy") {
      Self.tap("Navy")
      Self.tap("Medium")
      _ = Self.close("Pen, first colour", "Navy")
    }
    _ = Fingers.set(false)
    _ = Popup.setDraw(false)
  }
}
