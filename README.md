# Amiata events

Public, free, non-commercial calendar of events around Monte Amiata (Tuscany).
Events are collected automatically from organizers' pages, extracted by an LLM and published as a static site.

## Layout

- `data/sources.json` — registry of sources (Facebook pages/group, Instagram profiles, iCal, web).
- `data/events.json` — published events. Shape: `schema/event.schema.json`.
- `src/` — Astro static site: Italian at `/`, English at `/en/`, subscription feeds at `/calendar.ics` and `/en/calendar.ics`, one `.ics` file per event at `/ics/<it|en>/<id>.ics`.

- `data/places.json` — comune → frazioni table; the collector maps a hamlet to its comune with it.
- `collector/` — runs on the owner's Mac every morning (launchd): a logged-in Playwright browser takes screenshots of new posts and stories, each post with its own link, and saves every picture of a post in full size (if it begins with a video, the cover; on Facebook without the photos that show no text), `claude -p` (owner's subscription, no API key) reads each one and returns date, place, 1–3 types and a short summary (a post it could not read is opened again on the next runs, while it is among the last six of its page and until the third failure), `merge.mjs` dedupes, `run.sh` commits `data/events.json` and pushes.
- `.github/workflows/deploy.yml` — on every push and once a day: build with Astro and publish to GitHub Pages. No secrets.
- `deploy/` — launchd job (macOS) and systemd timer (Linux).

## Set up the collector on a Mac (once), isolated in Docker

The collector runs in a container: it sees only its own volumes (browser profile, Claude sign-in, a copy of this repo), never the Mac's files.

1. Install Docker Desktop and let it start at login.
2. Create a fine-grained GitHub token: repository access only `ilge-ustun/amiata-eventi`, permission Contents: read and write.
3. Then:

```sh
git clone https://github.com/ilge-ustun/amiata-eventi ~/amiata-eventi && cd ~/amiata-eventi/docker
cp .env.example .env                                     # paste the token into .env
docker compose build
docker compose run --rm -it collector claude-login       # sign in to Claude with your subscription
docker compose run --rm -p 127.0.0.1:6080:6080 collector login
#   open http://localhost:6080/vnc.html, log in to Instagram and Facebook yourself, close the window
docker compose run --rm collector                        # first cycle by hand
sed "s#__HOME__#$HOME#g" ../deploy/com.amiata.collect.plist > ~/Library/LaunchAgents/com.amiata.collect.plist
launchctl load ~/Library/LaunchAgents/com.amiata.collect.plist
```

The Meta session lives only in the `amiata-state` volume. If Meta asks to confirm the account, the run log (`~/Library/Logs/amiata.log`, or Telegram if `AMIATA_TELEGRAM` is set) says so: run the `login` step again.

Without Docker: `deploy/` also has a systemd timer, and `npm run login` / `npm run cycle` work directly on any machine with Node, Chromium and Claude Code.

## Run locally

```sh
npm install
npm run dev                         # http://localhost:4321
BUILD_DATE=2026-11-29 npm run build # build the site as of a given day
```

## Publishing rules

- Only event facts and our own short summary; flyers and photos are not republished.
- Every event links to its source and is marked as automatically collected.
- Events with LLM confidence below 0.7 are not shown (`PUBLISH_THRESHOLD`).
- Posts by private individuals are ignored; only organizers' announcements are used.
