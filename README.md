# CheatMax

> *Just a totally average desktop overlay for harmlessly pranking your friends by sounding suspiciously qualified in an interview — or casually acting like you've spent ten years perfecting espresso, distributed caching, and used-car inspections.*

**CheatMax** is a lightweight, glassmorphic Windows desktop HUD built with Electron. It pairs ultra-fast OpenRouter `:free` models with **100% free, offline speech-to-text** (Silero VAD v5 + quantized `whisper-tiny.en`) and **Chrome-only WASAPI loopback audio capture**—giving you brief, natural, first-person talking points in seconds while staying invisible during screen shares.

---

## Table of Contents
- [Why CheatMax Exists](#why-cheatmax-exists)
- [Key Capabilities](#key-capabilities)
- [Installation & Setup](#installation--setup)
- [User Guide](#user-guide)
  - [1. Add Your OpenRouter Key](#1-add-your-openrouter-key)
  - [2. Pick a Vibe & Set Your Field Lens](#2-pick-a-vibe--set-your-field-lens)
  - [3. Ask by Typing, Push-to-Talk, or Live Call Audio](#3-ask-by-typing-push-to-talk-or-live-call-audio)
  - [4. Go Full Ghost Mode (Stealth & Click-Through)](#4-go-full-ghost-mode-stealth--click-through)
  - [5. Tune Speed & Fallback Models](#5-tune-speed--fallback-models)
- [Keyboard Shortcuts & Controls](#keyboard-shortcuts--controls)
- [Architecture & Under the Hood](#architecture--under-the-hood)
- [Configuration & Storage](#configuration--storage)
- [Testing & Verification](#testing--verification)
- [Honest Caveats](#honest-caveats)

---

## Why CheatMax Exists

Most AI overlays sound like they are reading a Wikipedia article aloud through a megaphone:

> *"Sure! Great question! Here are 7 key considerations regarding sour espresso..."*

Nobody talks like that to their friends, and nobody buys it in a mock interview. CheatMax enforces a strict **experienced practitioner persona**—every reply is **1 to 3 short, plain-English sentences in the first person** (`"I've"`, `"I'd"`, `"in my experience"`), stripped of markdown bullets, fluff, and robotic intros so you can actually glance at it and speak naturally without pausing like you're buffering.

---

## Key Capabilities

- **First-Person Expert Voice (`prompts.js`)**: Automatically detects the topic—or locks to a chosen specialty via the **Field lens** bar—and answers like someone with 10+ years of lived, hands-on experience. Zero textbook definitions, zero lists.
- **6 Conversational Vibes**: Switch on the fly between `Natural`, `Insider`, `Witty`, `Facts`, `Simple`, and `Follow-ups`.
- **Fast Free-Tier OpenRouter Routing**:
  - Defaults to `nvidia/nemotron-3.5-super-vl:free` with `reasoning: { enabled: false }` for snappy replies (~0.5–1.5s).
  - Explicit `models` fallback chain (`nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`) plus automatic `429`/`5xx` fast retry and 4.5s header timeout.
  - Automatic retry with minimal reasoning if you manually select a reasoning-mandatory model.
- **Offline Voice & Chrome Tab Listening (Zero STT Cost)**:
  - **Chrome Process Loopback (`loopback-capture`)**: Targets Chrome's root `chrome.exe` process tree via Windows WASAPI loopback so system dings, Spotify, and unrelated apps don't trigger fake transcripts. (Includes an **All System Audio** fallback in Settings.)
  - **Silero VAD v5 + Whisper Tiny (`whisper-tiny.en`)**: Downsamples 48kHz stereo PCM to 16kHz mono for local speech detection and runs quantized Whisper inside a Web Worker (~40MB cached locally after first run).
  - **Anti-Interruption Turn Buffer**: Waits **450ms** after a finished sentence or **1600ms** if the speaker trails off mid-thought (trailing conjunctions/fillers like `"because"`, `"and"`, `"uh"`), preventing premature half-question replies.
- **Stealth HUD Controls**:
  - **Screen-Share Protection**: Enabled by default via Electron `setContentProtection(true)` (`WDA_EXCLUDEFROMCAPTURE` on Windows), hiding the overlay from Discord, OBS, Meet/Zoom screen captures.
  - **Taskbar & `Alt+Tab` Stealth**: Uses `skipTaskbar` and Electron's `toolbar` window type so the HUD doesn't advertise itself in your taskbar or window switcher.
  - **Click-Through Ghost Mode (`Ctrl+Shift+T`)**: Lets your mouse click straight through the transparent overlay onto the window underneath.

---

## Installation & Setup

### Prerequisites
- **OS**: Windows 10/11 recommended (required for `WDA_EXCLUDEFROMCAPTURE` screen-share exclusion and Windows WASAPI process-tree loopback).
- **Runtime**: Node.js 18+ and npm.
- **API Key**: A free [OpenRouter API key](https://openrouter.ai/keys) (no paid credits required when using `:free` models).

### Clone & Launch
```powershell
git clone https://github.com/Sahariarjaman/CheatMax.git
cd CheatMax
npm install
npm start
```

> **Note on first voice use:** The very first time you click the **Mic** or **Headphones** button with Local Whisper enabled, CheatMax downloads ~40MB of quantized `whisper-tiny.en` model weights once and stores them in local browser cache. After that, transcription works offline at zero API cost.

---

## User Guide

### 1. Add Your OpenRouter Key
1. Click the **Gear** icon in the top-right header (or click **Configure** on the setup banner).
2. Paste your OpenRouter API key (`sk-or-v1-...`).
   - *Alternative:* Set `$env:OPENROUTER_API_KEY` before running `npm start`.
3. Click **Quota** to verify your key status, free-tier limits, and active rate limits.
4. Click **Save Changes**. Your settings are stored locally outside the project directory (never in the repo).

### 2. Pick a Vibe & Set Your Field Lens
- **Vibe Chips**: Click any pill right below the header before asking:
  - `Natural` — Warm, grounded everyday conversation.
  - `Insider` — Hard-earned rules of thumb, shortcuts, and common traps.
  - `Witty` — Dry, seasoned humor without trying too hard.
  - `Facts` — One sharp, surprising practical detail you've seen in real life.
  - `Simple` — Ultra-simple coffee-table explanation, zero jargon.
  - `Follow-ups` — Quick take plus one natural follow-up question to keep the conversation moving.
- **Field Lens**: Leave it on `auto` to let CheatMax infer the domain from the question, or type/pick a lens (`Software Engineering`, `Business & Finance`, `Cooking & Coffee`, `Fitness & Health`, `Cars & Mechanics`, `Photography & Film`, `Science & Tech`, or literally anything you type) so every reply comes from a decade in that exact trade.

### 3. Ask by Typing, Push-to-Talk, or Live Call Audio
You have three ways to feed CheatMax a question or topic:

1. **Type Directly**: Focus the HUD (`Alt+Space`), type your prompt, and press `Enter` (or click a starter chip on an empty feed).
2. **Global Push-to-Talk (`Ctrl+Shift+M`)**: Press `Ctrl+Shift+M` from *any* application to start recording your mic, speak, and press `Ctrl+Shift+M` again to transcribe and auto-send. (`Ctrl+M` also works when the HUD is focused.)
3. **Live Chrome Browser Audio (Headphones icon)**:
   - Open your Google Meet, Discord web, Zoom web, or YouTube tab in Google Chrome.
   - Click the **Headphones** icon in the CheatMax header.
   - Spoken phrases from Chrome tabs appear in the live transcript strip:
     - **Manual mode (default):** Click any transcribed line to immediately generate a reply for it.
     - **Hands-free Auto-reply:** Check **Auto-reply** in the transcript strip to automatically send completed questions/thoughts once the speaker finishes talking. *(Heads-up: be polite and notify call participants when live transcription is enabled.)*

### 4. Go Full Ghost Mode (Stealth & Click-Through)
- **Screen-Share Shield (Shield icon)**: Active by default (`Hide from Screen Share` checked in Settings). Test it safely before a call by sharing your screen in Discord/OBS/Meet and confirming CheatMax disappears in the preview.
- **Taskbar & `Alt+Tab` Hiding**: Controlled via `Hide from Taskbar & Alt+Tab` in Settings (enabled by default). When hidden, recover or toggle CheatMax anytime via the **system tray icon** or `Alt+Space`.
- **Click-Through Ghost Mode (`Ctrl+Shift+T`)**: Locks clicks *through* the HUD onto your browser, IDE, or game behind it—while keeping the **Cursor** icon in the header interactive on hover so you can still toggle it off without touching the keyboard.
- **Transparency**: Dial **HUD Opacity** between `35%` and `100%` in Settings so it blends right into your wallpaper or dark-mode editor.

### 5. Tune Speed & Fallback Models
- If a free OpenRouter model rate-limits (`429`) or stalls past 4.5s, CheatMax automatically rotates through your **Fallback Models** list (up to 3 models total: `primary` + 2 backups).
- Defaults prioritize lowest latency (`nvidia/nemotron-3.5-super-vl:free`, `nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`).
- Prefer higher-accuracy cloud transcription over local Whisper? Switch **Voice Transcription Engine** to `Cloud STT (OpenRouter Whisper)` in Settings (uses `openai/whisper-large-v3` by default).

---

## Keyboard Shortcuts & Controls

### Hotkeys
| Shortcut | Fallback (if taken) | Action |
| :--- | :--- | :--- |
| `Alt+Space` | `Ctrl+Shift+Space`, `Alt+Shift+Space` | Show / hide the CheatMax HUD globally |
| `Ctrl+Shift+M` | `Alt+Shift+M` | Global Push-to-Talk mic toggle (works unfocused) |
| `Ctrl+M` | — | Toggle mic while CheatMax is focused |
| `Ctrl+Shift+T` | `Alt+Shift+T` | Toggle Click-Through Ghost Mode |
| `Enter` / `Shift+Enter` | — | Send prompt / Insert newline |
| `Esc` | — | Close Settings drawer, or hide HUD |

### Header Buttons
| Icon | Control | Behavior |
| :--- | :--- | :--- |
| **Headphones** | Chrome Audio Listen | Toggle WASAPI Chrome loopback + Silero VAD live transcript |
| **Cursor** | Click-Through Mode | Toggle mouse pass-through (stays clickable on hover even when active) |
| **Shield** | Screen-Share Protection | Toggle `WDA_EXCLUDEFROMCAPTURE` display affinity |
| **Trash** | Clear Feed | Cancel active stream (if any) and reset conversation history |
| **Gear** | Settings | Open configuration drawer (API key, models, hotkeys, opacity, stealth) |
| **X** | Hide HUD | Hide window to tray (`Alt+Space` or tray click brings it back) |

---

## Architecture & Under the Hood

```text
CheatMax/
├── src/
│   ├── main/
│   │   ├── main.js          # Electron BrowserWindow, stealth flags, tray, shortcuts, localhost static server
│   │   ├── preload.js       # Context-isolated IPC bridge (no nodeIntegration)
│   │   ├── openrouter.js    # Streaming SSE client, fallback array, 429 retry, minimal-reasoning fallback
│   │   ├── prompts.js       # Experienced first-person system instructions & vibe tones
│   │   ├── chrome-audio.js  # Windows WASAPI Chrome root-PID loopback + 48k->16k PCM box-filter downsampler
│   │   └── settings.js      # Defaults, validation, opacity clamping, local JSON persistence
│   └── renderer/
│       ├── index.html       # Glassmorphic HUD & Settings drawer markup (strict CSP)
│       ├── styles.css       # Frosted dark glass UI styling
│       ├── app.js           # Silero VAD integration, audio queue, click-through & streaming UI
│       ├── stt-worker.js    # Web Worker running quantized onnx-community/whisper-tiny.en
│       └── turn-buffer.js   # Sentence completion heuristic (450ms vs 1600ms grace window)
└── test/
    ├── chrome-audio.test.js # PID tree selection & 48k->16k PCM resampling tests
    ├── openrouter.test.js   # SSE parsing, fallback chain, & 429 retry-delay tests
    ├── prompts.test.js      # Persona & field-lens prompt assertions
    └── turn-buffer.test.js  # Incomplete-utterance merging & grace-delay tests
```

---

## Configuration & Storage

- **Persisted File**: `%APPDATA%\CheatMax\settings.json` (on Windows: `C:\Users\<you>\AppData\Roaming\CheatMax\settings.json`).
- **Environment Variable Override**: `OPENROUTER_API_KEY` is read automatically if no key is saved in `settings.json`.
- **Default Settings**:
  - `openrouterModel`: `nvidia/nemotron-3.5-super-vl:free`
  - `openrouterFallbackModels`: `nvidia/nemotron-3.5-lightning:free, nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`
  - `sttEngine`: `local` | `audioSource`: `chrome` | `field`: `auto` | `vibe`: `natural`
  - `hideFromCapture`: `true` | `alwaysOnTop`: `true` | `skipTaskbar`: `true` | `opacity`: `0.92`

---

## Testing & Verification

Run the unit test suite (`node:test`) and headless Electron smoke check:

```powershell
npm test
npx electron . --smoke-test
```

`--smoke-test` boots the local static asset server, loads settings, verifies IPC/window initialization without opening a visible window, prints `SMOKE_TEST_OK`, and exits cleanly.

---

## Honest Caveats

- **Windows-First Stealth & Loopback**: `WDA_EXCLUDEFROMCAPTURE` and `loopback-capture` Chrome process-tree capture are Windows capabilities. On other OSes, system stealth and Chrome loopback won't magically manifest out of thin air.
- **Physics Still Applies**: Screen-share protection hides the window from software screen capture (`Discord`, `OBS`, `Meet`). It will not hide your screen from someone standing behind your chair or squinting at the reflection in your glasses.
- **No Built-In Mind Reading**: It only knows what you type, say into Push-to-Talk, or play through Chrome audio—so don't whisper into a muted mic and blame the AI.

---

*Built with Electron, OpenRouter, Silero VAD, and quantized Whisper. MIT Licensed.*
