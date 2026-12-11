const test = require('node:test');
const assert = require('node:assert/strict');

const {
  OPENROUTER_CHAT_ENDPOINT,
  OPENROUTER_STT_ENDPOINT,
  OPENROUTER_KEY_ENDPOINT,
  DEFAULT_OPENROUTER_MODEL,
  DEFAULT_OPENROUTER_FALLBACKS,
  normalizeFallbackModels,
  parseOpenRouterSseBuffer,
  buildOpenRouterRequestBody,
  computeRetryDelayMs,
  streamOpenRouterResponse,
  transcribeOpenRouterAudio,
  fetchOpenRouterKeyInfo,
} = require('../src/main/openrouter');
const { normalizeSettings } = require('../src/main/settings');

test('normalizeSettings defaults to openrouter fallback list, auto field, and local STT', () => {
  const settings = normalizeSettings({ openrouterApiKey: '  sk-or-v1-test  ' });
  assert.equal(settings.openrouterApiKey, 'sk-or-v1-test');
  assert.equal(settings.openrouterModel, DEFAULT_OPENROUTER_MODEL);
  assert.equal(settings.field, 'auto');
  assert.equal(settings.sttEngine, 'local');
  assert.equal(settings.globalMicHotkey, 'Ctrl+Shift+M');
  assert.equal(settings.clickThroughHotkey, 'Ctrl+Shift+T');

  const upgraded = normalizeSettings({ openrouterModel: 'openrouter/free' });
  assert.equal(upgraded.openrouterModel, DEFAULT_OPENROUTER_MODEL);
});

test('normalizeFallbackModels deduplicates and caps fallback list to OpenRouter max 3', () => {
  const list = normalizeFallbackModels(
    'meta/muse-ember-1.1:free, nvidia/nemotron-3.5-lightning:free, google/gemma-4-31b-it:free, openrouter/free',
    'meta/muse-ember-1.1:free'
  );
  assert.deepEqual(list, [
    'meta/muse-ember-1.1:free',
    'nvidia/nemotron-3.5-lightning:free',
    'google/gemma-4-31b-it:free',
  ]);
});

test('parseOpenRouterSseBuffer handles deltas, model field, comments, and partial frames', () => {
  const chunk1 = [
    ': OPENROUTER PROCESSING',
    '',
    'data: {"model":"nvidia/nemotron-3.5-lightning:free","choices":[{"delta":{"content":"Great "}}]}',
    '',
    'data: {"choices":[{"delta":{"content":"idea!"}}]}',
    '',
    'data: {"choices":[{"delta":{"content":"par',
  ].join('\n');

  const first = parseOpenRouterSseBuffer(chunk1);
  assert.deepEqual(first.deltas, ['Great ', 'idea!']);
  assert.equal(first.model, 'nvidia/nemotron-3.5-lightning:free');
  assert.equal(first.rest, 'data: {"choices":[{"delta":{"content":"par');

  const second = parseOpenRouterSseBuffer(first.rest + 'tial"}}]}\n\ndata: [DONE]\n\n');
  assert.deepEqual(second.deltas, ['partial']);
  assert.equal(second.rest, '');
});

test('buildOpenRouterRequestBody includes models fallback array, field focus, disabled reasoning, and stream=true', () => {
  const body = buildOpenRouterRequestBody('Tell me a coffee fact', 'facts', {
    model: 'nvidia/nemotron-3.5-super-vl:free',
    fallbackModels: DEFAULT_OPENROUTER_FALLBACKS,
    field: 'Specialty Coffee',
    history: [
      { role: 'user', text: 'Hey' },
      { role: 'model', text: 'What topic?' },
    ],
  });

  assert.equal(body.model, 'nvidia/nemotron-3.5-super-vl:free');
  assert.deepEqual(body.models, [
    'nvidia/nemotron-3.5-super-vl:free',
    'nvidia/nemotron-3.5-lightning:free',
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  ]);
  assert.deepEqual(body.reasoning, { enabled: false });
  assert.equal(body.max_tokens, 220);
  assert.equal(body.stream, true);
  assert.equal(body.messages[0].role, 'system');
  assert.match(body.messages[0].content, /Specialty Coffee/);
  assert.equal(body.messages[2].role, 'assistant');
  assert.equal(body.messages[3].content, 'Tell me a coffee fact');
});

test('computeRetryDelayMs honors Retry-After and X-RateLimit-Reset capped at 900ms', () => {
  const r1 = new Response('', { status: 429, headers: { 'Retry-After': '0.5' } });
  assert.equal(computeRetryDelayMs(r1, 0), 500);

  const r2 = new Response('', { status: 429, headers: { 'X-RateLimit-Reset': String(10_000 + 700) } });
  assert.equal(computeRetryDelayMs(r2, 0, 10_000), 700);

  const r3 = new Response('', { status: 429, headers: { 'Retry-After': '60' } });
  assert.equal(computeRetryDelayMs(r3, 0), 900);
});

