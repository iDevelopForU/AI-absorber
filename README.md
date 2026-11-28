# AI Absorber

An open-source speed reader for AI answers and everything else you read on a screen.

**Try it: https://idevelopforu.github.io/AI-absorber/**

Prose is shown one word at a time (RSVP) with the eye's focus letter fixed in place, so you read without scanning. **Code blocks and tables are never split into words**. They appear whole, and the reader waits for you. Live answers from an LLM are read *while they stream*.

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
js/app.js         UI wiring
```

## Licence

MIT
