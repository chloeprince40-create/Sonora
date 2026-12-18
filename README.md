# Sonora

Sonora turns your words into a song. Paste lyrics, describe the sound, and let AI sing it.
Free, with no account and no key. Songs are free for personal and commercial use.

Live app: https://sonora-fvbdom.freebuff.site

## Run locally

```
npm install
npm run dev
```

Open the printed URL. For a production build:

```
npm run build
```

## How it works

- `worker/index.mjs` is the Cloudflare Worker. It serves the built app and runs the free cloud song lane.
- `server/index.mjs` is a small local server used for development.
- `src/` is the React app. `public/` holds static assets.

Deploy: the Worker is deployed with the manifest in `deploy-manifest.json`
(entry point `worker/index.mjs`, assets from `dist/`).

## Free hosts used

Songs are made on free, no-login, no-key public studios:

- OpenSoundBox
- OpenSoundBox (RU)
- AI Search Music
- Kiku ACE-Step (Hugging Face)

Hosts that failed real generation are dropped from the list and shown as
"Dropped" in the app. The app retries across hosts automatically.

The app depends on these public endpoints staying open and unchanged. Some
of them (such as Boppy) only answer when the request looks like it comes
from their own web page, so the worker sends browser-like Origin, Referer
and User-Agent headers for those. If a host changes or shuts down, it is
dropped and the others are tried. There is no owned ACE-Step endpoint and
no API key or payment is used.

## Limits

- Maximum song length: 3:00 (180 seconds).
- Maximum lyrics: 3000 characters.
- Songs are longer than one minute.
- No login, no API key, no payment.