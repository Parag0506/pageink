import XCTest

/// Apps in frames of another site, in Mobile Safari (sim/pages/appframe.html). A shell page shows
/// small apps in frames served under the other name of this run's server: sandboxed with scripts
/// only (an opaque origin), sandboxed with their own origin, not sandboxed, three that show the app
/// through an inner frame (inline, blob, and a blank frame a script writes), and one made 2 s after
/// load. Each app document tells the shell whether the stub ran in it.
///
/// Then the first finger strokes over three of them with Draw on, which must each be drawn and kept
/// as notes of the page, and the app's own scroll, which a note on its content must follow.
final class N_AppFrameTests: XCTestCase {
  override class func setUp() {
    super.setUp()
    Sim.safari.terminate()
    Sim.safari.launch()
    _ = Sim.safari.wait(for: .runningForeground, timeout: 20)
  }

  override func setUp() {
    continueAfterFailure = true
    XCUIDevice.shared.orientation = .portrait
    if Sim.safari.state != .runningForeground { Sim.safari.activate() }
  }

  override func tearDown() {
    attach(self, name)
  }

  static let frames = ["f1", "f2", "f3", "f4", "f5", "f6", "f7"]
  static let kinds = [
    "f1": "sandboxed, scripts only (opaque origin)",
    "f2": "sandboxed with its own origin",
    "f3": "not sandboxed",
    "f4": "inline inner frame in an opaque one",
    "f5": "blob inner frame",
    "f6": "blank inner frame a script writes",
    "f7": "sandboxed, scripts only, made 2 s after load",
  ]

  /// The stub's runs in a frame's app document, from the report: -1 when the frame said nothing.
  func stub(_ r: Report, _ k: String) -> Int {
    Int(r.values[k]?.split(separator: "/").first ?? "") ?? -1
  }

  func onScreen(_ r: Report, _ k: String) -> CGRect? {
    guard let v = r.rect(k), v.width > 0 else { return nil }
    let o = r.screen(v.origin)
    guard o.x.isFinite, o.y.isFinite else { return nil }
    return CGRect(origin: o, size: v.size)
  }

