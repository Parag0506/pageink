import XCTest

/// Settings for the run. The name and the bundle id come from Config/PageInk.xcconfig through
/// Config/SimTests.plist, so a rename needs no change here. The port comes from the runner
/// script (TEST_RUNNER_INK_PORT).
enum Sim {
  static let info = Bundle(for: Marker.self).infoDictionary ?? [:]
  static let name = info["InkDisplayName"] as? String ?? ""
  static let appId = info["InkAppId"] as? String ?? ""
  static let port = ProcessInfo.processInfo.environment["INK_PORT"] ?? "8765"
  static let host = "127.0.0.1"
  static func url(_ path: String) -> URL { URL(string: "http://\(host):\(port)/\(path)")! }
  /// The same server under another host name, which has no ink: a site the reader never wrote on.
  static func plainUrl(_ path: String) -> URL { URL(string: "http://localhost:\(port)/\(path)")! }

  static let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
  static let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
  static var app: XCUIApplication { XCUIApplication(bundleIdentifier: appId) }
}

private final class Marker {}

/// One line per check in the log. run.sh collects them into the summary.
func note(_ check: String, _ text: String) {
  print("SIMNOTE \(check): \(text)")
}

extension XCUIElement {
  /// Scrolls the app until the element can be tapped.
  @discardableResult
  func reveal(in app: XCUIApplication, up: Bool = true, tries: Int = 8) -> XCUIElement {
    for _ in 0..<tries where !(exists && isHittable) {
      up ? app.swipeUp() : app.swipeDown()
    }
    return self
  }

  /// True once the element can be tapped and has kept its place for a moment. A tap on a row
  /// that is still sliding in with its page, or with a list, is lost.
  @discardableResult
  func settled(_ timeout: TimeInterval = 4) -> Bool {
    var last = CGRect.null
    return waitFor(timeout, poll: 0.3) {
      // Asked of a row still sliding in with its page, isHittable can fail the test instead of
      // saying no ("Activation point invalid"). So it is asked only once the row has kept the
      // same frame for a moment, which also tells that it has come to rest.
      guard exists else {
        last = .null
        return false
      }
      let f = frame
      defer { last = f }
      return !f.isEmpty && f == last && isHittable
    }
  }

  /// Taps until what should follow is there. A tap can be lost right after Settings or one of
  /// its pages has opened, so this waits for the element to rest, taps, and taps again when
  /// nothing came of it. Once the element is gone the page has moved on, and it only waits.
  @discardableResult
  func tap(until done: () -> Bool, tries: Int = 3, wait: TimeInterval = 6) -> Bool {
    for _ in 0..<tries where !done() {
      if settled() { tap() }
      _ = waitFor(wait, done)
    }
    return done()
  }

  /// The switch of a switch row in Settings. On iPadOS 26 the row carries the identifier and
  /// wraps the real switch. The row's own value can stay as it was until the row is drawn
  /// again, which the 13-inch iPad showed in most runs, so the state is read from the switch.
  var realSwitch: XCUIElement {
    let inner = switches.firstMatch
    return inner.exists ? inner : self
  }

  /// Turns a switch row in Settings on or off and looks at the switch again. A tap can be
  /// lost, so it waits for the row to rest and tries up to three times. True when the switch
  /// then reads as wanted.
  @discardableResult
  func turn(_ on: Bool) -> Bool {
    let want = on ? "1" : "0"
    for _ in 0..<3 where (realSwitch.value as? String) != want {
      let c = realSwitch
      c.settled()
      c.tap()
      _ = waitFor(3) { (self.realSwitch.value as? String) == want }
    }
    return (realSwitch.value as? String) == want
  }

