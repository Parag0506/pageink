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
    // Both are the page's, so any distance between them in a shot is Safari's, not the extension's.
    // More controls built other ways (barscroll.html): cyan, a child of the root; yellow, hanging
    // from a fixed box with no height; purple, that in a shadow root, as the part is built.
    let controls: [(String, CGFloat, ((Int, Int, Int)) -> Bool)] = [
      ("body strip", 10, L_BarScrollTests.magenta),
      ("root strip", 30, { $0.0 < 60 && $0.1 > 200 && $0.2 > 200 }),
      ("hung strip", 50, { $0.0 > 200 && $0.1 > 200 && $0.2 < 60 }),
      ("shadow strip", 70, { $0.0 > 90 && $0.0 < 170 && $0.1 < 60 && $0.2 > 200 }),
    ]
    // Zoomed, everything on the screen moves away from the point the pinch is about, so columns
    // read at rest no longer hold the bar, the strip or the note. Each is found where it is: the
    // note against its ad, scaled by the zoom that the width of the lime strip beside it gives.
    let zoomRest = zoomParts(ref)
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
    // Zoomed: per motion and note, the worst distance from where the zoom puts the note, and in how
    // many shots of how many it was measured. The zoom of a shot is read from the near strip: the
    // distance from its top to the ad's top, over that distance at rest.
    var zoomed: [String: [(worst: CGFloat, n: Int, of: Int)]] = [:]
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
      if name.hasPrefix("pinch") || name.hasSuffix("zoomed"), let r0 = zoomRest {
        // The zoom of a shot is the lime strip's width over its width at rest. The note's ink top to
        // its ad's top must be that at rest times the zoom. The strip's top against the ad's is the
        // control: when they disagree, Safari drew the page's own fixed boxes apart in that frame.
        var z = (worst: CGFloat(0), n: 0, of: shotsNow.count)
        var vals: [String] = []
        var apart = 0
        for (k, shot) in shotsNow.enumerated() {
          guard let q = self.zoomParts(shot) else {
            vals.append("-")
            continue
          }
          let zoom = q.width / r0.width
          let off = abs((q.bar - q.ink) - (r0.bar - r0.ink) * zoom)
          let ctl = abs((q.bar - q.strip) - (r0.bar - r0.strip) * zoom)
          // The page's own strip is not where the zoom puts it either: Safari drew the page's fixed
          // boxes apart in this frame (seen in frames of a pinch out at about 1x and below), so the zoom does not
          // say where anything fixed is in it. Such a shot is noted, not judged.
          if ctl > 2 {
            apart += 1
            z.of -= 1
            vals.append(String(format: "%.2fx/apart %.1f, note %.1f", zoom, ctl, off))
            continue
          }
          z.worst = max(z.worst, off)
          z.n += 1
          if off > 2 {
            let a = XCTAttachment(image: images[k].1)
            a.name = "\(name) zoomed shot \(k + 1)"
            a.lifetime = .keepAlways
            self.add(a)
            note("barscrollzoomedshot", "\(name) shot \(k + 1): strip top \(q.strip), width \(q.width), ink top \(q.ink), ad top \(q.bar); at rest \(r0.strip), \(r0.width), \(r0.ink), \(r0.bar)")
          }
          vals.append(String(format: "%.2fx/%.1f", zoom, off))
        }
        zoomed[name] = [z]
        note("barscrollzoomed", "\(name): the note on the bottom ad worst \(String(format: "%.1f", z.worst)) pt from where the zoom puts it on its ad, in \(z.n) of \(z.of) shots; the strip apart from the ad in \(apart): " + vals.joined(separator: " "))
      }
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
      // Zoomed, the distance from a note to its bar grows with the zoom, as the near strip's does:
      // each shot is checked against the zoom the strip gives in that same shot.
      if !motion.hasPrefix("pinch") && !motion.hasSuffix("zoomed") { check() }
    }
    XCTAssertNotNil(zoomRest, "The near strip or the note was not found at rest")
    for name in ["pinch in", "scroll zoomed", "pinch out"] {
      guard let z = zoomed[name]?.first else { continue }
      // The note sits beside the strip, so it is measured in most shots.
      XCTAssertGreaterThanOrEqual(z.n * 2, z.of, "\(name): the note on the bottom ad was measured in only \(z.n) of \(z.of) shots")
      XCTAssertLessThanOrEqual(z.worst, 2, "\(name): the note on the bottom ad was \(String(format: "%.1f", z.worst)) pt from where the zoom puts it")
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
    // PORT stands for this run's server, so a served copy such as clockads.html can be given.
    guard let raw = env["INK_L_SITE"], !raw.isEmpty,
      let url = URL(string: raw.replacingOccurrences(of: "PORT", with: "\(Sim.port)"))
    else {
      throw XCTSkip("Runs only when asked for with INK_SIM_L_SITE")
    }
    let site = url.absoluteString
    // After the shots of the test before, Safari may not answer accessibility queries, which the
    // page's report line needs: it starts afresh.
    Sim.safari.terminate()
    Sim.safari.launch()
    Sim.safari.open(url)
    Thread.sleep(forTimeInterval: 10)
    attach(self, "site at load")
    // A served copy reports its bottom ad (st) on its line at the top: its top is the bar's, and it
    // must be there. Read before the page scrolls the line away.
    var served: CGFloat?
    if Page.report() != nil {
      guard let r = Page.report(within: 10, where: { $0.rect("st") != nil }), let stv = r.rect("st") else {
        return XCTFail("\(site) reported no bottom ad")
      }
      served = r.screen(stv.origin).y
    }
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
    if let t = served { top = t }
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
    let written = Shot()
    let ref = written.inkPoints(in: box)
    attach(self, "site written")
    XCTAssertGreaterThan(ref.count, 20, "The loop over the bar was not drawn")
    // Per shot: how far the bar moved on the screen (Safari moves fixed boxes as its toolbar comes
    // and goes, most of all on a fling back to the top), then how much of the ink is where it was
    // written on the bar, and how far its middle moved from there.
    let barRef = written
    let shift = { (s: Shot) -> CGFloat? in self.barShift(barRef, s, top: barTop, skip: box.minX...box.maxX, width: screen.width) }
    var rows: [String] = []
    var worst = 0.0
    var least = 1.0
    var unmeasured = 0
    // The served copy's control strip, when the page has one: the strip's top, the ad's top and the
    // ink's top at rest.
    let control = zoomParts(written)
    var stripApart = 0
    var offScreen = 0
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
        let s = Shot(img)
        // A served copy with its control (clockads.html?strip): the note against the lime strip the
        // page fixes to the same edge, in the same shot. When the strip is off its own ad, Safari drew
        // the page's fixed boxes apart in that frame, and the note is judged against the ad it is on.
        if let r0 = control {
          guard let q = self.zoomParts(s) else {
            // Pulled past the top, Safari moves the page's fixed boxes down with the page, off the
            // bottom of the screen: the ad and the strip are gone from the shot, and the note must
            // be gone with them, nowhere else on the screen.
            // Right of the extension's bar of tools, whose colour button is the pen's blue.
            if s.inkPoints(in: CGRect(x: box.minX - 10, y: s.ph * 0.45, width: s.pw - box.minX + 9, height: s.ph * 0.55 - 1)).isEmpty {
              offScreen += 1
              parts.append("off")
              continue
            }
            unmeasured += 1
            parts.append("-")
            let a = XCTAttachment(image: img)
            a.name = "\(name) unmeasured shot \(parts.count)"
            a.lifetime = .keepAlways
            self.add(a)
            continue
          }
          let toStrip = (q.strip - q.ink) - (r0.strip - r0.ink)
          let apart = (q.bar - q.strip) - (r0.bar - r0.strip)
          let toAd = (q.bar - q.ink) - (r0.bar - r0.ink)
          let d = abs(apart) > 2 ? abs(toAd) : abs(toStrip)
          if abs(apart) > 2 { stripApart += 1 }
          worst = max(worst, Double(d))
          parts.append(String(format: "%+.1f/%+.1f/%+.1f", toStrip, apart, toAd))
          continue
        }
        guard let dy = shift(s) else {
          unmeasured += 1
          parts.append("bar?")
          continue
        }
        let pts = s.inkPoints(in: box.offsetBy(dx: 0, dy: dy)).map { CGPoint(x: $0.x, y: $0.y - dy) }
        let kept = Double(pts.count) / Double(max(ref.count, 1))
        least = min(least, kept)
        if let p0 = c0, let p1 = self.centre(pts), kept > 0.3 {
          let d = Double(hypot(p1.x - p0.x, p1.y - p0.y))
          worst = max(worst, d)
          parts.append(String(format: "%+.0f:%.0f%%/%.0f", dy, kept * 100, d))
        } else {
          parts.append(String(format: "%+.0f:%.0f%%/-", dy, kept * 100))
        }
      }
      rows.append("\(name): " + parts.joined(separator: " "))
    }
    motion("slow scroll", { try? self.path(self.points(CGPoint(x: x - 200, y: 800), CGPoint(x: x - 200, y: 400), 30), 1.6) }, 1.0)
    motion("fling", { try? self.path(self.points(CGPoint(x: x - 200, y: 800), CGPoint(x: x - 200, y: 500), 6), 0.12) }, 2.5)
    attach(self, "site scrolled")
    motion("fling back", { try? self.path(self.points(CGPoint(x: x - 200, y: 300), CGPoint(x: x - 200, y: 900), 6), 0.12) }, 2.5)
    if control != nil {
      note("barscrollsiteshots", "the note's top against the strip's / the strip's against the ad's / the note's against the ad's, pt, against rest, per shot (strip apart from its ad in \(stripApart), all three off the screen in \(offScreen)): " + rows.joined(separator: "; "))
    } else {
      note("barscrollsiteshots", "bar moved: ink kept where written on the bar / its middle moved, pt, per shot: " + rows.joined(separator: "; "))
    }
    XCTAssertEqual(unmeasured, 0, "The bar was not found in \(unmeasured) shots")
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

  /// In the lower part of a shot, read every half point: the top of the lime strip, its width just
  /// below its top, and the top of the ink right of it. Nil when one is missing.
  func zoomParts(_ s: Shot) -> (strip: CGFloat, width: CGFloat, ink: CGFloat, bar: CGFloat)? {
    let at = { (x: CGFloat, y: CGFloat) -> (Int, Int, Int)? in s.pixel(CGPoint(x: x, y: y)).flatMap { s.rgb($0.0, $0.1) } }
    let lime = { (c: (Int, Int, Int)) -> Bool in c.1 > 200 && c.0 < 80 && c.2 < 80 }
    let row = { (y: CGFloat) -> [CGFloat] in
      stride(from: CGFloat(1), to: s.pw - 1, by: 0.5).filter { x in at(x, y).map(lime) ?? false }
    }
    var y = s.ph * 0.45
    while y < s.ph - 8 {
      if row(y).count >= 4 { break }
      y += 0.5
    }
    guard y < s.ph - 8 else { return nil }
    // Its width a few points below its top, where it is whole.
    let w = row(y + 4)
    guard let l = w.min(), let r = w.max() else { return nil }
    // The ink's top, read every half point too: the first row right of the strip with two pixels of ink.
    var iy = s.ph * 0.45
    while iy < s.ph - 2 {
      let n = stride(from: r + 4, to: s.pw - 2, by: 0.5).filter { x in at(x, iy).map(Shot.isInk) ?? false }.count
      if n >= 2 { break }
      iy += 0.5
    }
    guard iy < s.ph - 2 else { return nil }
    // The bottom ad's top: the first row below the strip's top with many warm pixels (the page
    // may show warm ads of its own higher up).
    var by = y
    while by < s.ph - 2 {
      if stride(from: CGFloat(2), to: s.pw - 2, by: 2).filter({ x in at(x, by).map(L_BarScrollTests.warm) ?? false }).count >= 40 { break }
      by += 0.5
    }
    guard by < s.ph - 2 else { return nil }
    return (y, r - l + 0.5, iy, by)
  }

  /// How far the bar fixed to the bottom moved between two shots, in points: the vertical shift that
  /// best matches the rows just inside its top in the first shot, columns of the ink and of the extension's
  /// bar of tools left out. Nil
  /// when no shift within 150 pt matches.
  func barShift(_ a: Shot, _ b: Shot, top: CGFloat, skip: ClosedRange<CGFloat>, width: CGFloat) -> CGFloat? {
    // The extension's bar of tools and its tip sit over the middle of the bottom of the screen: left out.
    let xs = stride(from: CGFloat(20), to: width - 20, by: 12).filter { !skip.contains($0) && abs($0 - width / 2) > 260 }
    let ys = stride(from: top + 3, to: top + 31, by: 2).map { $0 }
    let at = { (s: Shot, x: CGFloat, y: CGFloat) -> (Int, Int, Int)? in s.pixel(CGPoint(x: x, y: y)).flatMap { s.rgb($0.0, $0.1) } }
    let base = ys.flatMap { y in xs.map { x in at(a, x, y) } }
    var best: (dy: CGFloat, d: Double)?
    // The median difference, not the mean: a bar may leave the page showing through at its sides,
    // as a footer wider than its ad does, and those columns move with the page.
    for dy in stride(from: CGFloat(-150), through: 150, by: 1) {
      var ds: [Int] = []
      var k = 0
      for y in ys {
        for x in xs {
          defer { k += 1 }
          guard let p = base[k], let q = at(b, x, y + dy) else { continue }
          ds.append(abs(p.0 - q.0) + abs(p.1 - q.1) + abs(p.2 - q.2))
        }
      }
      guard ds.count > xs.count * 4 else { continue }
      ds.sort()
      let d = Double(ds[ds.count / 2])
      if best == nil || d < best!.d { best = (dy, d) }
    }
    guard let b = best, b.d < 12 else {
      if let b = best { note("barscrollsitematch", String(format: "no match: best shift %+.0f with a median difference of %.1f", b.dy, b.d)) }
      return nil
    }
    return b.dy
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
