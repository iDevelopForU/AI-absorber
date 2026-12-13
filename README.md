# AI Absorber

An open-source speed reader for AI output, and for everything else you read on a screen.

**Try it now: https://idevelopforu.github.io/AI-absorber/**

Prose flashes one word at a time (RSVP), with the eye's focus letter fixed in place in green, so you read without moving your eyes. **Code blocks and tables are never split into words.** They appear whole, and the reader waits for you. Answers from Claude Code, Claude Desktop and OpenCode can be read *as they are written*.

![The reader: one word at a time on the left, the full text on the right](docs/screenshots/reader.png)

| Code and tables appear whole | Live feed from your coding agents |
|---|---|
| ![A table shown whole, waiting for Continue](docs/screenshots/table-block.png) | ![Messages from Claude Code and OpenCode arriving in the reader](docs/screenshots/live-feed.png) |

| Inside Claude Desktop (`speed_read`) | Float over your other windows | On a phone |
|---|---|---|
| ![The speed reader inside a Claude Desktop conversation](docs/screenshots/claude-desktop.png) | ![The small always-on-top reader window](docs/screenshots/float.png) | ![The reader on a phone](docs/screenshots/phone.png) |

## Stable, Beta and Beta 2

| | Address | For |
|---|---|---|
| **Stable** | https://idevelopforu.github.io/AI-absorber/ | everyday reading |
| **Beta** | https://idevelopforu.github.io/AI-absorber/beta/ | new ideas being tested |
| **Beta 2** | https://idevelopforu.github.io/AI-absorber/beta2/ | moving text: the page slides past a fixed focus point |

Beta has an orange **Beta** badge and Beta 2 a violet **Beta 2** badge. Each has its **own settings and Library**, so experiments never touch your real books and bookmarks.

**In Beta 2** (everything in Beta, plus): Settings → *Absorb faster* → *Moving text*. Your eyes stay on one focus point while the page sits around it as normal lines; the line you're reading slides left word by word, and when it ends the next line rises into its place.

