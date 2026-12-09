import XCTest

/// A PDF address in Mobile Safari, opened the way a person would: Safari loads the PDF from its
/// site, the extension's viewer page takes its place in the tab, the ink tools show at the bottom, a finger writes on a
/// line of the PDF, the viewer zooms in, the page reloads, and the ink is on the same line each
/// time. The viewer page is an extension page, whose contents the simulator does not put in
/// Safari's accessibility tree, so the test reads the screen: the viewer's own colours, the lines
/// of text on the page and the ink on them. The real arXiv PDF is visited only when asked for
/// (INK_SIM_PDF_REAL=1 in sim/run.sh).
final class M_PdfTests: XCTestCase {
  override class func setUp() {
    super.setUp()
    Sim.safari.terminate()
    Sim.safari.launch()
    _ = Sim.safari.wait(for: .runningForeground, timeout: 20)
  }

  override func setUp() {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    if Sim.safari.state != .runningForeground { Sim.safari.activate() }
  }

  override func tearDown() {
    attach(self, name)
  }

  // MARK: - The screen

  static func near(_ c: (Int, Int, Int)?, _ want: (Int, Int, Int), _ tol: Int) -> Bool {
    guard let c else { return false }
    return abs(c.0 - want.0) <= tol && abs(c.1 - want.1) <= tol && abs(c.2 - want.2) <= tol
  }

  static func color(_ s: Shot, _ p: CGPoint) -> (Int, Int, Int)? {
    guard let (x, y) = s.pixel(p) else { return nil }
    return s.rgb(x, y)
  }

  /// The viewer's grey-beige background beside the pages and its light top bar. Safari's own PDF
  /// view has neither.
  static func viewerShown(_ s: Shot) -> Bool {
    near(color(s, CGPoint(x: 5, y: 600)), (235, 229, 218), 8) && near(color(s, CGPoint(x: 410, y: 160)), (252, 250, 245), 6)
  }

  static func isText(_ c: (Int, Int, Int)) -> Bool {
    c.0 < 90 && abs(c.0 - c.1) < 12 && abs(c.0 - c.2) < 12
  }

  /// The top edge of the first page: under the viewer's bar, the first white row after a row that
  /// is not white (the background, or the page's edge), in the middle.
  static func pageTop(_ s: Shot) -> CGFloat? {
    let white = { (c: (Int, Int, Int)?) -> Bool in c.map { $0.0 > 249 && $0.1 > 249 && $0.2 > 249 } ?? false }
    var y: CGFloat = 170
    var wasOther = false
    while y < 800 {
      let c = color(s, CGPoint(x: 410, y: y))
      if !white(c) { wasOther = true } else if wasOther { return y }
      y += 1
    }
    return nil
  }

  /// Lines of text between two heights, from the top: rows with dark grey text, joined across
  /// gaps of up to 2 points. The pen's marks are blue and does not count.
  static func bands(_ s: Shot, from top: CGFloat, to bottom: CGFloat) -> [(minY: CGFloat, maxY: CGFloat, minX: CGFloat, maxX: CGFloat)] {
    var out: [(minY: CGFloat, maxY: CGFloat, minX: CGFloat, maxX: CGFloat)] = []
    var y = top
    while y <= bottom {
      var n = 0
      var x0: CGFloat = .infinity
      var x1: CGFloat = -.infinity
      var x: CGFloat = 30
      while x <= 790 {
        if let c = color(s, CGPoint(x: x, y: y)), isText(c) {
          n += 1
          x0 = min(x0, x)
          x1 = max(x1, x)
        }
        x += 2
      }
      if n >= 2 {
        if let last = out.last, y - last.maxY <= 3 {
          out[out.count - 1] = (last.minY, y, min(last.minX, x0), max(last.maxX, x1))
        } else {
          out.append((y, y, x0, x1))
        }
      }
      y += 1
    }
    return out
  }

