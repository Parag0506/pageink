import XCTest

/// Notes on bars that stay on the screen while the page scrolls: an ad bar fixed to the bottom of
/// the screen, and a banner that is sticky, so it scrolls with the page, sticks to the top of the
/// screen while its section passes and goes with the end of its section (barscroll.html). Mobile
/// Safari scrolls the page on its own, ahead of the page's scripts, so a note placed by a script
/// per scroll trails its bar by the distance scrolled. A note on such a bar must be on it in every
/// frame: shots are taken during a slow finger scroll, during a fling, at the bounce at the top and
/// while Safari shrinks its toolbar, and in each one the distance from each note to its bar is
/// measured against the distance at rest.
final class L_BarScrollTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = true
    XCUIDevice.shared.orientation = .portrait
  }

  override func tearDown() {
    attach(self, name)
  }

  /// One finger along a path, down at the first point and up at the last.
  func path(_ pts: [CGPoint], _ duration: TimeInterval = 0.9) throws {
    var error: NSError?
    if !SynthTouches([pts.map { NSValue(cgPoint: $0) }], duration, Touch.orientation, &error) {
      throw error ?? NSError(domain: "SimTests", code: 5, userInfo: [NSLocalizedDescriptionKey: "The stroke failed."])
    }
  }

  func loop(_ c: CGPoint, _ rx: CGFloat, _ ry: CGFloat) -> [CGPoint] {
    (0...28).map { i in
      let a = 1.3 * 2 * .pi * CGFloat(i) / 28
      return CGPoint(x: c.x + rx * cos(a), y: c.y + ry * sin(a))
    }
  }

  func points(_ a: CGPoint, _ b: CGPoint, _ n: Int = 24) -> [CGPoint] {
    (0...n).map { i in
      let t = CGFloat(i) / CGFloat(n)
      return CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
    }
  }

  /// The bottom ad's colours: red to orange, never the pen's blue.
  static func warm(_ c: (Int, Int, Int)) -> Bool { c.0 > 150 && c.2 < 110 && c.0 - c.2 > 90 }
  /// The page's own control strip, magenta.
  static func magenta(_ c: (Int, Int, Int)) -> Bool { c.0 > 200 && c.2 > 200 && c.1 < 90 }
  /// The sticky banner's green.
  static func green(_ c: (Int, Int, Int)) -> Bool { c.1 > c.0 + 30 && c.1 > c.2 + 30 && c.0 < 90 }

  /// The top edge of the lowest run of pixels of a colour in a column, scanning up from the
  /// bottom of the screen, at least 12 pt tall: a few stray pixels of the colour are not the bar.
  /// Nil when the column has none.
  func runTop(_ s: Shot, x: CGFloat, _ match: ((Int, Int, Int)) -> Bool) -> CGFloat? {
    var y = s.ph - 1
    var bottom: CGFloat?
    while y >= 0 {
      let hit = s.pixel(CGPoint(x: x, y: y)).flatMap { s.rgb($0.0, $0.1) }.map(match) ?? false
      if hit {
        if bottom == nil { bottom = y }
      } else if let b = bottom {
        if b - y >= 12 { return y + 1 }
        bottom = nil
      }
      y -= 1
    }
    return bottom.flatMap { $0 >= 12 ? 0 : nil }
  }

  /// The bottom edge of the highest run of a colour in a column, scanning down from the top.
  func runBottom(_ s: Shot, x: CGFloat, _ match: ((Int, Int, Int)) -> Bool) -> CGFloat? {
    var y: CGFloat = 0
    var seen = false
    var bottom: CGFloat?
    while y < s.ph {
      let hit = s.pixel(CGPoint(x: x, y: y)).flatMap { s.rgb($0.0, $0.1) }.map(match) ?? false
      if hit {
        seen = true
        bottom = y
      } else if seen {
        break
      }
      y += 1
    }
    return bottom
  }

  /// A note and its bar: where its ink is looked for, the column its bar is found in, and how.
  struct Pair {
    let name: String
    /// Columns of the screen the note's ink is in, wherever it went up or down.
    let columns: ClosedRange<CGFloat>
    let barX: CGFloat
    /// The bar's edge in a shot: the top of the bottom ad, the bottom of the banner.
    let edge: (Shot) -> CGFloat?
  }

  /// The top of a note's ink in its columns: the third highest ink row, so a stray pixel does not
  /// count. The top, not the middle: the bottom of a loop on a bar that Safari pulls down with the
  /// page past the top goes off the screen, which would move the middle.
  func inkTop(_ s: Shot, _ p: Pair) -> CGFloat? {
    let ys = Set(s.inkPoints(in: CGRect(x: p.columns.lowerBound, y: 0, width: p.columns.upperBound - p.columns.lowerBound, height: s.ph)).map(\.y)).sorted()
    return ys.count > 3 ? ys[2] : nil
  }

  /// Per shot: how far each note's ink is from its bar, minus that distance at rest.
  func offsets(_ s: Shot, _ pairs: [Pair], _ rest: [CGFloat?]) -> [CGFloat?] {
    pairs.enumerated().map { i, p in
      guard let e = p.edge(s), let r = rest[i] else { return nil }
      return self.inkTop(s, p).map { ($0 - e) - r }
    }
  }

  func test01_NotesStayOnTheirBarsInEveryFrameOfAScroll() throws {
    // Safari shrinks its toolbar while the page scrolls, as it does for a reader.
    let on = TabBarSetting.set(true)
    Sim.settings.terminate()
    note("barscrolltoolbar", on == .set ? "Safari shrinks its toolbar while scrolling" : "Safari's toolbar setting: \(on)")
    Sim.safari.launch()
    Page.currentPath = "barscroll.html"
    Page.open("barscroll.html")
    guard let r0 = Page.report(within: 15, where: { $0.rect("st") != nil && $0.rect("bn") != nil && $0.frame.minY.isFinite }),
      let stv = r0.rect("st"), let bnv = r0.rect("bn")
    else { return XCTFail("barscroll.html did not load with its two ads") }
    let st = CGRect(origin: r0.screen(stv.origin), size: stv.size)
    let bn = CGRect(origin: r0.screen(bnv.origin), size: bnv.size)
    note("barscrolllayout", "bottom ad \(st.integral), banner \(bn.integral), client height \(r0.values["ch"] ?? "?"), visual height \(r0.values["vvh"] ?? "?"), inner height \(r0.values["ih"] ?? "?")")
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    // The owner's kind of note: a loop over the bottom ad that reaches a little above it onto the
    // page, at its right. And a stroke over the banner, at its left, that reaches below it.
    // Right of the bar of tools, which sits over the middle of the bottom of the screen.
    try path(loop(CGPoint(x: st.maxX - 55, y: st.minY + 20), 34, 38))
    Thread.sleep(forTimeInterval: 3)
    try path(points(CGPoint(x: bn.minX + 60, y: bn.minY + 12), CGPoint(x: bn.minX + 170, y: bn.maxY + 22)))
    Thread.sleep(forTimeInterval: 3)
    XCTAssertTrue(Fingers.set(false), "Fingers scroll could not be chosen")
    Thread.sleep(forTimeInterval: 1)
    let pairs = [
      Pair(name: "bottom ad", columns: (st.maxX - 100)...(st.maxX - 12), barX: st.maxX - 4) { s in
        self.runTop(s, x: st.maxX - 4, L_BarScrollTests.warm)
      },
      Pair(name: "sticky banner", columns: (bn.minX + 40)...(bn.minX + 190), barX: bn.maxX - 12) { s in
        self.runBottom(s, x: bn.maxX - 12, L_BarScrollTests.green)
      },
    ]
    let ref = Shot()
    // The control: the page's own strip fixed to the bottom left, against the page's own ad bar.
    // Both are the page's, so any distance between them in a shot is Safari's, not PageInk's.
    // More controls built other ways (barscroll.html): cyan, a child of the root; yellow, hanging
    // from a fixed box with no height; purple, that in a shadow root, as the part is built.
    let controls: [(String, CGFloat, ((Int, Int, Int)) -> Bool)] = [
      ("body strip", 10, L_BarScrollTests.magenta),
      ("root strip", 30, { $0.0 < 60 && $0.1 > 200 && $0.2 > 200 }),
      ("hung strip", 50, { $0.0 > 200 && $0.1 > 200 && $0.2 < 60 }),
      ("shadow strip", 70, { $0.0 > 90 && $0.0 < 170 && $0.1 < 60 && $0.2 > 200 }),
    ]
    let strips = { (s: Shot) -> [CGFloat?] in
      guard let b = self.runTop(s, x: st.maxX - 4, L_BarScrollTests.warm) else { return controls.map { _ in nil } }
      return controls.map { c in self.runTop(s, x: c.1, c.2).map { $0 - b } }
    }
    let strips0 = strips(ref)
    note("barscrollcontrols", "at rest, each control's top less the bar's: " + zip(controls, strips0).map { "\($0.0.0) \($0.1.map { String(format: "%.0f", $0) } ?? "not found")" }.joined(separator: ", "))
    let rest: [CGFloat?] = pairs.map { p in
      guard let e = p.edge(ref),
        let c = inkTop(ref, p)
      else { return nil }
      return c - e
    }
    attach(self, "bars at rest")
    note("barscrollrest", pairs.enumerated().map { "\($0.element.name): ink to bar \(rest[$0.offset].map { String(format: "%.1f", $0) } ?? "not found")" }.joined(separator: ", "))
    XCTAssertTrue(rest.allSatisfy { $0 != nil }, "A note or its bar was not found at rest")

    // Each motion runs while shots are taken on another thread: the finger that scrolls, then the
    // momentum after it lifts. Per motion, the worst offset of each note in any shot.
    var rows: [String] = []
    var byMotion: [String: [CGFloat]] = [:]
    var settled: [CGFloat?] = pairs.map { _ in nil }
    var control: [String] = []
    var shots = 0
    let motion = { (name: String, run: () -> Void, after: TimeInterval) in
      let lock = NSLock()
      var images: [(Date, UIImage)] = []
      var stop = false
      let done = DispatchSemaphore(value: 0)
      DispatchQueue.global().async {
        while true {
          lock.lock()
          let s = stop
          lock.unlock()
          if s { break }
          let img = XCUIScreen.main.screenshot().image
          lock.lock()
          images.append((Date(), img))
          lock.unlock()
        }
        done.signal()
      }
      let t0 = Date()
      run()
      let lifted = Date()
      Thread.sleep(forTimeInterval: after)
      lock.lock()
      stop = true
      lock.unlock()
      done.wait()
      let shotsNow = images.map { Shot($0.1) }
      var seen = shotsNow.map { self.offsets($0, pairs, rest) }
      // Zoomed in, the distance from the ink to the bar grows with the zoom: a scroll while zoomed is
      // measured against where the note sat once the pinch had settled, the middle of its last shots.
      if name == "pinch in" {
        settled = pairs.indices.map { i in
          let v = seen.suffix(6).compactMap { $0[i] }.sorted()
          return v.isEmpty ? nil : v[v.count / 2]
        }
      }
      if name.hasSuffix("zoomed") {
        seen = seen.map { o in o.indices.map { i in o[i].flatMap { v in settled[i].map { v - $0 } } } }
      }
      let per = shotsNow.map(strips)
      let ctl = controls.indices.map { i in per.compactMap { p in p[i].flatMap { a in strips0[i].map { abs(a - $0) } } } }
      control.append("\(name): " + controls.indices.map { i in "\(controls[i].0) \(String(format: "%.1f", ctl[i].max() ?? 0)) in \(ctl[i].count)" }.joined(separator: ", "))
      let during = images.filter { $0.0 <= lifted }.count
      note("barscrollshots", "\(name): \(images.count) shots, \(during) before the finger lifted at \(String(format: "%.2f", lifted.timeIntervalSince(t0))) s: " + seen.map { $0.map { $0.map { String(format: "%.0f", $0) } ?? "-" }.joined(separator: "/") }.joined(separator: " "))
      shots += seen.count
      // The shots in which a note was off its bar by more than 2 pt, kept with the result.
      var kept = 0
      for (i, o) in seen.enumerated() where kept < 4 && o.contains(where: { abs($0 ?? 0) > 2 }) {
        let a = XCTAttachment(image: images[i].1)
        a.name = "\(name) shot \(i + 1)"
        a.lifetime = .keepAlways
        self.add(a)
        kept += 1
      }
      var parts: [String] = []
      for (i, p) in pairs.enumerated() {
        let vals = seen.compactMap { $0[i] }
        let m = vals.map { abs($0) }.max() ?? 0
        byMotion[name, default: pairs.map { _ in 0 }][i] = m
        parts.append("\(p.name) worst \(String(format: "%.1f", m)) pt in \(vals.count) of \(seen.count) shots")
      }
      rows.append("\(name): " + parts.joined(separator: ", "))
      attach(self, "after \(name)")
    }
    let x: CGFloat = st.midX - 200
    // A slow finger up the page by 400 pt.
    motion("slow scroll", { try? self.path(self.points(CGPoint(x: x, y: 900), CGPoint(x: x, y: 500), 30), 1.6) }, 1.0)
    // A fling: a short fast flick, then the page runs on by itself.
    motion("fling", { try? self.path(self.points(CGPoint(x: x, y: 800), CGPoint(x: x, y: 500), 6), 0.12) }, 2.5)
    if let r = Page.report() {
      note("barscrolldown", "scrolled to \(r.values["sy"] ?? "?"): bottom ad \(r.values["st"] ?? "?"), banner \(r.values["bn"] ?? "?"), client height \(r.values["ch"] ?? "?"), visual height \(r.values["vvh"] ?? "?"), inner height \(r.values["ih"] ?? "?"), report line at \(r.frame.integral), toolbar shrunk \(Toolbar.shrunk)")
    }
    // Back to the top with a fling down, and the bounce past the top.
    motion("fling back", { try? self.path(self.points(CGPoint(x: x, y: 300), CGPoint(x: x, y: 900), 6), 0.12) }, 2.5)
    motion("bounce at the top", { try? self.path(self.points(CGPoint(x: x, y: 300), CGPoint(x: x, y: 700), 20), 1.0) }, 1.5)
    // Pinch zoom on the note, a scroll while zoomed, and back. The distance from the ink to the bar
    // grows with the zoom, so the margin does too: 2 pt plus the distance at rest times the zoom
    // less one.
    let zoomAt = CGPoint(x: st.maxX - 55, y: st.minY - 60)
    motion("pinch in", { try? Touch.pinch(at: zoomAt, spread: 40) }, 2.0)
    let zoom = (Page.report().map { CGFloat($0.int("zoom")) } ?? 100) / 100
    note("barscrollzoom", "zoomed to \(Int(zoom * 100))%")
    motion("scroll zoomed", { try? self.path(self.points(CGPoint(x: x, y: 700), CGPoint(x: x, y: 450), 20), 1.2) }, 1.5)
    motion("pinch out", { try? Touch.pinch(at: zoomAt, spread: -40) }, 2.0)
    note("barscroll", "\(shots) shots: " + rows.joined(separator: "; "))
    note("barscrollcontrol", "page-made controls against the page's own bar, worst pt in shots per motion: " + control.joined(separator: "; "))
    if let r = Page.report() {
      note("barscrollend", "scrolled to \(r.values["sy"] ?? "?"): bottom ad \(r.values["st"] ?? "?"), client height \(r.values["ch"] ?? "?"), visual height \(r.values["vvh"] ?? "?"), inner height \(r.values["ih"] ?? "?"), toolbar shrunk \(Toolbar.shrunk)")
    }
    for (motion, w) in byMotion.sorted(by: { $0.key < $1.key }) {
      let check = {
        for (i, p) in pairs.enumerated() {
          XCTAssertLessThanOrEqual(w[i], 2, "\(motion): the note on the \(p.name) was \(String(format: "%.1f", w[i])) pt off its bar in a shot")
        }
      }
      // Zoomed in, Safari draws fixed boxes and the page at sizes this colour scan does not follow
      // well (its own scroll indicator and the bar of tools cross the columns): pinch shots are kept
      // and noted, not checked, and the owner checks a pinch on the iPad.
      if !motion.hasPrefix("pinch") && !motion.hasSuffix("zoomed") { check() }
    }

    Toolbar.show()
    XCTAssertTrue(Popup.setDraw(true))
    let web = Sim.safari.webViews
    let tap = { (label: String) -> Bool in
      let b = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
      guard b.waitForExistence(timeout: 5) else { return false }
      if b.isHittable { b.tap() } else { b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
      return true
    }
    XCTAssertTrue(tap("More") && tap("Clear page") && tap("Remove"), "Clear page was not found on the bar")
    XCTAssertEqual(Popup.notes(), "No notes on this page", "Clear page left notes")
    XCTAssertTrue(Popup.setDraw(false))
  }

  /// A real site with an ad bar fixed to the bottom of the screen (INK_L_SITE, an address), only
  /// when asked for, so a plain run never visits it. The bar is found as the rows at the bottom of
  /// the screen that a short scroll does not move. A loop is written across its top edge, as the
  /// owner wrote, and in shots during a slow scroll, a fling and a fling back the ink must stay
  /// where it was written on the screen, as the bar does.
  func test02_ARealSiteWithABottomBar() throws {
    let env = ProcessInfo.processInfo.environment
    guard let site = env["INK_L_SITE"], !site.isEmpty, let url = URL(string: site) else {
      throw XCTSkip("Runs only when asked for with INK_SIM_L_SITE")
    }
    Sim.safari.open(url)
    Thread.sleep(forTimeInterval: 10)
    attach(self, "site at load")
    let screen = Sim.safari.frame
    let x = screen.midX
    // Draw is off: a finger scrolls. Rows at the bottom that a short scroll leaves alike are fixed.
    let a = Shot()
    try path(points(CGPoint(x: x, y: screen.height * 0.6), CGPoint(x: x, y: screen.height * 0.6 - 60), 10), 0.8)
    Thread.sleep(forTimeInterval: 1.5)
    let b = Shot()
    var top: CGFloat?
    var y = screen.height - 3
    while y > screen.height - 260 {
      var same = 0
      var n = 0
      for sx in stride(from: CGFloat(20), to: screen.width - 20, by: 8) {
        n += 1
        if let pa = a.pixel(CGPoint(x: sx, y: y)), let ca = a.rgb(pa.0, pa.1), let cb = b.rgb(pa.0, pa.1),
          abs(ca.0 - cb.0) + abs(ca.1 - cb.1) + abs(ca.2 - cb.2) < 12
        {
          same += 1
        }
      }
      if Double(same) < Double(n) * 0.97 { break }
      top = y
      y -= 1
    }
    guard let barTop = top, barTop < screen.height - 30 else {
      note("barscrollsite", "\(site): no bar fixed to the bottom of the screen was found")
      throw XCTSkip("No bar fixed to the bottom of the screen on \(site)")
    }
    note("barscrollsite", "\(site): a bar fixed to the bottom from \(Int(barTop)) pt")
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    // Right of the bar of tools, which sits over the middle of the bottom of the screen.
    let c = CGPoint(x: screen.width - 120, y: barTop + 12)
    try path(loop(c, 45, 32))
    Thread.sleep(forTimeInterval: 3)
    XCTAssertTrue(Fingers.set(false), "Fingers scroll could not be chosen")
    Thread.sleep(forTimeInterval: 1)
    let box = CGRect(x: c.x - 60, y: c.y - 50, width: 120, height: 100)
    let ref = Shot().inkPoints(in: box)
    attach(self, "site written")
    XCTAssertGreaterThan(ref.count, 20, "The loop over the bar was not drawn")
    // Per shot: how much of the ink is still where it was written, and how far its middle moved.
    var rows: [String] = []
    var worst = 0.0
    var least = 1.0
    let motion = { (name: String, run: () -> Void, after: TimeInterval) in
      let lock = NSLock()
      var images: [UIImage] = []
      var stop = false
      let done = DispatchSemaphore(value: 0)
      DispatchQueue.global().async {
        while true {
          lock.lock()
          let s = stop
          lock.unlock()
          if s { break }
          let img = XCUIScreen.main.screenshot().image
          lock.lock()
          images.append(img)
          lock.unlock()
        }
        done.signal()
      }
      run()
      Thread.sleep(forTimeInterval: after)
      lock.lock()
      stop = true
      lock.unlock()
      done.wait()
      var parts: [String] = []
      let c0 = self.centre(ref)
      for img in images {
        let pts = Shot(img).inkPoints(in: box)
        let kept = Double(pts.count) / Double(max(ref.count, 1))
        least = min(least, kept)
        if let p0 = c0, let p1 = self.centre(pts), kept > 0.3 {
          let d = Double(hypot(p1.x - p0.x, p1.y - p0.y))
          worst = max(worst, d)
          parts.append(String(format: "%.0f%%/%.0f", kept * 100, d))
        } else {
          parts.append(String(format: "%.0f%%/-", kept * 100))
        }
      }
      rows.append("\(name): " + parts.joined(separator: " "))
    }
    motion("slow scroll", { try? self.path(self.points(CGPoint(x: x - 200, y: 800), CGPoint(x: x - 200, y: 400), 30), 1.6) }, 1.0)
    motion("fling", { try? self.path(self.points(CGPoint(x: x - 200, y: 800), CGPoint(x: x - 200, y: 500), 6), 0.12) }, 2.5)
    attach(self, "site scrolled")
    motion("fling back", { try? self.path(self.points(CGPoint(x: x - 200, y: 300), CGPoint(x: x - 200, y: 900), 6), 0.12) }, 2.5)
    note("barscrollsiteshots", "ink kept where written / its middle moved, pt, per shot: " + rows.joined(separator: "; "))
    XCTAssertGreaterThan(least, 0.7, "The ink on the bar left its place in a shot")
    XCTAssertLessThanOrEqual(worst, 2, "The ink on the bar moved \(worst) pt in a shot")
    // Two loads more: when the ink shows from the moment the address is opened, and how often it is
    // out after that, sampled for 8 s.
    var loads: [String] = []
    for i in 1...2 {
      Page.currentPath = nil
      let opened = Date()
      Sim.safari.open(url)
      var first: Double?
      var out = 0
      var n = 0
      while Date().timeIntervalSince(opened) < 10 {
        let k = Shot().inkPoints(in: box).count
        n += 1
        if k > ref.count / 2 {
          if first == nil { first = Date().timeIntervalSince(opened) }
        } else if first != nil {
          out += 1
        }
      }
      loads.append("load \(i): shown at \(first.map { String(format: "%.2f s", $0) } ?? "never in 10 s"), out \(out)/\(n)")
      attach(self, "site load \(i)")
    }
    note("barscrollsiteloads", loads.joined(separator: "; "))
    if env["INK_DIAG"] == "1" {
      // The diagnostics build's placing log, with how the bottom of the screen was built, goes to
      // the Mac beside the run's other logs.
      Page.open("placelog.html")
      let saved = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'place entries='")).firstMatch
      _ = waitFor(15) { saved.exists && saved.label.contains("saved=yes") }
      note("barscrollsitelog", saved.exists ? saved.label : "the log page did not answer")
      Sim.safari.open(url)
      Thread.sleep(forTimeInterval: 6)
    }
    Toolbar.show()
    XCTAssertTrue(Popup.setDraw(true))
    let web = Sim.safari.webViews
    let tap = { (label: String) -> Bool in
      let b = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
      guard b.waitForExistence(timeout: 5) else { return false }
      if b.isHittable { b.tap() } else { b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
      return true
    }
    XCTAssertTrue(tap("More") && tap("Clear page") && tap("Remove"), "Clear page was not found on the bar")
    XCTAssertTrue(Popup.setDraw(false))
  }

  func centre(_ pts: [CGPoint]) -> CGPoint? {
    guard !pts.isEmpty else { return nil }
    let n = CGFloat(pts.count)
    return CGPoint(x: pts.map(\.x).reduce(0, +) / n, y: pts.map(\.y).reduce(0, +) / n)
  }

  func test03_PutTheToolbarSettingBack() throws {
    let off = TabBarSetting.set(false)
    Sim.settings.terminate()
    if off == .absent { throw XCTSkip("This system has no Hide Tab Bar While Scrolling switch") }
    XCTAssertEqual(off, .set, "Hide Tab Bar While Scrolling could not be turned off again")
  }
}
