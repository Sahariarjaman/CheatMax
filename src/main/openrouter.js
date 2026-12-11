const { getSystemInstruction } = require('./prompts');

const OPENROUTER_CHAT_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_STT_ENDPOINT = 'https://openrouter.ai/api/v1/audio/transcriptions';
const OPENROUTER_KEY_ENDPOINT = 'https://openrouter.ai/api/v1/key';
const DEFAULT_OPENROUTER_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
const DEFAULT_OPENROUTER_FALLBACKS = Object.freeze([
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
]);
const DEFAULT_OPENROUTER_STT_MODEL = 'openai/whisper-large-v3';
const REQUEST_HEADER_TIMEOUT_MS = 4500;
const MAX_RETRY_DELAY_MS = 900;

/**
 * Normalize a comma/newline-separated fallback list into a unique array.
 * @param {string | string[] | undefined} rawFallbacks
 * @param {string} primaryModel
 * @returns {string[]}
 */
function normalizeFallbackModels(rawFallbacks, primaryModel) {
  const items = Array.isArray(rawFallbacks)
    ? rawFallbacks
    : typeof rawFallbacks === 'string'
      ? rawFallbacks.split(/[\n,]+/)
      : [...DEFAULT_OPENROUTER_FALLBACKS];

  const unique = [];
  const seen = new Set();
  for (const raw of [primaryModel, ...items]) {
    const cleaned = typeof raw === 'string' ? raw.trim() : '';
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      unique.push(cleaned);
    }
  }
  return unique.slice(0, 3);
}

/**
 * Parse buffered OpenAI-compatible SSE chunks from OpenRouter.
 * @param {string} buffer
 * @returns {{ deltas: string[], model: string | null, rest: string }}
 */
function parseOpenRouterSseBuffer(buffer) {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const events = normalized.split('\n\n');
  const rest = events.pop() ?? '';
  const deltas = [];
  let model = null;

  for (const eventBlock of events) {
    const dataLines = eventBlock
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line && line !== '[DONE]');

    if (dataLines.length === 0) {
      continue;
    }

    for (const line of dataLines) {
      try {
        const parsed = JSON.parse(line);
        if (typeof parsed?.model === 'string' && parsed.model.trim()) {
          model = parsed.model.trim();
        }
        const deltaText = parsed?.choices?.[0]?.delta?.content;
        if (typeof deltaText === 'string' && deltaText.length > 0) {
          deltas.push(deltaText);
          continue;
        }
        const messageText = parsed?.choices?.[0]?.message?.content;
        if (typeof messageText === 'string' && messageText.length > 0) {
          deltas.push(messageText);
        }
      } catch {
        // Ignore SSE comments (e.g., ": OPENROUTER PROCESSING") or partial JSON
      }
    }
  }

  return { deltas, model, rest };
}

/**
 * Build OpenRouter chat completions request payload with explicit fallback models.
 * @param {string} prompt
 * @param {string} vibe
 * @param {object} [options]
 */
function buildOpenRouterRequestBody(prompt, vibe, options = {}) {
  const {
    model = DEFAULT_OPENROUTER_MODEL,
    fallbackModels = DEFAULT_OPENROUTER_FALLBACKS,
    field = 'auto',
    history = [],
  } = options;

  const primary = (model || DEFAULT_OPENROUTER_MODEL).trim();
  const modelsChain = normalizeFallbackModels(fallbackModels, primary);

  const messages = [
    { role: 'system', content: getSystemInstruction(vibe, field) },
  ];

  for (const turn of (Array.isArray(history) ? history : []).slice(-4)) {
    if (turn && typeof turn.text === 'string' && turn.text.trim()) {
      messages.push({
        role: turn.role === 'model' ? 'assistant' : 'user',
        content: turn.text.trim(),
      });
    }
  }

  messages.push({ role: 'user', content: prompt.trim() });

  const body = {
    model: primary,
    messages,
    stream: true,
    temperature: vibe === 'witty' ? 0.85 : 0.65,
    max_tokens: 220,
    reasoning: { enabled: false },
  };

  if (modelsChain.length > 1) {
    body.models = modelsChain;
  }

  return body;
}

