# AI Absorber: design notes

## The problem

LLMs write faster than people read, and much of what they write is prose. RSVP (Rapid Serial Visual Presentation) removes eye movement from reading prose. Studies find comprehension close to normal reading up to roughly 300–450 wpm, with a clear drop at 500+ wpm. Comfort, not speed, is RSVP's real weakness: people dislike losing control. So the design goals, in order, are **control**, then **structure**, then **speed**.

## 1. One text model for every source

Every input (LLM stream, paste, email, PDF, EPUB, Word) becomes markdown-ish text. `parse.js` then turns it into a flat list of items:

| Item | Fields | Shown as |
|---|---|---|
| word | `w`, paragraph `p`, sentence `s`, heading level `h` | RSVP, one word |
| code block | `lang`, `text` | whole, monospace, scrollable |
| table | `rows` | whole, as a table |

Importers only have to produce markdown. HTML sources (pasted Outlook or Teams content, web pages, EPUB chapters, Word files via mammoth, HTML email) go through one `htmlToMd` converter. It keeps `<pre>` as code fences and *data* tables as markdown tables. Layout tables (common in HTML email) are unwrapped. A data table is one with at least two rows and two columns, no nested tables, and an average cell under 80 characters.

## 2. Code and tables come out whole

Reading code or a table word by word is useless, so blocks are atomic items. On reaching one, the reader shows it whole and, by default, **waits** until you choose Continue or press Enter. The other setting moves on after a time based on the block's size. The block has Copy, and its own scroll.

## 3. Streaming without flicker

LLM output arrives in fragments that can split a word, a line, a code fence or a table. The rule (`safe()`):

- only **complete lines** are shown;
- nothing inside an **unclosed code fence** is shown. The block appears in one piece when the fence closes;
- **table rows** are held back until a non-table line arrives, so a table never appears half-built.

The parser is **prefix-stable**: parsing a longer text never changes earlier items. So the app re-parses the safe prefix on each chunk and the reader's position stays valid. This is tested by parsing every prefix of a sample and comparing it with the full parse. If the reader catches up with the model, it waits ("Waiting for the model…") and carries on when new words arrive.

## 4. Going back

Missing a word is the main fear with RSVP, so recovery is one action away everywhere:

| Need | How |
|---|---|
| "What was that?" | **Back a sentence**: ← key, back button, or swipe right. A second press within the first two words of a sentence goes one sentence further back. |
| Precise | Shift + ← / → moves one word. |
| Lost the thread | **Pause.** The full-text pane keeps the current word highlighted and centred. Tap any word to jump there. |
| Coming back | **Rewind on resume**: playing after a pause restarts from the beginning of the current sentence. |
| Far jump | Drag the progress bar. |

The full text is always visible next to the stage. RSVP is a lens on the text, not a replacement for it.

## 5. Timing

The base rate is 60000 / wpm ms per word, multiplied by:

| Condition | Factor |
|---|---|
| End of sentence (`. ! ? …`) | ×2.2 |
| Clause break (`, ; : —`) | ×1.6 |
| Longer than 8 characters | ×1.25 (×1.5 over 12) |
| 3 characters or fewer | ×0.9 |
| Contains a digit | ×1.3 |
| Heading word | ×1.6 |
| First word of a paragraph | ×1.5 |

The focus letter (ORP) sits about a third of the way into the word (index 0, 1, 2, 3 or 4 by length, ignoring leading punctuation). It is drawn in mint at a fixed screen position, with guide ticks.

