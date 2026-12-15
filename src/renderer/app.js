const api = window.copilotAPI;

const state = {
  settings: null,
  settingsSaveQueue: Promise.resolve(),
  vibe: 'natural',
  field: 'auto',
  history: [],
  activeRequestId: null,
  activeModelCard: null,
  activeModelText: '',
  isStreaming: false,
  isClickThrough: false,
  isMicRecording: false,
  micStream: null,
  micRecorder: null,
  isCallListening: false,
  vadProcessor: null,
  vadRelease: null,
  vadQueue: Promise.resolve(),
  transcribeQueue: Promise.resolve(),
  unsubChromeSamples: null,
  unsubChromeError: null,
  callTranscripts: [],
  pendingUtterance: '',
  lastFragmentAt: 0,
  autoReplyTimer: null,
  sttWorker: null,
  sttJobs: new Map(),
  sttJobSeq: 0,
};

const els = {
  hudShell: document.getElementById('hudShell'),
  statusDot: document.getElementById('statusDot'),
  hotkeyBadge: document.getElementById('hotkeyBadge'),
  btnCallListen: document.getElementById('btnCallListen'),
  btnClickThrough: document.getElementById('btnClickThrough'),
  btnScreenShield: document.getElementById('btnScreenShield'),
  btnClear: document.getElementById('btnClear'),
  btnSettings: document.getElementById('btnSettings'),
  btnHide: document.getElementById('btnHide'),
  vibeChips: Array.from(document.querySelectorAll('.vibe-chip')),
  inputFieldLens: document.getElementById('inputFieldLens'),
  ghostBanner: document.getElementById('ghostBanner'),
  ghostHotkeyHint: document.getElementById('ghostHotkeyHint'),
  setupBanner: document.getElementById('setupBanner'),
  setupBannerText: document.getElementById('setupBannerText'),
  btnOpenSetup: document.getElementById('btnOpenSetup'),
  callStrip: document.getElementById('callStrip'),
  callLiveDot: document.getElementById('callLiveDot'),
  callStatusText: document.getElementById('callStatusText'),
  chkAutoTake: document.getElementById('chkAutoTake'),
  transcriptList: document.getElementById('transcriptList'),
  feed: document.getElementById('feed'),
  emptyState: document.getElementById('emptyState'),
  micShortcutEmpty: document.getElementById('micShortcutEmpty'),
  starterChips: Array.from(document.querySelectorAll('.starter-chip')),
  promptInput: document.getElementById('promptInput'),
  btnMic: document.getElementById('btnMic'),
  btnSend: document.getElementById('btnSend'),
  protectionLabel: document.getElementById('protectionLabel'),
  sttStatusLabel: document.getElementById('sttStatusLabel'),
  settingsDrawer: document.getElementById('settingsDrawer'),
  btnCloseSettings: document.getElementById('btnCloseSettings'),
  btnCancelSettings: document.getElementById('btnCancelSettings'),
  settingsForm: document.getElementById('settingsForm'),
  inputOpenRouterKey: document.getElementById('inputOpenRouterKey'),
  btnToggleOpenRouterKey: document.getElementById('btnToggleOpenRouterKey'),
  btnCheckQuota: document.getElementById('btnCheckQuota'),
  envOpenRouterHint: document.getElementById('envOpenRouterHint'),
  inputOpenRouterModel: document.getElementById('inputOpenRouterModel'),
  inputOpenRouterFallbacks: document.getElementById('inputOpenRouterFallbacks'),
  inputAudioSource: document.getElementById('inputAudioSource'),
  inputSttEngine: document.getElementById('inputSttEngine'),
  cloudSttField: document.getElementById('cloudSttField'),
  inputOpenRouterSttModel: document.getElementById('inputOpenRouterSttModel'),
  inputHotkey: document.getElementById('inputHotkey'),
  inputMicHotkey: document.getElementById('inputMicHotkey'),
  inputClickThroughHotkey: document.getElementById('inputClickThroughHotkey'),
  inputOpacity: document.getElementById('inputOpacity'),
  opacityValue: document.getElementById('opacityValue'),
  inputHideCapture: document.getElementById('inputHideCapture'),
  inputAlwaysTop: document.getElementById('inputAlwaysTop'),
  inputSkipTaskbar: document.getElementById('inputSkipTaskbar'),
};

