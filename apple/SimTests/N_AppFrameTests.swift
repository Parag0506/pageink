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

  /// Views in the app (appframe-real.html?views=1): the app shows a view by a hash in its frame,
  /// hiding a section or filling a mount, and scrolls to the top; the shell's address stays. A note
  /// written across the marked row of view A shows only with view A: no ink in any screenshot
  /// while view B shows, level with the mark again on view A, after a rotation each way once the
  /// layout settles, and after a reload that starts on view B (the app keeps the view it showed
  /// last) and then goes to view A.
  func test05_RealShapeViewsAndRotation() throws {
    Page.currentPath = "appframe-real.html?views=1"
    Page.open("appframe-real.html?views=1")
    func ready(_ v: String) -> Report? {
      Page.report(within: 15, where: { r in
        r.values["view"] == v && r.screen(.zero).x.isFinite && r.rect("rf") != nil && r.rect("la") != nil
          && (v != "a" || (r.rect("mk")?.height ?? 0) > 0)
      })
    }
    guard let r1 = ready("a"), let m1 = r1.rect("mk"), let f1 = r1.rect("rf")
    else { return XCTFail("appframe-real.html?views=1 did not load its app on view A") }
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    let rowY = r1.screen(CGPoint(x: 0, y: f1.minY + m1.midY)).y
    let x0 = r1.screen(CGPoint(x: f1.minX + 60, y: 0)).x
    Touch.drag(CGPoint(x: x0, y: rowY), CGPoint(x: x0 + 180, y: rowY + 2))
    let band = CGRect(x: x0 - 10, y: rowY - 30, width: 200, height: 60)
    XCTAssertTrue(waitFor(5) { Shot().inkCount(in: band) > 10 }, "The stroke over view A was not drawn")
    Thread.sleep(forTimeInterval: 2)
    XCTAssertTrue(Popup.setDraw(false))
    Thread.sleep(forTimeInterval: 1)
    // The ink's middle less the mark's middle, in one screenshot, from where the latest report puts
    // the frame; nil when either is out of sight.
    func gap(_ s: Shot, _ r: Report) -> CGFloat? {
      guard let f = r.rect("rf") else { return nil }
      let o = r.screen(CGPoint(x: f.minX, y: f.minY))
      let top = o.y + 52
      // The stroke ran from 60 to 240 pt right of the frame's left edge.
      let ink = CGRect(x: o.x + 80, y: top, width: 140, height: f.height - 54)
      guard let i = s.inkCenter(in: ink), let m = s.redCenter(in: CGRect(x: o.x, y: top, width: 14, height: f.height - 54))
      else { return nil }
      return i.y - m.y
    }
    guard let g0 = gap(Shot(), r1) else { return XCTFail("The ink or the mark is not in sight on view A") }
    // The whole app below its header, where no ink may show while view A does not.
    func app(_ r: Report) -> CGRect {
      guard let f = r.rect("rf") else { return .zero }
      let o = r.screen(CGPoint(x: f.minX, y: f.minY))
      return CGRect(x: o.x, y: o.y + 52, width: f.width, height: f.height - 54)
    }
    func tap(_ k: String, _ r: Report) {
      guard let f = r.rect("rf"), let l = r.rect(k) else { return }
      Touch.tap(r.screen(CGPoint(x: f.minX + l.midX, y: f.minY + l.midY)))
    }
    // Shots while a view other than A shows: how many have ink in the app.
    func inkShots(_ secs: TimeInterval, _ r: Report) -> (Int, Int) {
      var n = 0
      var with = 0
      let t0 = Date()
      while Date().timeIntervalSince(t0) < secs {
        n += 1
        if Shot().inkCount(in: app(r)) > 10 { with += 1 }
      }
      return (n, with)
    }
    var lines: [String] = []
    tap("lb", r1)
    guard let rb = ready("b") else { return XCTFail("The app did not show view B") }
    let (nb, wb) = inkShots(1.5, rb)
    lines.append("view B: \(wb) of \(nb) shots with ink")
    XCTAssertEqual(wb, 0, "The note showed on view B in \(wb) of \(nb) shots")
    tap("la", rb)
    guard let ra = ready("a") else { return XCTFail("The app did not show view A again") }
    // The first shot, within 5 s, with the note and the mark both in sight: -1 when none has.
    func back(_ r0: Report) -> (CGFloat, TimeInterval) {
      let t0 = Date()
      while Date().timeIntervalSince(t0) < 5 {
        if let g = gap(Shot(), Page.report() ?? r0) { return (abs(g - g0), Date().timeIntervalSince(t0)) }
        Thread.sleep(forTimeInterval: 0.1)
      }
      return (-1, 5)
    }
    let (ga, ta) = back(ra)
    lines.append(String(format: "view A again: %.1f pt off the mark (in sight after %.1f s)", ga, ta))
    XCTAssertTrue(ga >= 0, "Back on view A the note or the mark was not in sight within 5 s")
    XCTAssertTrue(ga <= 1, "Back on view A the note is \(ga) pt off its row")

    // A rotation each way: shots from the turn on, judged against the latest report; then settled.
    func turn(_ o: UIDeviceOrientation, _ name: String) {
      XCUIDevice.shared.orientation = o
      var gaps: [CGFloat] = []
      var shots = 0
      let t0 = Date()
      while Date().timeIntervalSince(t0) < 3 {
        let s = Shot()
        shots += 1
        if let r = Page.report(), let g = gap(s, r) { gaps.append(abs(g - g0)) }
      }
      Thread.sleep(forTimeInterval: 1)
      let r = Page.report(within: 5, where: { $0.screen(.zero).x.isFinite && ($0.rect("mk")?.height ?? 0) > 0 })
      let settled = r.flatMap { gap(Shot(), $0) }.map { abs($0 - g0) } ?? -1
      let off = gaps.filter { $0 > 1 }.count
      lines.append(String(format: "%@: %d shots, %d with ink and mark, %d more than 1 pt off, worst %.1f pt; settled %.1f pt", name, shots, gaps.count, off, gaps.max() ?? -1, settled))
      attach(self, "views \(name)")
      XCTAssertTrue(settled >= 0 && settled <= 1, "After \(name) the note is \(settled) pt off its row")
    }
    turn(.landscapeLeft, "to landscape")
    turn(.portrait, "back to portrait")

    note("realviewsturn", lines.joined(separator: "; "))
    // A reload that starts on view B, which the app keeps as the view it showed last: no ink until
    // view A shows, then on its row.
    guard let rv = Page.report(within: 5, where: { $0.rect("lb") != nil && $0.screen(.zero).x.isFinite })
    else { return XCTFail("No report before the reload") }
    tap("lb", rv)
    guard ready("b") != nil else { return XCTFail("The app did not show view B before the reload") }
    Page.reload()
    Thread.sleep(forTimeInterval: 1)
    guard let rb2 = ready("b") else { return XCTFail("The app did not start on view B after the reload") }
    Thread.sleep(forTimeInterval: 2)
    let (nr, wr) = inkShots(2, rb2)
    lines.append("reload on view B: \(wr) of \(nr) shots with ink")
    XCTAssertEqual(wr, 0, "After a reload on view B the note showed in \(wr) of \(nr) shots")
    tap("la", rb2)
    guard let ra2 = ready("a") else { return XCTFail("The app did not show view A after the reload") }
    let (gr, tr) = back(ra2)
    lines.append(String(format: "then view A: %.1f pt off the mark (in sight after %.1f s)", gr, tr))
    XCTAssertTrue(gr >= 0, "After the reload, on view A the note or the mark was not in sight within 5 s")
    XCTAssertTrue(gr <= 1, "After the reload, on view A the note is \(gr) pt off its row")
    note("realviews", lines.joined(separator: "; "))
    attach(self, "views after the reload")
  }

  /// The real shape's app has a sticky header of its own (appframe-real.html?bars=1, a page of its
  /// own so its notes are its own). A note written across the marked row passes under that header
  /// as the app scrolls, as the row does: no ink in the header's band in any screenshot, and the
  /// note level with the mark whenever both show: with the row put under the header by slow drags,
  /// during a fling down that ends in the bounce at the top, and during a fling up. Then a note
  /// written on the header stays on the header while the content flings under it.
  ///
  /// The app's header has a z-index (2) and its content none: the extension puts the ink under the
  /// header by stacking (the native way), its box at z-index 1.
  func test06_RealShapeInkPassesUnderTheAppHeader() throws {
    try underHeader("appframe-real.html?bars=1", "realunderheader", way: "native1")
  }

  /// As test06, with the app's header and content in a box with a z-index of its own
  /// (appframe-real.html?bars=1&clip=1): the ink cannot go between them by stacking, so the extension
  /// cuts the header out of the screen (the clip way). The same flings both ways, the same checks.
  func test07_RealShapeClipWayUnderTheAppHeader() throws {
    try underHeader("appframe-real.html?bars=1&clip=1", "realclipway", way: "clip")
  }

  /// As test06, with an app that changes an attribute of a row at each of its scrolls
  /// (mutate=1), so the frame places its notes again at each scroll, also while the app's document
  /// bounces past its top at the end of the fling down, not only when a pass happens to come then.
  /// The note must be on its mark in every shot after. With the diagnostics build
  /// (INK_SIM_DIAG=1 INK_SIM_ONLY=N) the frame's passes are kept in the run's placing log, and
  /// force=1 adds a pass at each scroll from the frame itself.
  func test08_RealShapeForcedPassAtTheBounce() throws {
    let diag = ProcessInfo.processInfo.environment["INK_DIAG"] == "1"
    try underHeader("appframe-real.html?bars=1&mutate=1\(diag ? "&force=1" : "")", "realforcedbounce", way: "native1")
  }

  /// An ordinary page, not a frame (bounce.html?mutate=1, which changes a row at each scroll so
  /// its notes are placed again while it bounces): a note across a marked row and a note on the
  /// sticky header, through a fling past the top with its bounce; then, scrolled to the end, a
  /// note across a marked row near the end, through a fling past the end with its bounce. In every
  /// screenshot each note level with its mark (the header's at its right end).
  func test09_PageNotesThroughTheBounce() throws {
    Page.currentPath = "bounce.html?mutate=1"
    Page.open("bounce.html?mutate=1")
    guard let r1 = Page.report(within: 25, where: { $0.rect("mk") != nil && $0.rect("hd") != nil && $0.screen(.zero).x.isFinite && $0.int("ih") > 0 }),
      let m1 = r1.rect("mk"), let h1 = r1.rect("hd")
    else { return XCTFail("bounce.html did not load") }
    let left = r1.screen(.zero).x
    let width = h1.width
    let x0 = left + 60
    func write(_ y: CGFloat, _ a: CGFloat, _ b: CGFloat) {
      XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
      XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
      Touch.drag(CGPoint(x: left + a, y: y), CGPoint(x: left + b, y: y + 2))
      Thread.sleep(forTimeInterval: 2)
      XCTAssertTrue(Popup.setDraw(false))
      Thread.sleep(forTimeInterval: 1)
    }
    write(r1.screen(CGPoint(x: 0, y: m1.midY)).y, 60, 240)
    write(r1.screen(CGPoint(x: 0, y: h1.midY)).y, width - 260, width - 80)
    let top = r1.screen(.zero).y
    let bottom = top + CGFloat(r1.int("ih"))
    // A note's middle less its mark's, in one shot: the row's note right of its mark at the left
    // edge, the header's note left of its mark at the right end; nil when either is out of sight.
    let rowGap = { (s: Shot) -> CGFloat? in
      guard let i = s.inkCenter(in: CGRect(x: x0 + 20, y: top, width: 140, height: bottom - top)),
        let m = s.redCenter(in: CGRect(x: left, y: top, width: 14, height: bottom - top))
      else { return nil }
      return i.y - m.y
    }
    let headGap = { (s: Shot) -> CGFloat? in
      guard let i = s.inkCenter(in: CGRect(x: left + width - 250, y: top, width: 160, height: 200)),
        let m = s.redCenter(in: CGRect(x: left + width - 14, y: top, width: 14, height: 200))
      else { return nil }
      return i.y - m.y
    }
    var lines: [String] = []
    var bad = 0
    var raw: [String] = []
    func watch(_ secs: TimeInterval, _ name: String, _ r0: CGFloat?, _ h0: CGFloat?) {
      var shots = 0
      var rows: [CGFloat] = []
      var heads: [CGFloat] = []
      let t0 = Date()
      while Date().timeIntervalSince(t0) < secs {
        let s = Shot()
        shots += 1
        if let r0, let g = rowGap(s) { rows.append(abs(g - r0)) }
        if let h0, let g = headGap(s) {
          heads.append(abs(g - h0))
          if raw.count < 40 { raw.append(String(format: "%.1f", g)) }
        }
      }
      bad += rows.filter { $0 > 1.5 }.count + heads.filter { $0 > 1.5 }.count
      lines.append(String(format: "%@: %d shots, row note in %d, worst %.1f pt; header note in %d, worst %.1f pt", name, shots, rows.count, rows.max() ?? -1, heads.count, heads.max() ?? -1))
      if (rows + heads).contains(where: { $0 > 1.5 }) { attach(self, "page notes after \(name)") }
    }
    let s0 = Shot()
    attach(self, "page notes at rest at the top")
    guard let g0 = rowGap(s0), let gh = headGap(s0) else {
      attach(self, "page notes at rest")
      let ri = s0.inkCount(in: CGRect(x: x0 + 20, y: top, width: 140, height: bottom - top))
      let hi = s0.inkCount(in: CGRect(x: left + width - 250, y: top, width: 160, height: 200))
      let rm = s0.redCenter(in: CGRect(x: left, y: top, width: 14, height: bottom - top)).map { "\($0)" } ?? "none"
      let hm = s0.redCenter(in: CGRect(x: left + width - 14, y: top, width: 14, height: 200)).map { "\($0)" } ?? "none"
      return XCTFail("A note or its mark is not in sight at rest: row ink \(ri), row mark \(rm), header ink \(hi), header mark \(hm); screen from \(top) to \(bottom), left \(left), width \(width)")
    }
    // At the top: a fling down pulls the page past its top, and it springs back.
    Touch.drag(CGPoint(x: x0 + 260, y: top + 200), CGPoint(x: x0 + 260, y: top + 700), velocity: .fast)
    watch(2.5, "fling past the top", g0, gh)
    // To the end, a note across row 78, then a fling up past the end.
    for _ in 0..<4 {
      Touch.drag(CGPoint(x: x0 + 260, y: bottom - 150), CGPoint(x: x0 + 260, y: top + 150), velocity: .fast)
      Thread.sleep(forTimeInterval: 1.5)
    }
    Thread.sleep(forTimeInterval: 1.5)
    guard let r2 = Page.report(within: 5, where: { ($0.rect("mb")?.minY ?? -1) > 60 && $0.screen(.zero).y.isFinite }), let mb = r2.rect("mb")
    else { return XCTFail("Row 78 is not in sight at the end: \(Page.report()?.values["sy"] ?? "?")") }
    write(r2.screen(CGPoint(x: 0, y: mb.midY)).y, 60, 240)
    guard let g1 = rowGap(Shot()) else { return XCTFail("The note on row 78 or its mark is not in sight") }
    // At rest at the end, before the fling: the header's note against its mark.
    watch(1, "at rest at the end", nil, gh)
    Touch.drag(CGPoint(x: x0 + 260, y: bottom - 150), CGPoint(x: x0 + 260, y: top + 250), velocity: .fast)
    watch(2.5, "fling past the end", g1, gh)
    let r3 = Page.report()
    lines.append("scrolled \(r3?.values["sy"] ?? "?"), visual viewport offset \(r3?.values["vt"] ?? "?") and page top \(r3?.values["vp"] ?? "?")")
    lines.append(String(format: "at first the row note %.1f pt and the header note %.1f pt from their marks; the header note's after: ", g0, gh) + raw.joined(separator: " "))
    note("pagebounce", lines.joined(separator: "; "))
    attach(self, "page notes after the bounces")
    XCTAssertEqual(bad, 0, "Screenshots with a note more than 1.5 pt off its mark: \(bad)")
  }

  /// The fling up of test06 can leave the marked row in part under the app's header. Read from the
  /// mark's middle, the note then looks several points off its row although it is on it: the
  /// header hides the top of the mark, so its middle is lower. The shell's other button puts the
  /// row's middle 4 pt below the header (the mark 14 pt under it), at rest: the note against the
  /// row the app reports must be where it was, and the reading from the cut mark is noted.
  func test10_MarkInPartUnderTheHeader() throws {
    Page.currentPath = "appframe-real.html?bars=1"
    Page.open("appframe-real.html?bars=1")
    guard let r1 = Page.report(within: 25, where: { $0.rect("mk") != nil && $0.screen(.zero).x.isFinite && $0.rect("rf") != nil }), let m1 = r1.rect("mk"), let f1 = r1.rect("rf")
    else { return XCTFail("appframe-real.html?bars=1 did not load its app") }
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    let view = r1.screen(CGPoint(x: f1.minX, y: f1.minY))
    let x0 = view.x + 60
    let rowY = view.y + m1.midY
    Touch.drag(CGPoint(x: x0, y: rowY), CGPoint(x: x0 + 180, y: rowY + 2))
    XCTAssertTrue(waitFor(5) { Shot().inkCount(in: CGRect(x: x0 - 10, y: rowY - 30, width: 200, height: 60)) > 10 }, "The stroke over the app was not drawn")
    Thread.sleep(forTimeInterval: 2)
    XCTAssertTrue(Popup.setDraw(false))
    Thread.sleep(forTimeInterval: 1)
    let below = { (x: CGFloat, w: CGFloat) in CGRect(x: x, y: view.y + 53, width: w, height: f1.height - 56) }
    // The note's middle less the row's middle as the app reports it, and less the mark's middle.
    func read(_ r: Report) -> (row: CGFloat, mark: CGFloat, red: CGFloat)? {
      let s = Shot()
      guard let mk = r.rect("mk"), let i = s.inkCenter(in: below(x0 + 20, 140)), let m = s.redCenter(in: below(view.x, 14)), let sp = s.redSpan(in: below(view.x, 14))
      else { return nil }
      return (i.y - (view.y + mk.midY), i.y - m.y, sp.height)
    }
    guard let rr = Page.report(), let a = read(rr) else { return XCTFail("The note or its mark is not in sight at first") }
    let edge = Sim.safari.webViews.buttons["Mark at the header edge"]
    XCTAssertTrue(edge.waitForExistence(timeout: 5), "The shell's button is not there")
    edge.tap()
    guard let r2 = Page.report(within: 5, where: { abs(($0.rect("mk")?.midY ?? 0) - 55) < 2 }) else { return XCTFail("The app did not put its row at the header's edge") }
    Thread.sleep(forTimeInterval: 1)
    guard let b = read(Page.report() ?? r2) else { return XCTFail("The note or its mark is not in sight at the header's edge") }
    note("realmarkcut", String(format: "at first: mark %.0f pt high; at the header's edge: mark %.0f pt high, the note %.1f pt from where it was against the row the app reports, read %.1f pt off from the cut mark's middle", a.red, b.red, abs(b.row - a.row), abs(b.mark - a.mark)))
    attach(self, "mark in part under the header")
    XCTAssertLessThan(b.red, 34, "The mark is not in part under the header, so this is not the case meant")
    XCTAssertLessThanOrEqual(abs(b.row - a.row), 1, "The note is off its row, against the row the app reports")
  }

  private func underHeader(_ path: String, _ tag: String, way want: String) throws {
    Page.currentPath = path
    Page.open(path)
    guard let r1 = Page.report(within: 25, where: { $0.rect("mk") != nil && $0.screen(.zero).x.isFinite && $0.rect("rf") != nil }), let m1 = r1.rect("mk"), let f1 = r1.rect("rf")
    else { return XCTFail("\(path) did not load its app") }
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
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
    // The app's header (50 pt and its border) over the stroke's columns, and the content below it.
    let header = CGRect(x: x0 + 10, y: view.y + 3, width: 160, height: 44)
    let below = { (x: CGFloat, w: CGFloat) in CGRect(x: x, y: view.y + 53, width: w, height: f1.height - 56) }
    // The mark is read only while it is whole (36 pt of red below the header): one the header
    // covers in part has its middle lower, and the note is then wrongly read as off its row.
    func whole(_ s: Shot) -> Bool { (s.redSpan(in: below(markX, 14))?.height ?? 0) >= 34 }
    func gap(_ s: Shot) -> CGFloat? {
      guard whole(s), let i = s.inkCenter(in: below(x0 + 20, 140)), let m = s.redCenter(in: below(markX, 14)) else { return nil }
      return i.y - m.y
    }
    // As read before the mark had to be whole: for the shots of a mark the header covers in part.
    func cutGap(_ s: Shot) -> CGFloat? {
      guard !whole(s), let i = s.inkCenter(in: below(x0 + 20, 140)), let m = s.redCenter(in: below(markX, 14)) else { return nil }
      return i.y - m.y
    }
    guard let g0 = gap(Shot()) else { return XCTFail("The ink or the mark is not in sight") }
    var lines: [String] = []
    // Shots for a while: how many show ink over the header, and the worst gap to the mark.
    func watch(_ secs: TimeInterval, _ name: String) -> (Int, Int) {
      var shots = 0
      var over = 0
      var gaps: [CGFloat] = []
      var cut: [CGFloat] = []
      var worstOver = 0
      let t0 = Date()
      while Date().timeIntervalSince(t0) < secs {
        let s = Shot()
        shots += 1
        let n = s.inkCount(in: header)
        if n > 3 { over += 1 }
        worstOver = max(worstOver, n)
        if let g = gap(s) { gaps.append(abs(g - g0)) }
        if let g = cutGap(s) { cut.append(abs(g - g0)) }
      }
      lines.append(String(format: "%@: %d shots, %d with ink over the header (most %d pt), %d with ink and mark, worst %.1f pt off the mark; %d with the mark in part under the header (read so, worst %.1f pt)", name, shots, over, worstOver, gaps.count, gaps.max() ?? -1, cut.count, cut.max() ?? -1))
      return (over, gaps.filter { $0 > 1.5 }.count)
    }
    // The marked row under the header: the shell's button has the app scroll it there by script,
    // to the exact place. Slow drags that start well above the bottom of the screen, where the
    // bar may be, and stay inside the app, put it there if the button is not answered.
    let under = Sim.safari.webViews.buttons["Mark under header"]
    if ProcessInfo.processInfo.environment["INK_N_DRAGS"] != "1", under.waitForExistence(timeout: 5) {
      under.tap()
      _ = waitFor(5) { (Page.report()?.rect("mk").map { abs($0.midY - 25) < 4 }) ?? false }
    }
    for _ in 0..<8 {
      guard let r = Page.report(within: 5, where: { $0.rect("mk") != nil }), let m = r.rect("mk") else { continue }
      let d = m.midY - 25
      if abs(d) < 6 { break }
      let start = d > 0 ? view.y + f1.height * 0.7 : view.y + 120
      let end = d > 0 ? max(view.y + 80, start - d) : min(view.y + f1.height * 0.7, start - d)
      Touch.drag(CGPoint(x: x0 + 260, y: start), CGPoint(x: x0 + 260, y: end), velocity: .slow)
      Thread.sleep(forTimeInterval: 1.2)
    }
    let mk = Page.report()?.rect("mk")
    let still = Shot().inkCount(in: header)
    let rr = Page.report()
    lines.append(String(format: "at rest with the marked row at %.0f pt of the app (scrolled %@, height %@, client %@, window %@): %d pt of ink over the header", mk?.midY ?? -1, rr?.values["sy"] ?? "?", rr?.values["sh"] ?? "?", rr?.values["ch"] ?? "?", rr?.values["ih"] ?? "?", still))
    attach(self, "the marked row under the app header")
    XCTAssertTrue((mk?.midY ?? -1) > 4 && (mk?.midY ?? 99) < 46, "The slow drags did not put the marked row under the header: \(mk.map { "\($0.midY)" } ?? "no mark")")
    XCTAssertEqual(still, 0, "The ink shows over the app's header at rest: \(still) pt")
    // A fling down, to the top and its bounce, then a fling up past the header again.
    Touch.drag(CGPoint(x: x0 + 260, y: view.y + 120), CGPoint(x: x0 + 260, y: view.y + 420), velocity: .fast)
    let (o1, g1) = watch(2.5, "fling down to the top and the bounce")
    Touch.drag(CGPoint(x: x0 + 260, y: view.y + f1.height * 0.7), CGPoint(x: x0 + 260, y: view.y + f1.height * 0.7 - 220), velocity: .fast)
    let (o2, g2) = watch(2.5, "fling up")
    XCTAssertEqual(o1 + o2, 0, "Screenshots with ink over the app's header during the flings: \(o1 + o2)")
    XCTAssertEqual(g1 + g2, 0, "Screenshots with the note more than 1.5 pt off the mark during the flings: \(g1 + g2)")

    // A note on the header stays on the header.
    Touch.drag(CGPoint(x: x0 + 260, y: view.y + 300), CGPoint(x: x0 + 260, y: view.y + 900), velocity: .fast)
    Thread.sleep(forTimeInterval: 2)
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    let hy = view.y + 25
    Touch.drag(CGPoint(x: x0 + 200, y: hy), CGPoint(x: x0 + 330, y: hy + 1))
    let onHeader = CGRect(x: x0 + 190, y: view.y + 3, width: 150, height: 44)
    XCTAssertTrue(waitFor(5) { Shot().inkCount(in: onHeader) > 10 }, "The stroke on the header was not drawn")
    Thread.sleep(forTimeInterval: 2)
    XCTAssertTrue(Popup.setDraw(false))
    Thread.sleep(forTimeInterval: 1)
    guard let h0 = Shot().inkCenter(in: onHeader) else { return XCTFail("The note on the header is not in sight") }
    Touch.drag(CGPoint(x: x0 + 260, y: view.y + f1.height * 0.7), CGPoint(x: x0 + 260, y: view.y + f1.height * 0.7 - 220), velocity: .fast)
    var shots = 0
    var off: [CGFloat] = []
    let t0 = Date()
    while Date().timeIntervalSince(t0) < 2.5 {
      let s = Shot()
      shots += 1
      off.append(s.inkCenter(in: onHeader).map { abs($0.y - h0.y) } ?? 99)
    }
    lines.append("scroll timelines in the app's frame: \(Page.report()?.values["st"] == "1" ? "yes" : "no")")
    let way = Page.report()?.values["way"] ?? "?"
    lines.append("way under the header: \(way)")
    lines.append(String(format: "note on the header during a fling: %d shots, worst %.1f pt from where it was, %d without it", shots, off.max() ?? -1, off.filter { $0 == 99 }.count))
    note(tag, lines.joined(separator: "; "))
    XCTAssertEqual(way, want, "The way the extension put the ink under the app's header")
    attach(self, "real shape after the flings under the header")
    XCTAssertLessThanOrEqual(off.max() ?? 99, 1.5, "The note on the header left the header during the fling")
  }
}

extension Shot {
  /// The rows of pure red in a rectangle (in points), top to bottom, one sample per point, or nil with none.
  func redSpan(in rect: CGRect) -> CGRect? {
    var y0: CGFloat?
    var y1: CGFloat = 0
    for y in stride(from: rect.minY, through: rect.maxY, by: 1) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 1) {
        if let (px, py) = pixel(CGPoint(x: x, y: y)), let (r, g, b) = rgb(px, py), r > 200, g < 70, b < 70 {
          if y0 == nil { y0 = y }
          y1 = y
          break
        }
      }
    }
    return y0.map { CGRect(x: rect.minX, y: $0, width: rect.width, height: y1 - $0 + 1) }
  }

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
