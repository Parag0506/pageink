import XCTest

/// Writing over ads in Mobile Safari. A page like a clock site has an ad slot of another origin
/// under its row of city clocks, and a blank ad frame a script writes. What is written over them is
/// the page's: it is drawn at once and stays drawn, it is back at the same place on every load while
/// the slot serves a box, a banner, product cards or nothing, and Clear page takes it. Then the
/// same on the real https://time.is, only when asked for.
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
      let onNest = waitFor(8) {
        s3now = moved("ne", s3, nest)
        return inkIn(s3now) > 10
      }
      XCTAssertTrue(onNest, "\(serve): the ink over the frame two deep is not on it")
      if !onNest {
        // Where that ink is instead: at the place it was written, or elsewhere in the column of
        // frames, outside the other two strokes.
        let shot = Shot()
        let column = CGRect(x: 0, y: 0, width: s3.maxX + 120, height: Sim.safari.frame.height)
        let other = shot.inkPoints(in: column).filter { !s1.insetBy(dx: -30, dy: -30).contains($0) && !s2now.insetBy(dx: -30, dy: -30).contains($0) }
        let c = centre(other)
        note("adnest", "\(serve): frame two deep moved from \(nest.integral) to \(s3now.integral) (the stroke's box); ink there \(shot.inkCount(in: s3now)), at the place written \(shot.inkCount(in: s3)); other ink in the column \(other.count) points, centre \(c.map { "\(Int($0.x)),\(Int($0.y))" } ?? "none"); report \(Page.report()?.values.filter { ["serve", "ne", "bl", "fi1", "fi2", "layers"].contains($0.key) }.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: " ") ?? "none")")
        attach(self, "\(serve): the frame two deep without its ink")
      }
      seen.append("\(serve) \(inkIn(s1))/\(inkIn(s2now))/\(inkIn(s3now)) layers \(r.values["layers"] ?? "?")")
    }
    note("adslots", "ink in place on each load: \(seen.joined(separator: ", "))")
    XCTAssertEqual(Popup.notes(), "3 notes on this page")

    XCTAssertTrue(clearPage(), "Clear page was not found on the bar")
    XCTAssertTrue(waitFor(5) { inkIn(s1) == 0 }, "Clear page left ink over the ad")
    XCTAssertEqual(Popup.notes(), "No notes on this page", "Clear page left notes")
    XCTAssertTrue(Popup.setDraw(false))
  }

  /// The real site, with the ads it serves today. Only when asked for (sim/run.sh with
  /// INK_SIM_DIAG=1 INK_SIM_ONLY=K), so a plain run never visits it. Skipped when the simulator
  /// cannot reach it.
  func test02_RealTimeIs() throws {
    guard ProcessInfo.processInfo.environment["INK_K_ASKED"] == "1" else { throw XCTSkip("Runs only when asked for with INK_SIM_DIAG=1 INK_SIM_ONLY=K") }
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


  /// What is on the first screen, in screen points.
  struct Layout {
    var clock: CGRect?
    var city: CGRect?
    var ad: CGRect?
    var video: CGRect?
    var sticky: CGRect?
    /// Every picture on the screen that is not the page's own: the ads and the player.
    var pictures: [CGRect] = []

    var text: String {
      let s = { (r: CGRect?) in r.map { "\(Int($0.minX)),\(Int($0.minY)),\(Int($0.width)),\(Int($0.height))" } ?? "none" }
      return "clock \(s(clock)) city \(s(city)) ad \(s(ad)) video \(s(video)) sticky \(s(sticky))"
    }
  }

  /// On a page of this run's server (clockads.html), from the page's own report.
  func localLayout() -> Layout? {
    guard let r = Page.report() else { return nil }
    var l = Layout()
    l.clock = onScreen(r, "clk")
    l.city = onScreen(r, "tok")
    l.ad = onScreen(r, "ad")
    l.video = onScreen(r, "vid")
    l.sticky = onScreen(r, "st")
    l.pictures = [l.ad, l.video, l.sticky].compactMap { $0 }
    return l
  }

  /// On the real time.is, from Safari's accessibility tree. The big clock's digits are texts of
  /// their own, far taller than any other text. A city clock is a link whose label begins with
  /// its city (the plain word Tokyo is far below, in a list). Ad frames are named Advertisement:
  /// the still ad is the one on the left under the city clocks, about 300 wide, and the sticky ad
  /// is the one pinned to the bottom of the screen, a banner. So the same ad is chosen every run.
  func siteLayout() -> Layout {
    var l = Layout()
    let web = Sim.safari.webViews.firstMatch
    let screen = Sim.safari.frame
    let shown = { (r: CGRect) -> Bool in
      r.width > 0 && r.height > 0 && r.minY >= 0 && r.maxY <= screen.height + 1 && r.minX >= -1 && r.maxX <= screen.width + 1
    }
    let digits = web.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "^[0-9:]$")).allElementsBoundByIndex
      .map(\.frame).filter { shown($0) && $0.height > 80 }
    if !digits.isEmpty { l.clock = digits.reduce(CGRect.null) { $0.union($1) } }
    l.city = web.links.matching(NSPredicate(format: "label BEGINSWITH 'Tokyo'")).allElementsBoundByIndex.map(\.frame)
      .filter(shown).min { $0.minY < $1.minY }
    let frames = web.descendants(matching: .any).matching(NSPredicate(format: "label == 'Advertisement'"))
      .allElementsBoundByIndex.map(\.frame).filter(shown)
    let videos = web.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH[c] 'Video Player'"))
      .allElementsBoundByIndex.map(\.frame).filter(shown)
    let below = l.city?.maxY ?? screen.height * 0.4
    l.sticky = frames.first { $0.maxY >= screen.height - 4 && $0.width >= 600 }
    l.ad = frames.filter { $0.minX < 60 && $0.width >= 250 && $0.width <= 360 && $0.minY > below && $0.maxY < screen.height - 90 }
      .min { $0.minY < $1.minY }
    l.video = videos.first { $0.minY > below }
    l.pictures = frames + videos
    return l
  }

  /// One stroke: where the finger went, and the part of the screen its ink is looked for in.
  struct Stroke {
    let name: String
    let box: CGRect
    var search: CGRect { box.insetBy(dx: -40, dy: -40) }
  }

  /// The ink of a stroke that counts: pen colour points outside every picture seen. The pen's dark
  /// blue is in no colour of the served page; on a real site an ad or a player may show it, so the
  /// pictures are left out, the same ones for both shots that are compared.
  func outside(_ pts: [CGPoint], _ pictures: [CGRect]) -> [CGPoint] {
    let mask = pictures.map { $0.insetBy(dx: -3, dy: -3) }
    return pts.filter { p in !mask.contains { $0.contains(p) } }
  }

  func centre(_ pts: [CGPoint]) -> CGPoint? {
    guard !pts.isEmpty else { return nil }
    let n = CGFloat(pts.count)
    return CGPoint(x: pts.map(\.x).reduce(0, +) / n, y: pts.map(\.y).reduce(0, +) / n)
  }

  /// The owner's strokes: across the left ad's right edge, across the player's left edge, a loop
  /// below the player, a circle round the big clock, one round a city clock, and one across the
  /// top edge of the sticky ad at the bottom of the screen. Then three loads. From the moment the
  /// page's own clocks show, each load is sampled for 8 s: when each stroke's ink first shows, how
  /// often it is out after that, and how far it is from where it was written. With the
  /// diagnostics build, the placing log says per load which step placed each note first and how
  /// often the step changed. The page is time.is, or a page of this run's server (INK_K_PAGE,
  /// such as clockads.html). A run in which Draw could not be turned on is not run: it is skipped
  /// with a note that says so.
  func test03_OwnerStrokes() throws {
    let env = ProcessInfo.processInfo.environment
    // Only when asked (sim/run.sh, INK_SIM_K_TEST), so a plain run never visits time.is.
    guard env["INK_K_ASKED"] == "1" else { throw XCTSkip("Runs only when asked for with INK_SIM_K_TEST") }
    let t0 = Date()
    let at = { String(format: "%.0f s", Date().timeIntervalSince(t0)) }
    let page = env["INK_K_PAGE"] ?? ""
    let local = !page.isEmpty
    let url = local ? Sim.url(page.replacingOccurrences(of: "PORT", with: "\(Sim.port)")) : URL(string: "https://time.is/")!
    let tokyo = Sim.safari.webViews.links.matching(NSPredicate(format: "label BEGINSWITH 'Tokyo'")).firstMatch
    // The page's own content is on the screen: its clocks, on a load after `was`.
    let shown = { (was: String?) -> Bool in
      if local {
        guard let r = Page.report() else { return false }
        return r.values["load"] != was && r.values["clk"] != nil && self.onScreen(r, "clk") != nil
      }
      return tokyo.exists
    }
    let layout = { local ? self.localLayout() ?? Layout() : self.siteLayout() }
    Page.currentPath = nil
    // Each run starts from a page load of its own, at the top of the page. With the tab already on
    // the served page, as after a run before, opening it with #reset only moved to that fragment:
    // the page kept its scroll, its round of ads and its state, and the notes were written on a
    // page scrolled 132 pt that later loads show at the top. A page of another kind comes first.
    Page.open("off.html")
    Sim.safari.open(local ? Sim.url("\(page)#reset") : url)
    guard waitFor(30, { shown(nil) }) else { throw XCTSkip("\(url) did not load in the simulator") }
    if local {
      if (Page.report()?.int("sy") ?? 0) != 0 { Sim.safari.webViews.buttons["Scroll to top"].firstMatch.tap() }
      let top = Page.report(within: 5) { $0.int("sy") == 0 }
      XCTAssertNotNil(top, "The served page did not start at its top: sy=\(Page.report()?.values["sy"] ?? "?")")
      XCTAssertEqual(top?.values["plan"], "0", "The served page did not start its round of ads again")
      // No notes of a run before: no ink anywhere on the screen.
      let left = Shot().inkPoints(in: CGRect(x: 0, y: 0, width: Sim.safari.frame.width, height: Sim.safari.frame.height)).count
      XCTAssertEqual(left, 0, "The page shows marks of a run before, before anything is written")
    }
    // The sticky ad comes 3 s after the page.
    var l = Layout()
    _ = waitFor(12, poll: 1) {
      l = layout()
      return l.sticky != nil && l.ad != nil && l.video != nil
    }
    attach(self, "owner before")
    if env["INK_K_TREE"] == "1" {
      for line in Sim.safari.webViews.firstMatch.debugDescription.split(separator: "\n").prefix(300) { print("SIMTREE \(line)") }
    }
    guard Popup.setDraw(true) else {
      note("ownerstrokes", "not run: Draw could not be turned on in the popup")
      throw XCTSkip("not run: Draw could not be turned on")
    }
    guard Fingers.write() else {
      note("ownerstrokes", "not run: One finger writes could not be chosen on the bar")
      throw XCTSkip("not run: One finger writes could not be chosen")
    }
    // Where things are once the popup is gone. The page's report line must be on the screen to
    // read them: with Safari's toolbar shrunk it may not be, and the full toolbar is brought back.
    if local && !waitFor(5, { self.localLayout()?.clock != nil }) {
      note("ownerbars", "no report on the screen after the popup: toolbar shrunk \(Toolbar.shrunk), report frame \(Page.report()?.frame ?? .null)")
      Toolbar.show()
      _ = waitFor(10) { self.localLayout()?.clock != nil }
    }
    // The report line's frame is now and then not readable for a read or two (loads show it as a
    // viewport at y -1): what is on the screen is read until all of it is there, 10 s at most.
    _ = waitFor(10) {
      l = layout()
      return l.clock != nil && l.city != nil && l.ad != nil && l.video != nil && l.sticky != nil
    }
    // Where the page's viewport sits on the screen: the shots of every load are read against it.
    let offset = { () -> CGFloat? in
      guard let r = Page.report(), let me = r.rect("me"), r.frame.minY.isFinite else { return nil }
      return r.frame.minY - me.minY
    }
    let off0 = offset()
    note("ownerlayout", "at \(at()): screen \(Sim.safari.frame.size) viewport at y \(off0.map { String(format: "%.1f", $0) } ?? "?") \(l.text)")
    var strokes: [Stroke] = []
    let write = { (name: String, pts: [CGPoint]) in
      do { try self.path(pts) } catch { XCTFail("\(name): \(error)"); return }
      let xs = pts.map(\.x), ys = pts.map(\.y)
      strokes.append(Stroke(name: name, box: CGRect(x: xs.min()! - 6, y: ys.min()! - 6, width: xs.max()! - xs.min()! + 12, height: ys.max()! - ys.min()! + 12)))
      // Apart enough that each stroke is a note of its own, with ids in the order written.
      Thread.sleep(forTimeInterval: 3)
    }
    var missing: [String] = []
    if let a = l.ad { write("ad edge", line(CGPoint(x: a.maxX - 50, y: a.midY - 20), CGPoint(x: a.maxX + 50, y: a.midY + 20))) } else { missing.append("still ad") }
    if let v = l.video {
      write("video edge", line(CGPoint(x: v.minX - 50, y: v.midY + 20), CGPoint(x: v.minX + 50, y: v.midY - 20)))
      write("loop below video", circle(CGPoint(x: v.midX, y: v.maxY + 40), 50, 18, turns: 1.4))
    } else { missing.append("video player") }
    if let c = l.clock { write("clock circle", circle(CGPoint(x: c.midX, y: c.midY), c.width / 2 + 14, c.height / 2 + 10)) } else { missing.append("big clock") }
    if let c = l.city { write("city clock", circle(CGPoint(x: c.midX, y: c.midY), c.width / 2 + 8, c.height / 2 + 6)) } else { missing.append("city clock") }
    // Left of the bar, which sits over the middle of the sticky ad.
    if let s = l.sticky { write("sticky ad edge", line(CGPoint(x: s.minX + 70, y: s.minY - 40), CGPoint(x: s.minX + 120, y: s.minY + 40))) } else { missing.append("sticky ad") }
    if !missing.isEmpty { note("ownerskip", "not on the first screen: \(missing.joined(separator: ", "))") }
    XCTAssertTrue(missing.isEmpty, "Not on the first screen: \(missing)")
    attach(self, "owner written")
    let ref = Shot()
    let written = strokes.map { ref.inkPoints(in: $0.search) }
    var pictures0 = l.pictures
    for (i, s) in strokes.enumerated() {
      XCTAssertGreaterThan(outside(written[i], pictures0).count, 10, "\(s.name) was not drawn")
    }
    var rows: [String] = []
    var lastLoad = Page.report()?.values["load"]
    for load in 1...3 {
      // A page of another kind first, so the page's content showing again is the new load's.
      Page.currentPath = nil
      Page.open("off.html")
      let opened = Date()
      Sim.safari.open(url)
      guard waitFor(30, poll: 0.05, { shown(local ? lastLoad : nil) }) else {
        rows.append("load \(load): the page did not show")
        XCTFail("load \(load): \(url) did not show")
        continue
      }
      let from = Date()
      lastLoad = local ? Page.report()?.values["load"] : nil
      // The same viewport on the screen as when written, or every note seems to move with it.
      let offL = local ? offset() : off0
      if local, let a = off0, let b = offL {
        XCTAssertLessThanOrEqual(abs(b - a), 0.5, "load \(load): the page's viewport is at y \(b) on the screen, \(a) when written")
      }
      // Shots for 8 s, and where the pictures are now and then. A query of the tree takes seconds
      // on the real site, so there it is made only after the 8 s, and the shots come about every
      // 0.3 s.
      var samples: [(t: Double, pts: [[CGPoint]])] = []
      var pictures = pictures0
      var asked = 0.0
      while Date().timeIntervalSince(from) < 8 {
        let t = Date().timeIntervalSince(from)
        let shot = Shot()
        samples.append((t, strokes.map { shot.inkPoints(in: $0.search) }))
        if local && t - asked >= 1 {
          pictures += layout().pictures
          asked = t
        }
      }
      pictures += layout().pictures
      pictures0 += pictures
      rows.append(String(format: "load %d: clocks shown %.2f s after the address was opened, %d shots in 8 s, the first at %.2f s, viewport at y %.1f", load, from.timeIntervalSince(opened), samples.count, samples.first?.t ?? -1, offL ?? -1))
      for (i, s) in strokes.enumerated() {
        let counts = samples.map { outside($0.pts[i], pictures).count }
        let first = counts.firstIndex { $0 > 10 }
        let out = first.map { f in counts[f...].filter { $0 <= 10 }.count } ?? counts.count
        // How far the note moved: its ink's edges against the edges written, the most in any shot
        // that shows it. Not the centre of the ink pixels: a ring round the big clock crosses its
        // digits, and the pixels read as ink where the ring lies over a digit change with the time
        // the clock shows. The centre moved 2.3 pt from the written one on every load while the
        // ring's box and its origin in the placing log stayed the same to the pixel.
        let edges = { (p: [CGPoint]) -> CGRect? in
          guard let x0 = p.map(\.x).min(), let x1 = p.map(\.x).max(), let y0 = p.map(\.y).min(), let y1 = p.map(\.y).max() else { return nil }
          return CGRect(x: x0, y: y0, width: x1 - x0, height: y1 - y0)
        }
        let apart = { (a: CGRect, b: CGRect) -> CGFloat in
          max(abs(a.minX - b.minX), abs(a.minY - b.minY), abs(a.maxX - b.maxX), abs(a.maxY - b.maxY))
        }
        let w0 = edges(outside(written[i], pictures))
        let seen = samples.map { edges(outside($0.pts[i], pictures)) }.enumerated().filter { counts[$0.offset] > 10 }.compactMap(\.element)
        let moved = w0.flatMap { w in seen.isEmpty ? nil : seen.map { apart($0, w) }.max() }
        let a = centre(outside(written[i], pictures))
        let b = centre(outside(samples.last?.pts[i] ?? [], pictures))
        let drift = a.flatMap { a in b.map { b in hypot(b.x - a.x, b.y - a.y) } }
        let when = first.map { String(format: "%.2f s", samples[$0].t) } ?? "never in 8 s"
        // The ink's box as written and at the end, so a move of the whole ring tells from ink seen
        // in part.
        let bx = { (p: [CGPoint]) -> String in
          guard let x0 = p.map(\.x).min(), let x1 = p.map(\.x).max(), let y0 = p.map(\.y).min(), let y1 = p.map(\.y).max() else { return "-" }
          return String(format: "%.0f,%.0f %.0fx%.0f", x0, y0, x1 - x0, y1 - y0)
        }
        let boxes = "box \(bx(outside(written[i], pictures))) to \(bx(outside(samples.last?.pts[i] ?? [], pictures))), centre of its pixels \(drift.map { String(format: "%.1f pt", $0) } ?? "none")"
        rows.append("load \(load) \(s.name): shown at \(when), out \(out)/\(counts.count), moved \(moved.map { String(format: "%.1f pt", $0) } ?? "none"), \(boxes)")
        XCTAssertNotNil(first, "load \(load): \(s.name) was not shown in 8 s")
        XCTAssertEqual(out, 0, "load \(load): \(s.name) went out \(out) of \(counts.count) times")
        XCTAssertLessThanOrEqual(moved ?? 99, 6, "load \(load): \(s.name) moved \(moved.map { String(format: "%.1f", $0) } ?? "none") pt")
      }
      attach(self, "owner load \(load)")
    }
    note("ownerstrokes", "at \(at()): " + rows.joined(separator: "; "))
    if env["INK_DIAG"] == "1" {
      // The whole log goes to the Mac, beside the run's other logs, and the page sums it up per
      // load: per note in the order written, the first step and when, every step, the changes.
      Page.open("placelog.html")
      let saved = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'place entries='")).firstMatch
      let sum = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'steps loads='")).firstMatch
      _ = waitFor(15) { saved.exists && saved.label.contains("saved=yes") }
      note("ownerplacelog", saved.exists ? saved.label : "the log page did not answer")
      let steps = sum.exists ? sum.label : ""
      note("ownersteps", "notes in the order written: \(strokes.map(\.name).joined(separator: ", ")); \(steps.isEmpty ? "no summary" : steps)")
      // The last three loads are the reloads: none of them may send a note to the tray, and once
      // the page is at rest the step that places a note does not change.
      for part in steps.split(separator: " ").filter({ $0.hasPrefix("L") }).suffix(3) {
        XCTAssertFalse(part.contains("tray"), "A note went to the tray: \(part)")
        XCTAssertFalse(part.range(of: "/l[1-9]", options: .regularExpression) != nil, "A note changed its step after 5 s: \(part)")
      }
      Sim.safari.open(url)
      _ = waitFor(30) { shown(nil) }
      Thread.sleep(forTimeInterval: 2)
    }
    // A new load starts with Draw off and the bar hidden: Draw is turned on for Clear page.
    XCTAssertTrue(Popup.setDraw(true))
    XCTAssertTrue(clearPage(), "Clear page was not found on the bar")
    XCTAssertTrue(Popup.setDraw(false))
  }

  /// What Mobile Safari sends for a touch that crosses elements of a page that changes under it:
  /// a finger round a clock rebuilt ten times a second and over city clocks that are links,
  /// counted by the page (pointerlog.html). A Pencil cannot be made here; a finger goes through
  /// the same pointer events in WebKit, with another pointerType. With the diagnostics build it
  /// then writes the same stroke with One finger writes on and reads the line's stroke item. Only
  /// when asked for (sim/run.sh, INK_SIM_K_TEST=test06_PointerEventsOnAClock).
  func test06_PointerEventsOnAClock() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["INK_K_ASKED"] == "1" else { throw XCTSkip("Runs only when asked for with INK_SIM_K_TEST") }
    Page.currentPath = "pointerlog.html"
    Page.open("pointerlog.html")
    guard let r0 = Page.report(within: 15, where: { onScreen($0, "clk") != nil && onScreen($0, "la") != nil }),
      let clock = onScreen(r0, "clk"), let la = onScreen(r0, "la")
    else { return XCTFail("pointerlog.html did not load") }
    // pl after a gesture: type,moves,outs,outs with buttons 0,outs with no related target,overs,
    // got capture,lost capture,capture at the first move,how it ended.
    let gesture = { (name: String, pts: [CGPoint], was: String?) -> String in
      do { try self.path(pts) } catch { XCTFail("\(name): \(error)") }
      let r = Page.report(within: 5) { $0.values["pl"] != nil && $0.values["pl"] != "-" && $0.values["pl"] != was }
      let pl = r?.values["pl"] ?? "none"
      note("pointerlog", "\(name): pl=\(pl) (type,moves,outs,outs buttons 0,outs no related target,overs,got,lost,capture at first move,end)")
      return pl
    }
    let round = circle(CGPoint(x: clock.midX, y: clock.midY), clock.width / 2 + 20, clock.height / 2 + 14)
    // Starts left of the clock, on the page, and goes round the digits.
    let a = gesture("finger round the clock, from the page", round, nil)
    // Starts on a digit, which the page takes out a tenth of a second later.
    let digit = CGPoint(x: clock.minX + clock.width * 0.3, y: clock.midY)
    let b = gesture("finger from a digit across the clock", line(digit, CGPoint(x: clock.maxX - 20, y: clock.midY + 10)), a)
    // A loop over a city clock, a link.
    _ = gesture("finger round a city clock", circle(CGPoint(x: la.midX, y: la.midY), la.width / 2 + 10, la.height / 2 + 8), b)
    attach(self, "pointer log")
    guard env["INK_DIAG"] == "1" else { return }
    // The diagnostics build: the same stroke as ink, and the line's item for it.
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    let diagLine = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "\(Sim.name) ")).firstMatch
    XCTAssertTrue(diagLine.waitForExistence(timeout: 15), "No diagnostics line on the page")
    // Right after the popup and the bar, the report line can be off the accessibility tree's screen
    // for a moment (2 of 5 runs read no frame for it at once): it is read again, 10 s at most, with
    // Safari's full toolbar brought back when it shrank.
    var seen = Page.report()
    if seen.flatMap({ onScreen($0, "clk") }) == nil {
      note("pointerbars", "no clock on the screen after the popup: toolbar shrunk \(Toolbar.shrunk), report frame \(seen?.frame ?? .null)")
      Toolbar.show()
      seen = Page.report(within: 10) { self.onScreen($0, "clk") != nil }
    }
    guard let r1 = seen, let c1 = onScreen(r1, "clk") else { return XCTFail("The clock is not on the screen") }
    // The taps on the popup and the bar end as touches of their own: the stroke is the first item
    // with many events.
    Thread.sleep(forTimeInterval: 1)
    // The line already holds the touches of the pointer log above, as stroke items of their own.
    // The ink stroke's item comes 450 ms after its lift, when the line closes the gesture: the
    // first item must be a new one, not one of those.
    let firstItem = { (l: String) -> String in
      guard let r = l.range(of: "strokes: 1\\) [^|]*", options: .regularExpression) else { return "" }
      return String(l[r])
    }
    let before = firstItem(diagLine.label)
    try path(circle(CGPoint(x: c1.midX, y: c1.midY), c1.width / 2 + 20, c1.height / 2 + 14))
    var label = ""
    let said = waitFor(10) {
      label = diagLine.label
      return firstItem(label) != before && label.range(of: "strokes: 1\\) touch ev[0-9]{2,}/", options: .regularExpression) != nil
    }
    note("pointerline", label)
    attach(self, "pointer log ink")
    XCTAssertTrue(said, "The line did not describe the stroke: \(label)")
    XCTAssertTrue(label.contains("strokes: 1) touch ") && label.range(of: "strokes: 1\\) touch [^|]* parts1 ", options: .regularExpression) != nil, "The finger stroke was not one stroke: \(label)")
    XCTAssertTrue(Popup.setDraw(false))
  }

  // MARK: - The player that floats

  /// A player that floats, on a page of this run's server (clockfloat.html): the page makes the
  /// same player frame fixed in the bottom right corner, above the sticky ad, when its slot is out
  /// of view, as time.is does. The ink written across the player's left edge and inside it, in its
  /// slot, belongs to the slot: none of it shows on the floating player, and it is back at its
  /// place at the top. The ink written on the floating player shows only while it floats, at its
  /// place in the corner, also after a reload that keeps the place. Nothing goes to the tray.
  func test05_FloatingPlayer() throws {
    Page.currentPath = "clockfloat.html"
    Page.open("clockfloat.html")
    let inSlot = { (r: Report) in r.values["float"] == "0" && self.onScreen(r, "vid") != nil && r.int("sy") == 0 }
    guard Page.report(within: 15, where: inSlot) != nil else { return XCTFail("clockfloat.html did not show its player") }
    XCTAssertTrue(Popup.setDraw(true), "Draw did not turn on")
    XCTAssertTrue(Fingers.write(), "One finger writes could not be chosen")
    guard let r1 = Page.report(within: 10, where: inSlot), let v = onScreen(r1, "vid") else { return XCTFail("the player is not in its slot") }
    let boxOf = { (pts: [CGPoint]) -> CGRect in
      let xs = pts.map(\.x), ys = pts.map(\.y)
      return CGRect(x: xs.min()! - 6, y: ys.min()! - 6, width: xs.max()! - xs.min()! + 12, height: ys.max()! - ys.min()! + 12)
    }
    // Across the player's left edge, half on the page, and inside the player, in its slot.
    let edge = line(CGPoint(x: v.minX - 50, y: v.midY + 20), CGPoint(x: v.minX + 50, y: v.midY - 20))
    try path(edge)
    Thread.sleep(forTimeInterval: 3)
    let inside = circle(CGPoint(x: v.midX + 60, y: v.midY), 40, 20)
    try path(inside)
    Thread.sleep(forTimeInterval: 3)
    let slotBoxes = [boxOf(edge), boxOf(inside)].map { $0.insetBy(dx: -30, dy: -30) }
    let shot0 = Shot()
    let c0 = slotBoxes.map { shot0.anyInkCenter(in: $0) }
    XCTAssertTrue(c0.allSatisfy { $0 != nil }, "The ink in the slot was not drawn")
    // A note takes one theme, by what is painted under most of its ink. The loop inside the dark
    // player is light ink; it must stand out from the player under it.
    let lightIn = shot0.lightInkCount(in: slotBoxes[1])
    let darkIn = shot0.inkCount(in: slotBoxes[1])
    let under = shot0.meanLuminance(in: slotBoxes[1])
    note("floattheme", "loop in the player: \(lightIn) px light ink, \(darkIn) px dark ink, the player under it at luminance \(String(format: "%.2f", under)); edge stroke: \(shot0.lightInkCount(in: slotBoxes[0])) px light, \(shot0.inkCount(in: slotBoxes[0])) px dark")
    XCTAssertGreaterThan(lightIn, darkIn, "The loop in the dark player did not take the player's theme")
    // The light ink (about 0.92 on this scale) must stand clear of the mean of what is under it.
    let inkLum = shot0.meanLightInkLuminance(in: slotBoxes[1])
    XCTAssertGreaterThan(inkLum - under, 0.25, "The light ink does not stand out from the player under it (\(inkLum) against \(under))")
    attach(self, "float written in the slot")
    let tap = { (label: String) in
      let b = Sim.safari.webViews.buttons[label].firstMatch
      if b.exists { b.tap() }
    }
    // Past the slot: the player floats in the corner. No ink of the slot is on it.
    let endB = Sim.safari.webViews.buttons["Scroll to end"].firstMatch
    let endAt = endB.exists ? "\(endB.frame) hittable \(endB.isHittable)" : "missing"
    tap("Scroll to end")
    // A report read just after the jump to the end can carry the float with a frame of the report
    // line that maps to no point on the screen (seen once, with the page saying all that it says in a
    // pass): wait for a report that places the player too.
    let r2 = Page.report(within: 10, where: { $0.values["float"] == "1" && self.onScreen($0, "vid") != nil })
    guard let r2, let fv = onScreen(r2, "vid") else {
      attach(self, "float did not float")
      let last = Page.report()
      let r = last?.values ?? [:]
      if let last { note("floatframe", "report frame \(last.frame), vid \(String(describing: last.rect("vid")))") }
      let said = r.keys.sorted().map { "\($0)=\(r[$0]!)" }.joined(separator: " ")
      let bar = ["Draw", "Pen", "Pointer", "Highlighter", "Eraser", "One finger writes"].map { l -> String in
        let b = Sim.safari.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", l)).firstMatch
        return b.exists ? "\(l):\(b.value ?? "-")@\(Int(b.frame.minX)),\(Int(b.frame.minY))" : "\(l):none"
      }.joined(separator: " ")
      return XCTFail("the player did not float; End button \(endAt); bar \(bar); page: \(said)")
    }
    Thread.sleep(forTimeInterval: 1.5)
    let onFloat = Shot().anyInkCount(in: fv)
    attach(self, "float past the slot")
    // A note on the floating player.
    let own = circle(CGPoint(x: fv.midX, y: fv.midY), 50, 25)
    try path(own)
    Thread.sleep(forTimeInterval: 3)
    let ownBox = boxOf(own).insetBy(dx: -30, dy: -30)
    let f0 = Shot().anyInkCenter(in: ownBox)
    XCTAssertNotNil(f0, "The ink on the floating player was not drawn")
    attach(self, "float written on the floating player")
    // Back at the top: the player is in its slot, the slot's ink is at its place, and the note on
    // the floating player is not shown.
    tap("Scroll to top")
    _ = Page.report(within: 10, where: inSlot)
    Thread.sleep(forTimeInterval: 1.5)
    let shot1 = Shot()
    let moved = zip(c0, slotBoxes.map { shot1.anyInkCenter(in: $0) }).map { a, b in
      a.flatMap { a in b.map { b in hypot(b.x - a.x, b.y - a.y) } } ?? 99
    }
    let ownAtTop = shot1.anyInkCount(in: ownBox.intersection(Sim.safari.frame).insetBy(dx: 20, dy: 20))
    attach(self, "float back at the top")
    // Past it again, and a reload there: the browser keeps the place, the player floats at once.
    tap("Scroll to end")
    _ = Page.report(within: 10, where: { $0.values["float"] == "1" })
    Thread.sleep(forTimeInterval: 1.5)
    let f1 = Shot().anyInkCenter(in: ownBox)
    let old = Page.report()?.values["load"]
    Page.reload()
    let r3 = Page.report(within: 20, where: { $0.values["load"] != old && $0.values["float"] == "1" })
    Thread.sleep(forTimeInterval: 2)
    let f2 = Shot().anyInkCenter(in: ownBox)
    attach(self, "float reload past the slot")
    let dist = { (a: CGPoint?, b: CGPoint?) -> Double in a.flatMap { a in b.map { b in Double(hypot(b.x - a.x, b.y - a.y)) } } ?? 99 }
    let notes = Popup.notes()
    note("floatplayer", String(format: "slot ink on the floating player %d px; slot ink moved %@ pt back at the top; ink of the note on the floating player at the top %d px, moved %.1f pt floating again, %.1f pt after a reload past the slot (%@); %@", onFloat, moved.map { String(format: "%.1f", $0) }.joined(separator: "/"), ownAtTop, dist(f0, f1), dist(f0, f2), r3 == nil ? "the player did not float after the reload" : "floating", notes))
    XCTAssertLessThanOrEqual(onFloat, 10, "The slot's ink showed on the floating player")
    for m in moved { XCTAssertLessThanOrEqual(m, 6, "The slot's ink moved \(m) pt") }
    XCTAssertLessThanOrEqual(ownAtTop, 10, "The note on the floating player showed with the player in its slot")
    XCTAssertLessThanOrEqual(dist(f0, f1), 6, "The note on the floating player was not at its place when it floated again")
    XCTAssertNotNil(r3, "The player did not float after a reload past the slot")
    XCTAssertLessThanOrEqual(dist(f0, f2), 6, "The note on the floating player was not at its place after a reload")
    XCTAssertEqual(notes, "3 notes on this page")
    tap("Scroll to top")
    XCTAssertTrue(Popup.setDraw(true))
    XCTAssertTrue(clearPage(), "Clear page was not found on the bar")
    XCTAssertTrue(Popup.setDraw(false))
  }

  /// The vertical shift, within `range` points, that best lays the pixels at xs and ys of shot a
  /// over shot b, by the median colour difference, with that difference. Nil when too few pixels
  /// are on both shots.
  func bestShift(_ a: Shot, _ b: Shot, xs: [CGFloat], ys: [CGFloat], range: ClosedRange<CGFloat>) -> (dy: CGFloat, d: Double)? {
    let at = { (s: Shot, x: CGFloat, y: CGFloat) -> (Int, Int, Int)? in s.pixel(CGPoint(x: x, y: y)).flatMap { s.rgb($0.0, $0.1) } }
    let base = ys.flatMap { y in xs.map { x in at(a, x, y) } }
    let score = { (dy: CGFloat) -> Double? in
      var ds: [Int] = []
      var k = 0
      for y in ys {
        for x in xs {
          defer { k += 1 }
          guard let p = base[k], let q = at(b, x, y + dy) else { continue }
          ds.append(abs(p.0 - q.0) + abs(p.1 - q.1) + abs(p.2 - q.2))
        }
      }
      guard ds.count * 2 > base.count else { return nil }
      ds.sort()
      return Double(ds[ds.count / 2])
    }
    var best: (dy: CGFloat, d: Double)?
    for dy in stride(from: range.lowerBound, through: range.upperBound, by: 3) {
      if let d = score(dy), best == nil || d < best!.d { best = (dy, d) }
    }
    guard let coarse = best else { return nil }
    for dy in stride(from: coarse.dy - 2, through: coarse.dy + 2, by: 1) {
      if let d = score(dy), d < best!.d { best = (dy, d) }
    }
    return best
  }

  /// Where the ink written as `pts` is in shot s: the vertical shift, within `range`, at which most
  /// of those points are ink while the points round them (`around`, which were not ink when it was
  /// written) are not, and that share less the share round them. A dark blue picture, as a
  /// player's background, makes both ink alike and scores nothing, so this reads where the note's
  /// own thin line is drawn.
  func inkShift(_ s: Shot, _ pts: [CGPoint], around: [CGPoint], range: ClosedRange<CGFloat>) -> (dy: CGFloat, kept: Double) {
    var best: (dy: CGFloat, kept: Double) = (0, -1)
    guard !pts.isEmpty, !around.isEmpty else { return best }
    let share = { (list: [CGPoint], dy: CGFloat) -> Double in
      var n = 0
      for p in list {
        if let (x, y) = s.pixel(CGPoint(x: p.x, y: p.y + dy)), let c = s.rgb(x, y), Shot.isInk(c) { n += 1 }
      }
      return Double(n) / Double(list.count)
    }
    for dy in stride(from: range.lowerBound, through: range.upperBound, by: 1) {
      let k = share(pts, dy)
      if k <= best.kept { continue }
      let v = k - share(around, dy)
      if v > best.kept { best = (dy, v) }
    }
    return best
  }

  /// The served player's green and the served ad's warm colours (clockvideo.html, clockad.html).
  static func green(_ c: (Int, Int, Int)) -> Bool { c.1 > 105 && c.1 < 145 && c.1 - c.0 > 20 && c.1 - c.2 > 45 }
  static func warm(_ c: (Int, Int, Int)) -> Bool { c.0 > 150 && c.2 < 110 && c.0 - c.2 > 90 }
  /// The top of the lowest wide run of a colour: the first row from `from` down with 40 or more
  /// of its pixels, read every point.
  func wideTop(_ s: Shot, _ m: ((Int, Int, Int)) -> Bool, from: CGFloat = 0) -> CGFloat? {
    for y in stride(from: from, to: s.ph, by: 1) {
      var n = 0
      for x in stride(from: CGFloat(0), to: s.pw, by: 2) {
        if let (px, py) = s.pixel(CGPoint(x: x, y: y)), let c = s.rgb(px, py), m(c) { n += 1 }
        if n >= 40 { return y }
      }
    }
    return nil
  }
  static func lime(_ c: (Int, Int, Int)) -> Bool { c.1 > 220 && c.0 < 60 && c.2 < 60 }
  static func cyan(_ c: (Int, Int, Int)) -> Bool { c.1 > 220 && c.2 > 220 && c.0 < 60 }
  static func magenta(_ c: (Int, Int, Int)) -> Bool { c.0 > 220 && c.2 > 220 && c.1 < 60 }
  static func yellow(_ c: (Int, Int, Int)) -> Bool { c.0 > 220 && c.1 > 220 && c.2 < 60 }

  /// The highest row with three or more pixels of a colour, read every point down the screen.
  func colorTop(_ s: Shot, _ m: ((Int, Int, Int)) -> Bool) -> CGFloat? {
    for y in stride(from: CGFloat(0), to: s.ph, by: 1) {
      var n = 0
      for x in stride(from: CGFloat(0), to: s.pw, by: 2) {
        if let (px, py) = s.pixel(CGPoint(x: x, y: y)), let c = s.rgb(px, py), m(c) { n += 1 }
        if n >= 3 { return y }
      }
    }
    return nil
  }

  /// One loop across the bottom edge of the player that floats in the bottom right corner, the
  /// strip of page under it and the sticky ad at the bottom of the screen, as the owner wrote on the
  /// real time.is. The page is first scrolled past the player's slot, so the player floats. Then a
  /// slow scroll and a fling, with shots taken all along: in each, how far the page moved, how far
  /// the sticky ad moved, and where the loop is drawn (the shift at which its written pixels are ink
  /// again, and how many of them are). With the diagnostics build, the placing log holds what lay
  /// under the ink when it was written: each box that stays on the screen, its share, and the
  /// anchor and references saved. Only when asked (INK_SIM_K_TEST=test07_PlayerStripAdLoop); the
  /// page is time.is or a page of this run's server (INK_K_PAGE).
  func test07_PlayerStripAdLoop() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["INK_K_ASKED"] == "1" else { throw XCTSkip("Runs only when asked for with INK_SIM_K_TEST") }
    let page = env["INK_K_PAGE"] ?? ""
    let url = page.isEmpty ? URL(string: "https://time.is/")! : Sim.url(page.replacingOccurrences(of: "PORT", with: "\(Sim.port)"))
    let web = Sim.safari.webViews.firstMatch
    let screen = Sim.safari.frame
    let shown = { (r: CGRect) -> Bool in r.width > 0 && r.height > 0 && r.minY >= 0 && r.maxY <= screen.height + 1 }
    let boxes = { () -> (video: CGRect?, sticky: CGRect?) in
      let frames = web.descendants(matching: .any).matching(NSPredicate(format: "label == 'Advertisement'"))
        .allElementsBoundByIndex.map(\.frame).filter(shown)
      let videos = web.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH[c] 'Video Player'"))
        .allElementsBoundByIndex.map(\.frame).filter(shown)
      let sticky = frames.first { $0.maxY >= screen.height - 4 && $0.width >= 600 }
      // The player that floats: in the lower half, right of the middle.
      let video = videos.first { $0.minY > screen.height * 0.4 && $0.midX > screen.width / 2 }
      return (video, sticky)
    }
    // As on a reader's iPad, Safari shrinks its toolbar while the page scrolls (INK_K_TOOLBAR=1),
    // which moves the edges of fixed boxes. The simulator is deleted after the run.
    if env["INK_K_TOOLBAR"] == "1" {
      let on = TabBarSetting.set(true)
      Sim.settings.terminate()
      note("straddletoolbar", "Safari shrinks its toolbar while scrolling: \(on)")
      Sim.safari.launch()
    }
    Page.currentPath = nil
    Sim.safari.open(url)
    let player = web.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH[c] 'Video Player'")).firstMatch
    guard player.waitForExistence(timeout: 30) else {
      note("straddle", "\(url): no video player in 30 s")
      throw XCTSkip("\(url) showed no video player in 30 s")
    }
    Thread.sleep(forTimeInterval: 4)
    // Past the player's slot, with Draw off, so the player floats; or on the first screen
    // (INK_K_SCROLLS=0), or further (INK_K_SCROLLS=3).
    for _ in 0..<(Int(env["INK_K_SCROLLS"] ?? "") ?? 2) { web.swipeUp(velocity: .slow) }
    Thread.sleep(forTimeInterval: 2)
    var b = boxes()
    _ = waitFor(12, poll: 1) {
      b = boxes()
      return b.video != nil && b.sticky != nil
    }
    let s = { (r: CGRect?) in r.map { "\(Int($0.minX)),\(Int($0.minY)),\(Int($0.width)),\(Int($0.height))" } ?? "none" }
    note("straddlelayout", "screen \(screen.size): floating player \(s(b.video)), sticky ad \(s(b.sticky))")
    attach(self, "straddle before")
    guard let v0 = b.video, let st0 = b.sticky else {
      note("straddle", "not both on the screen: player \(s(b.video)), sticky ad \(s(b.sticky))")
      throw XCTSkip("The floating player and the sticky ad were not both on the screen")
    }
    // Pinched in first (INK_K_ZOOM, the spread of the pinch in points), about a point of the page
    // just above the player, as a reader who reads zoomed in.
    if let z = env["INK_K_ZOOM"], let spread = Double(z) {
      try Touch.pinch(at: CGPoint(x: v0.midX, y: v0.minY - 40), spread: CGFloat(spread))
      Thread.sleep(forTimeInterval: 2)
      let r = Page.report()
      note("straddlezoom", "pinched by \(z) pt: zoom \(r?.values["zoom"] ?? "?")%, visual viewport at \(r?.values["vvx"] ?? "?"),\(r?.values["vvy"] ?? "?"), scrolled to \(r?.values["sy"] ?? "?")")
    }
    guard Popup.setDraw(true), Fingers.write() else {
      note("straddle", "not run: Draw or One finger writes could not be turned on")
      throw XCTSkip("Draw could not be turned on")
    }
    b = boxes()
    let v = b.video ?? v0
    let st = b.sticky ?? st0
    note("straddlelayout2", "with Draw on: floating player \(s(v)), sticky ad \(s(st))")
    // Across where the player and the ad overlap, from inside the player's bottom edge, over the
    // strip, into the ad.
    // Right of the extension's bar of tools, which sits over the middle of the bottom of the
    // screen and would hide the loop in the shots.
    let lo = max(v.minX, st.minX, screen.width / 2 + 260) + 4
    let hi = min(v.maxX, st.maxX) - 4
    let cx = hi > lo ? (lo + hi) / 2 : v.midX
    let rx = max(min((hi - lo) / 2, 45), 20)
    // As drawn by hand, more on one box (INK_K_SHARE=player: 70 pt on the player and 15 on the ad;
    // ad: 15 and 70), else 35 and 35.
    let share = env["INK_K_SHARE"] ?? ""
    let top = v.maxY - (share == "player" ? 70 : share == "ad" ? 15 : 35)
    let bottom = st.minY + (share == "player" ? 15 : share == "ad" ? 70 : 35)
    let c = CGPoint(x: cx, y: (top + bottom) / 2)
    // From the player's bottom edge (INK_K_START=player, as a Pencil put down on the player), else
    // from the strip of page at the loop's right.
    let start: CGFloat = env["INK_K_START"] == "player" ? -.pi / 2 : 0
    let loop = circle(c, 45, (bottom - top) / 2).enumerated().map { i, _ -> CGPoint in
      let a = start + 1.05 * 2 * .pi * CGFloat(i) / 28
      return CGPoint(x: c.x + rx * cos(a), y: c.y + (bottom - top) / 2 * sin(a))
    }
    let pre = Shot()
    try path(loop)
    Thread.sleep(forTimeInterval: 3)
    let search = CGRect(x: c.x - rx - 15, y: top - 12, width: 2 * rx + 30, height: bottom - top + 24)
    let written = Shot()
    let pts = written.inkPoints(in: search).filter { p in
      guard let (x, y) = pre.pixel(p), let cl = pre.rgb(x, y) else { return true }
      return !Shot.isInk(cl)
    }
    // The points round the loop that were not ink when it was written, 4 pt or more from it.
    var around: [CGPoint] = []
    for y in stride(from: search.minY, through: search.maxY, by: 2) {
      for x in stride(from: search.minX, through: search.maxX, by: 2) {
        let near = pts.contains { (p: CGPoint) -> Bool in abs(p.x - x) < 4 && abs(p.y - y) < 4 }
        if !near { around.append(CGPoint(x: x, y: y)) }
      }
    }
    attach(self, "straddle written")
    note("straddlestroke", "loop \(s(search)), over the player \(Int(v.maxY - top)) pt, the strip \(Int(st.minY - v.maxY)) pt, the ad \(Int(bottom - st.minY)) pt; \(pts.count) ink points written")
    XCTAssertGreaterThan(pts.count, 40, "The loop was not drawn")
    XCTAssertTrue(Fingers.set(false), "Fingers scroll could not be chosen")
    Thread.sleep(forTimeInterval: 1)
    // The page: rows above the player, across the screen. The ad: rows just inside its top, left of
    // the loop and clear of the extension's bar of tools in the middle.
    let pageXs = stride(from: CGFloat(30), to: screen.width - 30, by: 14).map { $0 }
    let pageYs = stride(from: CGFloat(180), to: v.minY - 30, by: 9).map { $0 }
    let adXs = stride(from: st.minX + 8, to: st.maxX - 8, by: 10).filter { abs($0 - c.x) > rx + 20 && abs($0 - screen.width / 2) > 260 }
    let adYs = stride(from: st.minY + 4, to: st.minY + 40, by: 3).map { $0 }
    // The player: rows across its bottom edge, with the strip of page under it, left of the loop.
    let plXs = stride(from: v.minX + 8, to: v.maxX - 8, by: 8).filter { abs($0 - c.x) > rx + 20 }
    let plYs = stride(from: v.maxY - 8, to: min(v.maxY + 10, st.minY - 1), by: 2).map { $0 }
    var rows: [String] = []
    let controls = page.contains("controls")
    let local = !page.isEmpty
    var boxRows: [String] = []
    var boxLines: [String] = []
    var boxWorst: CGFloat = 0
    var boxN = 0
    let loopTop0 = pts.map(\.y).min() ?? 0
    let boxTops0: (CGFloat, CGFloat?)? = local ? written.flatMapTop(self) : nil
    var ctl: [String] = []
    var ctlRows: [String] = []
    var worst = 0.0
    var measured = 0
    var total = 0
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
      for (i, img) in images.enumerated() {
        let shot = Shot(img)
        let pg = self.bestShift(written, shot, xs: pageXs, ys: pageYs, range: -700...700)
        let ad = self.bestShift(written, shot, xs: adXs, ys: adYs, range: -160...160)
        let pl = self.bestShift(written, shot, xs: plXs, ys: plYs, range: -160...160)
        let ink = self.inkShift(shot, pts, around: around, range: -700...700)
        total += 1
        // On the served copy, against the boxes read from the same shot: the loop's top less the
        // player's top and less the ad's top, each against the same in the written shot. Pinched,
        // the boxes move on the screen, and the loop must move with them.
        if local, let p0 = boxTops0, let pt = self.wideTop(shot, Self.green) {
          let at = self.wideTop(shot, Self.warm, from: pt + 20)
          let lt = loopTop0 + ink.dy
          let dp = (lt - pt) - (loopTop0 - p0.0)
          let da = at.flatMap { a in p0.1.map { (lt - a) - (loopTop0 - $0) } }
          boxRows.append(String(format: "%+.0f/%@", dp, da.map { String(format: "%+.0f", $0) } ?? "?"))
          // Judged against the player, which is read whole in every shot; the ad's top is read from
          // its own colours, which a pinched view cuts at the screen's bottom, so it is shown only.
          if ink.kept > 0.5 { boxWorst = max(boxWorst, abs(dp)); boxN += 1 }
        }
        // The page's control strips (clockstraddle.html?controls): each one's top less the lime one's.
        if controls {
          let l = self.colorTop(shot, Self.lime)
          let tops = [Self.cyan, Self.magenta, Self.yellow].map { m in self.colorTop(shot, m).flatMap { a in l.map { a - $0 } } }
          ctl.append(tops.map { $0.map { String(format: "%+.0f", $0) } ?? "?" }.joined(separator: ","))
        }
        let fmt = { (r: (dy: CGFloat, d: Double)?) in r.map { String(format: "%+.0f(%.0f)", $0.dy, $0.d) } ?? "?" }
        parts.append("\(fmt(pg))/\(fmt(ad))/\(fmt(pl))/\(String(format: "%+.0f:%.0f%%", ink.dy, ink.kept * 100))")
        // Measured against the ad when the ad was found and most of the loop is drawn.
        if let a = ad, a.d < 14, ink.kept > 0.5 {
          measured += 1
          worst = max(worst, Double(abs(ink.dy - a.dy)))
        }
        if i % 6 == 0 || (ad.map { abs(ink.dy - $0.dy) > 2 } ?? false) {
          let at = XCTAttachment(image: img)
          at.name = "straddle \(name) shot \(i + 1)"
          at.lifetime = .keepAlways
          self.add(at)
        }
      }
      rows.append("\(name): " + parts.joined(separator: " "))
      if controls { ctlRows.append("\(name): " + ctl.joined(separator: " ")); ctl = [] }
      if local { boxLines.append("\(name): " + boxRows.joined(separator: " ")); boxRows = [] }
    }
    let x: CGFloat = 160
    motion("slow scroll", { try? self.path(self.line(CGPoint(x: x, y: 760), CGPoint(x: x, y: 360))) }, 1.2)
    motion("fling", {
      var error: NSError?
      _ = SynthTouches([self.line(CGPoint(x: x, y: 760), CGPoint(x: x, y: 260)).map { NSValue(cgPoint: $0) }], 0.15, Touch.orientation, &error)
    }, 2.5)
    // Back up a little, the player stays floating while its slot is out of view.
    motion("fling back", {
      var error: NSError?
      _ = SynthTouches([self.line(CGPoint(x: x, y: 300), CGPoint(x: x, y: 600)).map { NSValue(cgPoint: $0) }], 0.15, Touch.orientation, &error)
    }, 2.5)
    note("straddleshots", "per shot, page moved (median difference) / sticky ad moved (median difference) / player edge moved (median difference) / loop drawn at a shift: its written pixels that are ink less those round it, pt: " + rows.joined(separator: "; "))
    if local { note("straddleboxes", String(format: "the loop against the player's top / the ad's top, read from each shot, less the same when written, pt (worst against the player %.0f in %d shots): ", boxWorst, boxN) + boxLines.joined(separator: "; ")) }
    if controls { note("straddlecontrols", "per shot, the top of the cyan (hung), magenta (hung in a shadow root) and yellow (an overflowing SVG there) strips less the lime one's, pt: " + ctlRows.joined(separator: "; ")) }
    note("straddle", String(format: "loop against the sticky ad: worst %.0f pt in %d of %d shots", worst, measured, total))
    attach(self, "straddle after")
    if env["INK_DIAG"] == "1" {
      Page.open("placelog.html")
      let saved = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'place entries='")).firstMatch
      _ = waitFor(15) { saved.exists && saved.label.contains("saved=yes") }
      note("straddleplacelog", saved.exists ? saved.label : "the log page did not answer")
      Page.currentPath = nil
      Sim.safari.open(url)
      _ = player.waitForExistence(timeout: 30)
      Thread.sleep(forTimeInterval: 3)
    }
    XCTAssertTrue(Popup.setDraw(true))
    XCTAssertTrue(clearPage(), "Clear page was not found on the bar")
    XCTAssertTrue(Popup.setDraw(false))
    if local {
      // On the served copy the boxes are read from each shot, also when pinched, where the rows the
      // real site is read from are no longer the boxes'.
      XCTAssertGreaterThan(boxN, 0, "The loop was not measured against the boxes in any shot")
      XCTAssertLessThanOrEqual(boxWorst, 2, "The loop moved \(boxWorst) pt against its boxes in a shot")
    } else {
      XCTAssertGreaterThan(measured, 0, "The loop was not measured in any shot")
      XCTAssertLessThanOrEqual(worst, 2, "The loop moved \(worst) pt against the sticky ad in a shot")
    }
  }

  /// Notes written the way the owner wrote them on the clock site in landscape, then the iPad turned
  /// to portrait, back to landscape, and portrait again scrolled down until the player floats. The
  /// strokes: a loop round the big clock, one round the first city clock, a loop in the empty page
  /// below it, a loop across the video's left edge mostly on the video, one across it mostly on the
  /// page, and a stroke from the empty page down over the bottom ad. Shots of each state are kept,
  /// and with the diagnostics build the placing log says per note what placed it and where. Only
  /// when asked (INK_SIM_K_TEST=test08_Rotation); the page is time.is or INK_K_PAGE.
  func test08_Rotation() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["INK_K_ASKED"] == "1" else { throw XCTSkip("Runs only when asked for with INK_SIM_K_TEST") }
    let page = env["INK_K_PAGE"] ?? ""
    let url = page.isEmpty ? URL(string: "https://time.is/")! : Sim.url(page.replacingOccurrences(of: "PORT", with: "\(Sim.port)"))
    let web = Sim.safari.webViews.firstMatch
    XCUIDevice.shared.orientation = .landscapeLeft
    Thread.sleep(forTimeInterval: 2)
    Page.currentPath = nil
    Sim.safari.open(url)
    // The city clock is the highest link that begins with its city; the plain names are far below.
    let tiles = web.links.matching(NSPredicate(format: "label BEGINSWITH 'Tokyo'"))
    guard tiles.firstMatch.waitForExistence(timeout: 30) else { throw XCTSkip("\(url) did not load") }
    Thread.sleep(forTimeInterval: 5)
    let tile = { () -> CGRect? in tiles.allElementsBoundByIndex.map(\.frame).filter { $0.width > 0 }.min { $0.minY < $1.minY } }
    // A finger's slow scroll that ends held, so the page does not run on.
    let scroll = { (d: CGFloat) in
      let pts = (0...20).map { i in CGPoint(x: 60, y: 900 - d * CGFloat(i) / 20) } + Array(repeating: CGPoint(x: 60, y: 900 - d), count: 8)
      var error: NSError?
      _ = SynthTouches([pts.map { NSValue(cgPoint: $0) }], 1.6, Touch.orientation, &error)
      Thread.sleep(forTimeInterval: 2)
    }
    let rect = { (r: CGRect?) in r.map { "\(Int($0.minX)),\(Int($0.minY)),\(Int($0.width)),\(Int($0.height))" } ?? "none" }
    let boxes = { () -> (clock: CGRect?, city: CGRect?, ad: CGRect?, video: CGRect?, bar: CGRect?) in
      let screen = Sim.safari.frame
      let shown = { (r: CGRect) -> Bool in r.width > 0 && r.height > 0 && r.maxY > 0 && r.minY < screen.height }
      let digits = web.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "^[0-9:]$")).allElementsBoundByIndex
        .map(\.frame).filter { shown($0) && $0.height > 60 }
      let clock = digits.isEmpty ? nil : digits.reduce(CGRect.null) { $0.union($1) }
      let c = tile()
      let frames = web.descendants(matching: .any).matching(NSPredicate(format: "label == 'Advertisement'")).allElementsBoundByIndex.map(\.frame).filter(shown)
      let videos = web.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH[c] 'Video Player'")).allElementsBoundByIndex.map(\.frame).filter(shown)
      let bar = frames.first { $0.maxY >= screen.height - 4 && $0.width >= 500 }
      let ad = frames.filter { $0.minX < 60 && $0.width >= 250 && $0.width <= 360 && $0.minY > (c?.maxY ?? 0) }.min { $0.minY < $1.minY }
      let video = videos.first { $0.minY > (c?.maxY ?? 0) && $0.midX > screen.width / 2 }
      return (clock, c, ad, video, bar)
    }
    // As on the owner's iPad, the city clocks near the top of the screen and the ads under them:
    // a finger scrolls the page up, Draw being off.
    for _ in 0..<6 {
      guard let t = tile(), t.minY > 420 else { break }
      scroll(min(600, t.minY - 300))
    }
    Thread.sleep(forTimeInterval: 2)
    var b = boxes()
    note("rotlayout", "landscape \(Sim.safari.frame.size): clock \(rect(b.clock)) city \(rect(b.city)) ad \(rect(b.ad)) video \(rect(b.video)) bar \(rect(b.bar))")
    guard Popup.setDraw(true), Fingers.write() else { throw XCTSkip("Draw could not be turned on") }
    b = boxes()
    guard let c = b.city, let v = b.video else {
      note("rotation", "not on the first screen: clock \(rect(b.clock)) city \(rect(b.city)) video \(rect(b.video))")
      throw XCTSkip("The clock, a city clock or the video was not on the first screen")
    }
    var written: [String] = []
    // Synthesized touches in landscape land rotated: each point is given in the screen's portrait
    // points, as the screenshot is, with the portrait orientation.
    let portraitW = Shot().pw
    let write = { (name: String, pts: [CGPoint]) in
      let q = pts.map { CGPoint(x: portraitW - $0.y, y: $0.x) }
      var error: NSError?
      if !SynthTouches([q.map { NSValue(cgPoint: $0) }], 0.9, 1, &error) { XCTFail("\(name): \(error?.localizedDescription ?? "")") }
      Thread.sleep(forTimeInterval: 3)
      let xs = pts.map(\.x), ys = pts.map(\.y)
      let r = CGRect(x: xs.min()! - 10, y: ys.min()! - 10, width: xs.max()! - xs.min()! + 20, height: ys.max()! - ys.min()! + 20)
      written.append("\(name) at \(rect(r)) ink \(Shot().inkCount(in: r))")
    }
    if let clock = b.clock { write("clock", circle(CGPoint(x: clock.midX, y: clock.midY), clock.width / 2 + 30, clock.height / 2 + 20)) }
    // The words above the city clocks (the date line), a loop round its middle.
    write("date words", circle(CGPoint(x: c.midX - 120, y: c.minY - 30), 90, 18))
    write("city", circle(CGPoint(x: c.midX, y: c.midY), c.width / 2 + 10, c.height / 2 + 10))
    let gapX = ((b.ad?.maxX ?? (v.minX - 400)) + v.minX) / 2
    write("gap", circle(CGPoint(x: gapX, y: c.maxY + 50), 45, 30))
    write("video mostly", circle(CGPoint(x: v.minX + 40, y: v.midY), 70, 40))
    write("video edge, mostly page", circle(CGPoint(x: v.minX - 50, y: v.maxY - 40), 70, 35))
    if let bar = b.bar {
      write("down to the bar", line(CGPoint(x: gapX - 40, y: v.maxY - 30), CGPoint(x: gapX + 20, y: bar.minY + 30)))
    }
    note("rotwritten", "notes in the order written: \(written.joined(separator: ", "))")
    attach(self, "rotation 1 landscape written")
    XCTAssertTrue(Fingers.set(false), "Fingers scroll could not be chosen")
    XCUIDevice.shared.orientation = .portrait
    Thread.sleep(forTimeInterval: 5)
    b = boxes()
    note("rotlayout2", "portrait \(Sim.safari.frame.size): clock \(rect(b.clock)) city \(rect(b.city)) ad \(rect(b.ad)) video \(rect(b.video)) bar \(rect(b.bar))")
    attach(self, "rotation 2 portrait")
    XCUIDevice.shared.orientation = .landscapeLeft
    Thread.sleep(forTimeInterval: 5)
    attach(self, "rotation 3 landscape again")
    XCUIDevice.shared.orientation = .portrait
    Thread.sleep(forTimeInterval: 4)
    for _ in 0..<3 { web.swipeUp(velocity: .slow) }
    Thread.sleep(forTimeInterval: 4)
    b = boxes()
    note("rotlayout3", "portrait scrolled: video \(rect(b.video)) bar \(rect(b.bar))")
    attach(self, "rotation 4 portrait scrolled")
    for _ in 0..<2 { web.swipeUp(velocity: .slow) }
    Thread.sleep(forTimeInterval: 3)
    attach(self, "rotation 5 portrait scrolled further")
    if env["INK_DIAG"] == "1" {
      Page.open("placelog.html")
      let saved = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'place entries='")).firstMatch
      _ = waitFor(15) { saved.exists && saved.label.contains("saved=yes") }
      note("rotplacelog", saved.exists ? saved.label : "the log page did not answer")
      Page.currentPath = nil
      Sim.safari.open(url)
      _ = tiles.firstMatch.waitForExistence(timeout: 30)
      Thread.sleep(forTimeInterval: 3)
    }
    XCTAssertTrue(Popup.setDraw(true))
    XCTAssertTrue(clearPage(), "Clear page was not found on the bar")
    XCTAssertTrue(Popup.setDraw(false))
  }

  /// What the page does with its video player when its slot scrolls out of view, from Safari's
  /// accessibility tree: each video player and ad frame with its place in the tree (the line of
  /// the tree it is on and how deep), its size and where it is on the screen. At the top, scrolled
  /// past the slot, back at the top, and after a reload while scrolled. The same element at the
  /// same line and depth with another size pinned to a corner is a player made fixed; one at
  /// another place in the tree is a player moved into a fixed box; two players is a second player.
  /// Writes no ink. Only when asked (INK_SIM_K_TEST=test04_FloatProbe); the page is time.is, or a
  /// page of this run's server (INK_K_PAGE).
  func test04_FloatProbe() throws {
    let env = ProcessInfo.processInfo.environment
    guard env["INK_K_ASKED"] == "1" else { throw XCTSkip("Runs only when asked for with INK_SIM_K_TEST") }
    let page = env["INK_K_PAGE"] ?? ""
    let url = page.isEmpty ? URL(string: "https://time.is/")! : Sim.url(page.replacingOccurrences(of: "PORT", with: "\(Sim.port)"))
    let web = Sim.safari.webViews.firstMatch
    let players = { () -> String in
      let lines = web.debugDescription.split(separator: "\n")
      var out: [String] = []
      for (i, l) in lines.enumerated() {
        let s = String(l)
        guard s.range(of: "label: '(Video Player|Advertisement|Video)", options: [.regularExpression, .caseInsensitive]) != nil else { continue }
        let depth = s.prefix { $0 == " " }.count
        out.append("line \(i) of \(lines.count) depth \(depth): \(s.trimmingCharacters(in: .whitespaces).prefix(160))")
      }
      return out.isEmpty ? "none" : out.joined(separator: " | ")
    }
    Sim.safari.open(url)
    let player = web.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH[c] 'Video Player'")).firstMatch
    guard player.waitForExistence(timeout: 30) else { throw XCTSkip("\(url) showed no video player in 30 s") }
    Thread.sleep(forTimeInterval: 4)
    note("floattop", "screen \(Sim.safari.frame.size); \(players())")
    attach(self, "float top")
    // Past the slot: the player's slot leaves the screen at the top.
    for _ in 0..<2 { web.swipeUp(velocity: .slow) }
    Thread.sleep(forTimeInterval: 3)
    note("floatpast", players())
    attach(self, "float past")
    // On down a little more, to see whether a floating player stays put on the screen.
    web.swipeUp(velocity: .slow)
    Thread.sleep(forTimeInterval: 3)
    note("floatfurther", players())
    attach(self, "float further")
    let top = Sim.safari.webViews.buttons["Scroll to top"].firstMatch
    if top.exists { top.tap() } else { for _ in 0..<4 { web.swipeDown(velocity: .slow) } }
    Thread.sleep(forTimeInterval: 3)
    note("floatback", players())
    attach(self, "float back")
    // A reload while scrolled past the slot.
    for _ in 0..<2 { web.swipeUp(velocity: .slow) }
    Thread.sleep(forTimeInterval: 2)
    Page.currentPath = nil
    Sim.safari.open(url)
    _ = player.waitForExistence(timeout: 30)
    Thread.sleep(forTimeInterval: 5)
    note("floatreload", players())
    attach(self, "float reload")
  }
}