  /// Scrolls the app until the element sits in the middle part of the screen, clear of the bars,
  /// and has stopped moving. It drags slowly by as far as the element is off, so it cannot
  /// overshoot the way a swipe can on a tall screen. While the element has no place yet (a row
  /// far below), it moves a third of the screen at a time. True when the element can be tapped.
  @discardableResult
  func bringIntoView(in app: XCUIApplication, tries: Int = 10) -> Bool {
    let screen = app.windows.firstMatch.frame
    guard !screen.isEmpty else { return false }
    let band = screen.insetBy(dx: 0, dy: screen.height * 0.25)
    for _ in 0..<tries {
      let f = exists ? frame : .zero
      if !f.isEmpty, f.minY >= band.minY, f.maxY <= band.maxY {
        // In place, once the list has stopped sliding.
        if settled(3) { return true }
        continue
      }
      var by = f.isEmpty ? screen.height / 3 : f.midY - screen.midY
      by = max(-screen.height * 0.45, min(screen.height * 0.45, by))
      let x = f.isEmpty ? screen.midX : f.midX
      let from = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: screen.midY + by / 2))
      let to = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: screen.midY - by / 2))
      // The hold at the end stops the list where the finger left it.
      from.press(forDuration: 0.05, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 0.4)
    }
    return exists && isHittable
  }
}

/// Safari's "Hide Tab Bar While Scrolling" in Settings > Apps > Safari. While it is on, Safari
/// shrinks its toolbar when a page scrolls, and the extension's button goes with it.
enum TabBarSetting {
  static let id = "HIDE_BARS_WHEN_SCROLLING"

  enum Outcome: Equatable {
    /// The switch reads as wanted in a Settings app that was opened anew.
    case set
    /// This system's Safari settings have no such switch.
    case absent
    /// It could not be set. The text says what was seen.
    case stuck(String)
  }

  /// Whether the Safari page has the row at all. The page lists its rows before they are on
  /// screen, and a row far below may only come after some scrolling.
  static func listed(in s: XCUIApplication) -> Bool {
    let cell = s.cells[id].firstMatch
    let row = s.switches[id].firstMatch
    _ = waitFor(10) { cell.exists || row.exists }
    for _ in 0..<8 where !(cell.exists || row.exists) { s.swipeUp() }
    return cell.exists || row.exists
  }

  /// Scrolls the row into view and returns it, or nil when its switch cannot be tapped.
  static func find(in s: XCUIApplication) -> XCUIElement? {
    let cell = s.cells[id].firstMatch
    let row = s.switches[id].firstMatch
    // Off screen the switch has no frame yet, and its cell has one.
    guard (cell.exists ? cell : row).bringIntoView(in: s) else { return nil }
    return row.realSwitch.settled(5) ? row : nil
  }

  /// Sets the switch and proves it: after it is turned, Settings is closed and opened again
  /// and the switch is read there. Leaves Settings on the Safari page. Three rounds at most.
  static func set(_ on: Bool, in s: XCUIApplication = Sim.settings) -> Outcome {
    let want = on ? "1" : "0"
    var seen = "the switch was not read"
    for round in 0..<4 {
      guard openSafariSettings(s) else { return .stuck("Safari is not in Settings > Apps") }
      guard listed(in: s) else {
        if round == 0 { return .absent }
        seen = "the switch was there and is not listed any more"
        continue
      }
      guard let row = find(in: s) else {
        seen = "the switch is listed and could not be scrolled into view"
        continue
      }
      let now = row.realSwitch.value as? String ?? "?"
      if now == want { return .set }
      seen = "turned \(round) times, the switch still reads \(now == "1" ? "on" : now == "0" ? "off" : now) in Settings opened anew"
      if round == 3 { break }
      row.turn(on)
    }
    return .stuck(seen)
  }
}

/// Safari's toolbar. When Safari has shrunk it after a scroll, only a thin line with the
/// address is left at the top, and the extension's button and Reload are gone. A reader taps
/// that line to get the toolbar back, so the tests do the same.
enum Toolbar {
  static var bar: XCUIElement { Sim.safari.otherElements["Toolbar"].firstMatch }

  /// The full toolbar is 54 points high and the shrunk line 25.
  static var shrunk: Bool {
    let b = bar
    return b.exists && !b.frame.isEmpty && b.frame.height < 40
  }

  /// Brings the full toolbar back when it is shrunk. The tap lands on Safari's own bar, never
  /// on the page, so it leaves no ink in draw mode. True when the toolbar is not shrunk.
  @discardableResult
  static func show() -> Bool {
    for _ in 0..<3 where shrunk {
      let f = bar.frame
      Touch.tap(CGPoint(x: f.midX, y: f.midY))
      _ = waitFor(3) { !shrunk }
    }
    return !shrunk
  }
}