test('streamOpenRouterResponse retries 429 and returns used fallback model', async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode('data: {"model":"nvidia/nemotron-3.5-lightning:free","choices":[{"delta":{"content":"Fast "}}]}\n\n')
      );
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"reply."}}]}\n\n'));
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });

  let attempts = 0;
  let capturedUrl = '';
  let capturedHeaders = null;
  const mockFetch = async (url, init) => {
    attempts += 1;
    capturedUrl = url;
    capturedHeaders = init.headers;
    if (attempts === 1) {
      return new Response(JSON.stringify({ error: { message: 'Rate limited' } }), {
        status: 429,
        headers: { 'Retry-After': '0.01' },
      });
    }
    return new Response(stream, { status: 200 });
  };

  const chunks = [];
  const result = await streamOpenRouterResponse({
    apiKey: 'sk-or-v1-abc',
    prompt: 'Why is the sky blue?',
    onChunk: (c) => chunks.push(c),
    fetchImpl: mockFetch,
  });

  assert.equal(attempts, 2);
  assert.equal(capturedUrl, OPENROUTER_CHAT_ENDPOINT);
  assert.equal(capturedHeaders.Authorization, 'Bearer sk-or-v1-abc');
  assert.deepEqual(chunks, ['Fast ', 'reply.']);
  assert.equal(result.text, 'Fast reply.');
  assert.equal(result.model, 'nvidia/nemotron-3.5-lightning:free');
});

test('streamOpenRouterResponse retries 400 mandatory-reasoning with minimal effort', async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode('data: {"model":"meta/muse-ember-1.1:free","choices":[{"delta":{"content":"Works fast."}}]}\n\n')
      );
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });

  const bodies = [];
  const result = await streamOpenRouterResponse({
    apiKey: 'sk-or-v1-abc',
    model: 'meta/muse-ember-1.1:free',
    prompt: 'Quick tip',
    fetchImpl: async (_url, init) => {
      const parsed = JSON.parse(init.body);
      bodies.push(parsed);
      if (bodies.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: 'Reasoning is mandatory for this endpoint and cannot be disabled.' } }),
          { status: 400 }
        );
      }
      return new Response(stream, { status: 200 });
    },
  });

  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].reasoning, { enabled: false });
  assert.deepEqual(bodies[1].reasoning, { effort: 'minimal', exclude: true });
  assert.equal(result.text, 'Works fast.');
});

test('streamOpenRouterResponse does not retry 402 or 403 errors', async () => {
  let attempts = 0;
  await assert.rejects(
    () => streamOpenRouterResponse({
      apiKey: 'sk-or-v1-abc',
      prompt: 'hi',
      fetchImpl: async () => {
        attempts += 1;
        return new Response(JSON.stringify({ error: { message: 'Insufficient credits' } }), { status: 402 });
      },
    }),
    /402/
  );
  assert.equal(attempts, 1);
});

test('streamOpenRouterResponse rejects when API key is missing', async () => {
  await assert.rejects(
    () => streamOpenRouterResponse({ apiKey: '', prompt: 'hello' }),
    /Missing OpenRouter API key/
  );
});

test('transcribeOpenRouterAudio posts base64 wav to OpenRouter STT endpoint', async () => {
  let capturedUrl = '';
  let capturedBody = null;
  const text = await transcribeOpenRouterAudio({
    apiKey: 'sk-or-v1-abc',
    audioBase64: 'UklGRg==',
    format: 'wav',
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ text: 'How do stars form?' }), { status: 200 });
    },
  });

  assert.equal(capturedUrl, OPENROUTER_STT_ENDPOINT);
  assert.equal(capturedBody.input_audio.data, 'UklGRg==');
  assert.equal(capturedBody.input_audio.format, 'wav');
  assert.equal(text, 'How do stars form?');
});

test('fetchOpenRouterKeyInfo queries key endpoint with Bearer token', async () => {
  let capturedUrl = '';
  const data = await fetchOpenRouterKeyInfo({
    apiKey: 'sk-or-v1-abc',
    fetchImpl: async (url) => {
      capturedUrl = url;
      return new Response(JSON.stringify({ data: { is_free_tier: true, limit_remaining: 0 } }), {
        status: 200,
      });
    },
  });
  assert.equal(capturedUrl, OPENROUTER_KEY_ENDPOINT);
  assert.equal(data.is_free_tier, true);
});
