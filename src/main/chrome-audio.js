const { execFile } = require('child_process');
const { LoopbackCapture } = require('loopback-capture');

const BYTES_PER_48K_STEREO_FRAME = 4; // 2 channels * Int16 (2 bytes)
const DECIMATION_FACTOR = 3; // 48,000 Hz -> 16,000 Hz
const BYTES_PER_16K_SAMPLE = BYTES_PER_48K_STEREO_FRAME * DECIMATION_FACTOR; // 12 bytes
const VAD_FRAME_SAMPLES = 512; // Silero v5 expects 512 samples @ 16kHz (32ms)

/**
 * Given a list of { pid, ppid } for chrome.exe processes, return root browser PIDs
 * (processes whose parent is not another chrome.exe process).
 * @param {Array<{ pid: number, ppid: number }>} processes
 * @returns {number[]}
 */
function selectChromeRootPids(processes) {
  if (!Array.isArray(processes) || processes.length === 0) {
    return [];
  }
  const pidSet = new Set(
    processes
      .map((p) => Number(p?.pid))
      .filter((pid) => Number.isInteger(pid) && pid > 0)
  );
  const roots = [];
  for (const proc of processes) {
    const pid = Number(proc?.pid);
    const ppid = Number(proc?.ppid);
    if (Number.isInteger(pid) && pid > 0 && !pidSet.has(ppid) && !roots.includes(pid)) {
      roots.push(pid);
    }
  }
  return roots;
}

/**
 * Extract a friendly Chrome tab/window label from desktopCapturer window sources.
 * @param {Array<{ name?: string }>} windowSources
 * @returns {string}
 */
function formatChromeWindowLabel(windowSources) {
  if (!Array.isArray(windowSources)) {
    return 'Chrome browser';
  }
  const chromeWindow = windowSources.find(
    (src) => typeof src?.name === 'string' && /google chrome| - chrome$/i.test(src.name)
  );
  if (!chromeWindow) {
    return 'Chrome browser';
  }
  const cleaned = chromeWindow.name.replace(/\s*-\s*Google Chrome$/i, '').trim();
  return cleaned ? `Chrome: ${cleaned}` : 'Chrome browser';
}

/**
 * Convert interleaved 48kHz stereo Int16LE PCM buffer into 16kHz mono Float32Array
 * using a 3-frame box filter, preserving any unaligned trailing bytes across chunks.
 * @param {Buffer} chunk
 * @param {Buffer} [prevRemainder]
 * @returns {{ samples: Float32Array, remainder: Buffer }}
 */
function pcm48kStereoTo16kMonoFloat32(chunk, prevRemainder = Buffer.alloc(0)) {
  const combined = prevRemainder && prevRemainder.length > 0
    ? Buffer.concat([prevRemainder, chunk])
    : chunk;

  const usableBytes = combined.length - (combined.length % BYTES_PER_16K_SAMPLE);
  const sampleCount = usableBytes / BYTES_PER_16K_SAMPLE;
  const samples = new Float32Array(sampleCount);

  const scale = 1 / (32768 * 6); // 3 stereo pairs = 6 Int16 values per output sample
  for (let i = 0; i < sampleCount; i++) {
    const base = i * BYTES_PER_16K_SAMPLE;
    const sum =
      combined.readInt16LE(base) +
      combined.readInt16LE(base + 2) +
      combined.readInt16LE(base + 4) +
      combined.readInt16LE(base + 6) +
      combined.readInt16LE(base + 8) +
      combined.readInt16LE(base + 10);
    samples[i] = sum * scale;
  }

  const remainder = usableBytes < combined.length
    ? Buffer.from(combined.subarray(usableBytes))
    : Buffer.alloc(0);

  return { samples, remainder };
}

/**
 * Query Windows for running chrome.exe processes and return root browser PIDs.
 * @returns {Promise<number[]>}
 */
