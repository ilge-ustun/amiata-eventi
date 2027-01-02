#!/usr/bin/env bash
# Full cycle, run by launchd (macOS) or a systemd timer (Linux): collect → extract → merge → push.
# The push triggers GitHub Actions, which builds and publishes the site.
set -uo pipefail
cd "$(dirname "$0")/.."
# launchd starts jobs with a bare PATH: add the usual places for node, git and claude.
export PATH="$HOME/.local/bin:$HOME/.claude/local:/opt/homebrew/bin:/usr/local/bin:$PATH"
notify() { if command -v osascript >/dev/null; then osascript -e "display notification \"$1\" with title \"Amiata eventi\""; elif command -v notify-send >/dev/null; then notify-send "Amiata eventi" "$1"; fi; [ -n "${AMIATA_TELEGRAM:-}" ] && curl -s "$AMIATA_TELEGRAM" --data-urlencode "text=Amiata eventi: $1" >/dev/null; echo "$1"; }

git pull --rebase --autostash --quiet || { notify "git pull failed"; exit 1; }
node collector/collect.mjs; rc=$?
[ $rc -eq 2 ] && notify "Meta asks to confirm the account: log in once with 'node collector/login.mjs'."
node collector/extract.mjs || { notify "extraction failed"; exit 1; }
node collector/merge.mjs || { notify "merge failed"; exit 1; }
last_run=$(ls -d "${AMIATA_HOME:-$HOME/.amiata}"/raw/*/ 2>/dev/null | tail -1)
[ -n "$last_run" ] && [ -s "$last_run/held-dates.json" ] && notify "Some events were held back for unsure dates: see held-dates.json"
node collector/review-submissions.mjs || notify "submission review failed"
[ -s "${AMIATA_HOME:-$HOME/.amiata}/review-unsure.txt" ] && notify "Organizer pages need your decision: see review-unsure.txt"
ls "${AMIATA_HOME:-$HOME/.amiata}"/submitted-held/*.json >/dev/null 2>&1 && notify "Events sent by organizers wait for your approval (submitted-held/)"
node collector/discover.mjs || notify "search for new pages failed"
[ -s "${AMIATA_HOME:-$HOME/.amiata}/discover-new.txt" ] && notify "New pages found, waiting for your decision: see discover-new.txt"
if ! git diff --quiet data/events.json data/sources.json; then
  git add data/events.json data/sources.json && git commit -qm "events: update $(date +%F)" && git push -q || notify "git push failed"
fi