/// Settings > Apps > Safari. The Apps list fills in slowly on a new simulator, so this waits,
/// scrolls, and falls back to the list's search field.
func openSafariSettings(_ s: XCUIApplication) -> Bool {
  s.terminate()
  s.launch()
  let apps = s.buttons["com.apple.settings.apps"]
  let safari = s.buttons["com.apple.mobilesafari"]
  for _ in 0..<6 where !(apps.exists && apps.isHittable) {
    s.collectionViews["Sidebar"].swipeUp()
  }
  // A tap on Apps while Settings is still starting can be lost: General stays on screen and
  // Safari is never found. So the tap is made again when the Apps list did not come.
  apps.tap(until: { s.navigationBars["Apps"].exists || s.searchFields["Search Apps"].firstMatch.exists || safari.exists }, tries: 4)
  _ = safari.waitForExistence(timeout: 10)
  safari.reveal(in: s, tries: 10)
  if !(safari.exists && safari.isHittable) {
    let search = s.searchFields["Search Apps"].firstMatch
    if search.waitForExistence(timeout: 5) {
      search.tap()
      search.typeText("Safari")
    }
    _ = safari.waitForExistence(timeout: 10)
  }
  guard safari.exists && safari.isHittable else { return false }
  // The Safari page is there once it lists one of its rows.
  return safari.tap(until: {
    s.cells["WEB_EXTENSIONS"].exists || s.cells[TabBarSetting.id].exists || s.buttons["CLEAR_HISTORY_AND_DATA"].exists
      || s.staticTexts["Extensions"].firstMatch.exists
  })
}

/// From Settings > Apps > Safari to the extension's own page: Extensions, then the extension.
/// Nil when the page is open, or else what was missing.
func openExtensionPage(_ s: XCUIApplication) -> String? {
  s.swipeDown()
  s.swipeDown()
  s.swipeDown()
  // A slow Settings may draw Safari's page late: the row is waited for before any swipe.
  let ext = s.staticTexts["Extensions"].firstMatch
  _ = ext.waitForExistence(timeout: 15)
  ext.reveal(in: s)
  guard ext.settled(6) else { return "No Extensions row in Settings > Apps > Safari" }
  let row = s.buttons["\(Sim.appId).extension"]
  guard ext.tap(until: { row.exists }, wait: 10) else {
    return "The extension is not listed. Was the app installed and opened once?"
  }
  let allow = s.switches["Allow Extension"]
  // The list slides in. Asked while it does, isHittable can fail the test ("Activation point
  // invalid"), so the row is tapped where it lies once its frame keeps still, which asks nothing.
  // The point is taken from that frame, on the app: a point on the row itself is found again as
  // the tap is made, and a row gone by then (the list moved on) gave an infinite point.
  for _ in 0..<3 where !allow.exists {
    var last = CGRect.null
    _ = waitFor(6, poll: 0.3) {
      let f = row.exists ? row.frame : .null
      defer { last = f }
      return !f.isEmpty && f == last
    }
    if !last.isEmpty, last.midX.isFinite, last.midY.isFinite {
      s.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: last.midX, dy: last.midY)).tap()
    }
    _ = allow.waitForExistence(timeout: 10)
  }
  guard allow.exists else { return "The extension's page in Settings did not open" }
  return nil
}

/// On the extension's page: All Websites, one of the choices, and back. The choices are cells
/// named by value: -1 Deny, 0 Ask, 1 Allow. `word` is how the row then reads, such as "Allow".
func chooseAllWebsites(_ value: String, _ word: String, in s: XCUIApplication) -> Bool {
  let all = s.buttons["All Websites"].reveal(in: s)
  guard all.waitForExistence(timeout: 10) else { return false }
  let cell = s.cells[value]
  let back = s.buttons["BackButton"].firstMatch
  let done = s.buttons.matching(NSPredicate(format: "label == %@", "All Websites, \(word)")).firstMatch
  for _ in 0..<3 where !done.exists {
    guard all.tap(until: { cell.exists }) else { continue }
    cell.settled()
    cell.tap()
    back.tap(until: { !cell.exists })
    _ = done.waitForExistence(timeout: 5)
  }
  return done.exists
}

