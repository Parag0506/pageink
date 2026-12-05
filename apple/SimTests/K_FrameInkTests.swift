import XCTest

/// Writing over ads in Mobile Safari. A page like a clock site has an ad slot of another origin
/// under its row of city clocks, and a blank ad frame a script writes. What is written over them is
/// the page's: it is drawn at once and stays drawn, it is back at the same place on every load while
/// the slot serves a box, a banner, product cards or nothing, and Clear page takes it. Then the
/// same on the real https://time.is, when the simulator can reach it.
final class K_FrameInkTests: XCTestCase {
  /// A fresh Safari, so its accessibility is loaded: the phases before this one leave it in a state
  /// where queries can fail with "has not loaded accessibility".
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

  /// A rect of the page's report, on the screen.
  func onScreen(_ r: Report, _ k: String) -> CGRect? {
    guard let v = r.rect(k), v.width > 0 else { return nil }
    let o = r.screen(v.origin)
    guard o.x.isFinite, o.y.isFinite else { return nil }
    return CGRect(origin: o, size: v.size)
  }

  /// One finger across a small part of a box: a short slanted stroke round its middle.
  func scribble(in box: CGRect) -> CGRect {
    let a = CGPoint(x: box.midX - 50, y: box.midY - 20)
    let b = CGPoint(x: box.midX + 50, y: box.midY + 20)
    Touch.drag(a, b)
    return CGRect(x: a.x - 6, y: a.y - 6, width: b.x - a.x + 12, height: b.y - a.y + 12)
  }

  func inkIn(_ r: CGRect) -> Int { Shot().inkCount(in: r) }

