/* Source for ai/reader.js: the one call the app makes to an AI service, to read a photo of a handwritten sheet.
   It uses the official Anthropic SDK, bundled into a single file so the app still has no build step of its own.
   To rebuild after changing this file or the SDK version:
     npm install @anthropic-ai/sdk@1.25.0 esbuild
     npx esbuild ai/reader.src.js --bundle --minify --format=iife --target=es2020 --outfile=ai/reader.js
   The key is the person's own, typed into Settings and kept on their device. That suits a personal app; an app
   for other people should send the photo through its own server, which holds the key. */
import Anthropic from '@anthropic-ai/sdk';
import { betaJSONSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/json-schema';

const MODEL = 'claude-opus-5-6';

function fail(kind, message) {
  const e = new Error(message);
  e.kind = kind;
  return e;
}

function classify(e) {
  if (e instanceof Anthropic.APIUserAbortError) return fail('cancelled', 'Cancelled.');
  if (e instanceof Anthropic.AuthenticationError) return fail('key', 'The AI service did not accept the key.');
  if (e instanceof Anthropic.PermissionDeniedError) return fail('key', 'This key is not allowed to do this.');
  if (e instanceof Anthropic.RateLimitError) return fail('busy', 'The AI service is busy or this key has hit its limit. Try again in a minute.');
  if (e instanceof Anthropic.BadRequestError) return fail('request', 'The AI service turned the request down: ' + e.message);
  if (e instanceof Anthropic.APIConnectionTimeoutError) return fail('offline', 'The AI service took too long to answer. Try again.');
  if (e instanceof Anthropic.APIConnectionError) return fail('offline', 'Could not reach the AI service. Check the connection and try again.');
  if (e instanceof Anthropic.APIError) return fail('service', 'The AI service had a problem (' + (e.status || 'no status') + '). Try again.');
  if (e instanceof Anthropic.AnthropicError) return fail('output', 'The reading came back incomplete. Try again.');
  return fail('other', String((e && e.message) || e));
}

/* opts: { apiKey, image (base64), mediaType, system, text, schema, signal }
   Resolves to { output, model } where output matches opts.schema. Rejects with an Error carrying .kind. */
async function read(opts) {
  const client = new Anthropic({ apiKey: opts.apiKey, dangerouslyAllowBrowser: true, timeout: 3 * 60 * 1000 });
  const params = {
    model: MODEL,
    max_tokens: 16000,
    // If the model declines a photo for policy reasons, the service retries on its default fallback model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'high', format: betaJSONSchemaOutputFormat(opts.schema) },
    system: opts.system,
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: opts.mediaType, data: opts.image } },
        { type: 'text', text: opts.text },
      ],
    }],
  };
  // Output that never matched the schema is discarded; sending the same request again can succeed.
  for (let attempt = 0; attempt < 2; attempt++) {
    let message;
    try {
      message = await client.beta.messages.parse(params, { signal: opts.signal });
    } catch (e) {
      throw classify(e);
    }
    if (message.stop_reason === 'schema_enforcement_failed') continue;
    if (message.stop_reason === 'refusal') throw fail('declined', 'The AI service declined to read this photo.');
    if (message.stop_reason === 'max_tokens') throw fail('output', 'The sheet was too long to read in one go. Photograph fewer rows at a time.');
    if (message.stop_reason !== 'end_turn' || !message.parsed_output) throw fail('output', 'The reading came back incomplete. Try again.');
    return { output: message.parsed_output, model: message.model };
  }
  throw fail('output', 'The reading did not come back in a usable form. Try again.');
}

globalThis.MedsAI = { read };
