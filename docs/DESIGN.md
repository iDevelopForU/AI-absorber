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
| Coming back | **Rewind on resume**: playing after a pause restarts the current sentence (or the last 4 words if the sentence is long). |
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

The default is 350 wpm, the upper end of where research shows no comprehension loss.

## 6. Hooking up to LLMs

| Stage | Approach | Status |
|---|---|---|
| 1 | **Direct API from the browser**: Anthropic Messages API (`anthropic-dangerous-direct-browser-access`) and any OpenAI-compatible `/chat/completions` endpoint, with SSE streaming. Conversation history is kept for follow-ups. An optional system prompt asks for plain, short sentences, with code and tables in markdown blocks. | Built |
| 2 | **Embedding API**: `Absorber.app.read()`, `Absorber.app.stream()`, and `postMessage({type:'absorber:read'})`, so other pages and tools can feed text in. | Built |
| 3 | **Browser extension** that watches the reply area on claude.ai / ChatGPT / Gemini (MutationObserver) and mirrors the streaming text into an Absorber side panel. This lets people keep using their usual chat app. | Next |
| 4 | **Local relay**: a small OpenAI-compatible proxy that tees responses into an open Absorber tab, so CLI tools and IDE agents work too. | Later |
| 5 | Outlook and Teams add-ins: "Speed-read this message". | Later |

Keys never leave the browser except to the chosen endpoint, and they are stored only if the user opts in.

## Known limits

- Scanned PDFs have no text layer and need OCR.
- PDF paragraph detection is heuristic (vertical gaps). Multi-column layouts may interleave.
- Pages viewed inside the Claude app's preview cannot call outside APIs. Use GitHub Pages or run locally for live models.
