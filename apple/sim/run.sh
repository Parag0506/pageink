#!/bin/bash
# Runs the Safari extension end to end in Mobile Safari on a new iPad simulator.
#
#   apple/build.sh sim-test          or   corepack pnpm apple sim-test
#
# It builds the extension and the app for the simulator, makes an iPad simulator on the newest
# iOS runtime, turns the extension on through the Settings app, serves the test pages from this
# Mac and drives Safari with the SimTests UI tests. Before phase C it shuts the simulator down
# and boots it again. Phase H times the stub and the first ink from the bench build's marks.
# Phase K writes over ads of another origin and a blank frame a script fills, on a served page. Phase L
# writes on a bar fixed to the bottom of the screen and on a sticky banner, and measures in shots
# taken during a scroll, a fling and the bounce at the top how far each note is from its bar. Phase M
# opens a served PDF address, which the extension's viewer takes over, writes on it with a
# finger, zooms in and reloads, then opens PDFs of 5, 20 and 60 MB, one whose address redirects
# and one that needs the site's cookie, and keeps the most memory each of the simulator's
# processes used meanwhile (M-mem.txt). Phase N shows apps in frames of another site, sandboxed
# with scripts only, with their own origin, not sandboxed, through inline, blob and written inner
# frames, and one made late: whether the stub runs in each, the first strokes over three of them,
# and a note following the app's own scroll. Phase O opens the options of the first pen and of the
# eraser from the bar, writes a thick blue line, cuts it with the eraser that cuts and reloads. Phase I turns Safari's "Hide Tab Bar While Scrolling" on, checks that the popup is still
# reached after Safari shrinks its toolbar, and turns it off again. Phase E sets All Websites to
# Ask, checks what the popup and the app say, and sets it back to Allow. At the end it deletes
# the simulator.
#
#   INK_SIM_KEEP=1    keep the simulator afterwards, to look at it
#   INK_SIM_VISIBLE=1 run even with the Simulator app open, which shows the test simulator in a
#                     window. Without it the run stops then, so a test never opens a window.
#   INK_SIM_ONLY=B    run only phase A and the named phase (B, C, E, G, H, I, K, L, M, N or O), for work on the
#                     tests. INK_SIM_ONLY=A runs the setup alone.
#   INK_SIM_PDF_REAL=1 phase M also opens the real https://arxiv.org/pdf/1706.03762 in the viewer.
#   INK_SIM_ID=<udid> use this simulator instead of making one, and keep it
#   INK_SIM_L_SITE=<address> phase L also writes on the bar fixed to the bottom of that real site
#                     and measures its ink against the bar during a scroll. A plain run never visits
#                     a site. PORT in the address stands for this run's server, so
#                     http://127.0.0.1:PORT/clockads.html?reset&strip measures the served copy of the
#                     clock site, its note against a strip the page fixes to the same edge.
#                     With INK_SIM_DIAG=1 INK_SIM_ONLY=L it runs phase L with the diagnostics build
#                     and keeps its placing log.
#   INK_SIM_N_DRAGS=1 phase N puts its marked row under the app's header by slow drags only, as
#                     it did before the shell page had a button for it.
#   INK_SIM_N_TEST=<test> phase N runs that test only. With INK_SIM_DIAG=1 INK_SIM_ONLY=N phase N
#                     runs with the diagnostics build and keeps the app frame's placement passes.
#   INK_SIM_DIAG=1    instead of B to E, build the diagnostics variant for the device check and
#                     run phase F: the check page channel and the website check in Mobile Safari.
#                     With INK_SIM_ONLY=K it runs the time.is part of phase K with that build
#                     instead, INK_SIM_K_RUNS times (default 1), and keeps its placing log
#                     (place-*.json) in apple/build/sim.
#                     INK_SIM_K_TEST=test03_OwnerStrokes runs the owner's strokes instead, on
#                     time.is or on INK_SIM_K_PAGE, a page of this run's server, such as
#                     clockads.html, which copies the layout of time.is with its own late ads.
#
# Logs, result bundles and summary.txt go to apple/build/sim.
set -euo pipefail

sim="$(cd "$(dirname "$0")" && pwd)"
apple="$sim/.."
root="$apple/.."
dd="$apple/build/dd-sim"
out="$apple/build/sim"
proj="$apple/PageInk.xcodeproj"
rm -rf "$out"
mkdir -p "$out"
cd "$root"

