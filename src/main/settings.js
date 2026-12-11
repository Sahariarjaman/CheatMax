const fs = require('fs');
const path = require('path');

const VALID_STT_ENGINES = new Set(['local', 'cloud']);
const VALID_AUDIO_SOURCES = new Set(['chrome', 'system']);
const VALID_VIBES = new Set(['natural', 'insider', 'witty', 'facts', 'simple', 'followup']);

const DEFAULT_FALLBACK_STRING = [
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
].join(', ');

const DEFAULT_SETTINGS = Object.freeze({
  openrouterApiKey: '',
  openrouterModel: 'nvidia/nemotron-3.5-super-vl:free',
  openrouterFallbackModels: DEFAULT_FALLBACK_STRING,
  openrouterSttModel: 'openai/whisper-large-v3',
  sttEngine: 'local',
  audioSource: 'chrome',
  field: 'auto',
  hotkey: 'Alt+Space',
  globalMicHotkey: 'Ctrl+Shift+M',
  clickThroughHotkey: 'Ctrl+Shift+T',
  hideFromCapture: true,
  opacity: 0.92,
  alwaysOnTop: true,
  skipTaskbar: true,
  vibe: 'natural',
});

/**
 * Clamp window opacity into a safe, readable range.
 * @param {unknown} value
 * @returns {number}
 */
function clampOpacity(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return DEFAULT_SETTINGS.opacity;
  }
  return Math.min(1, Math.max(0.35, Math.round(num * 100) / 100));
}

/**
 * Normalize untrusted settings data against defaults.
 * @param {Record<string, unknown>} raw
 * @returns {typeof DEFAULT_SETTINGS & Record<string, unknown>}
 */
function normalizeSettings(raw = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};

  const sttEngine = typeof input.sttEngine === 'string' && VALID_STT_ENGINES.has(input.sttEngine)
    ? input.sttEngine
    : DEFAULT_SETTINGS.sttEngine;

  const audioSource = typeof input.audioSource === 'string' && VALID_AUDIO_SOURCES.has(input.audioSource)
    ? input.audioSource
    : DEFAULT_SETTINGS.audioSource;

  let openrouterModel = typeof input.openrouterModel === 'string' && input.openrouterModel.trim()
    ? input.openrouterModel.trim()
    : DEFAULT_SETTINGS.openrouterModel;
  if (
    openrouterModel === 'openrouter/free'
    || (openrouterModel === 'meta/muse-ember-1.1:free'
      && input.openrouterFallbackModels === 'nvidia/nemotron-3.5-lightning:free, openrouter/free')
  ) {
    openrouterModel = DEFAULT_SETTINGS.openrouterModel;
  }

  let openrouterFallbackModels = typeof input.openrouterFallbackModels === 'string'
    && input.openrouterFallbackModels.trim()
    ? input.openrouterFallbackModels.trim()
    : DEFAULT_SETTINGS.openrouterFallbackModels;
  if (
    openrouterFallbackModels === 'nvidia/nemotron-3.5-lightning:free, google/gemma-4-31b-it:free, openrouter/free'
    || openrouterFallbackModels === 'nvidia/nemotron-3.5-lightning:free, openrouter/free'
  ) {
    openrouterFallbackModels = DEFAULT_SETTINGS.openrouterFallbackModels;
  }

  const openrouterSttModel = typeof input.openrouterSttModel === 'string' && input.openrouterSttModel.trim()
    ? input.openrouterSttModel.trim()
    : DEFAULT_SETTINGS.openrouterSttModel;

  const field = typeof input.field === 'string' && input.field.trim()
    ? input.field.trim()
    : DEFAULT_SETTINGS.field;

  const hotkey = typeof input.hotkey === 'string' && input.hotkey.trim()
    ? input.hotkey.trim()
    : DEFAULT_SETTINGS.hotkey;
  const globalMicHotkey = typeof input.globalMicHotkey === 'string' && input.globalMicHotkey.trim()
    ? input.globalMicHotkey.trim()
    : DEFAULT_SETTINGS.globalMicHotkey;
  const clickThroughHotkey = typeof input.clickThroughHotkey === 'string' && input.clickThroughHotkey.trim()
    ? input.clickThroughHotkey.trim()
    : DEFAULT_SETTINGS.clickThroughHotkey;

  const vibe = typeof input.vibe === 'string' && VALID_VIBES.has(input.vibe)
    ? input.vibe
    : DEFAULT_SETTINGS.vibe;

  return {
    openrouterApiKey: typeof input.openrouterApiKey === 'string'
      ? input.openrouterApiKey.trim()
      : DEFAULT_SETTINGS.openrouterApiKey,
    openrouterModel,
    openrouterFallbackModels,
    openrouterSttModel,
    sttEngine,
    audioSource,
    field,
    hotkey,
    globalMicHotkey,
    clickThroughHotkey,
    hideFromCapture: typeof input.hideFromCapture === 'boolean'
      ? input.hideFromCapture
      : DEFAULT_SETTINGS.hideFromCapture,
    opacity: clampOpacity(input.opacity),
    alwaysOnTop: typeof input.alwaysOnTop === 'boolean'
      ? input.alwaysOnTop
      : DEFAULT_SETTINGS.alwaysOnTop,
    skipTaskbar: typeof input.skipTaskbar === 'boolean'
      ? input.skipTaskbar
      : DEFAULT_SETTINGS.skipTaskbar,
    vibe,
  };
}

/**
 * Load persisted settings from disk, falling back to defaults if missing/corrupt.
 * @param {string} filePath
 */
function loadSettings(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      return { ...DEFAULT_SETTINGS };
    }
    const text = fs.readFileSync(filePath, 'utf8');
    return normalizeSettings(JSON.parse(text));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * Persist normalized settings to disk.
 * @param {string} filePath
 * @param {Record<string, unknown>} nextSettings
 */
function saveSettings(filePath, nextSettings) {
  const normalized = normalizeSettings(nextSettings);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(normalized, null, 2), 'utf8');
  return normalized;
}

module.exports = {
  DEFAULT_SETTINGS,
  DEFAULT_FALLBACK_STRING,
  VALID_STT_ENGINES,
  VALID_AUDIO_SOURCES,
  VALID_VIBES,
  clampOpacity,
  normalizeSettings,
  loadSettings,
  saveSettings,
};