/// Settings > Apps > Safari > Extensions > the extension > All Websites. The choices are cells
/// named by value: -1 Deny, 0 Ask, 1 Allow. `word` is how the row then reads, such as "Allow".
@discardableResult
func setAllWebsites(_ value: String, _ word: String) -> Bool {
  let s = Sim.settings
  guard openSafariSettings(s), openExtensionPage(s) == nil else { return false }
  let ok = chooseAllWebsites(value, word, in: s)
  s.terminate()
  return ok
}

func waitFor(_ timeout: TimeInterval = 10, poll: TimeInterval = 0.25, _ cond: () -> Bool) -> Bool {
  let end = Date().addingTimeInterval(timeout)
  repeat {
    if cond() { return true }
    Thread.sleep(forTimeInterval: poll)
  } while Date() < end
  return cond()
}

// MARK: - The page's own report

/// What report.js on the fixture pages shows: one line of key=value pairs.
struct Report {
  var values: [String: String] = [:]
  /// Where the report line is on screen, to map page coordinates to screen points.
  var frame: CGRect = .zero

  func int(_ k: String) -> Int { Int(values[k] ?? "") ?? -1 }
  func rect(_ k: String) -> CGRect? {
    let p = (values[k] ?? "").split(separator: ",").compactMap { Double($0) }
    guard p.count == 4 else { return nil }
    return CGRect(x: p[0], y: p[1], width: p[2], height: p[3])
  }
  /// Screen point for a point in the page's viewport. The report line sits at the viewport's
  /// top left, so its screen frame gives the offset. Pages use width=device-width: scale 1.
  func screen(_ p: CGPoint) -> CGPoint {
    let me = rect("me") ?? .zero
    return CGPoint(x: frame.minX - me.minX + p.x, y: frame.minY - me.minY + p.y)
  }
  /// The marker words on screen.
  var word: CGRect? {
    guard let w = rect("w"), frame.minX.isFinite, frame.minY.isFinite else { return nil }
    let o = screen(w.origin)
    return CGRect(origin: o, size: w.size)
  }
}

enum Page {
  static var web: XCUIElement { Sim.safari.webViews.firstMatch }

  static func open(_ path: String) {
    Sim.safari.open(Sim.url(path))
    _ = waitFor(15) { report() != nil }
  }

  static func report() -> Report? {
    let el = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'report '")).firstMatch
    guard el.exists else { return nil }
    let label = el.label
    guard label.hasSuffix(" end") else { return nil }
    var r = Report()
    r.frame = el.frame
    for part in label.split(separator: " ") {
      let kv = part.split(separator: "=", maxSplits: 1)
      if kv.count == 2 { r.values[String(kv[0])] = String(kv[1]) }
    }
    return r
  }

  /// A fresh report once a condition on it holds.
  static func report(within t: TimeInterval = 10, where cond: (Report) -> Bool) -> Report? {
    var last: Report?
    _ = waitFor(t) {
      last = report()
      return last.map(cond) ?? false
    }
    return last.flatMap { cond($0) ? $0 : nil }
  }

  static func reload() {
    Toolbar.show()
    let b = Sim.safari.buttons["ReloadButton"]
    if b.exists && b.isHittable { b.tap() } else { Sim.safari.open(Sim.url(currentPath ?? "sim.html")) }
  }

  static var currentPath: String?

  /// Scrolls the page to the top with the page's own button when the marker words are out
  /// of view. The button is a control, so a tap on it reaches the page even in draw mode.
  static func showWords() {
    // Right after a reload the report can be there before its place on the screen is, so this
    // waits for the words rather than giving up on the first read.
    guard let r = report(within: 5, where: { $0.word != nil }), let w = r.word else { return }
    let view = web.frame
    if w.minY > view.minY + 140 && w.maxY < view.maxY - 140 { return }
    let top = Sim.safari.webViews.buttons["Scroll to top"].firstMatch
    if top.exists { top.tap() }
    _ = report(within: 5) { $0.int("sy") == 0 }
  }
}

// MARK: - Touches