  func test01_StubRunsInEveryKindOfAppFrame() throws {
    Page.currentPath = "appframe.html"
    Page.open("appframe.html")
    guard let r = Page.report(within: 25, where: { rr in Self.frames.allSatisfy { rr.values[$0] != "-" } })
    else {
      let last = Page.report()?.values.filter { $0.key.hasPrefix("f") }.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: " ")
      return XCTFail("Not every app frame said whether the stub ran: \(last ?? "no report")")
    }
    // A frame the stub did not reach is checked again after a while: the late frame, the inner ones.
    Thread.sleep(forTimeInterval: 2)
    let r2 = Page.report() ?? r
    var lines: [String] = []
    var missing: [String] = []
    for k in Self.frames {
      let n = stub(r2, k)
      let outer = r2.values["\(k)o"].map { ", its outer page \($0)" } ?? ""
      lines.append("\(k) \(Self.kinds[k] ?? ""): stub \(n)\(outer)")
      if n < 1 { missing.append(k) }
    }
    note("appframestub", lines.joined(separator: "; "))
    attach(self, "app frames")
    XCTAssertEqual(missing, [], "The stub did not run in: \(missing.map { Self.kinds[$0] ?? $0 })")
  }

  func test02_FirstStrokeOverAppFramesWritesAndFollowsTheAppScroll() throws {
    Page.currentPath = "appframe.html"
    Page.open("appframe.html#reset")
    // The frames' places are read off the report line's place on the screen, so the wait is for a
    // report whose line has one: right after the page is opened again, Safari can give that line
    // no place yet (inf, inf).
    let r00 = Page.report(within: 25, where: { rr in
      ["f1", "f2", "f4"].allSatisfy { rr.values[$0] != "-" } && ["r1", "r2", "r4"].allSatisfy { self.onScreen(rr, $0) != nil }
    })
    guard let r0 = r00, let a1 = onScreen(r0, "r1"), let a2 = onScreen(r0, "r2"), let a4 = onScreen(r0, "r4")
    else {
      let d = r00.map { r in ["r1", "r2", "r4"].map { "\($0)=\(r.values[$0] ?? "nil")->\(onScreen(r, $0).map { "\($0)" } ?? "nil")" }.joined(separator: " ") + " frame \(r.frame) me \(r.values["me"] ?? "nil")" } ?? "no report met the wait"
      return XCTFail("appframe.html did not load its app frames: \(d)")
    }
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    var drawn: [String] = []
    var strokes: [String: CGRect] = [:]
    for (k, box) in [("f1", a1), ("f2", a2), ("f4", a4)] {
      // A short loop round a row near the top of the app.
      let c = CGPoint(x: box.minX + 90, y: box.minY + 70)
      let a = CGPoint(x: c.x - 60, y: c.y - 12)
      let b = CGPoint(x: c.x + 60, y: c.y + 12)
      Touch.drag(a, b)
      let s = CGRect(x: a.x - 8, y: a.y - 8, width: b.x - a.x + 16, height: b.y - a.y + 16)
      strokes[k] = s
      let seen = waitFor(4) { Shot().inkCount(in: s) > 10 }
      drawn.append("\(k) \(seen ? "drawn" : "not drawn") (\(Shot().inkCount(in: s)) px)")
      XCTAssertTrue(seen, "The first stroke over \(Self.kinds[k] ?? k) was not drawn")
    }
    let count = Popup.notes()
    note("appframefirst", "first strokes: \(drawn.joined(separator: ", ")); \(count); frame gestures one deep \(Page.report()?.values["fi1"] ?? "?"), two deep \(Page.report()?.values["fi2"] ?? "?")")
    XCTAssertEqual(count, "3 notes on this page", "The strokes over the app frames are not the page's notes")

    // Draw off: a finger scrolls the app in its frame, and the note over it moves with its content.
    XCTAssertTrue(Popup.setDraw(false))
    guard let s1 = strokes["f1"], let c0 = Shot().inkCenter(in: s1.insetBy(dx: -20, dy: -20)) else {
      return XCTFail("The ink over the opaque app frame is not there to follow")
    }
    let sy0 = Int(Page.report()?.values["f1"]?.split(separator: "/").last ?? "") ?? 0
    Touch.drag(CGPoint(x: a1.midX, y: a1.maxY - 30), CGPoint(x: a1.midX, y: a1.maxY - 90))
    var sy1 = sy0
    _ = waitFor(4) {
      sy1 = Int(Page.report()?.values["f1"]?.split(separator: "/").last ?? "") ?? sy0
      return sy1 != sy0
    }
    Thread.sleep(forTimeInterval: 1)
    sy1 = Int(Page.report()?.values["f1"]?.split(separator: "/").last ?? "") ?? sy1
    let moved = CGFloat(sy1 - sy0)
    let around = s1.offsetBy(dx: 0, dy: -moved).insetBy(dx: -24, dy: -24).intersection(a1)
    let c1 = Shot().inkCenter(in: around)
    let err = c1.map { abs(($0.y - c0.y) + moved) } ?? -1
    note("appframescroll", "the app scrolled \(Int(moved)) pt; the ink centre moved \(c1.map { String(format: "%.1f", $0.y - c0.y) } ?? "out of sight") pt; off by \(String(format: "%.1f", err)) pt")
    attach(self, "after the app scrolled")
    if moved > 4 {
      XCTAssertTrue(err >= 0 && err <= 6, "The note did not follow the app's scroll: off by \(err) pt")
    }

    // The app frames come back on a reload with their notes.
    Page.reload()
    _ = Page.report(within: 15, where: { $0.values["load"] == nil && $0.values["f1"] != "-" })
    Thread.sleep(forTimeInterval: 3)
    XCTAssertEqual(Popup.notes(), "3 notes on this page")
    attach(self, "after a reload")
  }

  /// The real shape (sim/pages/appframe-real.html): a dark shell that does not scroll, a fixed 45 pt
  /// header, the app frame over the rest with no background, its document scrolling inside it, a
  /// sticky header of its own, and a red mark on its row 18. The bar must be on screen and reachable
  /// in portrait and landscape, with Safari's toolbar shown and shrunk; a note written across the
  /// marked row must stay level with the mark in every screenshot taken while the app flings.
  func test03_RealShapeBarAndFling() throws {
    Page.currentPath = "appframe-real.html"
    Page.open("appframe-real.html")
    guard let r0 = Page.report(within: 25, where: { $0.values["mk"] != "-" && $0.values["sy"] != "-" && $0.screen(.zero).x.isFinite }),
      let rf = r0.rect("rf"), let mk = r0.rect("mk")
    else { return XCTFail("appframe-real.html did not load its app") }
    note("realstub", "stub in the shell \(r0.values["stub"] ?? "?"), in the app \(r0.values["astub"] ?? "?")")
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    // The bar: on screen, inside the page's view, and reachable.
    func bar(_ when: String) -> String {
      let b = Sim.safari.webViews.otherElements["\(Sim.name) tools"].firstMatch
      let v = Page.web.frame
      guard b.waitForExistence(timeout: 5) else {
        XCTFail("The bar is not there \(when)")
        return "\(when): no bar"
      }
      let ok = b.isHittable && v.contains(CGPoint(x: b.frame.midX, y: b.frame.midY))
      XCTAssertTrue(ok, "The bar is not on screen and reachable \(when)")
      return "\(when): \(ok ? "shown" : "not shown") at \(Int(b.frame.minX)),\(Int(b.frame.minY)) \(Int(b.frame.width))x\(Int(b.frame.height))"
    }
    var bars = [bar("portrait")]
    XCUIDevice.shared.orientation = .landscapeLeft
    Thread.sleep(forTimeInterval: 2)
    bars.append(bar("landscape"))
    attach(self, "real shape landscape")
    XCUIDevice.shared.orientation = .portrait
    Thread.sleep(forTimeInterval: 2)
    bars.append(bar("portrait again"))

    // A stroke across the marked row, right of its mark.
    guard let r1 = Page.report(within: 5, where: { $0.rect("mk") != nil && $0.screen(.zero).x.isFinite }), let m1 = r1.rect("mk"), let f1 = r1.rect("rf")
    else { return XCTFail("no marked row") }
    let rowY = r1.screen(CGPoint(x: 0, y: f1.minY + m1.midY)).y
    let x0 = r1.screen(CGPoint(x: f1.minX + 60, y: 0)).x
    Touch.drag(CGPoint(x: x0, y: rowY), CGPoint(x: x0 + 180, y: rowY + 2))
    let band = CGRect(x: x0 - 10, y: rowY - 30, width: 200, height: 60)
    XCTAssertTrue(waitFor(5) { Shot().inkCount(in: band) > 10 }, "The stroke over the app was not drawn")
    Thread.sleep(forTimeInterval: 2)
    XCTAssertTrue(Popup.setDraw(false))
    Thread.sleep(forTimeInterval: 1)
    let markX = r1.screen(CGPoint(x: f1.minX, y: 0)).x
    let view = r1.screen(CGPoint(x: f1.minX, y: f1.minY))
    let column = { (x: CGFloat, w: CGFloat) in CGRect(x: x, y: view.y, width: w, height: f1.height - 2) }
    // The ink's middle less the mark's middle, in one screenshot; nil when either is out of sight.
    func gap(_ s: Shot) -> CGFloat? {
      guard let i = s.inkCenter(in: column(x0 + 20, 140)), let m = s.redCenter(in: column(markX, 14)) else { return nil }
      return i.y - m.y
    }
    guard let g0 = gap(Shot()) else { return XCTFail("The ink or the mark is not in sight before the fling") }
    // A fling up: the finger lifts and the app goes on scrolling by itself.
    Touch.drag(CGPoint(x: x0 + 100, y: view.y + f1.height - 80), CGPoint(x: x0 + 100, y: view.y + f1.height - 260), velocity: .fast)
    var gaps: [CGFloat] = []
    var shots = 0
    let t0 = Date()
    var sy: [String] = []
    while Date().timeIntervalSince(t0) < 2 {
      let s = Shot()
      shots += 1
      if let g = gap(s) { gaps.append(abs(g - g0)) }
      if let v = Page.report()?.values["sy"] { sy.append(v) }
    }
    let worst = gaps.max() ?? -1
    let r2 = Page.report()
    note("realfling", "fling: \(shots) shots, \(gaps.count) with ink and mark in sight, worst \(String(format: "%.1f", worst)) pt off the mark, app scroll \(sy.first ?? "?") to \(r2?.values["sy"] ?? "?")")
    // Safari's toolbar after the app's own scroll, shrunk or not, and the bar with it (Draw on, so
    // the whole bar shows); then a finger up the app, which may shrink Safari's toolbar.
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on again")
    bars.append(bar(Toolbar.shrunk ? "after the fling, Safari's toolbar shrunk" : "after the fling, Safari's toolbar shown"))
    if !Toolbar.shrunk {
      // Draw stays on; fingers scroll, so a finger up the app scrolls it with the bar shown.
      XCTAssertTrue(Fingers.set(false), "Fingers could not be set to scroll")
      Touch.drag(CGPoint(x: view.x + 200, y: view.y + f1.height - 100), CGPoint(x: view.x + 200, y: view.y + 100), velocity: .default)
      _ = waitFor(3) { Toolbar.shrunk }
      bars.append(bar(Toolbar.shrunk ? "Safari's toolbar shrunk" : "Safari's toolbar stays shown on this page"))
    }
    Toolbar.show()
    note("realshape", "\(bars.joined(separator: "; ")); fling: \(shots) shots, \(gaps.count) with ink and mark in sight, worst \(String(format: "%.1f", worst)) pt off the mark, app scroll \(sy.first ?? "?") to \(r2?.values["sy"] ?? "?")")
    attach(self, "real shape after the fling")
    XCTAssertGreaterThan(gaps.count, 0, "No screenshot of the fling had the ink and the mark in sight")
    XCTAssertLessThanOrEqual(worst, 1.5, "The note left the marked row during the fling: \(worst) pt")
    _ = rf
    _ = mk
  }

  /// The same shape with a list that scrolls inside the app, whose document does not scroll
  /// (appframe-real.html?list=1). A note across the marked row must stay level with the mark in
  /// every screenshot taken while the list flings.
  func test04_RealShapeListFling() throws {
    Page.currentPath = "appframe-real.html?list=1"
    Page.open("appframe-real.html?list=1")
    guard let r1 = Page.report(within: 25, where: { $0.rect("mk") != nil && $0.screen(.zero).x.isFinite && $0.rect("rf") != nil }), let m1 = r1.rect("mk"), let f1 = r1.rect("rf")
    else { return XCTFail("appframe-real.html?list=1 did not load its app") }
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    let rowY = r1.screen(CGPoint(x: 0, y: f1.minY + m1.midY)).y
    let x0 = r1.screen(CGPoint(x: f1.minX + 60, y: 0)).x
    Touch.drag(CGPoint(x: x0, y: rowY), CGPoint(x: x0 + 180, y: rowY + 2))
    let band = CGRect(x: x0 - 10, y: rowY - 30, width: 200, height: 60)
    XCTAssertTrue(waitFor(5) { Shot().anyInkCount(in: band) > 10 }, "The stroke over the list was not drawn")
    Thread.sleep(forTimeInterval: 2)
    XCTAssertTrue(Popup.setDraw(false))
    Thread.sleep(forTimeInterval: 1)
    let markX = r1.screen(CGPoint(x: f1.minX, y: 0)).x
    let view = r1.screen(CGPoint(x: f1.minX, y: f1.minY))
    let column = { (x: CGFloat, w: CGFloat) in CGRect(x: x, y: view.y + 60, width: w, height: f1.height - 62) }
    func gap(_ s: Shot) -> CGFloat? {
      guard let i = s.anyInkCenter(in: column(x0 + 20, 140)), let m = s.redCenter(in: column(markX, 14)) else { return nil }
      return i.y - m.y
    }
    guard let g0 = gap(Shot()) else { return XCTFail("The ink or the mark is not in sight before the fling") }
    let sy0 = Page.report()?.values["sy"] ?? "?"
    Touch.drag(CGPoint(x: x0 + 100, y: view.y + f1.height - 80), CGPoint(x: x0 + 100, y: view.y + f1.height - 260), velocity: .fast)
    var gaps: [CGFloat] = []
    var shots = 0
    let t0 = Date()
    while Date().timeIntervalSince(t0) < 2 {
      let s = Shot()
      shots += 1
      if let g = gap(s) { gaps.append(abs(g - g0)) }
    }
    let worst = gaps.max() ?? -1
    note("reallist", "list fling: \(shots) shots, \(gaps.count) with ink and mark in sight, worst \(String(format: "%.1f", worst)) pt off the mark, list scroll \(sy0) to \(Page.report()?.values["sy"] ?? "?")")
    attach(self, "real shape list after the fling")
    XCTAssertGreaterThan(gaps.count, 0, "No screenshot of the fling had the ink and the mark in sight")
    XCTAssertLessThanOrEqual(worst, 1.5, "The note left the marked row during the list's fling: \(worst) pt")
  }
}

extension Shot {
  /// The middle of pure red in a rectangle (in points), one sample per point, or nil with none.
  func redCenter(in rect: CGRect) -> CGPoint? {
    var n: CGFloat = 0
    var sx: CGFloat = 0
    var sy: CGFloat = 0
    for y in stride(from: rect.minY, through: rect.maxY, by: 1) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 1) {
        if let (px, py) = pixel(CGPoint(x: x, y: y)), let (r, g, b) = rgb(px, py), r > 200, g < 70, b < 70 {
          n += 1
          sx += x
          sy += y
        }
      }
    }
    return n > 0 ? CGPoint(x: sx / n, y: sy / n) : nil
  }
}
