# TranscriptPro

**Turn YouTube Videos Into Text Instantly.**
Hindi · Urdu · English transcripts with timestamps, on-device AI summary,
translation, and TXT / PDF / DOCX / SRT / VTT downloads.

Live (after deploy): https://huain12.github.io/transcriptpro/

## What is inside

| Page | Purpose |
|---|---|
| `index.html` | Home + full tool |
| `generator.html` | Transcript generator |
| `summarizer.html` | AI summarizer, key points, keywords, chapters, FAQs, blog draft |
| `translation.html` | Hindi ⇄ Urdu ⇄ English translation |
| `dashboard.html` | Browser-local history + optional backend connection |
| `pricing.html` / `about.html` / `contact.html` | Company pages |
| `privacy.html` / `terms.html` | Legal |
| `backend/` | Optional FastAPI server (extraction + Whisper speech-to-text) |

## How extraction works (honest architecture)

The static site tries, in order:

1. **Your backend** (if connected in Dashboard) — most reliable.
2. **Invidious public instances** — captions API.
3. **YouTube timedtext via public CORS proxies.**

If every route fails (no captions, disabled captions, or public services
unreachable), the tool says so plainly and offers paste/upload import.
**It never fabricates a transcript.** Speech-to-text for caption-less
videos requires the backend with Whisper (`backend/README.md`).

AI features are extractive and run **on the user's device** from the real
transcript text — labelled "on-device" in the UI. Translation uses the
free MyMemory API (daily quota per network; the UI reports quota errors
honestly).

## Ads

Every page carries **10 centered banner placements** in normal page flow
(never sticky, never covering tool buttons; mobile gets 320×50 / 300×250
units) plus popunder and social bar, using the owner's existing Adsterra
units — see `assets/ads.js`. Note: ad *code* being present does not prove
a creative rendered; verify on a real phone after deploy.

## SEO

Per-page title/description/keywords/canonical/Open Graph/Twitter cards,
WebApplication + FAQPage schema, `sitemap.xml`, `robots.txt`, favicon +
theme-color (`#070b1e`) on every page, GA4 `G-EQZFM4MF0B`.

After deploying:

1. Google Search Console → add property `https://huain12.github.io/transcriptpro/`
   → HTML tag method → paste the code into the commented
   `google-site-verification` meta in each page `<head>` → Verify →
   submit `sitemap.xml`.
2. Bing Webmaster Tools → import from GSC (or paste `msvalidate.01`) →
   submit the same sitemap.
3. If the repo name is not `transcriptpro`, update the canonical/sitemap
   URLs (search-replace `huain12.github.io/transcriptpro`).

## Deploy to GitHub Pages

```bash
# create repo "transcriptpro" on GitHub, then:
git init && git add . && git commit -m "TranscriptPro launch"
git branch -M main
git remote add origin https://github.com/huain12/transcriptpro.git
git push -u origin main
# GitHub repo → Settings → Pages → Deploy from branch: main / (root)
```

Or upload `transcriptpro.zip` contents through the GitHub web UI
(Add file → Upload files), then enable Pages the same way.

## Verified during build (30 Dec 2026)

- Backend extraction live-tested: `jNQXAC9IVRw` → 6 English segments,
  first line "All right, so here we are, in front of the elephants".
- Title/thumbnail via noembed: verified ("Me at the zoo").
- All 11 pages: title/meta/canonical/theme-color/favicon/schema/GA4 and
  exactly 10 ad slots each; no broken internal links; served 200 locally.
- URL parsing (watch/youtu.be/Shorts), timestamp + SRT formatting, VTT
  parsing unit-tested in Node.
- MyMemory: reachable, but the build network's free daily quota was
  already exhausted — the UI now detects the quota warning and reports it
  instead of showing it as a translation. Fresh user networks get their
  own quota.
- Browser-direct caption routes (Invidious/proxies) could not be verified
  from the build network (instances returned 403/empty there); they are
  fallbacks — the backend route is the verified one.