function renderFormattedText(container, text) {
  container.replaceChildren();
  const lines = text.split('\n');
  let activeList = null;

  const appendFormattedLine = (target, lineText) => {
    const parts = lineText.split(/(\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        const strong = document.createElement('strong');
        strong.textContent = part.slice(2, -2);
        target.appendChild(strong);
      } else if (part) {
        target.appendChild(document.createTextNode(part));
      }
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      activeList = null;
      continue;
    }

    const bulletMatch = trimmed.match(/^(?:[-*•]|\d+\.)\s+(.*)$/);
    if (bulletMatch) {
      if (!activeList) {
        activeList = document.createElement('ul');
        container.appendChild(activeList);
      }
      const li = document.createElement('li');
      appendFormattedLine(li, bulletMatch[1]);
      activeList.appendChild(li);
    } else {
      activeList = null;
      const p = document.createElement('p');
      appendFormattedLine(p, trimmed);
      container.appendChild(p);
    }
  }
}

function applyClickThroughUi(enabled) {
  state.isClickThrough = Boolean(enabled);
  els.hudShell.classList.toggle('click-through-active', state.isClickThrough);
  els.btnClickThrough.classList.toggle('active', state.isClickThrough);
  els.ghostBanner.classList.toggle('hidden', !state.isClickThrough);
}

function applySettingsToUi(nextSettings) {
  state.settings = nextSettings;
  state.vibe = nextSettings.vibe || 'natural';
  state.field = nextSettings.field || 'auto';

  if (document.activeElement !== els.inputFieldLens) {
    els.inputFieldLens.value = state.field === 'auto' ? '' : state.field;
  }

  els.hotkeyBadge.textContent = nextSettings.effectiveHotkey || nextSettings.hotkey || 'Alt+Space';
  const micKey = nextSettings.effectiveMicHotkey || nextSettings.globalMicHotkey || 'Ctrl+Shift+M';
  const ghostKey = nextSettings.effectiveClickThroughHotkey || nextSettings.clickThroughHotkey || 'Ctrl+Shift+T';

  els.micShortcutEmpty.textContent = micKey;
  els.btnMic.title = `Push-to-Talk (${micKey} globally or Ctrl+M)`;
  els.btnClickThrough.title = `Click-Through Ghost Mode (${ghostKey})`;
  els.ghostHotkeyHint.textContent = ghostKey;

  if (typeof nextSettings.isClickThrough === 'boolean') {
    applyClickThroughUi(nextSettings.isClickThrough);
  }

  const isProtected = Boolean(nextSettings.hideFromCapture);
  els.btnScreenShield.classList.toggle('protected', isProtected);
  els.btnScreenShield.title = isProtected
    ? 'Hidden from Screen Share (click to disable)'
    : 'Visible in Screen Share (click to hide)';

  const sttModeLabel = nextSettings.sttEngine === 'local' ? 'Offline Whisper' : 'Cloud STT';
  els.protectionLabel.textContent = isProtected
    ? `Screen-share hidden · ${sttModeLabel}`
    : `Visible on screen share · ${sttModeLabel}`;

  const hasKey = Boolean(nextSettings.openrouterApiKey || nextSettings.hasEnvOpenRouterKey);
  els.setupBannerText.textContent = 'Add your OpenRouter API key to start chatting (free models supported).';
  els.setupBanner.classList.toggle('hidden', hasKey);

  for (const chip of els.vibeChips) {
    chip.classList.toggle('active', chip.dataset.vibe === state.vibe);
  }
}

function syncSttFieldVisibility() {
  els.cloudSttField.classList.toggle('hidden', els.inputSttEngine.value !== 'cloud');
}

function populateSettingsForm() {
  if (!state.settings) return;

  els.inputOpenRouterKey.value = state.settings.openrouterApiKey || '';
  els.inputOpenRouterModel.value = state.settings.openrouterModel || 'nvidia/nemotron-3.5-super-vl:free';
  els.inputOpenRouterFallbacks.value = state.settings.openrouterFallbackModels || '';
  els.inputAudioSource.value = state.settings.audioSource || 'chrome';
  els.inputSttEngine.value = state.settings.sttEngine || 'local';
  els.inputOpenRouterSttModel.value = state.settings.openrouterSttModel || 'openai/whisper-large-v3';
  els.envOpenRouterHint.textContent = state.settings.hasEnvOpenRouterKey && !state.settings.openrouterApiKey
    ? 'Using OPENROUTER_API_KEY from your system environment.'
    : 'Get a free key at openrouter.ai/keys (stored locally).';

  els.inputHotkey.value = state.settings.hotkey || 'Alt+Space';
  els.inputMicHotkey.value = state.settings.globalMicHotkey || 'Ctrl+Shift+M';
  els.inputClickThroughHotkey.value = state.settings.clickThroughHotkey || 'Ctrl+Shift+T';
  els.inputOpacity.value = String(state.settings.opacity ?? 0.92);
  els.opacityValue.textContent = `${Math.round((state.settings.opacity ?? 0.92) * 100)}%`;
  els.inputHideCapture.checked = Boolean(state.settings.hideFromCapture);
  els.inputAlwaysTop.checked = Boolean(state.settings.alwaysOnTop);
  els.inputSkipTaskbar.checked = Boolean(state.settings.skipTaskbar);

  syncSttFieldVisibility();
}

