#!/usr/bin/env bash
# Check the session-targeting property. One command, no install beyond java.
#
#   ./run.sh            check the property (exit 1 on violation)
#   ./run.sh --can-fail run the deliberate fallback bug and require it to FAIL
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
jar="$here/.cache/tla2tools.jar"
url="https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar"
sha="fdffef247f563ef6edbfd44958d2a82db79e7564e07cb673262d896353fa6713"

command -v java >/dev/null || { echo "java not found; TLC needs a JRE (17+)"; exit 2; }

if [ ! -f "$jar" ]; then
	mkdir -p "$here/.cache"
	echo "fetching tla2tools.jar v1.8.0"
	curl -fsSL "$url" -o "$jar.part"
	mv "$jar.part" "$jar"
fi
echo "$sha  $jar" | shasum -a 256 -c - >/dev/null || { echo "tla2tools.jar checksum mismatch; delete $jar"; exit 2; }

run() {
	# TLC writes trace artifacts next to the module, so run it from the ignored cache dir.
	(cd "$here/.cache" && java -jar "$jar" -config "$1" -workers auto "$here/SessionTarget.tla")
}

if [ "${1:-}" = "--can-fail" ]; then
	echo "--- expecting the fallback bug to violate NeverWrongSession ---"
	if run "$here/SessionTarget.broken.cfg" >/tmp/rex-session-target-broken.log 2>&1; then
		echo "FAIL: the invariant held with the fallback bug on, so it proves nothing"
		exit 1
	fi
	grep -A2 "Invariant NeverWrongSession is violated" /tmp/rex-session-target-broken.log | head -5
	echo "ok: the bug is caught (log: /tmp/rex-session-target-broken.log)"
	exit 0
fi

echo "--- expecting NeverWrongSession to hold ---"
run "$here/SessionTarget.cfg" | tail -4
