---
name: speed-read
description: This skill should be used when the user asks to "speed-read this", "absorb this", "send this to AI Absorber", "read this in the speed reader", or wants an answer delivered word by word. It writes RSVP-friendly text and delivers it through the speed_read tool, the AI Absorber bridge, or the web app.
metadata:
  version: "0.7.1"
---

# Speed-read answers with AI Absorber

AI Absorber (https://idevelopforu.github.io/AI-absorber/) shows prose one word or short phrase at a time (RSVP). Code blocks, tables and images are shown whole. Write so the answer reads well that way, then deliver it through the reader.

## 1. Write for the reader

- Lead with the answer or conclusion in the first sentence.
- Use short, plain sentences (aim for under 20 words) and short paragraphs. Use one idea per sentence.
- Avoid long parenthetical asides, nested lists and decorative formatting such as bold mid-sentence, emoji or ASCII art.
- Put code in fenced code blocks with a language tag. Put tabular data in a markdown table. Both are shown whole, so keep tables small: 6 columns or fewer.
- Use markdown images `![alt](https://...)` only with a meaningful alt text.
- Give each section a heading. Headings get a pause and help the reader keep their place.
- Keep numbers, names and negations ("not", "не") explicit. The reader gives them extra time, so don't bury them in long sentences.
- Write in the user's language, with the same rules and that language's normal quotes and punctuation.

## 2. Deliver it

Pick the first option that applies:

1. **The `speed_read` tool is available** (the AI Absorber extension in Claude Desktop or claude.ai). Put the complete answer, in markdown, in `text`, with a short `title`. Don't repeat the answer in the chat afterwards. A one-line follow-up is enough.
2. **Running in Claude Code, OpenCode or another agent with a shell.**
   - Claude Code replies reach the AI Absorber bridge automatically while it runs.
   - OpenCode replies reach it through the AI Absorber OpenCode plugin.
   - In both cases, just write the reply well.
   - To send something extra, such as a file or a long report, run `npx -y github:iDevelopForU/AI-absorber send --title "Title" < file.md`.
   - Or POST JSON `{"title": "...", "text": "..."}` to `http://127.0.0.1:7717/feed`.
   - If the bridge isn't running, say so in one line and give the start command: `npx -y github:iDevelopForU/AI-absorber`.
3. **Neither is available.** Answer normally, written as in step 1. Mention that the text can be pasted into https://idevelopforu.github.io/AI-absorber/ (Paste).

## 3. Don'ts

- Don't split one answer across several `speed_read` calls unless the user asks for parts.
- Don't send secrets or credentials to the bridge or the tool.