function openSettings() {
  populateSettingsForm();
  els.settingsDrawer.classList.remove('hidden');
}

function closeSettings() {
  els.settingsDrawer.classList.add('hidden');
  els.promptInput.focus();
}

function setStreamingState(streaming) {
  state.isStreaming = streaming;
  els.statusDot.classList.toggle('streaming', streaming);
  els.btnSend.classList.toggle('stop', streaming);
  els.btnSend.title = streaming ? 'Stop generating' : 'Send (Enter)';
}

function autoResizeInput() {
  els.promptInput.style.height = 'auto';
  els.promptInput.style.height = `${Math.min(els.promptInput.scrollHeight, 92)}px`;
}

function scrollFeedToBottom() {
  els.feed.scrollTop = els.feed.scrollHeight;
}

function appendUserMessage(text) {
  els.emptyState.classList.add('hidden');
  const card = document.createElement('div');
  card.className = 'msg-card msg-user';
  card.textContent = text;
  els.feed.appendChild(card);
  scrollFeedToBottom();
}

function createModelCard(vibe) {
  const card = document.createElement('div');
  card.className = 'msg-card msg-model';

  const header = document.createElement('div');
  header.className = 'msg-model-header';

  const label = document.createElement('span');
  label.className = 'msg-model-label';
  label.textContent = `CheatMax · ${vibe}`;

  const copyBtn = document.createElement('button');
  copyBtn.className = 'copy-btn';
  copyBtn.type = 'button';
  copyBtn.textContent = 'Copy';
  copyBtn.addEventListener('click', async () => {
    const bodyText = card.dataset.rawText || '';
    if (!bodyText) return;
    try {
      api.copyText(bodyText);
    } catch {
      await navigator.clipboard.writeText(bodyText);
    }
    copyBtn.textContent = 'Copied';
    setTimeout(() => {
      copyBtn.textContent = 'Copy';
    }, 1200);
  });

  header.appendChild(label);
  header.appendChild(copyBtn);

  const body = document.createElement('div');
  body.className = 'msg-body';
  body.textContent = 'Thinking...';

  card.appendChild(header);
  card.appendChild(body);
  els.feed.appendChild(card);
  scrollFeedToBottom();
  return card;
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function encodeMonoWavBytes(samples, sampleRate = 16000) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

async function blobToFloat32_16k(blob) {
  const arrayBuffer = await blob.arrayBuffer();
  const decodeCtx = new AudioContext();
  try {
    const decoded = await decodeCtx.decodeAudioData(arrayBuffer);
    const targetRate = 16000;
    const frameCount = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, frameCount, targetRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0);
  } finally {
    await decodeCtx.close().catch(() => {});
  }
}

async function blobToWavPayload(blob) {
  try {
    const samples = await blobToFloat32_16k(blob);
    const wavBytes = encodeMonoWavBytes(samples, 16000);
    return {
      audioBase64: bytesToBase64(wavBytes),
      mimeType: 'audio/wav',
      audioFormat: 'wav',
    };
  } catch {
    const buffer = await blob.arrayBuffer();
    return {
      audioBase64: bytesToBase64(new Uint8Array(buffer)),
      mimeType: (blob.type || 'audio/webm').split(';')[0],
      audioFormat: 'webm',
    };
  }
}

function ensureSttWorker() {
  if (state.sttWorker) {
    return state.sttWorker;
  }

  const worker = new Worker('./stt-worker.js', { type: 'module' });
  worker.onmessage = (event) => {
    const msg = event.data || {};
    if (msg.type === 'status') {
      if (msg.status === 'loading') {
        els.sttStatusLabel.textContent = 'Downloading whisper-tiny.en (~40MB)...';
      } else if (msg.status === 'progress') {
        els.sttStatusLabel.textContent = `Downloading Whisper... ${msg.progress}%`;
      } else if (msg.status === 'retrying') {
        els.sttStatusLabel.textContent = `Retrying Whisper download (${msg.attempt}/${msg.maxAttempts})...`;
      } else if (msg.status === 'ready') {
        els.sttStatusLabel.textContent = 'Offline Whisper ready';
      } else if (msg.status === 'error') {
        els.sttStatusLabel.textContent = msg.message || 'Offline STT error';
      }
      return;
    }

    const pending = state.sttJobs.get(msg.id);
    if (!pending) return;
    state.sttJobs.delete(msg.id);
    if (msg.type === 'result') {
      pending.resolve(msg.text || '');
    } else {
      pending.reject(new Error(msg.message || 'Local transcription failed'));
    }
  };

  worker.onerror = (err) => {
    const message = err?.message || 'Offline STT worker failed';
    els.sttStatusLabel.textContent = message;
    for (const pending of state.sttJobs.values()) {
      pending.reject(new Error(message));
    }
    state.sttJobs.clear();
  };

  state.sttWorker = worker;
  return worker;
}

