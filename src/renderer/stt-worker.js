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

async function getTranscriber() {
  if (!transcriberPromise) {
    self.postMessage({ type: 'status', status: 'loading' });
    transcriberPromise = ensureTransformersLoaded()
      .then(() =>
        pipeline(
          'automatic-speech-recognition',
          'onnx-community/whisper-tiny.en',
          {
            dtype: 'q8',
            device: 'wasm',
          }
        )
      )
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
