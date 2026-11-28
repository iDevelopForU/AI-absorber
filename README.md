# AI Absorber

An open-source speed reader for AI answers and everything else you read on a screen.

**Try it: https://idevelopforu.github.io/AI-absorber/**

Prose is shown one word at a time (RSVP) with the eye's focus letter fixed in place, so you read without scanning. **Code blocks and tables are never split into words**. They appear whole, and the reader waits for you. Live answers from an LLM are read *while they stream*.

- **Claude Code, Claude Desktop and OpenCode**: read their output live, in a window that floats over your terminal or chat. See [Use it with your AI tools](#use-it-with-your-ai-tools).
- **Ask AI**: stream answers from Claude or any OpenAI-compatible endpoint (OpenAI, OpenRouter, Groq, Ollama, LM Studio).
- **Paste**: emails, Teams or Slack threads, web pages. Rich paste keeps tables. You can choose to drop quoted replies and signatures.
- **Open files**: `.txt` `.md` `.html` `.eml` `.pdf` `.epub` `.docx`, or drag and drop.
- **Go back**: back a sentence (button, ← or swipe right), back a word (Shift + ←), drag the progress bar, or tap any word in the full-text pane. When you resume after a pause, the reader replays the sentence you were in.
- **Books**: your place in each opened file is remembered in your browser.
- No build step, no server, no account and no tracking. It is plain HTML, CSS and JavaScript.

## Run it

**Option 1: Use the hosted copy** at https://idevelopforu.github.io/AI-absorber/, or host your own: fork this repo, then go to Settings → Pages → Deploy from branch → `main` / root. Your copy goes live at `https://<you>.github.io/ai-absorber/`. On a phone, use your browser's "Add to Home Screen".

**Option 2: Locally.** Download the zip and open `index.html`, or serve the folder:

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

PDF, EPUB and Word support loads [pdf.js](https://mozilla.github.io/pdf.js/), [JSZip](https://stuk.github.io/jszip/) and [mammoth](https://github.com/mwilliamson/mammoth.js) from cdnjs the first time you open one of those files.

## Use it with your AI tools

| Tool | How | Live? |
|---|---|---|
| **Claude Code** (terminal, and the desktop app's Code tab) | Run the bridge. It reads session transcripts. No setup needed. | Each message as it is written |
| **OpenCode** | Run the bridge, plus the plugin (or attach to `opencode serve`) | Word by word, as it streams |
| **Claude Desktop / claude.ai chats** | MCP App: the reader appears *inside* the conversation | Word by word, as Claude writes |
| Anything else | `ai-absorber send`, or POST to the bridge | — |

### 1. Start the bridge

Needs Node 18 or newer. The bridge listens only on your machine (`127.0.0.1:7717`).

```bash
npx github:iDevelopForU/AI-absorber
```

This opens the reader at http://127.0.0.1:7717 with a **Live** badge. New output from your tools flows in and plays automatically. **Latest** jumps to the newest message.

**Float it on top:** click **Float** (Chrome or Edge on a computer). The reader moves into a small always-on-top window you can park over your terminal, Claude Desktop or your editor. Close that window to dock it back.

You can also use the hosted page with your bridge: in Settings, under *Live feed*, click **Connect**.

### 2. Claude Code

Nothing to install. The bridge watches `~/.claude/projects/` (or `CLAUDE_CONFIG_DIR`) and shows Claude's text replies. It leaves out tool calls, thinking and old history. It doesn't show subagent output unless you start it with `--subagents`. Sessions started in the desktop app's Code tab use the same files.

Optional: add a `Stop` hook so the final answer of each turn is always delivered, even with the watcher off. Merge [integrations/claude-code/settings.json](integrations/claude-code/settings.json) into `~/.claude/settings.json`, or print it with `npx github:iDevelopForU/AI-absorber hook-config`. Duplicate messages are filtered out.

### 3. OpenCode

**Plugin (recommended):** copy [integrations/opencode/ai-absorber.js](integrations/opencode/ai-absorber.js) to `~/.config/opencode/plugins/` (all projects) or `.opencode/plugins/` (one project). OpenCode's text then streams into the reader word by word. If the bridge isn't running, the plugin does nothing.

**Or attach** to a running OpenCode server instead:

```bash
opencode serve --port 4096
npx github:iDevelopForU/AI-absorber --opencode http://127.0.0.1:4096
```

The plugin uses OpenCode's v1 plugin format (`event` hook). OpenCode v2 changed the plugin API, and v2 is untested.

### 4. Claude Desktop (and claude.ai)

The [MCP server](mcp/) gives Claude a `speed_read` tool. Its result is the reader itself, rendered inside the conversation, and the text streams in *while Claude writes it*. It has Float (picture-in-picture) and Full screen buttons where the app supports them.

```bash
git clone https://github.com/iDevelopForU/AI-absorber && cd AI-absorber/mcp && npm install
```

Add it to Claude Desktop's config (Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "ai-absorber": { "command": "node", "args": ["/full/path/to/AI-absorber/mcp/server.mjs"] }
  }
}
```

Restart Claude Desktop, then ask "speed-read this" or "answer with speed_read". To make it the default, add this to your personal preferences or a project's instructions: *"Deliver answers longer than a few sentences with the speed_read tool."* If the bridge is running, these answers also appear in the floating reader.

Claude Code doesn't render MCP Apps, which is why Claude Code uses the bridge.

### Send anything

```bash
pbpaste | npx github:iDevelopForU/AI-absorber send --title "Clipboard"
curl -X POST 127.0.0.1:7717/feed -H 'content-type: application/json' -d '{"title":"Build log","text":"..."}'
```

Streaming API: POST `{"id":"x","delta":"more text"}` to `/feed` repeatedly, then `{"id":"x","end":true}`.

## Connect a model

Open **Settings**:

| Provider | Endpoint | Key |
|---|---|---|
| Anthropic (Claude) | `https://api.anthropic.com` | your Anthropic API key |
| OpenAI | `https://api.openai.com/v1` | your OpenAI key |
| OpenRouter | `https://openrouter.ai/api/v1` | your OpenRouter key |
| Ollama (local) | `http://localhost:11434/v1` | none |
| LM Studio (local) | `http://localhost:1234/v1` | none |

Your key stays in your browser. It is sent only to the endpoint you set, and it is saved only if you tick "Remember". For Ollama, allow the page's origin, for example `OLLAMA_ORIGINS=* ollama serve`.

"Ask the model to write for speed reading" adds a short system prompt that asks for plain sentences, with code and tables in markdown blocks.

## Keys

| Key | Action |
|---|---|
| Space | Play / pause |
| ← / → | Previous / next sentence |
| Shift + ← / → | One word back / forward |
| ↑ / ↓ | Faster / slower (25 wpm steps) |
| Enter | Continue after a code block or table |
| Esc | Close panels |

## Feeding it from other tools

The page has a small API:

```js
Absorber.app.read(text, title);            // load and play text
const s = Absorber.app.stream('My answer'); // live stream
s.push('chunk of text'); s.end();
window.postMessage({ type: 'absorber:read', text, title }, '*');
```

See [docs/DESIGN.md](docs/DESIGN.md) for how it works and the roadmap.

## Project layout

```
index.html        UI shell
css/app.css       styles
js/parse.js       markdown → words + blocks (stream-safe)
js/reader.js      RSVP timing and navigation engine
js/import.js      files, email and rich paste → text
js/llm.js         streaming from Anthropic / OpenAI-compatible APIs
js/app.js         UI wiring, live feed, floating window
bridge/           local bridge (Node, no dependencies)
integrations/     OpenCode plugin, Claude Code hook config
mcp/              MCP App for Claude Desktop / claude.ai (npm run build → dist/reader.html)
```

## Licence

MIT