enum Touch {
  static func point(_ p: CGPoint) -> XCUICoordinate {
    Sim.safari.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: p.x, dy: p.y))
  }

  /// One finger, down at a, along to b, then up. A short press, so it is not a long press.
  static func drag(_ a: CGPoint, _ b: CGPoint, velocity: XCUIGestureVelocity = .slow) {
    point(a).press(forDuration: 0.05, thenDragTo: point(b), withVelocity: velocity, thenHoldForDuration: 0.05)
  }

  static func tap(_ p: CGPoint) { point(p).tap() }

  static var orientation: Int64 {
    switch XCUIDevice.shared.orientation {
    case .landscapeLeft: return 4  // UIInterfaceOrientation.landscapeRight
    case .landscapeRight: return 3
    case .portraitUpsideDown: return 2
    default: return 1
    }
  }

  /// Two fingers that move apart from p along a line, by `spread` points each: a pinch that zooms
  /// in. A negative spread brings them together from that far apart: a pinch that zooms out.
  static func pinch(at p: CGPoint, spread: CGFloat, duration: TimeInterval = 0.6) throws {
    let from: CGFloat = spread > 0 ? 40 : 40 - spread
    let to: CGFloat = spread > 0 ? 40 + spread : 40
    let paths: [[NSValue]] = [CGFloat(-1), CGFloat(1)].map { side in
      (0...12).map { i in
        let d = from + (to - from) * CGFloat(i) / 12
        return NSValue(cgPoint: CGPoint(x: p.x + side * d, y: p.y + side * d * 0.4))
      }
    }
    var error: NSError?
    if !SynthTouches(paths, duration, orientation, &error) {
      throw error ?? NSError(domain: "SimTests", code: 3, userInfo: [NSLocalizedDescriptionKey: "The pinch failed."])
    }
  }

  /// Two fingers side by side, moved together by dy. Throws when XCTest cannot do it.
  static func twoFingers(at p: CGPoint, dy: CGFloat, duration: TimeInterval = 0.6) throws {
    let paths: [[NSValue]] = [-30, 30].map { dx in
      (0...10).map { i in
        NSValue(cgPoint: CGPoint(x: p.x + dx, y: p.y + dy * CGFloat(i) / 10))
      }
    }
    var error: NSError?
    if !SynthTouches(paths, duration, orientation, &error) {
      throw error ?? NSError(domain: "SimTests", code: 2, userInfo: [NSLocalizedDescriptionKey: "Two fingers failed."])
    }
  }
}

// MARK: - Screenshots

/// A screenshot as pixels, read in screen points.
struct Shot {
  let width: Int
  let height: Int
  let scale: CGFloat
  private let data: [UInt8]

  /// The device turn when the shot was taken. The image itself is always upright portrait.
  let turn: UIDeviceOrientation
  /// Portrait width and height in points.
  let pw: CGFloat
  let ph: CGFloat