  /// The box round the ink in a part of the screen, and how many ink samples it holds.
  static func ink(_ s: Shot, in r: CGRect) -> (box: CGRect, n: Int) {
    var n = 0
    var b = CGRect.null
    var y = r.minY
    while y <= r.maxY {
      var x = r.minX
      while x <= r.maxX {
        if let c = color(s, CGPoint(x: x, y: y)), Shot.isInk(c) {
          n += 1
          b = b.union(CGRect(x: x, y: y, width: 1, height: 1))
        }
        x += 2
      }
      y += 2
    }
    return (b, n)
  }

  /// The index of the line of text the ink lies on, or nil.
  static func line(of ink: CGRect, in lines: [(minY: CGFloat, maxY: CGFloat, minX: CGFloat, maxX: CGFloat)]) -> Int? {
    lines.firstIndex { ink.midY >= $0.minY - 5 && ink.midY <= $0.maxY + 5 }
  }

  static func pitch(_ lines: [(minY: CGFloat, maxY: CGFloat, minX: CGFloat, maxX: CGFloat)]) -> CGFloat {
    guard lines.count > 2 else { return 0 }
    let gaps = zip(lines.dropFirst(), lines).map { ($0.minY + $0.maxY) / 2 - ($1.minY + $1.maxY) / 2 }.sorted()
    return gaps[gaps.count / 2]
  }

  /// The icons of the ink bar from left to right: the centres of runs of columns where the bar
  /// changed the screen, at the height of its buttons.
  static func barIcons(before a: Shot, after b: Shot) -> (icons: [CGFloat], y: CGFloat)? {
    var rows: [CGFloat] = []
    var y: CGFloat = 1000
    while y < 1176 {
      var x: CGFloat = 0
      while x < 820 {
        if let p = color(a, CGPoint(x: x, y: y)), let q = color(b, CGPoint(x: x, y: y)),
          max(abs(p.0 - q.0), abs(p.1 - q.1), abs(p.2 - q.2)) > 60
        {
          rows.append(y)
          break
        }
        x += 2
      }
      y += 1
    }
    guard let lo = rows.first, let hi = rows.last else { return nil }
    let mid = (lo + hi) / 2
    var cols: [CGFloat] = []
    var x: CGFloat = 0
    while x < 820 {
      var dy: CGFloat = -12
      while dy <= 12 {
        if let p = color(a, CGPoint(x: x, y: mid + dy)), let q = color(b, CGPoint(x: x, y: mid + dy)),
          max(abs(p.0 - q.0), abs(p.1 - q.1), abs(p.2 - q.2)) > 60
        {
          cols.append(x)
          break
        }
        dy += 1
      }
      x += 1
    }
    var icons: [CGFloat] = []
    var start: CGFloat?
    var last: CGFloat = -100
    for c in cols {
      if c - last > 6 {
        if let s = start { icons.append((s + last) / 2) }
        start = c
      }
      last = c
    }
    if let s = start { icons.append((s + last) / 2) }
    return (icons, mid)
  }

  /// The handle that shows the ink tools: a short grey line at the bottom in the middle.
  static func handle(_ s: Shot) -> CGPoint? {
    var y: CGFloat = 1178
    while y > 1080 {
      if let c = color(s, CGPoint(x: 410, y: y)), c.0 > 110, c.0 < 190, c.0 - c.2 >= 8 { return CGPoint(x: 410, y: y - 8) }
      y -= 1
    }
    return nil
  }

  /// Draw pressed: the accent colour fills the button beside its icon.
  static func pressedDraw(_ s: Shot, _ p: CGPoint) -> Bool { near(color(s, CGPoint(x: p.x - 17, y: p.y)), (154, 85, 48), 30) }
  /// The finger pressed: a light warm tint instead of the bar's white.
  static func pressedFinger(_ s: Shot, _ p: CGPoint) -> Bool {
    guard let c = color(s, CGPoint(x: p.x - 17, y: p.y)) else { return false }
    return c.2 < 245 && c.0 - c.2 >= 6
  }

