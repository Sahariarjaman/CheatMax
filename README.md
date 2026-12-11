# CheatMax — Conversation Assistant

A lightweight, floating glassmorphic desktop overlay powered exclusively by **OpenRouter** (`:free` models with an explicit `models` fallback array and `429` retry handling) and **offline local Speech-to-Text** (Silero VAD + quantized `whisper-tiny.en`).

## Features
- **Experienced Practitioner Voice in Any Field**: Responds in brief (1–3 sentence), simple, natural first-person language from the perspective of someone with 10+ years of hands-on experience—automatically adapting to any topic or pinned to a specific domain via the **Field lens** bar (`Auto`, `Software Engineering`, `Business & Finance`, `Cooking & Coffee`, `Fitness & Health`, etc.).
- **6 Conversation Vibes**: `Natural`, `Insider` (rules of thumb & common traps), `Witty`, `Facts`, `Simple`, and `Follow-ups`.
- **OpenRouter Ultra-Fast Free Routing & Resilience**: Primary model `nvidia/nemotron-3.5-super-vl:free` with `reasoning: { enabled: false }` (~0.5–1.5s replies) and automatic `models` fallback (`nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`), automatic minimal-reasoning fallback if you select a reasoning-mandatory model, `429`/`5xx` fast retry + 4.5s header timeout, and a **Quota** check button in Settings.
- **Floating Glassmorphic HUD & Click-Through Ghost Mode**:
  - Frameless, always-on-top, draggable, resizable, and opacity-adjustable (`35%–100%`).
  - **Screen-Share Protection**: Uses Electron's `setContentProtection` (`WDA_EXCLUDEFROMCAPTURE` on Windows).
  - **Click-Through Mode (`Ctrl+Shift+T` or cursor icon)**: Mouse clicks pass through the HUD to windows underneath (hovering the cursor icon or pressing `Ctrl+Shift+T` toggles it back).
  - **Global Toggle Hotkey**: `Alt+Space` (falls back to `Ctrl+Shift+Space` if taken) or tray icon.
- **Free Offline Voice & Call Audio**:
  - **Global Push-to-Talk (`Ctrl+Shift+M` or `Ctrl+M` / Mic button)**: Works even when the HUD isn't focused; transcribes locally via quantized `onnx-community/whisper-tiny.en` in a Web Worker (~40MB downloaded once and cached in Browser CacheStorage).
  - **Live Chrome Browser Audio with Silero VAD (Headphones button)**: Targets Chrome's process tree directly via Windows WASAPI process loopback (`loopback-capture`) so non-Chrome apps and system notifications are ignored, downsamples 48kHz stereo PCM to 16kHz mono for **Silero VAD v5**, and transcribes locally for free (with an optional All System Audio mode in Settings). Let call participants know when live transcription is active.

## Quick Start
1. Install dependencies:
   ```powershell
   npm install
   ```
2. Run the app:
   ```powershell
   npm start
   ```
3. Click the gear icon (Settings) to add your OpenRouter key from `https://openrouter.ai/keys` (or set `$env:OPENROUTER_API_KEY`).

## Tests & Smoke Check
```powershell
npm test
npx electron . --smoke-test
```