**Read a web page** (Beta 2): Paste → paste a link → *Read page* (or paste the link in the text box, or open `…/beta2/?read=<link>`). You get just the article: title, headings, paragraphs, images, code and tables, without menus, ads, comments or footers. When the bridge is running it fetches the page and [Mozilla Readability](https://github.com/mozilla/readability) extracts the article in your browser; otherwise [Jina Reader](https://jina.ai/reader) (r.jina.ai) does it, which means Jina sees the link. Pages are saved in the Library by link, so pasting the same link again resumes where you stopped. Paywalled or login-only pages may not work; copy the text and paste it instead.

**In Beta now** (Settings → *Absorb faster*):

- **Short phrases**: up to 2 words at a time (about 13 characters), split at punctuation. Long or rare words always appear on their own. Small words like "the" or "в" go with the word they belong to, numbers like "40 000" stay whole, and the green focus letter always lands on a letter.
- **Pauses where meaning settles**: a short extra moment at the start of each sentence, a little more for a new paragraph, and a smaller one where a new clause starts ("…the report *that*…", "…*because*…"). Your average speed stays at the wpm you set.
- **Key terms in colour**: numbers, names and rare words appear in light blue, at most one per sentence and about one word in twelve.
- **Whole sentence when paused**: pause and the full sentence appears under the word so your eyes can go back over it; tap any word to jump to it.
- **Adaptive word timing**: common words go faster; rare words, names and numbers get more time. This is based on the top 30,000 English and Russian words from [wordfreq](https://github.com/rspeer/wordfreq) (CC BY-SA 4.0). Your average speed still matches the wpm you set.
- **Pacing by importance**: slower on key sentences (numbers, negations, decisions, the first sentence of a paragraph, headings), faster through filler ("for example", "в общем").
  - **Basic** works on the device.
  - **AI** asks your model (Settings → Model) to rate each sentence, a section at a time as you read, and can open with a 3-point summary of what's ahead. Switch between them from **Settings → Version**. With the bridge running, Beta is also at http://127.0.0.1:7717/beta/.

For developers, new features go into `beta/` first:

```bash
node scripts/beta.mjs fork      # start a round: copy Stable → beta/
node scripts/beta.mjs promote   # ship it: copy beta/ → Stable
```

## What it does

- **Claude Code, Claude Desktop and OpenCode**: read their output live, in a window that floats over your terminal or chat.
- **Paste** emails, Teams or Slack threads and web pages. Pasted tables stay as tables, and you can drop quoted replies and signatures.
- **Library and bookmarks**: open `.pdf` `.epub` `.docx` `.html` `.eml` `.txt` `.md` files (or drag them onto the page). Each one is kept in your Library with your place saved. Reopen the app and you're back at the sentence where you stopped, with the page and percentage shown. It recognises the same file even if you rename or move it.
- **Images included**: pictures and charts appear in place, shown whole like code and tables, in the reader and in the full text. This works for PDFs, EPUB, Word, emails (inline pictures), web pages, pasted content and AI answers.
- **Accurate PDFs, including Russian**: headers, footers and page numbers are removed; words hyphenated across lines are joined; paragraphs and headings follow the page layout. Scanned pages are read with built-in **OCR (Russian + English)**.
- **Ask AI**: stream answers from Claude or any OpenAI-compatible model (OpenAI, OpenRouter, Ollama, LM Studio).
- **Go back easily**: back a sentence (button, ← or swipe right), back a word (Shift + ←), drag the progress bar, or tap any word in the full text. When you resume after a pause, the reader starts again from the beginning of the sentence you were in.
- No account and no tracking. Everything runs in your browser or on your own machine.

## Install

There are three parts. Use whichever you need.

| Part | What it gives you | Mac | Windows | Linux |
|---|---|---|---|---|
| **Web app** | The reader, paste, files, Ask AI | ✓ | ✓ | ✓ |
| **Claude Desktop extension** | The reader inside Claude Desktop chats | ✓ | ✓ | No official Claude Desktop for Linux |
| **Bridge** | A live feed from Claude Code and OpenCode, plus the floating window | ✓ | ✓ | ✓ |

### 1. Web app (nothing to install)

Open **https://idevelopforu.github.io/AI-absorber/** in any browser. On a phone, use *Share → Add to Home Screen* so it opens like an app.

### 2. Claude Desktop extension

1. Download **[ai-absorber.mcpb](https://github.com/iDevelopForU/AI-absorber/raw/main/release/ai-absorber.mcpb)**. It's always the latest build, kept in the [release](release/) folder.
2. Install it in Claude Desktop:
   - **Mac:** double-click the file. Claude Desktop opens and shows an **Install** button.
   - **Windows:** open Claude's **Settings → Extensions** (in newer versions, **Settings → Desktop app → Manage** next to Extensions). Click **Advanced settings → Install Extension…** and pick the file. You can also drag the file into the Settings window. Double-clicking often doesn't work on Windows, because the Store version of Claude doesn't register itself for `.mcpb` files.
3. Make sure **AI Absorber speed reader** is switched on, then start a **new** chat.
4. Ask: *"Use speed_read to explain how HTTPS works."* Choose **Always allow** when asked.

To get every longer answer this way, add this to Claude's **Settings → Profile → personal preferences**: *"Deliver answers longer than a few sentences with the speed_read tool."*

It uses the Node.js built into Claude Desktop, so you don't need to install anything else.

### 3. Bridge (Claude Code and OpenCode)

You need **Node.js 18 or newer**:

| System | Install Node.js |
|---|---|
| Mac | `brew install node`, or the installer from [nodejs.org](https://nodejs.org) |
| Windows | `winget install OpenJS.NodeJS.LTS`, or the installer from [nodejs.org](https://nodejs.org) |
| Linux | your package manager (e.g. `sudo apt install nodejs npm`), or [nvm](https://github.com/nvm-sh/nvm) |

Then start the bridge in a terminal and leave it running:

```bash
npx -y github:iDevelopForU/AI-absorber
```

It opens the reader at **http://127.0.0.1:7717** with a green **Live** badge. Click **Float** (Chrome or Edge on a computer) to get a small window that stays on top of everything else.

- **Claude Code** needs no setup. The bridge reads Claude Code's session files and shows each reply as Claude writes it. It leaves out tool calls, thinking and old history. Optional extra: add the [Stop hook](integrations/claude-code/settings.json) to `~/.claude/settings.json` (Windows: `%USERPROFILE%\.claude\settings.json`) so each turn's final answer always arrives.
- **OpenCode**: copy [integrations/opencode/ai-absorber.js](integrations/opencode/ai-absorber.js) into `~/.config/opencode/plugins/` (Windows: `%USERPROFILE%\.config\opencode\plugins\`) to stream word by word. Or run `opencode serve --port 4096` and start the bridge with `--opencode http://127.0.0.1:4096`. The plugin uses OpenCode's v1 plugin format.
- **Anything else**: `echo "some text" | npx -y github:iDevelopForU/AI-absorber send`

**Updating the bridge.** npx caches the version it downloaded. To get a newer one, clear that cache and run the start command again:

| System | Clear the npx cache |
|---|---|
| Mac / Linux | `rm -rf ~/.npm/_npx` |
| Windows (PowerShell) | `Remove-Item -Recurse -Force "$env:LOCALAPPDATA\npm-cache\_npx"` |

If PowerShell says *running scripts is disabled*, type `npx.cmd` instead of `npx`.

## The speed-read skill (Claude Code, OpenCode, Claude Desktop and more)

The **speed-read** skill teaches your AI assistant to write answers that read well in AI Absorber and to send them to the reader:
- It writes short, plain sentences, with code, tables and images in blocks.
- It delivers through the `speed_read` tool in Claude Desktop, the bridge for Claude Code and OpenCode, or the web app.

Ask *"speed-read this"* or *"absorb this"*. The same skill file (`plugin/skills/speed-read/SKILL.md`) follows the open Agent Skills format, so one file serves every surface:

| Surface | Install |
|---|---|
| **Claude Code**, as a plugin | `/plugin install ai-absorber --marketplace iDevelopForU/AI-absorber` (Claude Code 2.1.275+). On older versions: `/plugin marketplace add iDevelopForU/AI-absorber`, then `/plugin install ai-absorber@ai-absorber`. The skill appears as `ai-absorber:speed-read`. |
| **Claude Code + OpenCode**, in one go | `npx -y github:iDevelopForU/AI-absorber install`. This copies the skill to `~/.claude/skills/speed-read` (OpenCode reads this folder too). If OpenCode is installed, it also adds the OpenCode plugin that streams replies to the reader. |
| **One project only** | Run `npx -y github:iDevelopForU/AI-absorber install --project` inside the project. It installs to `.claude/skills/` and `.opencode/plugins/`, which you can commit for your team. |
| **Other agents** (Agent Skills format) | Add `--agents` to also install to `~/.agents/skills/speed-read`. |
| **Claude Desktop plugin** (Cowork and Code tabs) | Upload under **Customize → Plugins → Upload plugin**. Pick one:<br>• **[ai-absorber-skill-only.plugin](https://github.com/iDevelopForU/AI-absorber/raw/main/release/ai-absorber-skill-only.plugin)** ([.zip](https://github.com/iDevelopForU/AI-absorber/raw/main/release/ai-absorber-skill-only.zip)): the skill only, nothing else to install. Add the [Claude Desktop extension](#2-claude-desktop-extension) for the reader tool. **Recommended.**<br>• **[ai-absorber.plugin](https://github.com/iDevelopForU/AI-absorber/raw/main/release/ai-absorber.plugin)** ([.zip](https://github.com/iDevelopForU/AI-absorber/raw/main/release/ai-absorber-plugin.zip)): skill + `speed_read` tool in one, but needs Node.js 18+ (`brew install node` on a Mac). If it says "connector failed", Node wasn't found: use the skill-only plugin instead.<br>On a Mac, if Safari unzips the download, don't re-compress the folder (that puts the files one level too deep); download the `.plugin` file instead. |
| **Claude Desktop / claude.ai chat** (skill only) | Download **[speed-read-skill.zip](https://github.com/iDevelopForU/AI-absorber/raw/main/release/speed-read-skill.zip)** and upload it in settings under **Skills**. This is a skill, not a plugin: upload it under **Skills**, not **Plugins** (as a plugin it fails with "must contain .claude-plugin/plugin.json"). Plugins aren't used in plain chat, so for the reader in chat install the [Claude Desktop extension](#2-claude-desktop-extension) too. |

To remove: `npx -y github:iDevelopForU/AI-absorber uninstall` (add `--agents` or `--project` if you used them). Use either the Claude Code plugin or the `install` command for Claude Code, not both, or the skill shows up twice.

## Reading speed

The default is **450 words per minute**. Studies found reading at up to about that speed in this style is understood about as well as normal reading. Change it any time:

| Where | Faster | Slower |
|---|---|---|
| Buttons | **+** | **−** |
| Keyboard | **↑** | **↓** |

Each step is 25 wpm, from 100 to 1000. Your speed is remembered: in the browser for the web app, and separately for the Claude Desktop reader.

The time per word isn't fixed. Full stops pause for about twice as long and commas a bit longer, and long words, numbers and the first word of a paragraph get extra time. So 450 wpm feels smoother than the number suggests. If you start missing words, take it down 50 and use ← freely.

## PDFs and the Library

Open **Library** to add a file or continue one you've started. Each entry shows its progress and when you last read it.

- **Bookmarks are automatic.** Your place is saved as you read, when you pause, and when you switch away. It's saved as the words you were on, not just a number, so it survives a re-read.
- **PDF text** (in the Library):
  - **Automatic** (default): uses the PDF's own text, and switches to OCR for pages that are scanned or whose text comes out garbled.
  - **Always use OCR**: for difficult PDFs where the text looks wrong.
  - **Never use OCR.**
- **Re-read with OCR** on any PDF in the Library processes it again and keeps your bookmark.
- OCR runs entirely in your browser ([Tesseract](https://tesseract-projectnaptha.github.io/), Russian + English). The first time downloads about 15 MB of language data, and it takes a few seconds per page.
- **Images**: in PDFs, each embedded picture is cropped from the page, so chart labels drawn over it are kept. Small icons, logos repeated on many pages and full-page scan backgrounds are skipped. Charts drawn as vector lines rather than embedded pictures aren't detected yet. Images from files are stored in the Library with the text. Images on the web (in pasted pages or AI answers) load from their address, and show a caption if they can't.
- The Library lives in this browser only. It isn't uploaded anywhere, so a different browser or device has its own.

## Keys

| Key | Action |
|---|---|
| Space | Play / pause |
| ← / → | Previous / next sentence |
| Shift + ← / → | One word back / forward |
| ↑ / ↓ | Faster / slower |
| Enter | Continue after a code block or table |
| Esc | Close panels |

On a phone, tap the reader to play or pause, and swipe right to go back a sentence.

## Ask AI: connect a model

Open **Settings** in the web app:

| Provider | Endpoint | Key |
|---|---|---|
| Anthropic (Claude) | `https://api.anthropic.com` | your Anthropic API key |
| OpenAI | `https://api.openai.com/v1` | your OpenAI key |
| OpenRouter | `https://openrouter.ai/api/v1` | your OpenRouter key |
| Ollama (local) | `http://localhost:11434/v1` | none |
| LM Studio (local) | `http://localhost:1234/v1` | none |

Your key stays in your browser and is sent only to the endpoint you set. It's saved only if you tick *Remember*. For Ollama, allow the page's origin, for example `OLLAMA_ORIGINS=* ollama serve`.

## For developers

```js
Absorber.app.read(text, title);             // load and play text
const s = Absorber.app.stream('My answer');  // live stream
s.push('chunk of text'); s.end();
window.postMessage({ type: 'absorber:read', text, title }, '*');
```

Bridge API: `POST /feed` with `{"title","text"}`, or stream with `{"id","delta"}` … `{"id","end":true}`. The browser reads it from `GET /events` (SSE).

```
index.html, css/, js/   the web app (no build step); js/pdf.js = PDF + OCR, js/library.js = Library
bridge/                 local bridge (Node, no dependencies)
integrations/           OpenCode plugin, Claude Code hook config
plugin/                 Claude Code plugin + the speed-read skill (Agent Skills format)
.claude-plugin/         plugin marketplace (marketplace.json)
mcp/                    Claude Desktop extension (npm run build, npm run pack)
docs/DESIGN.md          how it works and why
```

## Licence

MIT