function transcribeFloat32Locally(float32Audio) {
  const worker = ensureSttWorker();
  const id = ++state.sttJobSeq;
  const copy = new Float32Array(float32Audio);
  return new Promise((resolve, reject) => {
    state.sttJobs.set(id, { resolve, reject });
    worker.postMessage({ id, audio: copy }, [copy.buffer]);
  });
}

async function transcribeSpeechSegment(float32Audio) {
  if (state.settings?.sttEngine === 'local') {
    return transcribeFloat32Locally(float32Audio);
  }
  const wavBytes = encodeMonoWavBytes(float32Audio, 16000);
  const res = await api.transcribeAudio({
    audioBase64: bytesToBase64(wavBytes),
    mimeType: 'audio/wav',
    audioFormat: 'wav',
  });
  if (!res?.ok) {
    throw new Error(res?.message || 'Cloud transcription failed');
  }
  return res.text || '';
}

async function sendPrompt(explicitPrompt) {
  if (state.isStreaming && !explicitPrompt) {
    api.cancelAssistant();
    setStreamingState(false);
    return;
  }

  if (state.isStreaming && explicitPrompt) {
    api.cancelAssistant();
    setStreamingState(false);
  }

  const promptText = (explicitPrompt ?? els.promptInput.value).trim();
  if (!promptText) return;

  if (!explicitPrompt) {
    els.promptInput.value = '';
    autoResizeInput();
  }

  appendUserMessage(promptText);
  const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  state.activeRequestId = requestId;
  state.activeModelText = '';
  state.activeModelCard = createModelCard(state.vibe);
  setStreamingState(true);

  const historySnapshot = state.history.slice(-4);
  state.history.push({ role: 'user', text: promptText });

  try {
    const res = await api.askAssistant({
      requestId,
      prompt: promptText,
      vibe: state.vibe,
      field: state.field,
      history: historySnapshot,
    });
    if (res && !res.ok && !res.aborted && state.activeRequestId === requestId) {
      if (state.activeModelCard) {
        state.activeModelCard.classList.add('error');
        state.activeModelCard.querySelector('.msg-body').textContent = res.message || 'Request failed.';
      }
      setStreamingState(false);
      state.activeRequestId = null;
    }
  } catch (err) {
    if (state.activeRequestId === requestId) {
      if (state.activeModelCard) {
        state.activeModelCard.classList.add('error');
        state.activeModelCard.querySelector('.msg-body').textContent = err?.message || 'Request failed.';
      }
      setStreamingState(false);
      state.activeRequestId = null;
    }
  }
}

async function sendAudioPrompt(blob, labelText) {
  if (state.isStreaming) {
    api.cancelAssistant();
    setStreamingState(false);
  }

  if (state.settings?.sttEngine === 'local') {
    try {
      els.sttStatusLabel.textContent = 'Transcribing locally...';
      const samples = await blobToFloat32_16k(blob);
      const transcript = await transcribeFloat32Locally(samples);
      els.sttStatusLabel.textContent = 'Offline Whisper ready';
      if (!transcript) {
        const card = createModelCard('mic');
        card.classList.add('error');
        card.querySelector('.msg-body').textContent = 'No speech detected in mic clip.';
        return;
      }
      await sendPrompt(transcript);
      return;
    } catch (err) {
      els.sttStatusLabel.textContent = 'Offline Whisper error (retry Mic)';
      const card = createModelCard('mic');
      card.classList.add('error');
      card.querySelector('.msg-body').textContent = err?.message || 'Local mic transcription failed';
      return;
    }
  }

  appendUserMessage(labelText);
  const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  state.activeRequestId = requestId;
  state.activeModelText = '';
  state.activeModelCard = createModelCard(state.vibe);
  setStreamingState(true);

  const historySnapshot = state.history.slice(-4);
  state.history.push({ role: 'user', text: labelText });

  const audioPayload = await blobToWavPayload(blob);
  try {
    const res = await api.askAssistantAudio({
      requestId,
      ...audioPayload,
      vibe: state.vibe,
      field: state.field,
      history: historySnapshot,
    });
    if (res && !res.ok && !res.aborted && state.activeRequestId === requestId) {
      if (state.activeModelCard) {
        state.activeModelCard.classList.add('error');
        state.activeModelCard.querySelector('.msg-body').textContent = res.message || 'Audio request failed.';
      }
      setStreamingState(false);
      state.activeRequestId = null;
    }
  } catch (err) {
    if (state.activeRequestId === requestId) {
      if (state.activeModelCard) {
        state.activeModelCard.classList.add('error');
        state.activeModelCard.querySelector('.msg-body').textContent = err?.message || 'Audio request failed.';
      }
      setStreamingState(false);
      state.activeRequestId = null;
    }
  }
}

