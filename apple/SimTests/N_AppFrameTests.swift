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
    guard let r0 = Page.report(within: 25, where: { rr in ["f1", "f2", "f4"].allSatisfy { rr.values[$0] != "-" } }),
      let a1 = onScreen(r0, "r1"), let a2 = onScreen(r0, "r2"), let a4 = onScreen(r0, "r4")
    else { return XCTFail("appframe.html did not load its app frames") }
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
}
