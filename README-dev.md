# Peachy Karaoke - Developer Documentation

Welcome to the developer documentation for Peachy Karaoke. This project is a desktop application built with Electron, React, and TypeScript that provides advanced AI-driven audio separation, lyrics transcription, and notation generation entirely offline.

## Architecture

The application is structured into two main processes:

### 1. Main Process (`src/main.ts`)
The Node.js backend handles heavy lifting, file processing, and AI inference.
- **IPC Bridge:** Listens for commands from the Renderer via `src/preload.ts`.
- **FFmpeg:** Normalizes user audio to standard WAV and raw PCM formats for AI inference.
- **ESM Module Loader (`src/ai/esmLoader.ts`):** Native ESM dynamic import and ASAR-aware module resolution for loading ESM-only AI packages inside Electron's CommonJS main process.
- **AI Stems (`src/ai/separateStems.ts`):** Uses the `demucs` package to load the ONNX HTDemucs model and separate the audio into Instrumental and Vocal stems.
- **Local Media HTTP Server (`src/main.ts`):** Serves separated audio stems and video files over localhost with MIME detection and HTTP `Range` (`206 Partial Content`) support for smooth `<video>` seeking.
- **Song Import & Processing (`src/songProcessing.ts`):** Supports audio and video inputs, prepares browser-compatible MP4 copies for non-native video containers, and orchestrates traditional LRC lookup, FFmpeg extraction, Demucs stem separation, Whisper LRC generation, and Basic Pitch notation extraction.
- **Traditional LRC Extraction (`src/ai/lrcMetadata.ts`):** Checks sibling `.lrc` sidecar files and FFmpeg `ffmetadata` embedded lyrics tags before falling back to AI transcription.
- **Vocal-Stem VAD & Post-Processing (`src/ai/vocalVad.ts`):** Adaptive energy Voice Activity Detection on 16kHz vocal stems (with breath-valley splitting under 22s and Whisper hallucination/loop filtering).
- **AI Lyrics (`src/ai/generateLRC.ts`):** Uses `@xenova/transformers` (quantized `Xenova/whisper-base` by default, with `tiny` and `small` options, cached locally in `userData/models`) to transcribe each active vocal phrase into time-synced `.lrc` text.
- **AI Notation (`src/ai/generateNMN.ts`):** Uses `@spotify/basic-pitch` with a local filesystem TFJS `IOHandler` to evaluate 22050Hz mono vocal audio and map extracted MIDI pitches to Jianpu notation.

### 2. Renderer Process (`src/renderer/App.tsx`)
The React frontend handles the UI and real-time Web Audio API processing. The logic is cleanly modularized into custom hooks:
- **`useAudioContexts`:** Manages the Audience and Monitor `AudioContext`s, Blob-backed SoundTouch `AudioWorklet` registration, and `setSinkId` output routing.
- **`useAudioDevices`:** Probes audio permissions cleanly and listens to `devicechange` events to keep input/output device lists up to date.
- **`useMicEngine` & `utils/micGraph.ts`:** Processes microphone input with a live DSP chain (Auto-Tune pitch shifter, BiquadFilter EQ, Tone.js Freeverb, DynamicsCompressorNode) with full resource cleanup.
- **`usePlaybackEngine` & `utils/playbackGraph.ts`:** Manages split-stem playback, real-time SoundTouch pitch-shifting, routing matrix updates, and vocal monitoring offset scheduling. Playhead position is tracked via `MutableRefObject` for 60fps UI updates without React re-render overhead.
- **`useConfigSync`:** Debounces and persists user configuration overrides to disk.
- **`KaraokeStage`, `KaraokeLyricsView`, & `utils/karaokeLyrics.ts`:** Renders the stage viewport with Original Video / Karaoke Lyrics toggle for video inputs, muted `<video>` sync against `currentTimeRef`, uniform-speed white-to-blue token fill, configurable upcoming **N** lines, shrinking long-pause countdown bar, and fullscreen mode.
- **`useSongLibrary`:** Manages the file system state and library catalog.

## Development Setup

### Prerequisites
- Node.js 18+
- npm or yarn

### Installation
```bash
npm install
```

### Running Locally
To start the Electron application in development mode with Hot-Module Replacement (HMR) for React:
```bash
npm run dev
```

### Building for Production
To package the application into a standalone executable for Windows:
```bash
npm run build
```

## AI Models
All AI dependencies are loaded locally.
- **Demucs**: Stored in `node_modules/demucs/htdemucs.onnx`
- **Whisper**: Fetched or loaded from cache via `transformers.js`
- **Basic Pitch**: Stored in `node_modules/@spotify/basic-pitch/model/model.json`

## Releases and Automated Updates
To trigger a new production release and auto-update:
1. Update the version number in `package.json`.
2. Commit and push your changes to GitHub.
3. Go to the **Actions** tab on GitHub, select the **Release** workflow, and click **Run workflow**.
The GitHub Action will automatically build the NSIS installer and publish it as a GitHub Release. The app will check for updates on startup.
