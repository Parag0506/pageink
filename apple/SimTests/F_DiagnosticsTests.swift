import XCTest

/// Only with INK_SIM_DIAG=1, which builds the diagnostics variant of the extension for the
/// device check (apple/device) with this Mac's test server as its one origin. It checks what can
/// be checked without an Apple Pencil: the channel to that origin works in Mobile Safari, and the
/// background answers whether every website is allowed. Strokes in the PDF viewer need a Pencil.
final class F_DiagnosticsTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  override func tearDown() {
    attach(self, name)
  }

  func test01_CheckPageHearsTheExtension() throws {
    guard ProcessInfo.processInfo.environment["INK_DIAG"] == "1" else {
      throw XCTSkip("Only with INK_SIM_DIAG=1")
    }
    Sim.safari.launch()
    Sim.safari.open(Sim.url("diag.html"))
    let line = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'diag '")).firstMatch
    var label = ""
    let ok = waitFor(20) {
      label = line.exists ? line.label : ""
      return label.contains("all=true")
    }
    note("diag", label.isEmpty ? "no line" : label)
    XCTAssertTrue(ok, "The diagnostics build did not say hello with every website allowed: \(label)")
    XCTAssertTrue(label.contains("viewer=yes"), "The hello does not name the PDF viewer: \(label)")
  }

  /// The line at the top of every page: the settings that decide who writes, Draw, and each
  /// touch as Mobile Safari sent it. With Draw on and the default choice, one finger must read as
  /// a scroll, with the touch type Safari gave it.
  func test02_TheLineSaysWhatAFingerDid() throws {
    guard ProcessInfo.processInfo.environment["INK_DIAG"] == "1" else {
      throw XCTSkip("Only with INK_SIM_DIAG=1")
    }
    Sim.safari.launch()
    Page.currentPath = "sim.html"
    Page.open("sim.html")
    let line = Sim.safari.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "\(Sim.name) ")).firstMatch
    XCTAssertTrue(line.waitForExistence(timeout: 15), "No diagnostics line on the page")
    XCTAssertTrue(line.label.contains("saved touchDraw="), "The line does not say the saved choice: \(line.label)")
    XCTAssertTrue(Popup.setDraw(true), "Draw on this page did not turn on in the popup")
    _ = waitFor(10) { line.label.contains("Draw on") }
    let before = Page.report()?.int("sy") ?? 0
    Touch.drag(CGPoint(x: 400, y: 900), CGPoint(x: 400, y: 500), velocity: .default)
    let after = Page.report(within: 5) { $0.int("sy") > before + 100 }
    var label = ""
    let said = waitFor(10) {
      label = line.label
      return label.contains("1) touch/")
    }
    note("diagline", label)
    XCTAssertNotNil(after, "One finger did not scroll with Draw on")
    XCTAssertTrue(said, "The line did not record the finger: \(label)")
    XCTAssertTrue(label.contains("Draw on"), "The line does not say Draw is on: \(label)")
    XCTAssertTrue(label.contains("1) touch/direct scroll: fingers scroll with Draw on"), "The finger did not read as a scroll: \(label)")
    XCTAssertTrue(Popup.setDraw(false))
  }
}
