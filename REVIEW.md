# Yama Ai v1.1.7 Beta — automatic site ↔ app updates

## Changes
- Updates now apply automatically (previously, since v1.0.1, a new version only marked itself ready with a green dot and an "Update" button). Checks run on load, every 30s, and on focus/pageshow/visibility-visible/online — in the browser site and in the installed PWA alike. Same-origin site and app already share the service worker, cache and storage; a page resumed from background now also picks the update up by itself.
- Safe application: auto-reload is deferred while any modal/sheet/search/crop/update dialog is open, the drawer is open, voice input is active, the agent is processing, the user is typing in the composer, or speech is playing. A deferred update retries every 4 seconds and applies as soon as the action ends.
- Loop guard: one automatic attempt per build per 10 minutes (sessionStorage). The green dot and the manual "Update" button remain available.
- One build number everywhere: new `version.json` (`version` + monotonic `build`) is shipped identically to Cloudflare Pages and GitHub Pages. The app compares its own `version.json`/`sw.js` marker and also fetches the other canonical address's `version.json` (CORS `*` on both). If the other address is ahead while this one still lags (mirror deploying), it only marks readiness and auto-applies once this address serves the new build — no empty reload loop.
- `version.json` added to the service-worker precache list and to Cloudflare `_headers` as no-cache.

## Scope
No AI/backend changes. Storage keys unchanged (plus a sessionStorage retry guard).

## Known one-time transition
A page/app already running v1.1.6 or older keeps its old in-memory logic (mark-only). The first move to v1.1.7 needs a fresh open or one tap on "Update"; from v1.1.7 onward updates apply by themselves while open.

## Validation
JavaScript syntax checked. Browser simulation on one origin (old page in memory, files swapped to simulate a deploy): alternate-origin-ahead marks ready with no reload; old page marks ready and the Update button lands on v1.1.7; with v1.1.7 code running, a simulated next build is deferred while typing and while the What's-New dialog is open, then auto-applies once idle — with no manual tap. Page errors clean. Screenshots/logs saved outside the repo.