  /// The tab's title, which the viewer sets to the PDF's own title.
  static func tabTitle() -> String {
    let f = Sim.safari.textFields.matching(identifier: "TabBarItemTitleContainer")
    for i in 0..<f.count {
      let v = (f.element(boundBy: i).value as? String) ?? ""
      if !v.isEmpty && !v.contains("127.0.0.1") && !v.contains("arxiv.org") && !v.hasPrefix("Search")
        && v != "\(Sim.name) notes" && v != "Simulator page" { return v }
    }
    return ""
  }

  // MARK: - The steps

  /// Draw off and fingers scrolling on the test server's site, as for a person who has not
  /// drawn there.
  func freshSite() {
    Page.currentPath = "sim.html"
    Page.open("sim.html")
    XCTAssertNotNil(Page.report(), "sim.html did not load")
    if Popup.setDraw(true) { _ = Fingers.set(false) }
    _ = Popup.setDraw(false)
  }

  /// Opens the PDF at url, writes on line k of its first page with a finger, zooms in, reloads,
  /// and checks that the ink is on line k each time.
  func writeZoomReload(_ url: URL, line k: Int, tag: String) {
    Sim.safari.open(url)
    var shot = Shot()
    let opened = waitFor(45, poll: 1) {
      shot = Shot()
      return Self.viewerShown(shot) && shot.textCount(in: CGRect(x: 60, y: 220, width: 700, height: 600)) > 150
    }
    attach(self, "\(tag)-viewer")
    XCTAssertTrue(opened, "\(tag): the PDF did not open in \(Sim.name)'s viewer")
    guard opened else { return }

    // The ink tools: a tap on the handle at the bottom shows the bar.
    _ = waitFor(10, poll: 0.5) { Self.handle(Shot()) != nil }
    let before = Shot()
    guard let h = Self.handle(before) else { return XCTFail("\(tag): no handle for the ink tools at the bottom") }
    Touch.tap(h)
    Thread.sleep(forTimeInterval: 0.6)
    let after = Shot()
    attach(self, "\(tag)-bar")
    guard let bar = Self.barIcons(before: before, after: after), bar.icons.count >= 9 else {
      return XCTFail("\(tag): the ink bar did not show after a tap on its handle")
    }
    // Grip, Draw, pen, pointer, highlighter, eraser, lasso, finger: Draw is the second icon and
    // the finger the eighth, 285 points to its right (44 point buttons, 2 point gaps, a divider).
    var draw = CGPoint(x: bar.icons[1], y: bar.y)
    var finger = CGPoint(x: bar.icons[7], y: bar.y)
    if abs(finger.x - draw.x - 285) > 16 {
      draw = CGPoint(x: bar.icons[0] + 34, y: bar.y)
      finger = CGPoint(x: bar.icons[0] + 319, y: bar.y)
    }
    if !Self.pressedDraw(after, draw) { Touch.tap(draw) }
    let drawOn = waitFor(4) { Self.pressedDraw(Shot(), draw) }
    XCTAssertTrue(drawOn, "\(tag): Draw on the viewer's bar did not turn on")
    if !Self.pressedFinger(Shot(), finger) { Touch.tap(finger) }
    let fingerOn = waitFor(4) { Self.pressedFinger(Shot(), finger) }
    XCTAssertTrue(fingerOn, "\(tag): the finger on the viewer's bar did not turn on")

    // One finger across line k of the first page.
    shot = Shot()
    guard let top0 = Self.pageTop(shot) else { return XCTFail("\(tag): the first page's top is not on the screen") }
    let lines0 = Self.bands(shot, from: top0 + 2, to: 1040)
    guard lines0.count > k else { return XCTFail("\(tag): \(lines0.count) lines of text on the first page") }
    let target = lines0[k]
    let y = (target.minY + target.maxY) / 2
    let x0 = max(40, target.minX - 8)
    let x1 = min(780, max(x0 + 120, min(target.maxX + 8, x0 + 320)))
    Touch.drag(CGPoint(x: x0, y: y), CGPoint(x: x1, y: y + 1))
    Thread.sleep(forTimeInterval: 1.5)
    let page = CGRect(x: 20, y: top0, width: 780, height: 1040 - top0)
    shot = Shot()
    attach(self, "\(tag)-written")
    let ink1 = Self.ink(shot, in: page)
    let lines1 = Self.bands(shot, from: top0 + 2, to: 1040)
    let on1 = Self.line(of: ink1.box, in: lines1)
    XCTAssertGreaterThan(ink1.n, 20, "\(tag): a finger across line \(k) left no ink")
    XCTAssertEqual(on1, k, "\(tag): the ink is not on line \(k) as written")

    // Zoom in twice with the viewer's own button.
    Touch.tap(CGPoint(x: 648, y: 160))
    Thread.sleep(forTimeInterval: 1.5)
    Touch.tap(CGPoint(x: 648, y: 160))
    Thread.sleep(forTimeInterval: 2.5)
    shot = Shot()
    attach(self, "\(tag)-zoomed")
    let top2 = Self.pageTop(shot)
    let lines2 = top2.map { Self.bands(shot, from: $0 + 2, to: 1040) } ?? []
    let ink2 = Self.ink(shot, in: CGRect(x: 0, y: (top2 ?? 180), width: 820, height: 1040 - (top2 ?? 180)))
    let on2 = Self.line(of: ink2.box, in: lines2)
    let grew = Self.pitch(lines2) / max(1, Self.pitch(lines1))
    XCTAssertGreaterThan(grew, 1.08, "\(tag): the viewer did not zoom in (line pitch \(Self.pitch(lines1)) to \(Self.pitch(lines2)))")
    XCTAssertEqual(on2, k, "\(tag): after zooming in, the ink is not on line \(k)")

    // Reload: the viewer takes the PDF over again and the ink comes back on the same line.
    Toolbar.show()
    let reload = Sim.safari.buttons["ReloadButton"]
    if reload.exists && reload.isHittable { reload.tap() } else { Sim.safari.open(url) }
    Thread.sleep(forTimeInterval: 2)
    var ink3: (box: CGRect, n: Int) = (.null, 0)
    var lines3: [(minY: CGFloat, maxY: CGFloat, minX: CGFloat, maxX: CGFloat)] = []
    var on3: Int?
    let back = waitFor(45, poll: 1) {
      shot = Shot()
      guard Self.viewerShown(shot), let t = Self.pageTop(shot) else { return false }
      lines3 = Self.bands(shot, from: t + 2, to: 1040)
      ink3 = Self.ink(shot, in: CGRect(x: 0, y: t, width: 820, height: 1040 - t))
      on3 = Self.line(of: ink3.box, in: lines3)
      return ink3.n > 20 && on3 == k
    }
    attach(self, "\(tag)-reloaded")
    XCTAssertTrue(back, "\(tag): after a reload the ink is not on line \(k) (ink \(ink3.n), on line \(on3.map(String.init) ?? "none"))")
    let title = Self.tabTitle()
    note("pdf-\(tag)", "viewer took the PDF over; bar icons \(bar.icons.count); Draw \(drawOn), finger \(fingerOn); ink on line \(on1.map(String.init) ?? "none") of \(lines1.count) at \(ink1.box.integral); zoomed x\(String(format: "%.2f", grew)): line \(on2.map(String.init) ?? "none") at \(ink2.box.integral); reloaded: line \(on3.map(String.init) ?? "none") at \(ink3.box.integral); tab title \(title)")

    // Leave the site as it was: fingers scroll and Draw off, from the bar that Draw keeps up.
    shot = Shot()
    if Self.pressedFinger(shot, finger) { Touch.tap(finger) }
    Thread.sleep(forTimeInterval: 0.5)
    if Self.pressedDraw(Shot(), draw) { Touch.tap(draw) }
    Thread.sleep(forTimeInterval: 0.5)
  }