# Silent by default: simctl boots the simulator with no window, but a Simulator app that is
# already open shows every booted simulator in a window of its own. Then the run stops, unless
# INK_SIM_VISIBLE=1 says a window is fine.
if [ "${INK_SIM_VISIBLE:-}" != 1 ] && pgrep -xq Simulator; then
  echo "The Simulator app is open, so the test simulator would show in a window. Quit it, or set INK_SIM_VISIBLE=1." >&2
  exit 1
fi

say() { printf '\n== %s\n' "$*"; }

port="$(node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")"
say "Build the Safari extension"
if [ "${INK_SIM_DIAG:-}" = 1 ]; then
  # The diagnostics build of the device check, reporting to this run's page server only.
  INK_DIAG_ORIGIN="http://127.0.0.1:$port" corepack pnpm --filter pageink-extension exec wxt build -b safari \
    > "$out/extension.log" 2>&1 || {
    tail -30 "$out/extension.log"
    exit 1
  }
  export INK_EXTENSION_DIR="$root/packages/extension/.output/diag/safari-mv3"
else
  # The bench build: the release code plus the performance marks that the test pages read to see
  # that the stub ran. Release builds carry no marks. The app's build phase copies this folder.
  corepack pnpm --filter pageink-extension exec wxt build -b safari --mode bench > "$out/extension.log" 2>&1 || {
    tail -30 "$out/extension.log"
    exit 1
  }
  export INK_EXTENSION_DIR="$root/packages/extension/.output/safari-mv3-bench"
fi

rt="$(xcrun simctl list runtimes available | grep -E '^iOS ' | tail -1 | grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.iOS-[0-9-]+' || true)"
if [ -z "$rt" ]; then
  echo "No iOS simulator runtime is installed. Install one in Xcode > Settings > Components." >&2
  exit 1
fi
id="${INK_SIM_ID:-}"
t="given"
if [ -n "$id" ]; then
  # A simulator you made yourself: it is kept.
  INK_SIM_KEEP=1
else
  for t in iPad-Air-11-inch-M4 iPad-Air-11-inch-M3 iPad-Pro-11-inch-M5-12GB iPad-Pro-11-inch-M4-8GB iPad-A16; do
    id="$(xcrun simctl create "Simulator test iPad" "com.apple.CoreSimulator.SimDeviceType.$t" "$rt" 2>/dev/null)" && break
  done
fi
if [ -z "$id" ]; then
  echo "Could not make an iPad simulator on $rt." >&2
  exit 1
fi
server=""
cleanup() {
  # corepack and tsx each start a child, so stop the server by its command line.
  [ -n "$server" ] && pkill -f "sim/serve.ts $port" 2>/dev/null || true
  if [ "${INK_SIM_KEEP:-}" = 1 ]; then
    echo "Kept the simulator $id."
  else
    xcrun simctl shutdown "$id" >/dev/null 2>&1 || true
    xcrun simctl delete "$id" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
echo "Simulator $id ($t, ${rt##*.})" | tee "$out/device.txt"

# Signed to run locally: the simulator then honours the App Group, so the app sees the
# notes the extension's native handler writes. No team and no account are needed.
sign=(CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER=)
say "Build the app and the UI tests for the simulator"
xcodebuild -project "$proj" -derivedDataPath "$dd" -scheme SimTests -destination "id=$id" "${sign[@]}" \
  build-for-testing > "$out/build.log" 2>&1 || {
  grep -E 'error:' "$out/build.log" | head -20
  exit 1
}
app="$(ls -d "$dd"/Build/Products/Debug-iphonesimulator/*.app | grep -v Runner | head -1)"
bash "$apple/check-bundle.sh" "$app"

say "Boot the simulator, install and open the app once"
xcrun simctl boot "$id" 2>/dev/null || true
xcrun simctl bootstatus "$id" -b > /dev/null
xcrun simctl install "$id" "$app"
bid="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")"
xcrun simctl launch "$id" "$bid" > /dev/null
sleep 3
xcrun simctl terminate "$id" "$bid" || true
# A new simulator lists Safari under Settings > Apps only after Safari has run once.
xcrun simctl launch "$id" com.apple.mobilesafari > /dev/null
sleep 5
xcrun simctl terminate "$id" com.apple.mobilesafari || true