**Focus point.** The focus letter sits about a third of the way into a word, so a typical word's middle lies to its right. Average running-text word length is about 4.7 letters in English and 5.28 in Russian. Modelling the word-length distribution against the focus-letter rule (including trailing punctuation) puts a word's middle on average 0.61 characters (English) and 0.77 characters (Russian) right of the focus letter. The fixed focus point is therefore placed that far left of centre (0.34 em for English, 0.45 em for Russian, from the document's dominant script), so an average word appears centred. The point stays fixed between words. On sample text this cut the Russian words' average distance from centre by 32% (40.5 → 27.4 px at 60 px type) and English slightly (18.8 → 18.1 px).

**Long words** are never clipped. If a word doesn't fit around the focus point, it shifts sideways into the free space, and the guide ticks follow the letter. Only a word wider than the whole area is shrunk, and only that word. It re-fits on every resize.

The default is 450 wpm, the top of the range where studies found no comprehension loss compared with normal reading. Readers can change it in 25 wpm steps (100–1000). The choice is remembered per browser, and separately inside Claude Desktop.

## 6. Hooking up to LLMs

| Stage | Approach | Status |
|---|---|---|
| 1 | **Direct API from the browser**: Anthropic Messages API (`anthropic-dangerous-direct-browser-access`) and any OpenAI-compatible `/chat/completions` endpoint, with SSE streaming. Conversation history is kept for follow-ups. An optional system prompt asks for plain, short sentences, with code and tables in markdown blocks. | Built |
| 2 | **Embedding API**: `Absorber.app.read()`, `Absorber.app.stream()`, and `postMessage({type:'absorber:read'})`, so other pages and tools can feed text in. | Built |
| 3 | **Local bridge + coding agents** (see section 7). | Built |
| 4 | **MCP App** for Claude Desktop / claude.ai (see section 7). | Built |
| 5 | **Browser extension** that watches the reply area on claude.ai / ChatGPT / Gemini and mirrors the streaming text into the reader, for people who won't add an MCP server. | Next |
| 6 | Outlook and Teams add-ins: "Speed-read this message". | Later |

## 7. Sitting over Claude Code, Claude Desktop and OpenCode

The tools expose output in different ways, so there are two delivery paths into one reader.

```
Claude Code ──transcripts (~/.claude/projects/*.jsonl)──┐
Claude Code ──Stop hook (HTTP, optional)────────────────┤
OpenCode ─────plugin event hook / `opencode serve` SSE──┼─► bridge (127.0.0.1:7717) ──SSE /events──► reader (tab or floating window)
Claude Desktop ─speed_read tool (copy of each answer)───┤
anything ─────POST /feed, `ai-absorber send`────────────┘

Claude Desktop / claude.ai ──speed_read tool──► MCP App view (reader inside the conversation, streams tool input)
```

**Bridge** (`bridge/absorber.mjs`, Node with no dependencies, `npx github:…`):

- **Claude Code transcripts.** It polls `~/.claude/projects/*/*.jsonl` and reads only bytes appended since it started, so history isn't replayed. It emits `assistant` text blocks and skips tool calls, thinking, API errors and (by default) subagent sidechains. This needs no setup and covers every session, including the desktop app's Code tab. The granularity is a message, not a token: Claude Code writes each block when it's complete.
- **Claude Code Stop hook** (`type: "http"`). It posts `last_assistant_message`. A SHA-1 of the normalised text de-duplicates it against the watcher.
- **OpenCode.** It normalises `message.updated` (to learn roles, so user prompts are dropped), `message.part.updated` (with `delta` or the full `text`, diffed per part) and `message.part.delta` (`field: "text"`) into per-message deltas. `session.idle` ends messages. The plugin batches events and posts them in order, so deltas never reorder. If the bridge is down, it backs off for 5 seconds and drops events.
- **Feed protocol** to the browser: SSE events `message` (whole), `start`/`delta`/`end` (streamed), `hello`. Late joiners can ask for `?backlog=N`. On reconnect, in-progress messages are resent in full, and the client skips what it already has.
- **Security.** It binds to 127.0.0.1. CORS is allowed only for its own origin, the GitHub Pages origin and `--allow-origin` (with the Private Network Access header), so other websites can't read your agent output. Static files are served only from the repo, and dotfiles and `node_modules` are refused.

**Reader in feed mode.** It is a single rolling document. Each message gets a heading (`## Claude Code · project · 16:40`) and is appended, and the prefix-stable parser keeps the reader's position valid. When the reader catches up it waits, then continues as new text arrives. **Latest** jumps to the newest message. A user pause is respected: new messages don't restart playback.

**Floating window.** The Document Picture-in-Picture API (Chrome and Edge desktop) moves the live reader DOM into an always-on-top window. Stylesheets are copied, and key handlers are attached there too. Elsewhere it falls back to a small popup.

**MCP App** (`mcp/`). It registers `speed_read(text, title?)` with `_meta.ui.resourceUri = ui://ai-absorber/reader.html` (MIME `text/html;profile=mcp-app`). The view is one self-contained HTML file: the shared `parse.js` + `reader.js`, plus the `App` class from `@modelcontextprotocol/ext-apps`, bundled with esbuild. `ontoolinputpartial` streams the healed partial `text` argument through the same safe-prefix rule, so the reader starts while Claude is still writing. It also offers `pip` / `fullscreen` display modes when the host lists them. The tool description tells Claude to put the whole answer in `text` and not repeat it, so nothing is written twice. Claude Code doesn't render MCP Apps, which is why Claude Code uses the bridge.

**Tested:** the MCP server with a real MCP client (tools, resource, call). The view with the SDK's `AppBridge` acting as host (streamed partial input, display modes). The bridge with synthetic transcripts, Stop-hook de-duplication and OpenCode event sequences. **Not yet tested against the real apps:** Claude Desktop's rendering, OpenCode v2's plugin API, and the desktop Code tab's transcript location.

Keys never leave the browser except to the chosen endpoint, and they are stored only if the user opts in.

## Known limits

- Scanned PDFs have no text layer and need OCR.
- PDF paragraph detection is heuristic (vertical gaps). Multi-column layouts may interleave.
- Pages viewed inside the Claude app's preview cannot call outside APIs. Use GitHub Pages or run locally for live models.

## 8. PDF accuracy and the Library

**PDF extraction** (`js/pdf.js`, version-stamped by `PDF_VERSION`, so stored copies are re-read when it improves):

1. PDF.js 3.11 is given its **character maps** (`cMapUrl`, packed) and **standard font data**. Without them, many Cyrillic and CJK PDFs decode wrongly.
2. Every string is normalised: ligatures to letters (NFKC on U+FB00–FB06 only), then **NFC**, so `и + ◌̆` becomes `й`. Zero-width characters are dropped, and no-break spaces become spaces.
3. **Lines** are rebuilt from glyph positions. A new line starts on a y-change of more than 0.45× the font height, or a jump back to the left. Word gaps are added when the horizontal gap is more than 0.12× the font height, instead of a fixed number of points.
4. **Paragraphs** come from layout: a vertical gap of more than 1.45× the page's median line spacing, a first-line indent after sentence-ending punctuation, a short last line, a dialogue dash (`— `) or a bullet. A paragraph continues across pages unless the next page clearly starts a new one.
5. **Headings**: lines at least 1.28× the body font size become `##`.
6. **De-hyphenation for any script**: `\p{L}-` (or a soft hyphen) at the end of a line, followed by a lowercase letter `\p{Ll}`, is joined. So it works for `про-должается` as well as `exam-ple`.
7. **Running headers, footers and page numbers** are removed. Lines in the top or bottom 8% of the page are compared, with digits normalised, and dropped if they repeat on 30% or more of pages. Bare page numbers (`5`, `— 5 —`, `стр. 5`, `5 / 120`) are dropped too.
8. **Quality check per page**: under 25 characters means *empty* (a scan). Private-use or replacement characters, too few letters, or Latin-1 accents with no Cyrillic (cp1251 mis-decoded, such as `Ð`, `Ñ`) mean *garbled*.
9. **OCR** for those pages, or for all pages when chosen: Tesseract.js 5 (`rus+eng`, LSTM, best_int models from jsdelivr). The page is rendered at about 2200 px on its long side. Tesseract's line and paragraph output goes through the same de-hyphenation. If the language files don't download within 2 minutes, it gives up and falls back to the PDF's own text.

The parser now records, for each word, `o` (the offset of its source line in the text) and `n` (its word number within that line).

**Library** (`js/library.js`, IndexedDB `absorber-library`):

- **Identity** is the SHA-256 of the file's bytes, so a renamed or moved file finds its record and bookmark.
- **Stored**: the extracted text, PDF page offsets, page count, OCR count, the extraction version, and the original PDF (up to 80 MB) for **Re-read with OCR**.
- **Position** is `{ i, o, n, snip, pct }`. To restore it, the app first finds the exact `(o, n)` and checks the first word of `snip`. Otherwise it searches for the 5-word snippet nearest the saved percentage, and as a last resort uses the percentage alone. It then goes back to the start of that sentence.
- It saves every 25 words, on pause, on Space, on hide or `pagehide`, before switching documents, and at the end.
- When the app reopens, it restores the last library document (`absorber.last`) and shows the page, percentage and a **Start over** action.
- Live AI output doesn't take over an open book. It's held, and a notice offers to switch to the live feed.

## 9. Images

Images are a third kind of block, alongside code and tables: `{ t:'b', kind:'image', src, alt }`. The parser makes one from any markdown image `![alt](src)`. Text around an inline image stays prose, and the image becomes its own block in place. The reader shows it whole and follows the code-and-table setting (wait for Continue, or about 3 s at 450 wpm). The full-text pane shows it in place, and tapping it jumps there.

**Sources.** Every importer emits `![alt](ref)`. `ref` is either a web URL or `img:N`, an index into the document's `ImageBag` (Blobs):

| Source | How images are found |
|---|---|
| PDF | The operator list is walked with a CTM stack (`save`/`restore`/`transform`, form XObject matrices). Each `paintImageXObject` / inline / mask / repeat call maps the unit square to a user-space box. Overlapping or sliced boxes are merged. Boxes are dropped if they are under 12% of page width, under 5% of height or under 1.5% of area (icons, rules), cover more than 85% of a page that has text or OCR (scans, backgrounds), have more than 8 text lines inside (decorative backgrounds), or repeat at the same position on 30% or more of pages (logos). Kept boxes are cropped from a page rendering (up to 2.5×, about 1800 px wide) to JPEG, and inserted before the first text line below the image's top edge. Text lines inside a kept figure are omitted, because they are part of the picture. |
| EPUB | `<img>` and SVG `<image>`, resolved relative to the chapter file inside the zip. |
| Word | mammoth's embedded `data:` images. |
| Email | `cid:` references matched to `Content-ID` parts. Tracking pixels (4 px or less) are ignored. |
| HTML and paste | `data:` images are stored; `http(s)` images are kept as URLs; relative paths are dropped. Pasted image files are also stored. |
| AI answers | Markdown image URLs. |

**Storage and display.** A Library record keeps `images: Blob[]` with the text, so pictures come back with the bookmark. `img:N` is shown through an object URL, which is revoked when the document changes. Only `http(s):`, `data:image/` and `img:` sources are ever rendered. A failed load shows the alt text and a short message. `PDF_VERSION` 3 makes stored PDFs re-read once, to pick up their images.

**Not yet:** vector-drawn charts in PDFs (paths, not images), and images in the Claude Desktop view beyond web URLs. The host's content policy may block those as well.

## 10. Stable and Beta channels

- **Stable** is the repo root, at `/AI-absorber/`. **Beta** is a full copy in `beta/`, at `/AI-absorber/beta/`. Both come from the same GitHub Pages deployment, so there is no separate infrastructure.
- Because both share an origin, storage is per channel. `window.ABSORBER_CHANNEL = 'beta'` (set only in `beta/index.html`) switches localStorage keys from `absorber.*` to `absorber-beta.*`, and the Library database from `absorber-library` to `absorber-library-beta`. Stable keeps the original names, so existing users are unaffected.
- `scripts/beta.mjs fork` copies Stable to `beta/` and applies the Beta title, badge and channel marker. `promote` copies `beta/` back and removes them. A fork followed by a promote leaves Stable byte-identical, which is tested.
- The bridge serves both (`/` and `/beta/`). The Claude Desktop extension stays on Stable until a Beta feature needs it there.

## 11. Beta: absorbing faster

The reader plays **units** built from the parsed words (`beta/js/absorb.js`). The full text, bookmarks and tap-to-jump still work on word indices: each unit records the word range `i0..i1`. A unit's time is `m × 60000/wpm`, with `m` the sum of its words' factors:

| Factor | What it does |
|---|---|
| Base | The existing punctuation, length, digit, heading and paragraph-start multipliers (`A.wordFactor`). |
| Frequency | The word's rank in the top 30,000 (wordfreq, en/ru): under 100 ×0.75, under 1k ×0.9, under 5k ×1, under 15k ×1.12, otherwise ×1.22. Words outside the list get ×1.3, or ×1.2 if capitalised mid-sentence (a likely name). Digits get ×1.15. This factor is normalised to a mean of 1 over the document, so the overall wpm is unchanged. |
| Importance | Score 1/2/3 → ×0.72 / 1 / 1.2, per sentence. **Basic** cues: digits, negations, key or conclusion words, first sentence of a paragraph, headings → 3; filler phrases → 1. **AI**: the model rates numbered sentences in windows of about 2,500 words (JSON scores), fetched as reading approaches the end of each window. The first window can include a summary of up to 3 bullets, shown on the stage before reading and as a card in the full text. Unscored sentences fall back to Basic. |

**Phrases.** Units are built greedily within one sentence, paragraph and heading level: up to 3 words, about 13 characters, and at most 2 content words. They break after punctuation.
- Long (10+ letters) and rare (rank 15,000+ or not in the list) words always stand alone.
- A lead-in word (an article or preposition: the, of, in, в, на, не…) may push a phrase to 15 characters.
- A phrase never ends on a lead-in word that could join the next phrase ("office | in the city"), unless the next word is a long one that stands alone ("of the | organisation").
- Space-grouped numbers always join ("40 000").

**Focus letter in phrases** sits about 40% into the phrase and always snaps to the nearest letter or digit, never a space or punctuation.

**Word lists** load at start-up. If they arrive after a document is open, units are rebuilt and the reader re-finds the same word, so the position never jumps. While streaming, a phrase that could still grow is held until the next word arrives, or until the message ends. Earlier units never change, so the reader's position stays valid.

**Tested (synthetic text):** phrase grouping in English and Russian; total time preserved within 2% with adaptive timing, and about 5% saved by Basic importance on a filler-heavy sample; AI scores and summary through a mock endpoint; bookmarks with phrases; live-feed message ends; no clipped phrases at 360/390 px.

## 12. The speed-read skill on every surface

There is one skill file, `plugin/skills/speed-read/SKILL.md`, in the open Agent Skills format (`name` and `description` frontmatter, a kebab-case name matching its folder). It covers writing for RSVP, then delivery through `speed_read` (MCP App), the bridge (`/feed`, `ai-absorber send`), or the web app.

| Surface | How it's distributed |
|---|---|
| Claude Code | Plugin `plugin/` (`.claude-plugin/plugin.json`, icon, default `skills/` scan), listed by the repo-root marketplace `.claude-plugin/marketplace.json` (`source: ./plugin`). `claude plugin validate` passes for both. |
| OpenCode | Discovers `~/.claude/skills/*/SKILL.md`, `~/.agents/skills/*/SKILL.md` and its own `.opencode/skills/` and `~/.config/opencode/skills/`. `ai-absorber install` copies the skill to `~/.claude/skills/speed-read` (read by Claude Code and OpenCode alike). With `--agents` it also copies to `~/.agents/skills`, and with `--project` it uses the current project instead of the home folder. It also installs the OpenCode event plugin when OpenCode is present. `uninstall` removes exactly those paths. |
| Claude Desktop / claude.ai | `release/speed-read-skill.zip` (folder `speed-read/` containing `SKILL.md`), uploaded in Settings. |

**Not tested against the real apps:** OpenCode's discovery of the installed skill, and the zip upload in Claude's settings. The paths and formats follow the published docs, and install and uninstall were tested on disk.