  /// Clear page from the bar's menu, and its confirmation.
  func clearPage() -> Bool {
    let web = Sim.safari.webViews
    // The bar hides after a while without ink: its handle brings it back.
    let handle = web.descendants(matching: .any).matching(NSPredicate(format: "label == 'Show ink tools'")).firstMatch
    if handle.exists && handle.isHittable { handle.tap() }
    let tap = { (label: String) -> Bool in
      // The bar's buttons, as the finger button is found (Fingers in Support.swift).
      let b = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
      guard b.waitForExistence(timeout: 5) else { return false }
      if b.isHittable { b.tap() } else { b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
      return true
    }
    return tap("More") && tap("Clear page") && tap("Remove")
  }

  func test01_InkOverAdsIsThePagesAndStaysPut() throws {
    Page.currentPath = "adslot.html"
    Page.open("adslot.html#reset")
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    // Read where things are once the popup is gone and the report line is on the screen again.
    guard let r0 = Page.report(within: 15, where: { $0.values["serve"] == "box" && onScreen($0, "ad") != nil && $0.frame.minY.isFinite }),
      let ad = onScreen(r0, "ad"), let blank = onScreen(r0, "bl"), let nest = onScreen(r0, "ne")
    else { return XCTFail("adslot.html did not load with its 300 by 250 ad") }
    // The first strokes on the page: over the ad of another origin, then over the blank frame.
    let s1 = scribble(in: ad)
    let seen1 = waitFor(3) { inkIn(s1) > 10 }
    XCTAssertTrue(seen1, "The ink over the ad was not drawn")
    let s2 = scribble(in: blank)
    XCTAssertTrue(waitFor(3) { inkIn(s2) > 10 }, "The ink over the blank frame was not drawn")
    // Two deep: over the blank frame inside the other origin's frame.
    let s3 = scribble(in: nest.insetBy(dx: 0, dy: 20).offsetBy(dx: 0, dy: 20))
    XCTAssertTrue(waitFor(3) { inkIn(s3) > 10 }, "The ink over the frame two deep was not drawn")
    let rr = Page.report()
    note("adroute", "ink-layer elements \(rr?.values["layers"] ?? "?") (more than 1: covers); gestures from frames one deep \(rr?.values["fi1"] ?? "?"), two deep \(rr?.values["fi2"] ?? "?"), frame not found \(rr?.values["fl"] ?? "?")")
    // It stays drawn: sampled for three seconds.
    var gone = 0
    for _ in 0..<12 {
      Thread.sleep(forTimeInterval: 0.25)
      let shot = Shot()
      if shot.inkCount(in: s1) <= 10 || shot.inkCount(in: s2) <= 10 || shot.inkCount(in: s3) <= 10 { gone += 1 }
    }
    XCTAssertEqual(gone, 0, "The ink went blank \(gone) times in three seconds")
    XCTAssertEqual(Popup.notes(), "3 notes on this page", "The notes are not the page's")
    note("adink", "ink over the ad \(inkIn(s1)) px and the blank frame \(inkIn(s2)) px, stayed drawn")

    // Each load serves the next: a banner, product cards, nothing, then the box again. The ink
    // over the slot is where it was, at its size; the blank frame's ink follows that frame.
    var seen: [String] = []
    for _ in 0..<4 {
      Page.reload()
      guard let r = Page.report(within: 15, where: { $0.values["load"] != r0.values["load"] && $0.values["serve"] != nil })
      else { XCTFail("The page did not load again"); continue }
      let serve = r.values["serve"] ?? "?"
      XCTAssertTrue(waitFor(5) { inkIn(s1) > 10 }, "\(serve): the ink over the slot is not where it was")
      // Where the frames are now, read again while the slot's ad settles the layout.
      let moved = { (k: String, s: CGRect, was: CGRect) -> CGRect in
        guard let now = Page.report().flatMap({ self.onScreen($0, k) }) else { return s }
        return s.offsetBy(dx: now.minX - was.minX, dy: now.minY - was.minY)
      }
      var s2now = s2
      XCTAssertTrue(waitFor(8) {
        s2now = moved("bl", s2, blank)
        return inkIn(s2now) > 10
      }, "\(serve): the ink over the blank frame is not on it")
      var s3now = s3
      XCTAssertTrue(waitFor(8) {
        s3now = moved("ne", s3, nest)
        return inkIn(s3now) > 10
      }, "\(serve): the ink over the frame two deep is not on it")
      seen.append("\(serve) \(inkIn(s1))/\(inkIn(s2now))/\(inkIn(s3now)) layers \(r.values["layers"] ?? "?")")
    }
    note("adslots", "ink in place on each load: \(seen.joined(separator: ", "))")
    XCTAssertEqual(Popup.notes(), "3 notes on this page")

    XCTAssertTrue(clearPage(), "Clear page was not found on the bar")
    XCTAssertTrue(waitFor(5) { inkIn(s1) == 0 }, "Clear page left ink over the ad")
    XCTAssertEqual(Popup.notes(), "No notes on this page", "Clear page left notes")
    XCTAssertTrue(Popup.setDraw(false))
  }

  /// The real site, with the ads it serves today. Skipped when the simulator cannot reach it.
  func test02_RealTimeIs() throws {
    Sim.safari.open(URL(string: "https://time.is/")!)
    let la = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Los Angeles'")).firstMatch
    guard la.waitForExistence(timeout: 30) else { throw XCTSkip("https://time.is did not load in the simulator") }
    Thread.sleep(forTimeInterval: 6)
    // Places on the screen, not from the page's text: the site has more than one element with a
    // city's name. In portrait the big clock is at about a third of the height, and the first ad
    // under the row of city clocks, on the left, at about two thirds.
    let screen = Sim.safari.frame
    let at = CGRect(x: screen.width * 0.18 - 60, y: screen.height * 0.67 - 60, width: 120, height: 120)
    attach(self, "time.is before")
    XCTAssertTrue(Popup.setDraw(true))
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen on time.is")
    // A control first: a stroke on the page's own words, over the big clock.
    let clock = CGRect(x: screen.midX - 60, y: screen.height * 0.30 - 60, width: 120, height: 120)
    let c = scribble(in: clock)
    let onWords = waitFor(4) { inkIn(c) > 10 }
    attach(self, "time.is clock stroke")
    let s = scribble(in: at)
    let first = waitFor(4) { inkIn(s) > 10 }
    attach(self, "time.is ad stroke")
    // Once more over the same ad, after its frame has loaded what it needs.
    let s2 = scribble(in: at.offsetBy(dx: 0, dy: 60))
    let second = waitFor(4) { inkIn(s2) > 10 }
    note("timeisfirst", "clock stroke drawn \(onWords); first stroke over the ad drawn \(first); a second one \(second); notes: \(Popup.notes())")
    XCTAssertTrue(first, "The ink under the clocks was not drawn on time.is")
    var gone = 0
    for _ in 0..<12 {
      Thread.sleep(forTimeInterval: 0.25)
      if inkIn(s) <= 10 { gone += 1 }
    }
    XCTAssertEqual(gone, 0, "On time.is the ink went blank \(gone) times in three seconds")
    attach(self, "time.is written")
    // Where the ink is: the middle of the ink round the stroke, with room for it to have moved.
    let around = s.insetBy(dx: -40, dy: -40)
    let c0 = Shot().inkCenter(in: around)
    // The diagnostics build's line says what placed each note on this load (diag-place.ts).
    let diag = ProcessInfo.processInfo.environment["INK_DIAG"] == "1"
    let line = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "\(Sim.name) ")).firstMatch
    var seen: [Int] = []
    var moved: [String] = []
    var blinks: [Int] = []
    for i in 0..<3 {
      Page.currentPath = nil
      Sim.safari.open(URL(string: "https://time.is/")!)
      _ = la.waitForExistence(timeout: 30)
      Thread.sleep(forTimeInterval: 6)
      let here = s
      XCTAssertTrue(waitFor(6) { inkIn(here) > 10 }, "On time.is the ink is not back after load \(i + 1)")
      // It never goes out while the ads settle: sampled for four seconds.
      var out = 0
      for _ in 0..<16 {
        Thread.sleep(forTimeInterval: 0.25)
        if inkIn(here) <= 10 { out += 1 }
      }
      blinks.append(out)
      seen.append(inkIn(here))
      if let a = c0, let b = Shot().inkCenter(in: around) {
        moved.append(String(format: "%.1f", hypot(b.x - a.x, b.y - a.y)))
      } else {
        moved.append("none")
      }
      if diag { note("timeisplace\(i + 1)", line.exists ? line.label : "no line") }
      attach(self, "time.is load \(i + 1)")
    }
    note("timeismoved", "ink moved by \(moved) pt over 3 loads, blank samples \(blinks)")
    XCTAssertEqual(blinks.reduce(0, +), 0, "On time.is the ink went out between loads: \(blinks)")
    for m in moved {
      // The tolerance: 6 pt, two thirds of the pen's own width at the iPad's zoom, well under the
      // 40 pt a note would move if it were placed by another box.
      XCTAssertTrue((Double(m) ?? 99) <= 6, "On time.is the ink moved by \(moved) pt")
    }
    if diag {
      // The whole log goes to the Mac, beside the run's other logs.
      Page.open("placelog.html")
      let saved = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'place entries='")).firstMatch
      _ = waitFor(10) { saved.exists && saved.label.contains("saved=yes") }
      note("timeisplacelog", saved.exists ? saved.label : "the log page did not answer")
      XCTAssertTrue(saved.exists && saved.label.contains("tray=0"), "A note went to the tray on time.is: \(saved.exists ? saved.label : "")")
      Sim.safari.open(URL(string: "https://time.is/")!)
      _ = la.waitForExistence(timeout: 30)
      Thread.sleep(forTimeInterval: 4)
    }
    note("timeis", "ink under the clocks on time.is after 3 loads: \(seen)")
    XCTAssertTrue(clearPage(), "Clear page was not found on the bar")
    XCTAssertEqual(Popup.notes(), "No notes on this page", "Clear page left notes on time.is")
    XCTAssertTrue(Popup.setDraw(false))
  }

  // MARK: - The owner's strokes

  /// A path for one finger: a loop or a circle round a centre, or a line.
  func path(_ pts: [CGPoint]) throws {
    var error: NSError?
    if !SynthTouches([pts.map { NSValue(cgPoint: $0) }], 0.9, Touch.orientation, &error) {
      throw error ?? NSError(domain: "SimTests", code: 4, userInfo: [NSLocalizedDescriptionKey: "The stroke failed."])
    }
  }

  /// A straight stroke as a finger draws it: many points, not a jump from one end to the other.
  func line(_ a: CGPoint, _ b: CGPoint) -> [CGPoint] {
    (0...20).map { i in
      let t = CGFloat(i) / 20
      return CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
    }
  }

  func circle(_ c: CGPoint, _ rx: CGFloat, _ ry: CGFloat, turns: CGFloat = 1.05) -> [CGPoint] {
    (0...28).map { i in
      let a = turns * 2 * .pi * CGFloat(i) / 28
      return CGPoint(x: c.x + rx * cos(a), y: c.y + ry * sin(a))
    }
  }

  /// What is on the first screen, by what Safari's accessibility tree says of it.
  struct Layout {
    var clock: CGRect?
    var city: CGRect?
    var ad: CGRect?
    var video: CGRect?
  }

  func layout() -> Layout {
    var l = Layout()
    let web = Sim.safari.webViews.firstMatch
    let screen = Sim.safari.frame
    let onScreen = { (r: CGRect) -> Bool in r.width > 0 && r.minY >= 0 && r.maxY <= screen.height && r.minX >= 0 }
    let times = web.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "^[0-9]{1,2}:[0-9]{2}.*")).allElementsBoundByIndex
      .map(\.frame).filter(onScreen)
    // The big clock: the tallest time, when it is much taller than the others.
    if let big = times.max(by: { $0.height < $1.height }), big.height > 40 { l.clock = big }
    // A city clock: the time under the word Tokyo.
    let tk = web.staticTexts.matching(NSPredicate(format: "label == 'Tokyo'")).firstMatch
    if tk.exists, onScreen(tk.frame) {
      l.city = times.filter { $0.minY >= tk.frame.minY && abs($0.midX - tk.frame.midX) < 80 && $0.height < 40 }
        .min(by: { $0.minY < $1.minY }) ?? tk.frame
    }
    // The left ad: the leftmost frame of some size below the city row.
    let below = l.city?.maxY ?? screen.height * 0.4
    // Ad frames show in the tree under their titles, such as "Advertisement".
    let frames = web.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] 'advert'"))
      .allElementsBoundByIndex.map(\.frame)
      .filter { onScreen($0) && $0.width > 120 && $0.height > 60 && $0.minY > below }
    l.ad = frames.min(by: { $0.minX < $1.minX })
    // A video player: an element Safari names as one.
    let v = web.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] 'video' OR label CONTAINS[c] 'player' OR label CONTAINS[c] 'clip'"))
      .allElementsBoundByIndex.map(\.frame).filter { onScreen($0) && $0.width > 160 && $0.height > 90 }
    l.video = v.max(by: { $0.width * $0.height < $1.width * $1.height })
    return l
  }

  /// The five strokes the owner writes: across the left ad's right edge, across the video's left
  /// edge, a loop below the video, a circle round the big clock and one on a city clock. Each is
  /// looked for over three reloads: drawn, never out while the page settles, and where it was. The
  /// page is time.is, or a page of this run's server (INK_K_PAGE, such as the ad lab).
  func test03_OwnerStrokes() throws {
    let env = ProcessInfo.processInfo.environment
    // Only when asked (sim/run.sh, INK_SIM_K_TEST), so the full run visits time.is no more often.
    guard env["INK_K_OWNER"] == "1" else { throw XCTSkip("Runs only when asked for with INK_SIM_K_TEST") }
    let t0 = Date()
    let at = { String(format: "%.0f s", Date().timeIntervalSince(t0)) }
    let page = env["INK_K_PAGE"] ?? ""
    let url = page.isEmpty ? URL(string: "https://time.is/")! : Sim.url(page.replacingOccurrences(of: "PORT", with: "\(Sim.port)"))
    Page.currentPath = nil
    Sim.safari.open(url)
    let tk = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label == 'Tokyo'")).firstMatch
    guard tk.waitForExistence(timeout: 30) else { throw XCTSkip("\(url) did not load in the simulator") }
    Thread.sleep(forTimeInterval: 6)
    attach(self, "owner before")
    let l = layout()
    note("ownerlayout", "at \(at()): screen \(Sim.safari.frame.size) clock \(String(describing: l.clock)) city \(String(describing: l.city)) ad \(String(describing: l.ad)) video \(String(describing: l.video))")
    if env["INK_K_TREE"] == "1" {
      for line in Sim.safari.webViews.firstMatch.debugDescription.split(separator: "\n").prefix(300) { print("SIMTREE \(line)") }
    }
    XCTAssertTrue(Popup.setDraw(true))
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    var strokes: [(String, CGRect)] = []
    let write = { (name: String, pts: [CGPoint]) in
      do { try self.path(pts) } catch { XCTFail("\(name): \(error)"); return }
      let xs = pts.map(\.x), ys = pts.map(\.y)
      strokes.append((name, CGRect(x: xs.min()! - 6, y: ys.min()! - 6, width: xs.max()! - xs.min()! + 12, height: ys.max()! - ys.min()! + 12)))
      // Apart enough that each stroke is a note of its own.
      Thread.sleep(forTimeInterval: 2.5)
    }
    if let a = l.ad { write("ad edge", line(CGPoint(x: a.maxX - 50, y: a.midY - 20), CGPoint(x: a.maxX + 50, y: a.midY + 20))) } else { note("ownerskip", "no ad on the first screen") }
    if let v = l.video {
      write("video edge", line(CGPoint(x: v.minX - 50, y: v.midY + 20), CGPoint(x: v.minX + 50, y: v.midY - 20)))
      write("loop below video", circle(CGPoint(x: v.midX, y: v.maxY + 40), 50, 18, turns: 1.4))
    } else { note("ownerskip", "no video player on the first screen") }
    if let c = l.clock { write("clock circle", circle(CGPoint(x: c.midX, y: c.midY), c.width / 2 + 14, c.height / 2 + 10)) } else { note("ownerskip", "no big clock on the first screen") }
    if let c = l.city { write("city clock", circle(CGPoint(x: c.midX, y: c.midY), c.width / 2 + 8, c.height / 2 + 6)) } else { note("ownerskip", "no city clock on the first screen") }
    attach(self, "owner written")
    for (name, r) in strokes { XCTAssertTrue(waitFor(4) { self.inkIn(r) > 10 }, "\(name) was not drawn") }
    let centres = strokes.map { Shot().inkCenter(in: $0.1.insetBy(dx: -40, dy: -40)) }
    let diag = env["INK_DIAG"] == "1"
    let diagLine = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "\(Sim.name) ")).firstMatch
    var rows: [String] = []
    for load in 1...3 {
      Sim.safari.open(url)
      _ = tk.waitForExistence(timeout: 30)
      Thread.sleep(forTimeInterval: 6)
      // Sampled for four seconds while the page settles: how often each stroke is out.
      var out = [Int](repeating: 0, count: strokes.count)
      for _ in 0..<16 {
        Thread.sleep(forTimeInterval: 0.25)
        let shot = Shot()
        for (i, s) in strokes.enumerated() where shot.inkCount(in: s.1) <= 10 { out[i] += 1 }
      }
      let shot = Shot()
      for (i, s) in strokes.enumerated() {
        let c = shot.inkCenter(in: s.1.insetBy(dx: -40, dy: -40))
        let moved = c.flatMap { b in centres[i].map { a in String(format: "%.1f", hypot(b.x - a.x, b.y - a.y)) } } ?? "none"
        rows.append("load \(load) \(s.0): out \(out[i])/16, moved \(moved) pt")
        XCTAssertEqual(out[i], 0, "load \(load): \(s.0) went out \(out[i]) of 16 times")
        XCTAssertTrue((Double(moved) ?? 99) <= 6, "load \(load): \(s.0) moved \(moved) pt")
      }
      if diag { note("ownerplace\(load)", "at \(at()): " + (diagLine.exists ? diagLine.label : "no line")) }
      attach(self, "owner load \(load)")
    }
    note("ownerstrokes", "at \(at()): " + rows.joined(separator: "; "))
    if diag {
      Page.open("placelog.html")
      let saved = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'place entries='")).firstMatch
      _ = waitFor(10) { saved.exists && saved.label.contains("saved=yes") }
      note("ownerplacelog", saved.exists ? saved.label : "the log page did not answer")
      Sim.safari.open(url)
      _ = tk.waitForExistence(timeout: 30)
      Thread.sleep(forTimeInterval: 4)
    }
    XCTAssertTrue(clearPage(), "Clear page was not found on the bar")
    XCTAssertTrue(Popup.setDraw(false))
  }
}