async function toggleMicRecording() {
  if (state.isMicRecording && state.micRecorder) {
    state.micRecorder.stop();
    return;
  }

  try {
    if (state.settings?.sttEngine === 'local') {
      ensureSttWorker().postMessage({ type: 'warmup' });
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
    const mimeType = candidates.find((type) => MediaRecorder.isTypeSupported(type)) || 'audio/webm';
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks = [];

    state.micStream = stream;
    state.micRecorder = recorder;
    state.isMicRecording = true;
    els.btnMic.classList.add('recording');
    els.promptInput.placeholder = 'Listening to mic... press hotkey or mic to send';

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      state.micStream = null;
      state.micRecorder = null;
      state.isMicRecording = false;
      els.btnMic.classList.remove('recording');
      els.promptInput.placeholder = 'Drop a topic or question... (Enter to ask)';

      const blob = new Blob(chunks, { type: mimeType });
      if (blob.size > 800) {
        await sendAudioPrompt(blob, 'Voice prompt (mic)');
      }
    };

    recorder.start();
  } catch (err) {
    state.isMicRecording = false;
    els.btnMic.classList.remove('recording');
    const card = createModelCard('mic');
    card.classList.add('error');
    card.querySelector('.msg-body').textContent =
      `Microphone unavailable: ${err?.message || 'Permission denied'}`;
  }
}

function renderTranscriptList() {
  els.transcriptList.replaceChildren();
  for (const line of state.callTranscripts) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'transcript-item';
    btn.textContent = line;
    btn.title = 'Click to reply in first person';
    btn.addEventListener('click', () => {
      sendPrompt(`Someone just asked or said: "${line}"`);
    });
    els.transcriptList.appendChild(btn);
  }
  els.transcriptList.scrollTop = els.transcriptList.scrollHeight;
}

function appendTranscriptLine(text) {
  state.callTranscripts.push(text);
  if (state.callTranscripts.length > 15) {
    state.callTranscripts.shift();
  }
  renderTranscriptList();
}

function replaceLastTranscriptLine(text) {
  if (state.callTranscripts.length === 0) {
    appendTranscriptLine(text);
    return;
  }
  state.callTranscripts[state.callTranscripts.length - 1] = text;
  renderTranscriptList();
}

function showTranscriptNotice(message) {
  els.transcriptList.replaceChildren();
  const span = document.createElement('span');
  span.className = 'transcript-placeholder';
  span.textContent = message;
  els.transcriptList.appendChild(span);
}

async function createChromeSileroVad(onEvent) {
  const origin = window.location.origin;
  window.ort.env.wasm.wasmPaths = `${origin}/node_modules/onnxruntime-web/dist/`;
  window.ort.env.wasm.numThreads = 1;
  window.ort.env.logLevel = 'error';

  const res = await fetch(`${origin}/node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx`);
  if (!res.ok) {
    throw new Error(`Failed to load Silero VAD model (${res.status})`);
  }
  const modelBuffer = await res.arrayBuffer();
  const session = await window.ort.InferenceSession.create(modelBuffer);

  const CONTEXT_SAMPLES = 64;
  const srTensor = new window.ort.Tensor('int64', [16000n]);
  let vadState = new window.ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
  let context = new Float32Array(CONTEXT_SAMPLES);

  let released = false;

  const resetState = () => {
    if (vadState) {
      vadState.dispose();
      vadState = null;
    }
    if (!released) {
      vadState = new window.ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
    }
    context = new Float32Array(CONTEXT_SAMPLES);
  };

  const processFrame = async (frame512) => {
    if (released || !vadState) {
      return { isSpeech: 0, notSpeech: 1 };
    }
    const withContext = new Float32Array(CONTEXT_SAMPLES + frame512.length);
    withContext.set(context, 0);
    withContext.set(frame512, CONTEXT_SAMPLES);
    context = frame512.slice(-CONTEXT_SAMPLES);

    const inputTensor = new window.ort.Tensor('float32', withContext, [1, withContext.length]);
    const out = await session.run({ input: inputTensor, state: vadState, sr: srTensor });
    inputTensor.dispose();
    if (vadState) {
      vadState.dispose();
    }
    vadState = out.stateN;
    const isSpeech = out.output?.data?.[0] ?? 0;
    return { isSpeech, notSpeech: 1 - isSpeech };
  };

  const processor = new window.vad.FrameProcessor(
    processFrame,
    resetState,
    {
      positiveSpeechThreshold: 0.45,
      negativeSpeechThreshold: 0.25,
      preSpeechPadMs: 480,
      redemptionMs: 1200,
      minSpeechMs: 320,
      submitUserSpeechOnPause: true,
    },
    32
  );
  processor.resume();

  const release = async () => {
    released = true;
    try {
      processor.pause(onEvent);
    } catch {
      // Ignore pause flush errors
    }
    try {
      await session.release();
      if (vadState) {
        vadState.dispose();
        vadState = null;
      }
      srTensor.dispose();
    } catch {
      // Ignore cleanup errors
    }
  };

  return { processor, release };
}

