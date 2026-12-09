#!/usr/bin/env bash
#
# Build Hush for iOS via Tauri and install it on a connected device —
# skipping Tauri's exportArchive step.
#
# Installs with Apple's `xcrun devicectl` (Xcode 15+), which is what
# Tauri's own `ios dev` / `ios run` use; ios-deploy is only the fallback.
# ios-deploy predates CoreDevice (its README lists iOS 17+ devices as
# unsupported) and re-sends the whole bundle every run; through it, a
# deploy to an iPad over USB was taking minutes. Each stage is timed, so
# the slow one is named rather than guessed.
#
# Environment:
#   HUSH_IOS_DEVICE=<udid|name>   pick the device (default: the first
#                                 connected iOS device, wired preferred)
#   HUSH_IOS_INSTALLER=ios-deploy force the old installer
#   HUSH_IOS_RELEASE=1            optimized Rust build (smaller binary,
#                                 faster app; slower to compile; no
#                                 Web Inspector)
#
# Why not just call xcodebuild ourselves: the project's "Build Rust Code"
# phase runs `tauri ios xcode-script`, which connects back to the
# orchestrating `tauri ios` process over a local socket to read its build
# options. Run under a bare `xcodebuild` there's nothing listening and it
# panics ("failed to read CLI options ... Connection refused"). So Tauri has
# to drive the build.
#
# What we skip is only the final `xcodebuild -exportArchive` step — the part
# that fails with "provisioning profile doesn't include the currently
# selected device". `tauri ios build` runs `archive` first, producing a
# development-signed Hush.app; ios-deploy installs that .app directly and
# never needs the exported .ipa. So we let the build run (its export step is
# expected to fail), then find the archived .app and install it.
#
# Requirements for the install to succeed: the iPhone must be connected,
# unlocked, trusted, and registered with your Apple Developer team (the
# embedded development profile has to list its UDID). Plug it in BEFORE
# running.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

INSTALLER="${HUSH_IOS_INSTALLER:-}"
if [[ -z "$INSTALLER" ]]; then
  if xcrun --find devicectl >/dev/null 2>&1; then INSTALLER=devicectl; else INSTALLER=ios-deploy; fi
fi
if [[ "$INSTALLER" == "ios-deploy" ]] && ! command -v ios-deploy >/dev/null 2>&1; then
  echo "✗ Neither devicectl (Xcode 15+) nor ios-deploy is available." >&2
  exit 1
fi

# Wall-clock per stage, so a slow deploy says which part was slow.
stage_start() { STAGE_T0=$SECONDS; }
stage_done() { echo "  ⏱ $1: $((SECONDS - STAGE_T0)) s"; }

# Reference timestamp so we only pick up an app built by THIS run.
STAMP="$(mktemp -t hush-ios-deploy)"
cleanup() { rm -f "$STAMP"; }
trap cleanup EXIT

echo "▸ Building + archiving with Tauri…"
echo "  (the exportArchive step at the very end is expected to fail — that's fine)"
BUILD_FLAGS=(--debug)
[[ "${HUSH_IOS_RELEASE:-}" == "1" ]] && BUILD_FLAGS=()
stage_start
set +e
npm run tauri -- ios build ${BUILD_FLAGS[@]+"${BUILD_FLAGS[@]}"}
TAURI_STATUS=$?
set -e
stage_done "build + archive"

# Tauri's archive produces the signed .app even though the later
# exportArchive fails. Grab the newest Hush.app this run created (inside the
# .xcarchive or the build products dir — either is a valid signed bundle).
echo "▸ Locating the freshly built Hush.app…"
APP="$(find src-tauri/gen/apple -type d -name 'Hush.app' -newer "$STAMP" 2>/dev/null \
        -exec stat -f '%m %N' {} \; | sort -rn | head -n1 | cut -d' ' -f2-)"

if [[ -z "${APP:-}" || ! -d "$APP" ]]; then
  echo "✗ No freshly built Hush.app found." >&2
  if [[ "$TAURI_STATUS" -ne 0 ]]; then
    echo "  Tauri likely failed BEFORE archiving (exit $TAURI_STATUS), so the error" >&2
    echo "  above is the real blocker — not the export step. Usual causes: the Rust" >&2
    echo "  build failed, or no signing team is set on the hush_iOS target." >&2
  fi
  exit 1
fi

# What is about to cross the cable. The executable is usually most of it:
# an unoptimized (debug) Rust build of typst + harper + the rest is several
# times the size of a release one.
EXE="$APP/$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$APP/Info.plist" 2>/dev/null || echo Hush)"
echo "▸ Bundle: $(du -sh "$APP" | cut -f1)   executable: $(du -sh "$EXE" 2>/dev/null | cut -f1)"
echo "  largest items:"
du -sk "$APP"/* "$APP"/Frameworks/* 2>/dev/null | sort -rn | head -n 5 \
  | awk '{ printf "    %6.1f MB  %s\n", $1/1024, $2 }'

echo "▸ Installing $APP (via $INSTALLER)"
if [[ "$INSTALLER" == "devicectl" ]]; then
  DEVICE="${HUSH_IOS_DEVICE:-}"
  if [[ -z "$DEVICE" ]]; then
    LIST_JSON="$(mktemp -t hush-devices)"
    xcrun devicectl list devices --json-output "$LIST_JSON" >/dev/null 2>&1 || true
    # First reachable iOS device; a cable beats the network.
    DEVICE="$(node -e '
      const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      const ds = (r.result?.devices ?? []).filter(d =>
        (d.hardwareProperties?.platform ?? "").includes("iOS") &&
        d.connectionProperties?.tunnelState !== "unavailable" &&
        d.connectionProperties?.pairingState === "paired");
      ds.sort((a, b) => (b.connectionProperties?.transportType === "wired") -
                        (a.connectionProperties?.transportType === "wired"));
      const d = ds[0];
      if (d) console.log(d.hardwareProperties.udid);' "$LIST_JSON" 2>/dev/null || true)"
    rm -f "$LIST_JSON"
  fi
  if [[ -z "$DEVICE" ]]; then
    echo "✗ No paired, connected iOS device found by devicectl." >&2
    echo "  Plug it in, unlock it, trust this Mac — or set HUSH_IOS_DEVICE." >&2
    exit 1
  fi
  BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$APP/Info.plist")"
  echo "  device: $DEVICE"
  stage_start
  xcrun devicectl device install app --device "$DEVICE" "$APP"
  stage_done "install"
  stage_start
  xcrun devicectl device process launch --device "$DEVICE" "$BUNDLE_ID" >/dev/null
  stage_done "launch"
else
  # --justlaunch installs, launches, and returns. Swap for --debug to attach
  # lldb / stream device logs instead.
  stage_start
  ios-deploy --bundle "$APP" --no-wifi --justlaunch
  stage_done "install + launch (ios-deploy)"
fi
echo "✓ Done."