function buildOpenRouterHeaders(apiKey) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey.trim()}`,
    'HTTP-Referer': 'https://cheatmax.local',
    'X-Title': 'CheatMax',
  };
}

async function parseErrorResponse(response, fallbackPrefix) {
  let errorMessage = `${fallbackPrefix} (${response.status})`;
  try {
    const errorJson = await response.json();
    const providerMsg = errorJson?.error?.metadata?.raw || errorJson?.error?.message;
    if (typeof providerMsg === 'string' && providerMsg.trim()) {
      errorMessage = providerMsg.trim();
    } else if (typeof errorJson?.message === 'string' && errorJson.message.trim()) {
      errorMessage = errorJson.message.trim();
    }
  } catch {
    // Keep status error message
  }
  return errorMessage;
}

/**
 * Compute retry delay in ms for transient 429 / 5xx responses.
 * Caps wait time to keep the interactive HUD responsive.
 * @param {Response} response
 * @param {number} attempt
 * @param {number} [nowMs]
 */
function computeRetryDelayMs(response, attempt, nowMs = Date.now()) {
  const retryAfter = response?.headers?.get?.('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(MAX_RETRY_DELAY_MS, Math.round(seconds * 1000));
    }
  }

  const resetHeader = response?.headers?.get?.('x-ratelimit-reset');
  if (resetHeader) {
    const resetMs = Number(resetHeader);
    if (Number.isFinite(resetMs) && resetMs > nowMs) {
      return Math.min(MAX_RETRY_DELAY_MS, Math.max(150, resetMs - nowMs));
    }
  }

  const base = 250 * Math.pow(2, attempt);
  const jitter = Math.round(base * (0.75 + Math.random() * 0.5));
  return Math.min(MAX_RETRY_DELAY_MS, jitter);
}

function sleepWithAbort(ms, signal) {
  if (signal?.aborted) {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

function isRetryableStatus(status) {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function createAttemptSignal(callerSignal, timeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) {
    return { signal: callerSignal, cleanup: () => {}, isTimeout: () => false };
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('Request timed out'));
  }, timeoutMs);
  const onCallerAbort = () => controller.abort(callerSignal.reason);
  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    isTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener?.('abort', onCallerAbort);
    },
  };
}

/**
 * Stream a chat completion response from OpenRouter with 429/5xx retry + fallback models.
 * @param {object} options
 */
async function streamOpenRouterResponse({
  apiKey,
  model = DEFAULT_OPENROUTER_MODEL,
  fallbackModels = DEFAULT_OPENROUTER_FALLBACKS,
  prompt,
  vibe = 'natural',
  field = 'auto',
  history = [],
  maxRetries = 2,
  requestTimeoutMs = REQUEST_HEADER_TIMEOUT_MS,
  signal,
  onChunk,
  fetchImpl = globalThis.fetch,
}) {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error('Missing OpenRouter API key. Open Settings (gear icon) to add your key.');
  }
  if (!prompt || !prompt.trim()) {
    throw new Error('Enter a topic or question first.');
  }

  let requestBody = buildOpenRouterRequestBody(prompt, vibe, {
    model,
    fallbackModels,
    field,
    history,
  });

  let response = null;
  let switchedToMinimalReasoning = false;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const attemptCtl = createAttemptSignal(signal, requestTimeoutMs);
    try {
      response = await fetchImpl(OPENROUTER_CHAT_ENDPOINT, {
        method: 'POST',
        headers: buildOpenRouterHeaders(trimmedKey),
        body: JSON.stringify(requestBody),
        signal: attemptCtl.signal,
      });
    } catch (err) {
      attemptCtl.cleanup();
      if (attemptCtl.isTimeout() && !signal?.aborted && attempt < maxRetries) {
        continue;
      }
      throw err;
    }
    attemptCtl.cleanup();

    if (response.ok) {
      break;
    }

    const detail = await parseErrorResponse(response, 'OpenRouter API error');

    // If user selected a mandatory-reasoning model (e.g. muse-ember), switch to minimal reasoning
    if (
      response.status === 400
      && !switchedToMinimalReasoning
      && /reasoning is mandatory/i.test(detail)
    ) {
      switchedToMinimalReasoning = true;
      requestBody = {
        ...requestBody,
        max_tokens: 900,
        reasoning: { effort: 'minimal', exclude: true },
      };
      attempt -= 1;
      continue;
    }

    if (isRetryableStatus(response.status) && attempt < maxRetries) {
      const delayMs = computeRetryDelayMs(response, attempt);
      await sleepWithAbort(delayMs, signal);
      continue;
    }

    if (response.status === 429) {
      throw new Error(`OpenRouter rate limit (429): ${detail}`);
    }
    if (response.status === 402) {
      throw new Error(`OpenRouter credit error (402): ${detail}`);
    }
    if (response.status === 403) {
      throw new Error(`OpenRouter access denied (403): ${detail}`);
    }
    throw new Error(detail);
  }

  if (!response.body) {
    const json = await response.json();
    const fullText = json?.choices?.[0]?.message?.content || '';
    const usedModel = json?.model || requestBody.model;
    if (fullText && onChunk) {
      onChunk(fullText);
    }
    const trimmed = fullText.trim();
    if (!trimmed) {
      throw new Error('Model returned an empty response. Try asking again or switching models.');
    }
    return { text: trimmed, model: usedModel };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let accumulated = '';
  let usedModel = requestBody.model;

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const { deltas, model: chunkModel, rest } = parseOpenRouterSseBuffer(buffer);
    buffer = rest;
    if (chunkModel) {
      usedModel = chunkModel;
    }
    for (const delta of deltas) {
      accumulated += delta;
      if (onChunk) {
        onChunk(delta);
      }
    }
  }

  if (buffer.trim()) {
    const { deltas, model: tailModel } = parseOpenRouterSseBuffer(`${buffer}\n\n`);
    if (tailModel) {
      usedModel = tailModel;
    }
    for (const delta of deltas) {
      accumulated += delta;
      if (onChunk) {
        onChunk(delta);
      }
    }
  }

  const trimmed = accumulated.trim();
  if (!trimmed) {
    throw new Error('Model returned an empty response. Try asking again or switching models.');
  }

  return { text: trimmed, model: usedModel };
}

/**
 * Transcribe a base64 audio clip via OpenRouter STT endpoint.
 * @param {object} options
 */
async function transcribeOpenRouterAudio({
  apiKey,
  sttModel = DEFAULT_OPENROUTER_STT_MODEL,
  audioBase64,
  format = 'wav',
  signal,
  fetchImpl = globalThis.fetch,
}) {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error('Missing OpenRouter API key. Open Settings (gear icon) to add your key.');
  }
  if (!audioBase64 || typeof audioBase64 !== 'string') {
    return '';
  }

  const response = await fetchImpl(OPENROUTER_STT_ENDPOINT, {
    method: 'POST',
    headers: buildOpenRouterHeaders(trimmedKey),
    body: JSON.stringify({
      model: (sttModel || DEFAULT_OPENROUTER_STT_MODEL).trim(),
      input_audio: {
        data: audioBase64,
        format,
      },
      language: 'en',
    }),
    signal,
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response, 'OpenRouter STT error'));
  }

  const json = await response.json();
  return typeof json?.text === 'string' ? json.text.trim() : '';
}

/**
 * Fetch OpenRouter API key quota / balance summary.
 * @param {object} options
 */
async function fetchOpenRouterKeyInfo({
  apiKey,
  signal,
  fetchImpl = globalThis.fetch,
}) {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error('Missing OpenRouter API key.');
  }

  const response = await fetchImpl(OPENROUTER_KEY_ENDPOINT, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${trimmedKey}`,
    },
    signal,
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response, 'OpenRouter key check error'));
  }

  const json = await response.json();
  return json?.data || json;
}

module.exports = {
  OPENROUTER_CHAT_ENDPOINT,
  OPENROUTER_STT_ENDPOINT,
  OPENROUTER_KEY_ENDPOINT,
  DEFAULT_OPENROUTER_MODEL,
  DEFAULT_OPENROUTER_FALLBACKS,
  DEFAULT_OPENROUTER_STT_MODEL,
  normalizeFallbackModels,
  parseOpenRouterSseBuffer,
  buildOpenRouterRequestBody,
  computeRetryDelayMs,
  streamOpenRouterResponse,
  transcribeOpenRouterAudio,
  fetchOpenRouterKeyInfo,
};