function stopCallListening() {
  state.isCallListening = false;
  if (state.autoReplyTimer) {
    clearTimeout(state.autoReplyTimer);
    state.autoReplyTimer = null;
  }
  state.pendingUtterance = '';
  state.lastFragmentAt = 0;
  els.btnCallListen.classList.remove('active');
  els.callLiveDot.classList.remove('speaking');
  els.callStrip.classList.add('hidden');

  if (state.unsubChromeSamples) {
    state.unsubChromeSamples();
    state.unsubChromeSamples = null;
  }
  if (state.unsubChromeError) {
    state.unsubChromeError();
    state.unsubChromeError = null;
  }

  api.stopChromeAudio().catch(() => {});

  if (state.vadRelease) {
    const releaseFn = state.vadRelease;
    state.vadRelease = null;
    state.vadProcessor = null;
    state.vadQueue = state.vadQueue.then(() => releaseFn()).catch(() => {});
  }
}

async function toggleCallListening() {
  if (state.isCallListening) {
    stopCallListening();
    return;
  }

  try {
    if (!window.ort || !window.vad || !window.vad.FrameProcessor || !window.vad.Message) {
      throw new Error('Silero VAD failed to load.');
    }

    const handleVadEvent = async (event) => {
      if (!state.isCallListening) return;
      if (event.msg === window.vad.Message.SpeechStart) {
        if (state.autoReplyTimer) {
          clearTimeout(state.autoReplyTimer);
          state.autoReplyTimer = null;
        }
        els.callLiveDot.classList.add('speaking');
        return;
      }
      if (event.msg === window.vad.Message.VADMisfire) {
        els.callLiveDot.classList.remove('speaking');
        return;
      }
      if (event.msg === window.vad.Message.SpeechEnd && event.audio) {
        els.callLiveDot.classList.remove('speaking');
        const audioSegment = event.audio;
        state.transcribeQueue = state.transcribeQueue
          .then(async () => {
            if (!state.isCallListening) return;
            const text = await transcribeSpeechSegment(audioSegment);
            if (!state.isCallListening || !text) return;

            const now = Date.now();
            const shouldMerge = Boolean(state.pendingUtterance)
              && (
                !window.TurnBuffer.isUtteranceLikelyComplete(state.pendingUtterance)
                || now - state.lastFragmentAt < 2500
              );

            if (shouldMerge) {
              state.pendingUtterance = window.TurnBuffer.mergeTranscriptFragments(
                state.pendingUtterance,
                text
              );
              replaceLastTranscriptLine(state.pendingUtterance);
            } else {
              state.pendingUtterance = text;
              appendTranscriptLine(state.pendingUtterance);
            }
            state.lastFragmentAt = now;

            if (state.autoReplyTimer) {
              clearTimeout(state.autoReplyTimer);
            }
            const delayMs = window.TurnBuffer.getAutoReplyDelayMs(state.pendingUtterance);
            state.autoReplyTimer = setTimeout(() => {
              state.autoReplyTimer = null;
              const fullTurn = state.pendingUtterance.trim();
              state.pendingUtterance = '';
              if (state.isCallListening && fullTurn && els.chkAutoTake.checked) {
                sendPrompt(`Someone just asked or said: "${fullTurn}"`);
              }
            }, delayMs);
          })
          .catch((err) => {
            if (state.isCallListening) {
              showTranscriptNotice(err?.message || 'Transcription failed');
            }
          });
      }
    };

    const { processor, release } = await createChromeSileroVad(handleVadEvent);
    state.vadProcessor = processor;
    state.vadRelease = release;
    state.vadQueue = Promise.resolve();

    if (state.settings?.sttEngine === 'local') {
      ensureSttWorker().postMessage({ type: 'warmup' });
    }

    state.unsubChromeSamples = api.onChromeAudioSamples((samples) => {
      if (!state.isCallListening || !state.vadProcessor) return;
      const chunk = samples instanceof Float32Array ? samples : new Float32Array(samples);
      state.vadQueue = state.vadQueue.then(async () => {
        for (let offset = 0; offset + 512 <= chunk.length; offset += 512) {
          if (!state.isCallListening || !state.vadProcessor) break;
          const frame = chunk.subarray(offset, offset + 512);
          await state.vadProcessor.process(frame, handleVadEvent);
        }
      }).catch(() => {});
    });

    state.unsubChromeError = api.onChromeAudioError((message) => {
      stopCallListening();
      const card = createModelCard('chrome-audio');
      card.classList.add('error');
      card.querySelector('.msg-body').textContent = message || 'Chrome audio capture stopped.';
    });

    const startRes = await api.startChromeAudio();
    if (!startRes?.ok) {
      throw new Error(startRes?.message || 'Failed to start Chrome audio capture.');
    }

    state.isCallListening = true;
    els.btnCallListen.classList.add('active');
    els.callStrip.classList.remove('hidden');
    const sttTag = state.settings?.sttEngine === 'local' ? 'Whisper' : 'Cloud STT';
    els.callStatusText.textContent = `${startRes.label || 'Chrome'} · ${sttTag} · notify participants`;
  } catch (err) {
    stopCallListening();
    const card = createModelCard('chrome-audio');
    card.classList.add('error');
    card.querySelector('.msg-body').textContent =
      `Chrome audio capture failed: ${err?.message || 'Unable to capture Chrome audio'}`;
  }
}

