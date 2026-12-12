import XCTest

/// The options of a tool on the bar, in Mobile Safari with one finger. The first pen button,
/// pressed again, opens its options: blue and the thickest size are chosen, and a wavy line is
/// written over the first paragraph. The eraser, pressed twice, opens its own: "Part of a stroke"
/// and a large size. One pass across the middle of the line leaves ink on both sides of the pass
/// and none under it, ending on the eraser's circle at Large and again at Small. After a reload
/// the line is still blue and still cut. The pointer then shows a red trail that fades, and makes
/// no note. The test reads the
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

  /// The width of the cut in a line about y: from the last blue point left of mid to the first one
  /// right of it, in the rows the line takes there.
  static func gap(_ s: Shot, y: CGFloat, mid: CGFloat) -> Double {
    let pts = bluePoints(s, in: CGRect(x: mid - 60, y: y - 30, width: 120, height: 60))
    let l = pts.filter { $0.x < mid }.map(\.x).max() ?? mid
    let r = pts.filter { $0.x > mid }.map(\.x).min() ?? mid
    return Double(r - l)
  }

  static func isRed(_ c: (Int, Int, Int)?) -> Bool {
    guard let c else { return false }
    return c.0 > 200 && c.1 < 140 && c.2 < 140
  }

  /// Red points in a rectangle, one sample per point.
  static func redPoints(_ s: Shot, in rect: CGRect) -> Int {
    var n = 0
    for y in stride(from: rect.minY, through: rect.maxY, by: 1) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 1) {
        if let (px, py) = s.pixel(CGPoint(x: x, y: y)), isRed(s.rgb(px, py)) { n += 1 }
      }
    }
    return n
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
    XCTAssertTrue(Self.options(of: "Pen", first: "Blue"), "The pen's options did not open")
    attach(self, "pen options")
    XCTAssertTrue(Self.control("Extra thick").exists, "The pen's options have no sizes")
    Self.tap("Blue")
    Self.tap("Extra thick")
    XCTAssertTrue(Self.close("Pen", "Blue"), "The pen's options did not close")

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
    // The ink ends on the eraser's circle: the gap is its diameter, 44 pt at Large.
    let large = Self.gap(Shot(), y: y, mid: mid)
    XCTAssertEqual(large, 44, accuracy: 4, "At Large the cut is \(large) pt wide, not 44")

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

    // A second line, cut at Small: the gap is 16 pt.
    _ = Popup.setDraw(true)
    XCTAssertTrue(Self.tap("Pen"), "The pen did not come back")
    let y2 = y + 70
    try Self.wave(from: x0, to: x1, at: y2)
    _ = waitFor(8, poll: 0.5) { Self.bluePoints(Shot(), in: band.offsetBy(dx: 0, dy: 70)).count > 300 }
    XCTAssertTrue(Self.options(of: "Eraser", first: "Small"), "The eraser's options did not open")
    Self.tap("Small")
    _ = Self.close("Eraser", "Small")
    Touch.drag(CGPoint(x: mid, y: y2 - 50), CGPoint(x: mid, y: y2 + 50))
    var small = 0.0
    _ = waitFor(8, poll: 0.5) {
      small = Self.gap(Shot(), y: y2, mid: mid)
      return abs(small - 16) <= 4
    }
    attach(self, "cut small")
    XCTAssertEqual(small, 16, accuracy: 4, "At Small the cut is \(small) pt wide, not 16")

    // The pointer: a red dot and trail where the finger goes, gone a moment later, and no note.
    let notes0 = Popup.notes()
    _ = Popup.setDraw(true)
    XCTAssertTrue(Self.tap("Pointer"), "No pointer on the bar")
    try Self.wave(from: x0, to: x1, at: y + 140)
    let shown = Self.redPoints(Shot(), in: band.offsetBy(dx: 0, dy: 140))
    attach(self, "pointer")
    _ = waitFor(4, poll: 0.5) { Self.redPoints(Shot(), in: band.offsetBy(dx: 0, dy: 140)) == 0 }
    let left2 = Self.redPoints(Shot(), in: band.offsetBy(dx: 0, dy: 140))
    XCTAssertGreaterThan(shown, 50, "No red trail right after pointing (\(shown) red points)")
    XCTAssertEqual(left2, 0, "The pointer's trail did not fade")
    XCTAssertEqual(Popup.notes(), notes0, "Pointing made a note")
    _ = Popup.setDraw(true)
    _ = Self.tap("Pen")
    note("options", "pen options: Blue, Extra thick; \(drawn.count) blue points; eraser options: Part of a stroke, Large; after the pass \(l) blue points left of it, \(rr) right, \(under) under it, the cut \(large) pt wide (44 wanted); at Small \(small) pt (16 wanted); after a reload \(after.l), \(after.r) and \(after.under); the pointer showed \(shown) red points, then \(left2), and notes stayed \(notes0)")

    // Leave the page with no ink, and the settings as a new device has them: the first pen in its
    // first colour, the eraser taking whole strokes, fingers scrolling and Draw off.
    _ = Popup.setDraw(true)
    if Self.tap("More") && Self.tap("Clear page") { Self.tap("Remove") }
    if Self.options(of: "Eraser", first: "Whole stroke") {
      Self.tap("Whole stroke")
      Self.tap("Small")
      _ = Self.close("Eraser", "Whole stroke")
    }
    if Self.options(of: "Pen", first: "Navy") {
      Self.tap("Navy")
      Self.tap("Medium")
      _ = Self.close("Pen", "Navy")
    }
    _ = Fingers.set(false)
    _ = Popup.setDraw(false)
  }

  /// The box round the ink points in a part of the screen, and how many there are.
  static func inkBox(_ s: Shot, in r: CGRect) -> (box: CGRect, n: Int) {
    let pts = s.inkPoints(in: r)
    let b = pts.reduce(CGRect.null) { $0.union(CGRect(x: $1.x, y: $1.y, width: 1, height: 1)) }
    return (b, pts.count)
  }

  /// A wavy line, selected with the lasso, dragged 200 pt down with one finger. Shots taken while
  /// the finger moves, from the start of the drag to its end, find the ink under it each time,
  /// never a line drawn from where it was grabbed; after the lift and after a reload the ink is
  /// 200 pt lower. The drag lasts as long as the shots need: a shot takes about 0.25 s, and up to
  /// 0.6 s while other work loads the Mac, when a drag of a fixed 2.4 s held only 3 of them.
  func test02_LassoMovesWithTheFinger() throws {
    Page.currentPath = "sim.html"
    Page.open("sim.html")
    Page.showWords()
    XCTAssertTrue(Popup.setDraw(true), "Draw on this page did not turn on in the popup")
    XCTAssertTrue(Fingers.write(), "The bar's finger button did not let one finger write")
    guard let r = Page.report(within: 5, where: { $0.word != nil }), let w = r.word else {
      return XCTFail("The marker words are not on the screen")
    }
    let y = w.minY - 75
    let x0: CGFloat = 200
    let x1: CGFloat = 480
    try Self.wave(from: x0, to: x1, at: y)
    let band = CGRect(x: x0 - 30, y: y - 40, width: x1 - x0 + 60, height: 80)
    var line = (box: CGRect.null, n: 0)
    XCTAssertTrue(waitFor(8, poll: 0.5) {
      line = Self.inkBox(Shot(), in: band)
      return line.n > 150
    }, "No line was written (\(line.n) ink points)")

    // The lasso round the line.
    XCTAssertTrue(Self.tap("Lasso"), "No lasso on the bar")
    let b = line.box.insetBy(dx: -24, dy: -24)
    let loop: [NSValue] = [
      CGPoint(x: b.minX, y: b.minY), CGPoint(x: b.maxX, y: b.minY), CGPoint(x: b.maxX, y: b.maxY),
      CGPoint(x: b.minX, y: b.maxY), CGPoint(x: b.minX, y: b.minY + 4),
    ].flatMap { p in [NSValue(cgPoint: p)] }
    var error: NSError?
    let edges: [NSValue] = zip(loop, loop.dropFirst()).flatMap { a, c -> [NSValue] in
      let p = a.cgPointValue
      let q = c.cgPointValue
      return (0..<8).map { i in NSValue(cgPoint: CGPoint(x: p.x + (q.x - p.x) * CGFloat(i) / 8, y: p.y + (q.y - p.y) * CGFloat(i) / 8)) }
    }
    XCTAssertTrue(SynthTouches([edges], 1.2, Touch.orientation, &error), "The lasso failed: \(error?.localizedDescription ?? "")")
    XCTAssertTrue(Self.control("Done").waitForExistence(timeout: 5), "Nothing was selected: the selection's bar did not show")
    attach(self, "selected")

    // The test cannot take a shot while its touch goes on: the run's page server takes them from
    // the Mac (serve.ts, /shots), asked just before the touch starts. How long one takes now is
    // measured first, with two shots.
    var pace: Double = 0.25
    let probe = expectation(description: "pace")
    URLSession.shared.dataTask(with: Sim.url("shots?n=2")) { data, _, _ in
      if let data, let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Double]],
        let slow = list.map({ (($0["t1"] ?? 0) - ($0["t0"] ?? 0)) / 1000 }).max(), slow > 0
      {
        pace = slow
      }
      probe.fulfill()
    }.resume()
    wait(for: [probe], timeout: 30)

    // The drag: 200 pt down from the middle of the line, at least 2.4 s and long enough for about
    // eight shots at that pace (at most 8 s), shots all along.
    let start = CGPoint(x: line.box.midX, y: line.box.midY)
    let dy: CGFloat = 200
    let duration: TimeInterval = min(8, max(2.4, pace * 8))
    let steps = max(48, Int(duration * 20))
    let path: [NSValue] = (0...steps).map { i in
      NSValue(cgPoint: CGPoint(x: start.x, y: start.y + dy * CGFloat(i) / CGFloat(steps)))
    }
    // Shots go on for as long as the drag may take on a busy Mac, however long each one takes: the
    // replay of the touch can take half as long again as planned, and a shot's time varies.
    let span = Int((0.3 + duration * 1.8) * 1000)
    let got = expectation(description: "shots")
    var times: [(t0: Double, t1: Double)] = []
    let ask = URLSession.shared.dataTask(with: Sim.url("shots?for=\(span)")) { data, _, _ in
      if let data, let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Double]] {
        times = list.map { ($0["t0"] ?? 0, $0["t1"] ?? 0) }
      }
      got.fulfill()
    }
    ask.resume()
    Thread.sleep(forTimeInterval: 0.3)
    let began = Date().timeIntervalSince1970 * 1000
    var e: NSError?
    XCTAssertTrue(SynthTouches([path], duration, Touch.orientation, &e), "The drag failed: \(e?.localizedDescription ?? "")")
    // The touch is replayed to its end before SynthTouches returns. On a busy Mac the replay takes
    // longer than planned, and the finger is where the replay has got to, not where the plan says:
    // its time is spread evenly over the time the replay really took.
    let took = max(duration, (Date().timeIntervalSince1970 * 1000 - began) / 1000 - 0.05)
    wait(for: [got], timeout: 60)
    var rows: [String] = []
    var worst: CGFloat = 0
    var tallest: CGFloat = 0
    var lines = 0
    var first = Double.infinity
    var last = 0.0
    /** How far the ink's top was behind the finger in the last shot of the drag. */
    var endLag: CGFloat = 0
    let wide = CGRect(x: band.minX - 40, y: band.minY - 40, width: band.width + 80, height: band.height + dy + 80)
    for (k, t) in times.enumerated() {
      let a = (t.t0 - began) / 1000
      let z = (t.t1 - began) / 1000
      // Only the shots taken while the finger moved.
      guard a > 0.05, z < took - 0.05,
        let png = try? Data(contentsOf: Sim.url("shot-\(k).png")), let image = UIImage(data: png)
      else { continue }
      first = min(first, a)
      last = max(last, z)
      let s = Shot(image)
      let pts = s.inkPoints(in: wide)
      guard !pts.isEmpty else {
        rows.append(String(format: "%.2f s: no ink", a))
        worst = max(worst, 999)
        continue
      }
      let bx = pts.reduce(CGRect.null) { $0.union(CGRect(x: $1.x, y: $1.y, width: 1, height: 1)) }
      // The lasso's dashed grey line from where the ink was taken to the finger, if one is drawn:
      // grey pixels darker than the page's text in a strip along the drag, above the ink.
      var grey = 0
      var gy = line.box.maxY + 8
      while gy < bx.minY - 8 {
        for gx in stride(from: start.x - 3, through: start.x + 3, by: 1) {
          if let (px, py) = s.pixel(CGPoint(x: gx, y: gy)), let c = s.rgb(px, py),
            c.0 >= 70, c.0 <= 125, abs(c.0 - c.1) < 10, abs(c.0 - c.2) < 10
          {
            grey += 1
          }
        }
        gy += 1
      }
      lines = max(lines, grey)
      // Where the finger was while the shot was taken: between the two times.
      let lo = line.box.minY + dy * CGFloat(max(0, min(1, a / took)))
      let hi = line.box.minY + dy * CGFloat(max(0, min(1, z / took)))
      let off = bx.minY < lo ? lo - bx.minY : bx.minY > hi ? bx.minY - hi : 0
      worst = max(worst, off)
      endLag = lo - bx.minY
      tallest = max(tallest, bx.height)
      rows.append(String(format: "%.2f to %.2f s: ink top %.0f, finger %.0f to %.0f, ink %.0f tall, %d grey points of a line", a, z, bx.minY, lo, hi, bx.height, grey))
    }
    attach(self, "dragged")
    note("lassomove", "\(rows.count) shots during the drag of \(String(format: "%.1f", duration)) s (replayed in \(String(format: "%.1f", took)) s), a shot \(String(format: "%.2f", pace)) s; ink top from the finger's place at most \(String(format: "%.0f", worst)) pt, \(String(format: "%.0f", endLag)) pt behind it at the end; ink at most \(String(format: "%.0f", tallest)) pt tall, the line \(String(format: "%.0f", line.box.height)) pt; \(rows.prefix(12).joined(separator: "; "))")
    XCTAssertGreaterThan(rows.count, 3, "Too few shots during the drag (a shot took \(String(format: "%.2f", pace)) s)")
    // The shots cover the drag: one taken in its first third, one in its last third.
    XCTAssertTrue(first < took / 3 && last > took * 2 / 3,
      "The shots do not cover the drag: from \(String(format: "%.2f", first)) to \(String(format: "%.2f", last)) s of \(String(format: "%.1f", took)) s")
    // Within the simulator's limits: a shot takes a while, and the frames it shows lag the touch.
    XCTAssertLessThanOrEqual(worst, 40, "The ink was not under the finger during the drag")
    // A line drawn from the grab to the finger would make the ink far taller than the line.
    XCTAssertLessThanOrEqual(tallest, line.box.height + 24, "Something as tall as a drawn line showed during the drag")
    XCTAssertLessThanOrEqual(lines, 12, "A line was drawn from where the ink was taken to the finger (\(lines) grey points in a shot)")

    // After the lift: 200 pt lower, nothing left where it was.
    var after = (box: CGRect.null, n: 0)
    let moved = waitFor(6, poll: 0.5) {
      after = Self.inkBox(Shot(), in: wide)
      return after.n > 100 && abs(after.box.minY - (line.box.minY + dy)) <= 4
    }
    XCTAssertTrue(moved, "After the lift the ink is at \(after.box.integral), not 200 pt below \(line.box.integral)")
    // Only the line moved: the page had no other ink near it (test01 clears its own).
    XCTAssertTrue(abs(after.box.minX - line.box.minX) <= 4 && abs(after.box.width - line.box.width) <= 4,
      "After the lift the ink is \(after.box.integral), not the line's \(line.box.integral) moved down")
    Page.reload()
    Page.showWords()
    var back = (box: CGRect.null, n: 0)
    let kept = waitFor(15, poll: 1) {
      back = Self.inkBox(Shot(), in: wide)
      return back.n > 100 && abs(back.box.minY - (line.box.minY + dy)) <= 4
    }
    attach(self, "reloaded")
    XCTAssertTrue(kept, "After a reload the ink is at \(back.box.integral), not 200 pt below \(line.box.integral)")
    note("lassomove-place", "line \(line.box.integral); after the lift \(after.box.integral); after a reload \(back.box.integral)")

    // Leave the page as it was: no ink, fingers scrolling, Draw off.
    _ = Popup.setDraw(true)
    if Self.tap("More") && Self.tap("Clear page") { Self.tap("Remove") }
    _ = Fingers.set(false)
    _ = Popup.setDraw(false)
  }
}
