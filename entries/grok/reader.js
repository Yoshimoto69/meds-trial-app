/* The one network call: a user-chosen photo, sent with the person's own key.
   The request body is the photo plus a generic transcription prompt. No log, no medicine list. */
(function (root) {
  'use strict';

  function fail(kind, message) {
    var e = new Error(message);
    e.kind = kind;
    return e;
  }

  function classify(status, body) {
    if (status === 401 || status === 403) return fail('key', 'The AI service did not accept the key.');
    if (status === 429) return fail('busy', 'The AI service is busy or this key has hit its limit. Try again in a minute.');
    if (status >= 500) return fail('service', 'The AI service had a problem. Try again.');
    return fail('request', 'The AI service turned the request down' + (body ? ': ' + body : '.'));
  }

  async function read(opts) {
    var prompt = opts.prompt;
    var body = {
      model: 'claude-opus-4-6',
      max_tokens: 8000,
      system: prompt.system,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: opts.mediaType || 'image/jpeg', data: opts.image } },
          { type: 'text', text: prompt.text }
        ]
      }]
    };
    var res;
    try {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': opts.apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify(body),
        signal: opts.signal
      });
    } catch (e) {
      if (e && e.name === 'AbortError') throw fail('cancelled', 'Cancelled.');
      throw fail('offline', 'Could not reach the AI service. Check the connection and try again.');
    }
    var text = await res.text();
    if (!res.ok) {
      var msg = '';
      try { msg = JSON.parse(text).error && JSON.parse(text).error.message; } catch (e) { msg = ''; }
      throw classify(res.status, msg);
    }
    var parsed;
    try { parsed = JSON.parse(text); } catch (e) { throw fail('output', 'The reading came back incomplete. Try again.'); }
    var out = (parsed.content || []).filter(function (c) { return c.type === 'text'; }).map(function (c) { return c.text; }).join('\n');
    if (!out) throw fail('output', 'The reading came back incomplete. Try again.');
    return { outputText: out, model: parsed.model };
  }

  root.GrokMedsAI = { read: read };
})(typeof self !== 'undefined' ? self : this);