function findChromeRootPids() {
  if (process.platform !== 'win32') {
    return Promise.resolve([]);
  }
  const psCommand = [
    "$p = Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Select-Object ProcessId, ParentProcessId;",
    "if ($p) { $p | ConvertTo-Json -Compress } else { '[]' }",
  ].join(' ');

  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCommand],
      { timeout: 5000 },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        try {
          const text = (stdout || '').trim() || '[]';
          const parsed = JSON.parse(text);
          const list = Array.isArray(parsed) ? parsed : [parsed];
          const normalized = list
            .filter(Boolean)
            .map((item) => ({ pid: item.ProcessId, ppid: item.ParentProcessId }));
          resolve(selectChromeRootPids(normalized));
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );
  });
}

class ChromeAudioCapturer {
  constructor() {
    this.captures = [];
    this.isRunning = false;
    this.mode = 'chrome';
    this.targetPids = [];
    this.errorPollTimer = null;
  }

  /**
   * Start WASAPI loopback capture targeting Chrome (or system fallback if requested).
   * Emits 16kHz mono Float32Array chunks aligned cleanly to multiples of 512 samples.
   * @param {object} options
   * @param {'chrome' | 'system'} [options.mode]
   * @param {(samples: Float32Array) => void} options.onSamples
   * @param {(message: string) => void} [options.onError]
   */
  async start({ mode = 'chrome', onSamples, onError }) {
    this.stop();

    const createProcessor = () => {
      let pcmRemainder = Buffer.alloc(0);
      let floatAccumulator = new Float32Array(0);

      return (chunk) => {
        if (!this.isRunning || !chunk || chunk.length === 0) {
          return;
        }
        const { samples, remainder } = pcm48kStereoTo16kMonoFloat32(chunk, pcmRemainder);
        pcmRemainder = remainder;
        if (samples.length === 0) {
          return;
        }

        const merged = new Float32Array(floatAccumulator.length + samples.length);
        merged.set(floatAccumulator, 0);
        merged.set(samples, floatAccumulator.length);

        const alignedLength = merged.length - (merged.length % VAD_FRAME_SAMPLES);
        if (alignedLength > 0) {
          onSamples(merged.subarray(0, alignedLength));
          floatAccumulator = merged.slice(alignedLength);
        } else {
          floatAccumulator = merged;
        }
      };
    };

    if (mode === 'chrome') {
      const rootPids = await findChromeRootPids();
      if (rootPids.length === 0) {
        throw new Error('Google Chrome is not running. Open a Chrome tab or switch Audio Source to All System Audio.');
      }

      this.isRunning = true;
      this.mode = 'chrome';
      this.targetPids = rootPids;

      try {
        for (const pid of rootPids) {
          const capture = new LoopbackCapture();
          capture.start(pid, createProcessor());
          this.captures.push(capture);
        }
      } catch (err) {
        this.stop();
        throw err;
      }
    } else {
      this.isRunning = true;
      this.mode = 'system';
      this.targetPids = [];

      const capture = new LoopbackCapture();
      try {
        capture.startSystemAudio(createProcessor(), process.pid);
        this.captures.push(capture);
      } catch (err) {
        this.stop();
        throw err;
      }
    }

    this.errorPollTimer = setInterval(() => {
      for (const capture of this.captures) {
        if (capture.lastError) {
          const msg = capture.lastError;
          this.stop();
          if (onError) {
            onError(msg);
          }
          break;
        }
      }
    }, 1000);

    return {
      mode: this.mode,
      pids: [...this.targetPids],
    };
  }

  stop() {
    this.isRunning = false;
    if (this.errorPollTimer) {
      clearInterval(this.errorPollTimer);
      this.errorPollTimer = null;
    }
    const active = this.captures;
    this.captures = [];
    this.targetPids = [];
    for (const capture of active) {
      try {
        capture.stop();
      } catch {
        // Ignore cleanup errors on stop
      }
    }
  }
}

module.exports = {
  VAD_FRAME_SAMPLES,
  selectChromeRootPids,
  formatChromeWindowLabel,
  pcm48kStereoTo16kMonoFloat32,
  findChromeRootPids,
  ChromeAudioCapturer,
};
