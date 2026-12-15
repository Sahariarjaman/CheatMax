let pipeline = null;
let env = null;

async function ensureTransformersLoaded() {
  if (pipeline && env) return;
  const mod = await import('../../node_modules/@huggingface/transformers/dist/transformers.min.js');
  pipeline = mod.pipeline;
  env = mod.env;
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  env.backends.onnx.wasm.wasmPaths = new URL(
    '../../node_modules/onnxruntime-web/dist/',
    import.meta.url
  ).href;
  env.backends.onnx.wasm.numThreads = 1;
}

const WHISPER_MODEL_ID = 'onnx-community/whisper-tiny.en';
const MAX_DOWNLOAD_ATTEMPTS = 3;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function clearTransformersBrowserCache() {
  try {
    if (typeof caches !== 'undefined' && typeof caches.delete === 'function') {
      await caches.delete('transformers-cache');
    }
  } catch {
    // Ignore CacheStorage cleanup errors
  }
}

let transcriberPromise = null;

function cleanWhisperTranscript(rawText) {
  if (typeof rawText !== 'string') {
    return '';
  }
  const cleaned = rawText
    .replace(/\[(?:BLANK_AUDIO|SILENCE|INAUDIBLE|MUSIC|APPLAUSE|LAUGHTER)\]/gi, '')
    .replace(/\((?:music|upbeat music|silence|inaudible|applause|laughter)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

async function loadWhisperPipelineWithRetry() {
  await ensureTransformersLoaded();

  let lastProgressPostAt = 0;
  let lastPercent = -1;
  const onProgress = (info) => {
    if (!info || typeof info !== 'object') return;
    if (info.status === 'progress_total') {
      const pct = Number.isFinite(info.progress) ? Math.min(100, Math.max(0, Math.round(info.progress))) : null;
      const now = Date.now();
      if (pct !== null && pct !== lastPercent && (now - lastProgressPostAt >= 150 || pct === 100)) {
        lastProgressPostAt = now;
        lastPercent = pct;
        self.postMessage({
          type: 'status',
          status: 'progress',
          progress: pct,
          file: info.file || '',
        });
      }
    }
  };

  let lastErr = null;
  for (let attempt = 1; attempt <= MAX_DOWNLOAD_ATTEMPTS; attempt++) {
    try {
      if (attempt > 1) {
        lastPercent = -1;
        self.postMessage({
          type: 'status',
          status: 'retrying',
          attempt,
          maxAttempts: MAX_DOWNLOAD_ATTEMPTS,
        });
      }
      return await pipeline(
        'automatic-speech-recognition',
        WHISPER_MODEL_ID,
        {
          dtype: 'q8',
          device: 'wasm',
          progress_callback: onProgress,
        }
      );
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_DOWNLOAD_ATTEMPTS) {
        // On final retry, wipe potentially partial CacheStorage entries before re-fetching.
        if (attempt === MAX_DOWNLOAD_ATTEMPTS - 1) {
          await clearTransformersBrowserCache();
        }
        await sleep(800 * attempt);
      }
    }
  }
  throw lastErr || new Error('Failed to load Whisper model');
}

async function getTranscriber() {
  if (!transcriberPromise) {
    self.postMessage({ type: 'status', status: 'loading' });
    transcriberPromise = loadWhisperPipelineWithRetry()
      .then((pipe) => {
        self.postMessage({ type: 'status', status: 'ready' });
        return pipe;
      })
      .catch((err) => {
        transcriberPromise = null;
        self.postMessage({
          type: 'status',
          status: 'error',
          message: err?.message || 'Failed to load Whisper model',
        });
        throw err;
      });
  }
  return transcriberPromise;
}

self.onmessage = async (event) => {
  const { id, audio, type } = event.data || {};
  if (type === 'ping') {
    try {
      await ensureTransformersLoaded();
      self.postMessage({ type: 'pong', ok: true });
    } catch (err) {
      self.postMessage({ type: 'pong', ok: false, message: err?.stack || err?.message || String(err) });
    }
    return;
  }
  if (type === 'warmup') {
    try {
      await getTranscriber();
    } catch {
      // Status already posted
    }
    return;
  }

  if (!id || !(audio instanceof Float32Array)) {
    return;
  }

  try {
    const transcriber = await getTranscriber();
    const output = await transcriber(audio);
    const text = cleanWhisperTranscript(output?.text || '');
    self.postMessage({ type: 'result', id, text });
  } catch (err) {
    self.postMessage({
      type: 'error',
      id,
      message: err?.message || 'Local transcription failed',
    });
  }
};