say "Serve the test pages"
INK_SIM_DEVICE="$id" corepack pnpm exec tsx "$sim/serve.ts" "$port" > "$out/serve.log" 2>&1 &
server=$!
disown "$server"
for _ in $(seq 1 50); do
  curl -sf "http://127.0.0.1:$port/sim.html" > /dev/null && break
  sleep 0.2
done

phase() {
  local name="$1"
  say "Phase $name"
  TEST_RUNNER_INK_PORT="$port" TEST_RUNNER_INK_DIAG="${INK_SIM_DIAG:-0}" TEST_RUNNER_INK_CLOUD_IDS="$cloud_ids" TEST_RUNNER_INK_L_SITE="${INK_SIM_L_SITE:-}" TEST_RUNNER_INK_PDF_REAL="${INK_SIM_PDF_REAL:-0}" TEST_RUNNER_INK_N_DRAGS="${INK_SIM_N_DRAGS:-0}" xcodebuild -project "$proj" -derivedDataPath "$dd" -scheme SimTests \
    -destination "id=$id" "${sign[@]}" -only-testing:"SimTests/$name${2:+/$2}" -resultBundlePath "$out/$name.xcresult" \
    -collect-test-diagnostics never test-without-building > "$out/$name.log" 2>&1
}

# The resident memory of this simulator's own processes, each second while a phase runs: the
# most each process reached, in MB, largest first. Only the processes under this simulator's
# launchd_sim count, so another simulator on the Mac is left out.
mem_watch() {
  local file="$1" root
  root="$(pgrep -f "launchd_sim .*/Devices/$id/" | head -1)"
  [ -n "$root" ] || return 0
  while :; do
    ps -axo pid=,ppid=,rss=,comm= | awk -v root="$root" '{pid[NR]=$1; pp[NR]=$2; rss[NR]=$3; c=$4; for(i=5;i<=NF;i++)c=c" "$i; cm[NR]=c}
      END{keep[root]=1; ch=1; while(ch){ch=0; for(i=1;i<=NR;i++) if(keep[pp[i]] && !keep[pid[i]]){keep[pid[i]]=1; ch=1}}
      for(i=1;i<=NR;i++) if(keep[pid[i]]) {n=cm[i]; sub(/.*\//,"",n); print pid[i], rss[i], n}}' >> "$file.raw"
    sleep 1
  done
}
mem_sum() {
  [ -f "$1.raw" ] || return 0
  awk '{n=$3; for(i=4;i<=NF;i++)n=n" "$i; k=n" ("$1")"; if($2>m[k])m[k]=$2} END{for(k in m) printf "%.0f MB %s\n", m[k]/1024, k}' "$1.raw" | sort -rn | head -12 > "$1"
  rm -f "$1.raw"
}

# Whether this build carries cloud client ids: the Sync screen test expects "Not set up in
# this build." without them.
cloud_ids=0
if [ -f "$sim/../Shared/cloud-ids.local.json" ] && grep -Eq '"(google|microsoft)"[[:space:]]*:[[:space:]]*"[^"]' "$sim/../Shared/cloud-ids.local.json"; then
  cloud_ids=1
fi

status=0
only="${INK_SIM_ONLY:-}"
phase A_SetupTests || status=1
if [ "${INK_SIM_DIAG:-}" = 1 ] && [ "$only" = K ]; then
  # The real https://time.is with the diagnostics build, whose placing log the test sends here
  # (place-*.json), INK_SIM_K_RUNS times in a row.
  # INK_SIM_K_TEST names another test of phase K, such as test03_OwnerStrokes, and INK_SIM_K_PAGE
  # a page of this run's server for it (PORT stands for the port). INK_SIM_K_GAP waits that many
  # seconds between runs, so a real site is visited gently.
  for n in $(seq 1 "${INK_SIM_K_RUNS:-1}"); do
    [ "$n" -gt 1 ] && [ -n "${INK_SIM_K_GAP:-}" ] && sleep "$INK_SIM_K_GAP"
    say "Phase K with the diagnostics build, run $n"
    TEST_RUNNER_INK_PORT="$port" TEST_RUNNER_INK_DIAG=1 TEST_RUNNER_INK_CLOUD_IDS="$cloud_ids" \
      TEST_RUNNER_INK_K_ASKED=1 TEST_RUNNER_INK_K_PAGE="${INK_SIM_K_PAGE:-}" TEST_RUNNER_INK_K_TREE="${INK_SIM_K_TREE:-}" xcodebuild -project "$proj" \
      -derivedDataPath "$dd" -scheme SimTests -destination "id=$id" "${sign[@]}" \
      -only-testing:"SimTests/K_FrameInkTests/${INK_SIM_K_TEST:-test02_RealTimeIs}" -resultBundlePath "$out/K_run$n.xcresult" \
      -collect-test-diagnostics never test-without-building > "$out/K_run$n.log" 2>&1 || status=1
  done
elif [ "${INK_SIM_DIAG:-}" = 1 ] && [ "$only" = L ]; then
  # Phase L with the diagnostics build: its placing log, with how the bottom of the screen is built
  # (place-*.json), is kept in apple/build/sim. With INK_SIM_L_SITE it visits that real site.
  [ $status -eq 0 ] && { phase L_BarScrollTests || status=1; }
elif [ "${INK_SIM_DIAG:-}" = 1 ] && [ "$only" = N ]; then
  # Phase N with the diagnostics build: the app frame's placement passes (place-*.json) are kept
  # in apple/build/sim. INK_SIM_N_TEST runs one of its tests only, such as test08_RealShapeForcedPassAtTheBounce.
  [ $status -eq 0 ] && { phase N_AppFrameTests "${INK_SIM_N_TEST:-}" || status=1; }
elif [ "${INK_SIM_DIAG:-}" = 1 ]; then
  [ $status -eq 0 ] && { phase F_DiagnosticsTests || status=1; }
elif [ $status -eq 0 ]; then
  if [ -z "$only" ] || [ "$only" = B ]; then phase B_SafariTests || status=1; fi
  if [ -z "$only" ] || [ "$only" = G ]; then phase G_ConnectTests || status=1; fi
  if [ -z "$only" ] || [ "$only" = C ]; then
    say "Reboot the simulator"
    xcrun simctl shutdown "$id"
    xcrun simctl boot "$id"
    xcrun simctl bootstatus "$id" -b > /dev/null
    phase C_AfterRebootTests || status=1
  fi
  if [ -z "$only" ] || [ "$only" = H ]; then phase H_TimingTests || status=1; fi
  # Writing over ads, on a served page. The real https://time.is is visited only when asked for
  # (INK_SIM_DIAG=1 INK_SIM_ONLY=K). After the phases before
  # it, Safari in the simulator may not answer accessibility queries ("has not loaded
  # accessibility"): it starts afresh, and the phase launches it.
  if [ -z "$only" ] || [ "$only" = K ]; then
    xcrun simctl terminate "$id" com.apple.mobilesafari > /dev/null 2>&1 || true
    phase K_FrameInkTests || status=1
  fi
  # A PDF address in the extension's viewer, on a served PDF. The real arXiv PDF only when asked for.
  if [ -z "$only" ] || [ "$only" = M ]; then
    xcrun simctl terminate "$id" com.apple.mobilesafari > /dev/null 2>&1 || true
    mem_watch "$out/M-mem.txt" &
    watcher=$!
    phase M_PdfTests || status=1
    kill "$watcher" 2>/dev/null || true
    wait "$watcher" 2>/dev/null || true
    mem_sum "$out/M-mem.txt"
    [ -f "$out/M-mem.txt" ] && { echo "Most memory of the simulator's processes in phase M:"; cat "$out/M-mem.txt"; }
  fi
  # Apps in frames of another site, on a served page.
  if [ -z "$only" ] || [ "$only" = N ]; then
    xcrun simctl terminate "$id" com.apple.mobilesafari > /dev/null 2>&1 || true
    phase N_AppFrameTests "${INK_SIM_N_TEST:-}" || status=1
  fi
  # The options of a tool from the bar: a colour and a size, and the eraser that cuts.
  if [ -z "$only" ] || [ "$only" = O ]; then
    xcrun simctl terminate "$id" com.apple.mobilesafari > /dev/null 2>&1 || true
    phase O_ToolOptionsTests || status=1
  fi
  # These change a Safari setting and put it back, so they run after the others. Phase L writes on
  # bars that stay on the screen and measures, in shots taken while the page scrolls, how far each
  # note is from its bar.
  if [ -z "$only" ] || [ "$only" = L ]; then phase L_BarScrollTests || status=1; fi
  if [ -z "$only" ] || [ "$only" = I ]; then phase I_ToolbarTests || status=1; fi
  if [ -z "$only" ] || [ "$only" = E ]; then phase E_SiteAccessTests || status=1; fi
fi

node "$sim/summary.mjs" "$out" | tee "$out/summary.txt"
exit $status
