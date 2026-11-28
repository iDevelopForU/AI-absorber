/*
 * AI Absorber plugin for OpenCode.
 * Forwards assistant text, as it streams, to the local AI Absorber bridge
 * (npx github:iDevelopForU/AI-absorber), which shows it in the speed reader.
 *
 * Install: copy this file to ~/.config/opencode/plugins/ (all projects)
 *          or .opencode/plugins/ (one project).
 * Change the bridge address with AI_ABSORBER_URL (default http://127.0.0.1:7717).
 *
 * If the bridge isn't running, events are dropped quietly and OpenCode is unaffected.
 */
const BRIDGE = (process.env.AI_ABSORBER_URL || 'http://127.0.0.1:7717').replace(/\/+$/, '');
const KEEP = /^(message\.|session\.idle$|session\.status$)/;

let queue = [];
let sending = false;
let pausedUntil = 0;

async function flush() {
  sending = true;
  while (queue.length) {
    const batch = queue;
    queue = [];
    if (Date.now() < pausedUntil) continue;
    try {
      await fetch(BRIDGE + '/ingest/opencode', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(2000)
      });
    } catch {
      pausedUntil = Date.now() + 5000; // bridge not running: back off
    }
  }
  sending = false;
}

function forward(event, directory) {
  if (!event || typeof event.type !== 'string' || !KEEP.test(event.type)) return;
  queue.push({ event, directory });
  if (!sending) flush();
}

export const AiAbsorber = async ({ directory }) => ({
  event: async ({ event }) => forward(event, directory)
});
