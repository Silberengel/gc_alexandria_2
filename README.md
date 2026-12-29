# Alexandria

A Nostr-native digital library. Static Svelte 5 SPA (Vite). No app server and no server-side event database.

Acceptance tests in [`features/`](features/) are the product contract.

## Features

- **Catalog** — Shelves, nested bookshelves, subjects, labels, and search over Mercury, the Books API fallback, relays, and Brainstorm (NIP-50)
- **Reader** — Edition pages with a table of contents; AsciiDoc, Djot, and Markdown; highlights (kind 9802)
- **Export** — EPUB, PDF, and AsciiDoc
- **Wiki and specs** — Kind 30818 and 30817, versions, wikilinks, NIP-54 deference
- **Discussion** — Comments (kind 1111) and ratings
- **Identity** — Anonymous browse; NIP-07, Amber, bunker, or Pomegranate; profiles and mute lists (kind 10000)
- **Trust** — GrapeRank (NIP-85) filter in Settings, on by default for search and every feed
- **Relays** — Document, wiki, and social stacks in one pool; NIP-42 when signed in
- **Cache** — Events and covers in the browser HTTP cache and Cache Storage
- **Appearance** — Antique and Soft Gray, each with dark mode; fonts and text size in `localStorage`
- **PWA** — Installable shell; the service worker caches app assets

## Develop

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # dist/
npm test         # Vitest
```

TypeScript, Svelte 5, `nostr-tools` (no NDK).

## Deploy

Unpack `dist/` on any host. The site origin is not compiled in.

Relays, Blossom presets, the Pomegranate coordinator, and pubkeys default to the values in `src/lib/constants.ts`. Set the `VITE_` variable next to a value to replace it. Leave it unset to keep the default. Lists are comma-separated and replace the whole list.

### Sidecars

The SPA calls these HTTP services. Browser requests stay same-origin where noted; the host or Vite proxy forwards them.

| Sidecar | Browser path | Upstream | Env |
|---|---|---|---|
| Mercury catalog | `/mercury` in `npm run dev`; `https://mercury-relay.imwald.eu` in production | Mercury HTTP API | `VITE_MERCURY_HTTP` (dev proxy origin). Seed export uses `MERCURY_URL` (default `http://127.0.0.1:4000`) |
| Books API fallback | `https://decentnewsroom.com/books/api` | Publication filter and search when Mercury fails or returns nothing | `VITE_BOOKS_API_HTTP` |
| AsciiDoctor EPUB/PDF | `/api/asciidoctor` | `https://imwald.eu/api/asciidoctor` (`POST …/convert/{epub\|pdf}`) | `VITE_ASCIIDOCTOR_SERVER_URL` for a direct client URL. `npm run dev` proxy: `VITE_ASCIIDOCTOR_PROXY_TARGET` (default `https://imwald.eu`; local Wikistr `http://127.0.0.1:8091`) |
| Open Graph cards | `/api/og-preview` | `https://blog.imwald.eu/og-preview/` | `VITE_OG_PREVIEW_URL` for a direct client URL. Dev proxy: `VITE_OG_PREVIEW_PROXY_TARGET` |
| GIF search | `/api/gifs/` | `https://gifs.nostr.build/api/v1` | `VITE_GIFS_NOSTR_BUILD_API_BASE`. Proxy key: `GIFS_NOSTR_BUILD_API_KEY` (`gnb_…`, same as imwald-android `gifs.nostr.build.apiKey`) in `.env` and the prod compose env. The proxy adds `Authorization: Bearer` and strips Origin |
| LanguageTool | `https://imwald.eu/api/languagetool/v2/check` | same | none |
| LibreTranslate | `https://imwald.eu/api/translate` | same | none |
| Pomegranate login | `https://auth.njump.me` | same | `VITE_POMEGRANATE_COORDINATOR_URL` |

Blossom presets (`VITE_BLOSSOM_PRESET_SERVERS`): `https://0x0.oslim.dev`, `https://blossom.band`, `https://blossom.primal.net`, `https://nostr.media`, `https://blossom.nostr.build`.

### Seeds

Douay-Rheims, the King James Bible, and the two Douay reading plans load from `/seeds/` when that edition is opened.

`public/seeds/manifest.json` and `public/seeds/plans/*.jsonl` are in git. Verse shards `public/seeds/douay/shard-*.jsonl` and `public/seeds/kjv/shard-*.jsonl` (up to 2,000 events each) are gitignored. The committed manifest lists Douay `shard-000` through `shard-019` and KJV `shard-000` through `shard-016`.

Generate the shards where Mercury's HTTP API is reachable. `MERCURY_URL` is that API (default `http://127.0.0.1:4000`), not the public site. Each export rewrites that edition's shard list in `manifest.json`. Vite copies `public/seeds/` into `dist/seeds/`.

```bash
npm ci
MERCURY_URL=http://127.0.0.1:4000 npm run seeds:export-douay
MERCURY_URL=http://127.0.0.1:4000 npm run seeds:export-kjv
npm run build
tar -C dist -czf alexandria-dist.tgz .
```

Without the shard files, the manifest still names them, so the reader treats that bible as seeded and does not walk Mercury. If a shard cannot be read, Read fetches the index from relays.

### Web server

- Fall back to `index.html` for `/publication/`, `/wiki/`, `/spec/`, `/article/`, `/search`, `/p/`, `/booklists`, `/settings`, `/about`, `/contact`, `/start`, Douay paths such as `/luke/9`, and King James paths such as `/kjv/john/3`. The app rewrites them to `/#/…`.
- `/seeds/` and `/assets/` must 404 when missing. A shard that returns `index.html` is parsed as verse data.
- `Cache-Control: no-cache` on `index.html`, `sw.js`, and `/seeds/manifest.json`. Long cache on the shard files (`?v=` is already on those URLs).
- Proxy the sidecar paths in the table above: `/api/asciidoctor/`, `/api/og-preview`, and `/api/gifs/`.

## Related

- `gc-alexandria` — previous library client
- `gc_index_relay` — Mercury catalog HTTP API
- `imwald-android` — companion app
