/* AI Absorber — streaming from an LLM, straight from the browser.
 * Two wire formats cover most models:
 *   anthropic — Anthropic Messages API (Claude)
 *   openai    — any OpenAI-compatible /chat/completions endpoint
 *               (OpenAI, OpenRouter, Groq, Ollama, LM Studio, vLLM …)
 * Your key stays in your browser and goes only to the endpoint you set. */
(function (A) {
  'use strict';

  A.SHAPE_PROMPT = 'Your answer will be read in an RSVP speed reader that shows prose one word at a time. ' +
    'Write short, plain sentences in short paragraphs. Avoid nested lists and decorative formatting. ' +
    'Put any code in fenced code blocks and any tabular data in markdown tables; those are shown whole.';

  function sse(res, onData) {
    var rd = res.body.getReader(), dec = new TextDecoder(), buf = '';
    function pump() {
      return rd.read().then(function (r) {
        if (r.done) return;
        buf += dec.decode(r.value, { stream: true });
        var lines = buf.split('\n');
        buf = lines.pop();
        lines.forEach(function (l) {
          l = l.trim();
          if (l.indexOf('data:') !== 0) return;
          var d = l.slice(5).trim();
          if (!d || d === '[DONE]') return;
          var j; try { j = JSON.parse(d); } catch (e) { return; }
          onData(j);
        });
        return pump();
      });
    }
    return pump();
  }

  A.streamChat = function (o) {
    var base = String(o.base || '').replace(/\/+$/, '');
    var req;
    if (o.provider === 'anthropic') {
      var body = { model: o.model, max_tokens: o.maxTokens || 4096, stream: true, messages: o.messages };
      if (o.system) body.system = o.system;
      req = fetch(base + '/v1/messages', {
        method: 'POST', signal: o.signal,
        headers: {
          'content-type': 'application/json',
          'x-api-key': o.key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify(body)
      });
    } else {
      var msgs = o.system ? [{ role: 'system', content: o.system }].concat(o.messages) : o.messages;
      var h = { 'content-type': 'application/json' };
      if (o.key) h.authorization = 'Bearer ' + o.key;
      req = fetch(base + '/chat/completions', {
        method: 'POST', signal: o.signal, headers: h,
        body: JSON.stringify({ model: o.model, stream: true, messages: msgs })
      });
    }
    return req.then(function (res) {
      if (!res.ok) return res.text().then(function (t) {
        var msg = t; try { var j = JSON.parse(t); msg = (j.error && (j.error.message || j.error)) || t; } catch (e) {}
        throw new Error(res.status + ': ' + String(msg).slice(0, 300));
      });
      return sse(res, function (j) {
        if (j.type === 'error') throw new Error(j.error && j.error.message || 'Stream error');
        if (j.type === 'content_block_delta' && j.delta && j.delta.text) o.onText(j.delta.text);
        else if (j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content) o.onText(j.choices[0].delta.content);
      });
    });
  };
})(window.Absorber = window.Absorber || {});