  init(_ image: UIImage = XCUIScreen.main.screenshot().image) {
    let cg = image.cgImage!
    width = cg.width
    height = cg.height
    // No query to Safari here: a page whose accessibility is not loaded would stall it.
    scale = UIScreen.main.scale
    pw = CGFloat(cg.width) / scale
    ph = CGFloat(cg.height) / scale
    turn = XCUIDevice.shared.orientation
    var buf = [UInt8](repeating: 0, count: width * height * 4)
    let ctx = CGContext(
      data: &buf, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
    data = buf
  }

  /// A point in the interface's coordinates (what element frames use) to a pixel in the image.
  func pixel(_ p: CGPoint) -> (Int, Int)? {
    guard p.x.isFinite, p.y.isFinite else { return nil }
    let q: CGPoint
    switch turn {
    case .landscapeLeft: q = CGPoint(x: pw - p.y, y: p.x)
    case .landscapeRight: q = CGPoint(x: p.y, y: ph - p.x)
    case .portraitUpsideDown: q = CGPoint(x: pw - p.x, y: ph - p.y)
    default: q = p
    }
    let x = q.x * scale
    let y = q.y * scale
    guard abs(x) < 100_000, abs(y) < 100_000 else { return nil }
    return (Int(x), Int(y))
  }

  func rgb(_ px: Int, _ py: Int) -> (Int, Int, Int)? {
    guard px >= 0, py >= 0, px < width, py < height else { return nil }
    let i = (py * width + px) * 4
    return (Int(data[i]), Int(data[i + 1]), Int(data[i + 2]))
  }

  /// The first pen colour is dark blue (#1f2a44). The fixture text is grey, so blue wins.
  static func isInk(_ c: (Int, Int, Int)) -> Bool {
    let (r, g, b) = c
    return b - r >= 20 && b - g >= 10 && b < 170
  }

  /// Pen marks within `radius` points of p.
  func ink(near p: CGPoint, radius: CGFloat = 4) -> Bool {
    let r = Int(radius)
    for dy in -r...r {
      for dx in -r...r {
        guard let (x, y) = pixel(CGPoint(x: p.x + CGFloat(dx), y: p.y + CGFloat(dy))) else { continue }
        for oy in 0..<Int(scale) {
          for ox in 0..<Int(scale) {
            if let c = rgb(x + ox, y + oy), Shot.isInk(c) { return true }
          }
        }
      }
    }
    return false
  }

  /// How many sampled points in a rectangle (in points) have ink, one sample per point.
  func inkCount(in rect: CGRect) -> Int {
    guard rect.width.isFinite, rect.height.isFinite, rect.width < 5000, rect.height < 5000 else { return 0 }
    var n = 0
    for y in stride(from: rect.minY, through: rect.maxY, by: 1) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 1) {
        if let (px, py) = pixel(CGPoint(x: x, y: y)), let c = rgb(px, py), Shot.isInk(c) { n += 1 }
      }
    }
    return n
  }

  /// The middle of the ink in a rectangle (in points), one sample per point, or nil with none.
  func inkCenter(in rect: CGRect) -> CGPoint? {
    guard rect.width.isFinite, rect.height.isFinite, rect.width < 5000, rect.height < 5000 else { return nil }
    var n: CGFloat = 0
    var sx: CGFloat = 0
    var sy: CGFloat = 0
    for y in stride(from: rect.minY, through: rect.maxY, by: 1) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 1) {
        if let (px, py) = pixel(CGPoint(x: x, y: y)), let c = rgb(px, py), Shot.isInk(c) {
          n += 1
          sx += x
          sy += y
        }
      }
    }
    return n > 0 ? CGPoint(x: sx / n, y: sy / n) : nil
  }

  /// The points in a rectangle (in points) that have ink, one sample per point.
  func inkPoints(in rect: CGRect) -> [CGPoint] {
    guard rect.width.isFinite, rect.height.isFinite, rect.width < 5000, rect.height < 5000 else { return [] }
    var out: [CGPoint] = []
    for y in stride(from: rect.minY, through: rect.maxY, by: 1) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 1) {
        if let (px, py) = pixel(CGPoint(x: x, y: y)), let c = rgb(px, py), Shot.isInk(c) { out.append(CGPoint(x: x, y: y)) }
      }
    }
    return out
  }

  /// How many sampled points in a rectangle are dark grey or black, like printed text.
  func textCount(in rect: CGRect) -> Int {
    var n = 0
    for y in stride(from: rect.minY, through: rect.maxY, by: 2) {
      for x in stride(from: rect.minX, through: rect.maxX, by: 2) {
        if let (px, py) = pixel(CGPoint(x: x, y: y)), let (r, g, b) = rgb(px, py),
          r < 90, abs(r - g) < 12, abs(r - b) < 12
        {
          n += 1
        }
      }
    }
    return n
  }

  /// Of five points along the middle of a word box, how many have ink on them.
  func inkOn(word: CGRect) -> Int {
    (1...5).filter { i in
      ink(near: CGPoint(x: word.minX + word.width * CGFloat(i) / 6, y: word.midY))
    }.count
  }
}

func attach(_ test: XCTestCase, _ name: String) {
  let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
  a.name = name
  a.lifetime = .keepAlways
  test.add(a)
}

// MARK: - The extension's popup

/// The popup is reached from the extension's button in Safari's toolbar. Its web view is
/// in Safari's accessibility tree, so the test taps it like a reader would.
enum Popup {
  static var drawSwitch: XCUIElement {
    Sim.safari.webViews.switches.matching(
      NSPredicate(format: "label == 'Draw on this page' OR label == 'Drawing on'")
    ).firstMatch
  }

