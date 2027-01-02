# BassMan

A bass practice game that scores real playing through the tablet's microphone. No account, no server, no analytics.

**v0.6.3: mic calibration (Phase 1a), a tuner and silent practice.** Calibration checks whether the tablet hears a bass well enough to score it fairly. Scoring and medals come after those results.

| File | What it is |
| --- | --- |
| `index.html` | The whole app on one page, so full screen survives moving around |
| `mic-test.js` | Mic calibration and the tuner (`mic-test.html` only redirects) |
| `app.js` | Practice pages, settings, full screen, history log and backups |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installing and offline use. Raise the version in `sw.js`, `mic-test.js` and `version.json` together |
| `coach.js` | The listening coach. The note detector started as a copy of the one in Ofirish/GigApp; changes are marked `BassMan:` |
| `tests/run.js` | Coach tests on a simulated bass: `node tests/run.js` |
| `claude.js` | Feedback to Claude: shared with the Claude app, or answered in BassMan with the player's own API key. The key is typed in the app and never belongs in this repo |
| `tests/overtone.js` | Mics that hear an overtone louder than the note (a low E read as B2) |
| `tests/rough.js` | The coach on a rougher simulated bass: hum, ringing strings, a quiet mic |
| `tests/browser.py` | The whole page in Chrome with a robot player (needs Playwright) |
| `fonts/` | Anton and Barlow, SIL Open Font License |

Never commit band songs, `songs.json` or paid exercise content: this repo is public.