  func test01_PdfFromAnotherSiteTakesInkThroughZoomAndReload() throws {
    freshSite()
    writeZoomReload(Sim.url("paper.pdf"), line: 2, tag: "served")
  }

  func test02_RealArxivPdf() throws {
    guard ProcessInfo.processInfo.environment["INK_PDF_REAL"] == "1" else {
      throw XCTSkip("The real arXiv PDF is visited only when asked for (INK_SIM_PDF_REAL=1)")
    }
    writeZoomReload(URL(string: "https://arxiv.org/pdf/1706.03762")!, line: 1, tag: "arxiv")
  }

  /// What the tab shows when a PDF did not open in the viewer: the viewer with no pages, or
  /// Safari's own PDF view with or without the button that offers the viewer.
  func stateNow() -> String {
    let s = Shot()
    if Self.viewerShown(s) { return "the viewer with no pages" }
    let offer = Sim.safari.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Open in'")).firstMatch
    return offer.exists ? "Safari's PDF view with the button \(offer.label)" : "Safari's PDF view, no button"
  }

  /// Opens url and waits until the viewer shows the PDF's text. The seconds it took, or nil.
  func opens(_ url: URL, within t: TimeInterval) -> TimeInterval? {
    let start = Date()
    Sim.safari.open(url)
    let ok = waitFor(t, poll: 1) {
      let s = Shot()
      return Self.viewerShown(s) && s.textCount(in: CGRect(x: 60, y: 220, width: 700, height: 600)) > 150
    }
    return ok ? Date().timeIntervalSince(start) : nil
  }