function clearConversation() {
  if (state.isStreaming) {
    api.cancelAssistant();
    setStreamingState(false);
  }
  state.history = [];
  state.activeRequestId = null;
  state.activeModelCard = null;
  state.activeModelText = '';
  for (const node of Array.from(els.feed.children)) {
    if (node !== els.emptyState) {
      node.remove();
    }
  }
  els.emptyState.classList.remove('hidden');
}

function saveMergedSettings(patch) {
  state.settingsSaveQueue = state.settingsSaveQueue
    .then(async () => {
      const base = {
        ...(state.settings || {}),
        vibe: state.vibe,
        field: state.field,
      };
      const updated = await api.saveSettings({ ...base, ...patch });
      applySettingsToUi(updated);
      return updated;
    })
    .catch(() => state.settings);
  return state.settingsSaveQueue;
}

async function persistFieldLens() {
  const nextField = els.inputFieldLens.value.trim() || 'auto';
  if (state.field === nextField && state.settings?.field === nextField) {
    return;
  }
  state.field = nextField;
  await saveMergedSettings({ field: nextField });
}

function bindEvents() {
  api.onAssistantChunk(({ requestId, delta }) => {
    if (requestId !== state.activeRequestId || !state.activeModelCard) return;
    state.activeModelText += delta;
    state.activeModelCard.dataset.rawText = state.activeModelText;
    const body = state.activeModelCard.querySelector('.msg-body');
    renderFormattedText(body, state.activeModelText);
    scrollFeedToBottom();
  });

  api.onAssistantDone(({ requestId, text, model }) => {
    if (requestId !== state.activeRequestId) return;
    const finalText = (text || state.activeModelText || '').trim();
    if (finalText) {
      state.history.push({ role: 'model', text: finalText });
      if (state.activeModelCard) {
        state.activeModelCard.dataset.rawText = finalText;
        const body = state.activeModelCard.querySelector('.msg-body');
        renderFormattedText(body, finalText);
        if (model) {
          const shortModel = model.split('/').pop();
          const label = state.activeModelCard.querySelector('.msg-model-label');
          if (label) {
            label.textContent = `CheatMax · ${state.vibe} · ${shortModel}`;
          }
        }
      }
    }
    setStreamingState(false);
    state.activeRequestId = null;
  });

  api.onAssistantError(({ requestId, message }) => {
    if (requestId !== state.activeRequestId) return;
    if (state.activeModelCard) {
      state.activeModelCard.classList.add('error');
      const body = state.activeModelCard.querySelector('.msg-body');
      body.textContent = message || 'Something went wrong.';
    }
    setStreamingState(false);
    state.activeRequestId = null;
  });

  api.onHudShown(() => {
    if (!state.isClickThrough) {
      els.promptInput.focus();
    }
  });

  api.onSettingsChanged((updated) => {
    applySettingsToUi(updated);
  });

  api.onClickThroughChanged((enabled) => {
    applyClickThroughUi(enabled);
  });

  api.onGlobalMicToggle(() => {
    toggleMicRecording();
  });

  els.btnSend.addEventListener('click', () => sendPrompt());
  els.btnMic.addEventListener('click', toggleMicRecording);
  els.btnCallListen.addEventListener('click', toggleCallListening);
  els.btnClickThrough.addEventListener('click', () => {
    api.toggleClickThrough(!state.isClickThrough);
  });
  els.btnClickThrough.addEventListener('mouseenter', () => {
    api.setHoverInteractive(true);
  });
  els.btnClickThrough.addEventListener('mouseleave', () => {
    api.setHoverInteractive(false);
  });

  els.inputFieldLens.addEventListener('change', persistFieldLens);
  els.inputFieldLens.addEventListener('blur', persistFieldLens);
  els.inputFieldLens.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      persistFieldLens();
      els.promptInput.focus();
    }
  });

  els.promptInput.addEventListener('input', autoResizeInput);
  els.promptInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendPrompt();
    }
  });

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'm') {
      event.preventDefault();
      toggleMicRecording();
      return;
    }
    if (event.key === 'Escape') {
      if (!els.settingsDrawer.classList.contains('hidden')) {
        closeSettings();
      } else {
        api.hideWindow();
      }
    }
  });

  els.btnHide.addEventListener('click', () => api.hideWindow());
  els.btnClear.addEventListener('click', clearConversation);
  els.btnSettings.addEventListener('click', openSettings);
  els.btnOpenSetup.addEventListener('click', openSettings);
  els.btnCloseSettings.addEventListener('click', closeSettings);
  els.btnCancelSettings.addEventListener('click', closeSettings);

  els.btnScreenShield.addEventListener('click', async () => {
    if (!state.settings) return;
    await saveMergedSettings({ hideFromCapture: !state.settings.hideFromCapture });
  });

  for (const chip of els.vibeChips) {
    chip.addEventListener('click', async () => {
      const nextVibe = chip.dataset.vibe;
      state.vibe = nextVibe;
      for (const c of els.vibeChips) {
        c.classList.toggle('active', c.dataset.vibe === nextVibe);
      }
      if (state.settings) {
        await saveMergedSettings({ vibe: nextVibe });
      }
    });
  }

  for (const starter of els.starterChips) {
    starter.addEventListener('click', () => {
      sendPrompt(starter.dataset.prompt);
    });
  }

  els.inputSttEngine.addEventListener('change', syncSttFieldVisibility);

  els.btnToggleOpenRouterKey.addEventListener('click', () => {
    const isPassword = els.inputOpenRouterKey.type === 'password';
    els.inputOpenRouterKey.type = isPassword ? 'text' : 'password';
    els.btnToggleOpenRouterKey.textContent = isPassword ? 'Hide' : 'Show';
  });

  els.btnCheckQuota.addEventListener('click', async () => {
    els.envOpenRouterHint.textContent = 'Checking OpenRouter key quota...';
    const res = await api.getOpenRouterKeyInfo();
    if (!res?.ok) {
      els.envOpenRouterHint.textContent = res?.message || 'Unable to check quota.';
      return;
    }
    const d = res.data || {};
    const tier = d.is_free_tier ? 'Free tier' : 'Paid credits';
    const remaining = typeof d.limit_remaining === 'number'
      ? ` · remaining: $${d.limit_remaining.toFixed(4)}`
      : '';
    const daily = typeof d.usage_daily === 'number'
      ? ` · today: $${d.usage_daily.toFixed(4)}`
      : '';
    const rpm = typeof d.rate_limit?.requests === 'number' && d.rate_limit.requests > 0 && d.rate_limit?.interval
      ? ` · rate: ${d.rate_limit.requests}/${d.rate_limit.interval}`
      : '';
    els.envOpenRouterHint.textContent = `${tier}${remaining}${daily}${rpm}`;
  });

  els.inputOpacity.addEventListener('input', () => {
    els.opacityValue.textContent = `${Math.round(Number(els.inputOpacity.value) * 100)}%`;
  });

  els.settingsForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    await saveMergedSettings({
      openrouterApiKey: els.inputOpenRouterKey.value,
      openrouterModel: els.inputOpenRouterModel.value,
      openrouterFallbackModels: els.inputOpenRouterFallbacks.value,
      audioSource: els.inputAudioSource.value,
      sttEngine: els.inputSttEngine.value,
      openrouterSttModel: els.inputOpenRouterSttModel.value,
      hotkey: els.inputHotkey.value,
      globalMicHotkey: els.inputMicHotkey.value,
      clickThroughHotkey: els.inputClickThroughHotkey.value,
      opacity: Number(els.inputOpacity.value),
      hideFromCapture: els.inputHideCapture.checked,
      alwaysOnTop: els.inputAlwaysTop.checked,
      skipTaskbar: els.inputSkipTaskbar.checked,
    });
    closeSettings();
  });
}

async function init() {
  bindEvents();
  const initialSettings = await api.getSettings();
  applySettingsToUi(initialSettings);
  els.promptInput.focus();
}

init();