  @discardableResult
  static func open() -> Bool {
    if drawSwitch.exists { return true }
    // The button is in the toolbar, which Safari may have shrunk after a scroll.
    Toolbar.show()
    let b = Sim.safari.buttons.matching(NSPredicate(format: "label == %@", Sim.name)).firstMatch
    if !b.waitForExistence(timeout: 10) { return false }
    // A tap on the button while a busy page is still loading can be lost: no popup comes, and the
    // tree shows none. Then it is tapped again, up to three times.
    for _ in 0..<3 {
      if b.isHittable { b.tap() } else if !b.frame.isEmpty { Touch.tap(CGPoint(x: b.frame.midX, y: b.frame.midY)) }
      if drawSwitch.waitForExistence(timeout: 6) { return true }
      Toolbar.show()
    }
    return drawSwitch.exists
  }

  static func close() {
    let d = Sim.safari.otherElements["PopoverDismissRegion"]
    // The extension's button toggles its popup. It is in the toolbar, so a tap there never
    // reaches the page, where a finger in draw mode would leave a dot.
    let b = Sim.safari.buttons.matching(NSPredicate(format: "label == %@", Sim.name)).firstMatch
    // With the popup up the button is not hittable, so it is tapped by its place on screen.
    for i in 0..<4 where drawSwitch.exists {
      if i % 2 == 0, b.exists, !b.frame.isEmpty {
        Touch.point(CGPoint(x: b.frame.midX, y: b.frame.midY)).tap()
      } else if d.exists {
        d.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.02)).tap()
      }
      if waitFor(3, { !drawSwitch.exists }) { return }
    }
  }

  /// Turns draw mode on or off through the popup. True when the popup shows the wanted state.
  @discardableResult
  static func setDraw(_ on: Bool) -> Bool {
    guard open() else { return false }
    let want = on ? "1" : "0"
    // The switch is enabled once the popup has heard from the page.
    _ = waitFor(5) { drawSwitch.isEnabled }
    // With more than one tab open, XCTest can take the switch for one it cannot tap. Then the tap
    // goes to the place of its knob, as a reader's finger would.
    for _ in 0..<3 where (drawSwitch.value as? String) != want {
      if drawSwitch.isHittable {
        drawSwitch.tap()
      } else {
        drawSwitch.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
      }
      _ = waitFor(4) { (drawSwitch.value as? String) == want }
    }
    let ok = waitFor(4) { (drawSwitch.value as? String) == want }
    close()
    return ok
  }

  /// The popup's note count line, such as "1 note on this page".
  static func notes() -> String {
    guard open() else { return "no popup" }
    let t = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label ENDSWITH 'on this page'")).firstMatch
    _ = t.waitForExistence(timeout: 5)
    let s = t.exists ? t.label : "no count"
    close()
    return s
  }
}

// MARK: - Who writes with Draw on

/// With Draw on, a finger scrolls unless one finger writes is chosen. On a touch screen the bar has
/// a finger button for it, an icon named "One finger writes" and pressed while one finger writes.
enum Fingers {
  static var button: XCUIElement {
    Sim.safari.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == 'One finger writes'")).firstMatch
  }

  static var pressed: Bool {
    let v = button.value
    let text = ((v as? String) ?? (v as? NSNumber)?.stringValue ?? "").lowercased()
    return ["1", "true", "on", "selected"].contains(text) || button.isSelected
  }

