const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getSystemInstruction, VIBE_INSTRUCTIONS } = require('../src/main/prompts');
const {
  DEFAULT_SETTINGS,
  clampOpacity,
  normalizeSettings,
  loadSettings,
  saveSettings,
} = require('../src/main/settings');

test('getSystemInstruction enforces experienced practitioner persona and first person', () => {
  const autoPrompt = getSystemInstruction('insider', 'auto');
  assert.match(autoPrompt, /first person/i);
  assert.match(autoPrompt, /10\+ years of hands-on/i);
  assert.match(autoPrompt, /rule of thumb/i);

  const customFieldPrompt = getSystemInstruction('natural', 'Coffee Roasting');
  assert.match(customFieldPrompt, /10\+ years of real-world hands-on experience in Coffee Roasting/);
  assert.ok(VIBE_INSTRUCTIONS.insider.length > 10);
});

test('clampOpacity enforces [0.35, 1.0] bounds', () => {
  assert.equal(clampOpacity(0.1), 0.35);
  assert.equal(clampOpacity(1.5), 1);
  assert.equal(clampOpacity('bad'), DEFAULT_SETTINGS.opacity);
  assert.equal(clampOpacity(0.85), 0.85);
});

test('normalizeSettings keeps OpenRouter-only schema, insider vibe, and field lens', () => {
  const normalized = normalizeSettings({
    openrouterApiKey: '  sk-or-v1-test  ',
    openrouterModel: 'openrouter/free',
    vibe: 'insider',
    field: '  Software Engineering  ',
    opacity: 0.2,
    hideFromCapture: false,
  });

  assert.equal(normalized.openrouterApiKey, 'sk-or-v1-test');
  assert.equal(normalized.openrouterModel, DEFAULT_SETTINGS.openrouterModel);
  assert.equal(normalized.vibe, 'insider');
  assert.equal(normalized.field, 'Software Engineering');
  assert.equal(normalized.opacity, 0.35);
  assert.equal(normalized.hideFromCapture, false);
  assert.equal('apiKey' in normalized, false);
  assert.equal('provider' in normalized, false);
});

test('loadSettings and saveSettings roundtrip and handle corrupt JSON', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheatmax-settings-'));
  const filePath = path.join(tempDir, 'settings.json');

  assert.deepEqual(loadSettings(filePath), DEFAULT_SETTINGS);

  const saved = saveSettings(filePath, {
    openrouterApiKey: 'sk-or-v1-abc',
    vibe: 'witty',
    field: 'Finance',
    opacity: 0.75,
  });
  assert.equal(saved.openrouterApiKey, 'sk-or-v1-abc');
  assert.equal(loadSettings(filePath).field, 'Finance');

  fs.writeFileSync(filePath, '{corrupt json', 'utf8');
  assert.deepEqual(loadSettings(filePath), DEFAULT_SETTINGS);

  fs.rmSync(tempDir, { recursive: true, force: true });
});
