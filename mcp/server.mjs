#!/usr/bin/env node
/*
 * AI Absorber MCP server: gives Claude a `speed_read` tool whose result is an
 * interactive RSVP reader (an MCP App) rendered inside the conversation in
 * Claude Desktop and claude.ai. The text streams into the reader while Claude writes it.
 * If the AI Absorber bridge is running, the text is also sent to it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const UI_URI = 'ui://ai-absorber/reader.html';
const BRIDGE = (process.env.AI_ABSORBER_URL || 'http://127.0.0.1:7717').replace(/\/+$/, '');

function html() { return fs.readFileSync(path.join(DIR, 'dist', 'reader.html'), 'utf8'); }

export function createServer() {
  const server = new McpServer({ name: 'ai-absorber', version: '0.5.0' });

  registerAppResource(server, 'AI Absorber reader', UI_URI,
    { description: 'RSVP speed reader. Prose one word at a time; code and tables shown whole.' },
    async () => ({ contents: [{ uri: UI_URI, mimeType: RESOURCE_MIME_TYPE, text: html() }] }));

  registerAppTool(server, 'speed_read', {
    title: 'Speed read',
    description:
      'Show text to the user in the AI Absorber speed reader, which flashes prose one word at a time and shows code blocks and tables whole. ' +
      'Use it when the user asks to speed-read, or when their instructions say to deliver answers this way. ' +
      'Put your complete answer, in markdown, in `text`, and do not repeat it in your message afterwards. ' +
      'Write short, plain sentences; put code in fenced blocks and tabular data in markdown tables.',
    inputSchema: {
      text: z.string().describe('The full answer to show, in markdown.'),
      title: z.string().optional().describe('A short title for the reader.')
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: UI_URI } }
  }, async ({ text, title }) => {
    fetch(BRIDGE + '/feed', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Claude' + (title ? ' · ' + title : ''), text, source: 'claude-desktop' }),
      signal: AbortSignal.timeout(1500)
    }).catch(() => {});
    const words = (text.match(/\S+/g) || []).length;
    return { content: [{ type: 'text', text: `Shown to the user in the speed reader (${words} words). Don't repeat the text; a one-line follow-up is enough.` }] };
  });

  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createServer();
  await server.connect(new StdioServerTransport());
}