  /// Taps the finger until one finger writes (true) or fingers scroll (false). The bar is shown while
  /// Draw is on. True when the button then reads as wanted.
  @discardableResult
  static func set(_ on: Bool) -> Bool {
    guard button.waitForExistence(timeout: 10) else { return false }
    for _ in 0..<3 where pressed != on {
      if button.isHittable { button.tap() } else { button.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
      _ = waitFor(4) { pressed == on }
    }
    return pressed == on
  }

  @discardableResult
  static func write() -> Bool { set(true) }
}

// MARK: - The extension's settings page

/// The settings page, reached from the popup's Settings link. It opens in a tab of its own.
enum ExtSettings {
  /// Sets a checkbox of the settings page by its label. True when it then reads as wanted. The
  /// caller opens its test page again afterwards.
  @discardableResult
  static func check(_ label: String, _ on: Bool) -> Bool {
    guard Popup.open() else { return false }
    let link = Sim.safari.webViews.links["Settings"].firstMatch
    guard link.waitForExistence(timeout: 5) else {
      Popup.close()
      return false
    }
    // With more than one tab open, XCTest can take the link for one it cannot tap. Then the tap
    // goes to its place on the screen.
    if link.isHittable { link.tap() } else { link.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    let web = Sim.safari.webViews
    let named = NSPredicate(format: "label == %@", label)
    // A checkbox in a web view reads as a switch or as a check box, depending on the iOS version.
    let asSwitch = web.switches.matching(named).firstMatch
    let asBox = web.checkBoxes.matching(named).firstMatch
    guard waitFor(15, { asSwitch.exists || asBox.exists }) else { return false }
    let el = asSwitch.exists ? asSwitch : asBox
    _ = el.bringIntoView(in: Sim.safari)
    let isOn = { () -> Bool in
      let v = el.value
      let text = (v as? String) ?? (v as? NSNumber)?.stringValue ?? ""
      return ["1", "true", "checked", "on"].contains(text.lowercased())
    }
    for _ in 0..<3 where isOn() != on {
      if el.isHittable { el.tap() } else { el.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
      _ = waitFor(3) { isOn() == on }
    }
    return isOn() == on
  }
}

// MARK: - The first-run guide

/// The guide is the extension's settings page with the welcome on top. Safari names its tab
/// after the page's title.
enum Guide {
  static var title: String { "\(Sim.name) notes" }

  /// The guide's own heading. It is in the tree only while the guide's tab is in front.
  static var inFront: Bool {
    Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label == %@", "Welcome to \(Sim.name)")).firstMatch.exists
  }

  /// How many things in Safari carry the guide's title: its tab in the tab bar, or its card
  /// in the tab overview.
  static func count() -> Int {
    Sim.safari.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", title)).count
  }

  /// Looks for the guide's tab: first in the tab bar, then in the tab overview. Leaves Safari
  /// on the page it was on. Says where it was found, or nil.
  static func find(page: String) -> String? {
    if count() > 0 { return "in the tab bar" }
    let overview = Sim.safari.buttons.matching(NSPredicate(
      format: "identifier == 'TabOverviewButton' OR label == 'Tab Overview' OR label == 'Tabs'")).firstMatch
    guard overview.exists, overview.isHittable else { return nil }
    overview.tap()
    let found = waitFor(4) { count() > 0 }
    // Back to the page the test was on.
    let card = Sim.safari.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", page)).firstMatch
    let done = Sim.safari.buttons["Done"].firstMatch
    if card.exists, card.isHittable { card.tap() } else if done.exists { done.tap() }
    _ = waitFor(5) { Page.report() != nil }
    return found ? "in the tab overview" : nil
  }
}

// MARK: - Marks on the marker words

enum Marks {
  /// One finger across the marker words, a little past both ends.
  @discardableResult
  static func strokeWord(_ r: Report) -> CGRect? {
    // A fresh report: the one passed in may be from before the popup opened.
    guard let w = (Page.report(within: 5) { $0.word != nil } ?? r).word else { return nil }
    Touch.drag(CGPoint(x: w.minX - 10, y: w.midY), CGPoint(x: w.maxX + 10, y: w.midY + 1))
    return w
  }

  /// Waits until the marker words have ink on at least 3 of 5 points. Returns the best count.
  static func onWord(_ timeout: TimeInterval = 8) -> (hits: Int, word: CGRect?) {
    var best = 0
    var word: CGRect?
    Page.showWords()
    _ = waitFor(timeout, poll: 0.5) {
      guard let r = Page.report(), let w = r.word else { return false }
      word = w
      best = max(best, Shot().inkOn(word: w))
      return best >= 3
    }
    return (best, word)
  }
}

// MARK: - How the viewer came

enum Viewer {
  /// Whether the registered viewer ran at the start of this load (the bench mark ink:boot), or
  /// the stub had it injected.
  static func how() -> String {
    guard let r = Page.report() else { return "no report" }
    return r.int("boot") > 0 ? "the registered viewer ran at document start" : "the viewer was injected on request"
  }
}