private extension Shot {
  /// The served player's top and the served ad's top below it, in this shot.
  func flatMapTop(_ t: K_FrameInkTests) -> (CGFloat, CGFloat?)? {
    guard let p = t.wideTop(self, K_FrameInkTests.green) else { return nil }
    return (p, t.wideTop(self, K_FrameInkTests.warm, from: p + 20))
  }
}

extension Shot {
  /// Light ink, the dark theme's pen (#e8ecf4): near white with a little blue, unlike the grey of
  /// the player's ball (#ddd).
  static func isLightInk(_ c: (Int, Int, Int)) -> Bool {
    let (r, g, b) = c
    return r >= 215 && g >= 215 && b - r >= 6
  }

  func lightInkCount(in rect: CGRect) -> Int {
    var n = 0
    for y in stride(from: rect.minY, through: rect.maxY, by: 1) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 1) {
        if let (px, py) = pixel(CGPoint(x: x, y: y)), let c = rgb(px, py), Shot.isLightInk(c) { n += 1 }
      }
    }
    return n
  }

  /// The ink of either theme.
  func anyInkCount(in rect: CGRect) -> Int { inkCount(in: rect) + lightInkCount(in: rect) }

  /// The middle of the ink of either theme in a rectangle, or nil with none.
  func anyInkCenter(in rect: CGRect) -> CGPoint? {
    var n: CGFloat = 0
    var sx: CGFloat = 0
    var sy: CGFloat = 0
    for y in stride(from: rect.minY, through: rect.maxY, by: 1) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 1) {
        if let (px, py) = pixel(CGPoint(x: x, y: y)), let c = rgb(px, py), Shot.isInk(c) || Shot.isLightInk(c) {
          n += 1
          sx += x
          sy += y
        }
      }
    }
    return n > 0 ? CGPoint(x: sx / n, y: sy / n) : nil
  }

  /// The mean luminance, on the same scale, of the light ink in a rectangle; 0 with none.
  func meanLightInkLuminance(in rect: CGRect) -> CGFloat {
    var n: CGFloat = 0
    var sum: CGFloat = 0
    for y in stride(from: rect.minY, through: rect.maxY, by: 1) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 1) {
        guard let (px, py) = pixel(CGPoint(x: x, y: y)), let c = rgb(px, py), Shot.isLightInk(c) else { continue }
        sum += (0.2126 * CGFloat(c.0) + 0.7152 * CGFloat(c.1) + 0.0722 * CGFloat(c.2)) / 255
        n += 1
      }
    }
    return n > 0 ? sum / n : 0
  }

  /// The mean luminance of what is in a rectangle, ink of either theme left out.
  func meanLuminance(in rect: CGRect) -> CGFloat {
    var n: CGFloat = 0
    var sum: CGFloat = 0
    for y in stride(from: rect.minY, through: rect.maxY, by: 2) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 2) {
        guard let (px, py) = pixel(CGPoint(x: x, y: y)), let c = rgb(px, py), !Shot.isInk(c), !Shot.isLightInk(c) else { continue }
        sum += (0.2126 * CGFloat(c.0) + 0.7152 * CGFloat(c.1) + 0.0722 * CGFloat(c.2)) / 255
        n += 1
      }
    }
    return n > 0 ? sum / n : 1
  }
}
