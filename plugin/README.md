# AI Absorber plugin

Speed-read AI answers in the AI Absorber RSVP reader.

- **Skill `speed-read`** writes reader-friendly answers and delivers them.
- **MCP server `ai-absorber`** adds the `speed_read` tool, which opens the reader
  (prose word by word, code and tables whole). It is one bundled file in `server/`
  and needs only Node.js 18+ on the machine (`brew install node` on a Mac).

If the AI Absorber bridge is running (`npx github:iDevelopForU/AI-absorber`), the
tool also sends the text to it.

Web app: https://idevelopforu.github.io/AI-absorber/
