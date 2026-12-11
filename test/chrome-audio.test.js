const test = require('node:test');
const assert = require('node:assert/strict');

const {
  selectChromeRootPids,
  formatChromeWindowLabel,
  pcm48kStereoTo16kMonoFloat32,
  findChromeRootPids,
  ChromeAudioCapturer,
} = require('../src/main/chrome-audio');
const { normalizeSettings } = require('../src/main/settings');

test('selectChromeRootPids isolates root chrome.exe PIDs from child processes', () => {
  const roots = selectChromeRootPids([
    { pid: 1000, ppid: 500 },  // explorer.exe -> chrome root
    { pid: 1001, ppid: 1000 }, // renderer child
    { pid: 1002, ppid: 1000 }, // audio service child
    { pid: 2000, ppid: 500 },  // second chrome root
    { pid: 2001, ppid: 2000 }, // child of second root
  ]);
  assert.deepEqual(roots, [1000, 2000]);
  assert.deepEqual(selectChromeRootPids([]), []);
});

test('formatChromeWindowLabel extracts Chrome tab title cleanly', () => {
  assert.equal(
    formatChromeWindowLabel([
      { name: 'Sidekick HUD' },
      { name: 'Google Meet - Weekly Sync - Google Chrome' },
    ]),
    'Chrome: Google Meet - Weekly Sync'
  );
  assert.equal(formatChromeWindowLabel([{ name: 'Notepad' }]), 'Chrome browser');
});

test('pcm48kStereoTo16kMonoFloat32 downsamples 48kHz stereo to 16kHz mono and carries remainders', () => {
  // 2 output samples @ 16kHz = 24 bytes (6 stereo Int16 frames @ 48kHz)
  // First sample: all +16384 (~0.5), second sample: all -16384 (~-0.5)
  const buf = Buffer.alloc(24);
  for (let i = 0; i < 6; i++) {
    buf.writeInt16LE(16384, i * 2);
  }
  for (let i = 6; i < 12; i++) {
    buf.writeInt16LE(-16384, i * 2);
  }

  // Split at an unaligned 17-byte boundary to test remainder carryover
  const part1 = buf.subarray(0, 17);
  const part2 = buf.subarray(17);

  const first = pcm48kStereoTo16kMonoFloat32(part1);
  assert.equal(first.samples.length, 1);
  assert.ok(Math.abs(first.samples[0] - 0.5) < 1e-5);
  assert.equal(first.remainder.length, 5);

  const second = pcm48kStereoTo16kMonoFloat32(part2, first.remainder);
  assert.equal(second.samples.length, 1);
  assert.ok(Math.abs(second.samples[0] + 0.5) < 1e-5);
  assert.equal(second.remainder.length, 0);
});

test('normalizeSettings defaults audioSource to chrome and validates system option', () => {
  assert.equal(normalizeSettings({}).audioSource, 'chrome');
  assert.equal(normalizeSettings({ audioSource: 'system' }).audioSource, 'system');
  assert.equal(normalizeSettings({ audioSource: 'invalid' }).audioSource, 'chrome');
});

test('ChromeAudioCapturer initializes cleanly against running Chrome if present', async () => {
  const roots = await findChromeRootPids();
  if (roots.length === 0) {
    return;
  }
  const capturer = new ChromeAudioCapturer();
  const info = await capturer.start({
    mode: 'chrome',
    onSamples: () => {},
  });
  assert.equal(info.mode, 'chrome');
  assert.ok(info.pids.length > 0);
  capturer.stop();
});
