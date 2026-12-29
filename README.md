# Amiata events

Public, free, non-commercial calendar of events around Monte Amiata (Tuscany).
Events are collected automatically from organizers' pages, extracted by an LLM and published as a static site.

## Layout

- `data/sources.json` — registry of sources (Facebook pages/group, Instagram profiles, iCal, web).
- `data/events.json` — published events. Shape: `schema/event.schema.json`.
- `src/` — Astro static site: Italian at `/`, English at `/en/`, iCal feed at `/calendar.ics`.

- `data/places.json` — comune → frazioni table; the collector maps a hamlet to its comune with it.
- `collector/` — runs on the owner's Mac every morning (launchd): a logged-in Playwright browser takes screenshots of new posts and stories, `claude -p` (owner's subscription, no API key) reads each one and returns date, place, 1–3 types and a short summary, `merge.mjs` dedupes, `run.sh` commits `data/events.json` and pushes.
- `.github/workflows/deploy.yml` — on every push and once a day: build with Astro and publish to GitHub Pages. No secrets.
- `deploy/` — launchd job (macOS) and systemd timer (Linux).

## Set up the collector on a Mac (once)

```sh
brew install node git                    # or the official installers
npm install -g @anthropic-ai/claude-code # then run `claude` once and sign in with your subscription
git clone https://github.com/ilge-ustun/amiata-eventi ~/amiata-eventi && cd ~/amiata-eventi
npm install && npx playwright install chromium
npm run login                            # a browser opens: log in to Instagram and Facebook yourself, then close it
npm run cycle                            # first run by hand; check ~/.amiata/ and the site
mkdir -p ~/.amiata && sed "s#__HOME__#$HOME#g" deploy/com.amiata.collect.plist > ~/Library/LaunchAgents/com.amiata.collect.plist
launchctl load ~/Library/LaunchAgents/com.amiata.collect.plist
```

The Meta session stays in `~/.amiata/browser-profile` on that Mac and is never committed. If Meta asks to confirm the account, you get a macOS notification: run `npm run login` again.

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
