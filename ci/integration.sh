#!/usr/bin/env bash
# Installs Calendar's real Module Package into a real Ekklesia and uses it there.
#
#   bash ci/package.sh
#   bash ci/fetch-platform.sh
#   bash ci/integration.sh          (needs Docker; takes about 15 minutes)
#
# The work is done by the pinned Ekklesia release's own deployment test, scripts/smoke-deploy.sh. It
# builds the platform image, which holds no module, and starts it with a disposable PostgreSQL and
# object store. It verifies and installs the package, applies Calendar's migrations, and opens its
# pages in a real browser. Then it restarts the server, recreates its containers, disables, enables,
# removes, and reinstalls Calendar. It removes everything it started.
#
# That test knows nothing of what a module keeps (ZayinSoftware/Ekklesia#373). So Calendar's own checks,
# ci/calendar-in-ekklesia.mjs, are added to the end of its browser script, in this fetched copy. The
# first run makes an event, and each later one must find it as it was. This script counts them, so a
# calendar that was emptied on the way can't pass by making a new one.
set -Eeuo pipefail

# One GET route of this module that answers 200 to the installation's owner while the module has no
# data yet, below /api/v1/modules/<id>/. Change it with the module's routes.
probe_route="church"
# After a restart, new containers, enabling it again, and a reinstallation.
expected_kept=4

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
platform="$root/build/platform"
release="${1:-$root/build/module-package}"
log="$root/build/integration.log"

fail() {
  echo "integration: $*" >&2
  exit 1
}

[[ -f "$platform/scripts/smoke-deploy.sh" ]] || fail "run bash ci/fetch-platform.sh first."
release="$(cd -- "$release" 2>/dev/null && pwd)" || fail "run bash ci/package.sh first."
module_id="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).id)' "$root/ekklesia.module.json")"

archive="$(bash "$root/ci/received-package.sh" "$release" "$module_id")" || exit 1

version="$(sed -n 's/^EKKLESIA_PLATFORM_TAG=v//p' "$root/ci/platform.env")"
echo "integration: installing $archive into Ekklesia $version"

# The script runs alone in a container, so the checks go into it whole. A second run replaces them.
browser_script="$platform/scripts/lib/deploy-smoke-browser.mjs"
[[ -f "$browser_script" ]] || fail "Ekklesia $version has no browser script to add Calendar's checks to."
marker="// Calendar's own checks (ci/integration.sh)."
sed -i "\\#^$marker#,\$d" "$browser_script"
printf '%s\nawait import("data:text/javascript;base64,%s");\n' \
  "$marker" "$(base64 -w0 "$root/ci/calendar-in-ekklesia.mjs")" >>"$browser_script"

cd "$platform"
EKKLESIA_SMOKE_PLATFORM_VERSION="$version" \
  EKKLESIA_SMOKE_TOPOLOGY=split \
  EKKLESIA_SMOKE_MODULE_RELEASE_DIR="$release" \
  EKKLESIA_SMOKE_MODULE_ID="$module_id" \
  EKKLESIA_SMOKE_MODULE_PROBE_PATH="/api/v1/modules/$module_id/$probe_route" \
  bash scripts/smoke-deploy.sh 2>&1 | tee "$log"

made="$(grep -c '^ok   calendar: MADE ' "$log")" || true
kept="$(grep -c '^ok   calendar: KEPT ' "$log")" || true
[[ "$made" == 1 && "$kept" == "$expected_kept" ]] ||
  fail "the event was made $made times and found again $kept times, not once and $expected_kept times."
echo "integration: $module_id installs, runs, and keeps its events in Ekklesia $version."
