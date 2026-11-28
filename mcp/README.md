# AI Absorber MCP App

Gives Claude a `speed_read` tool whose result is the AI Absorber speed reader, rendered inside the conversation by hosts that support MCP Apps (Claude Desktop, claude.ai). The `text` argument streams into the reader while Claude is still writing it.

```bash
npm install          # dependencies (the built view is already in dist/)
npm run build        # only needed if you change ui/ or ../js/
```

Claude Desktop config:

```json
{ "mcpServers": { "ai-absorber": { "command": "node", "args": ["/full/path/to/AI-absorber/mcp/server.mjs"] } } }
```

Set `AI_ABSORBER_URL` to send each answer to a bridge at another address (default `http://127.0.0.1:7717`).