  /// Large PDFs, a PDF address that redirects and one that needs the site's cookie. The bytes go
  /// from the page to the viewer through the background, so each size must open in the viewer,
  /// and the 20 MB one again on a reload. run.sh samples the memory of the simulator's processes
  /// meanwhile (M-mem.txt).
  func test03_LargeMovedAndCookiePdfs() throws {
    // Each size is tried and said, also after one fails.
    continueAfterFailure = true
    freshSite()
    var rows: [String] = []
    for mb in [5, 20, 60] {
      let t = opens(Sim.url("big-\(mb).pdf"), within: 120)
      attach(self, "big-\(mb)")
      rows.append("\(mb) MB \(t.map { String(format: "%.1f s", $0) } ?? "not opened: \(stateNow())")")
      XCTAssertNotNil(t, "The \(mb) MB PDF did not open in \(Sim.name)'s viewer within 120 s")
      if mb == 20, t != nil {
        Toolbar.show()
        let start = Date()
        let reload = Sim.safari.buttons["ReloadButton"]
        if reload.exists && reload.isHittable { reload.tap() } else { Sim.safari.open(Sim.url("big-20.pdf")) }
        Thread.sleep(forTimeInterval: 2)
        let back = waitFor(120, poll: 1) {
          let s = Shot()
          return Self.viewerShown(s) && s.textCount(in: CGRect(x: 60, y: 220, width: 700, height: 600)) > 150
        }
        rows.append("20 MB reload \(back ? String(format: "%.1f s", Date().timeIntervalSince(start)) : "not opened")")
        XCTAssertTrue(back, "The 20 MB PDF did not open again on a reload")
      }
    }
    let moved = opens(Sim.url("moved.pdf"), within: 45)
    attach(self, "moved")
    rows.append("redirected \(moved.map { String(format: "%.1f s", $0) } ?? "not opened")")
    XCTAssertNotNil(moved, "A PDF address that redirects did not open in the viewer")
    Page.open("cookie.html")
    Thread.sleep(forTimeInterval: 1)
    let cookie = opens(Sim.url("cookie.pdf"), within: 45)
    attach(self, "cookie")
    rows.append("with the site's cookie \(cookie.map { String(format: "%.1f s", $0) } ?? "not opened")")
    XCTAssertNotNil(cookie, "A PDF that needs the site's cookie did not open in the viewer")
    note("pdf-sizes", rows.joined(separator: "; "))
  }
}
