# Peachy Karaoke - Developer Documentation

Welcome to the developer documentation for Peachy Karaoke. This project is a desktop application built with Electron, React, and TypeScript that provides advanced AI-driven audio separation, lyrics transcription, and notation generation entirely offline.

## Architecture

The application is structured into two main processes:

### 1. Main Process (`src/main.ts`)
The Node.js backend handles heavy lifting, file processing, and AI inference.
- **IPC Bridge:** Listens for commands from the Renderer via `src/preload.ts`.
- **FFmpeg:** Normalizes user audio to standard WAV and raw PCM formats for AI inference.
- **ESM Module Loader (`src/ai/esmLoader.ts`):** Native ESM dynamic import and ASAR-aware module resolution for loading ESM-only AI packages inside Electron's CommonJS main process.
- **AI Stems (`src/ai/separateStems.ts`):** Uses `demucs` with a cached `onnxruntime-node` session preferring **DirectML GPU execution** on Windows (automatic CPU fallback) to separate audio into Instrumental and Vocal stems, while running non-native video transcoding concurrently.
- **Local Media HTTP Server (`src/main.ts`):** Serves separated audio stems and video files over localhost with MIME detection and HTTP `Range` (`206 Partial Content`) support for smooth `<video>` seeking.
- **Background Processing Queue & Worker (`src/processingQueue.ts`, `src/processingWorker.ts`):** Runs heavy FFmpeg, Demucs, Whisper, and Basic Pitch workloads inside an isolated Electron `utilityProcess` with a FIFO job queue so the Main process, local media server, and Renderer UI never stall during imports.
- **Song Import & Intake (`src/songProcessing.ts`):** Validates audio (17 formats via FFmpeg: MP3, WAV, FLAC, M4A, AAC, OGG, OPUS, WMA, AIFF, ALAC, APE, WV, AC3, MKA, AMR, MP2) and video inputs, handles duplicate prompts, copies source files, and immediately enqueues jobs onto the background worker.
- **Traditional LRC Extraction (`src/ai/lrcMetadata.ts`):** Checks sibling `.lrc` sidecar files and FFmpeg `ffmetadata` embedded lyrics tags before falling back to AI transcription.
- **Vocal-Stem VAD & Humming Rejection (`src/ai/vocalVad.ts`, `src/ai/lrcPostProcess.ts`):** Adaptive energy VAD with acoustic humming/drone classification (high-frequency articulation ratio, 95th-percentile ZCR, syllable RMS modulation) plus gzip compression-ratio (`> 2.4`), speaking-rate, filler-vocalization, blocklist, and cross-script outlier trimming.
- **AI Lyrics (`src/ai/generateLRC.ts`):** Uses `@huggingface/transformers` v4 (`onnx-community/whisper-small` q8 default, plus `tiny`, `base`, and `whisper-large-v3-turbo`, cached locally in `userData/models`) with song-level language detection, per-segment `<|nocaptions|>` (`no_speech_prob`) gating that reuses cached `encoder_outputs` to avoid duplicate encoder passes, and anti-loop decoding (`condition_on_previous_text: false`, `no_repeat_ngram_size: 4`).
- **GitHub Updater (`src/updater.ts`):** Manages `electron-updater` against GitHub Releases (`TZFC/Kareoke`) in packaged builds and `git fetch` / `git pull --ff-only` + rebuild (with GitHub Releases API fallback) in source builds, broadcasting live `update-status` events over IPC.
- **AI Notation (`src/ai/generateNMN.ts`, `src/ai/jianpuFormatter.ts`):** Uses `@spotify/basic-pitch` on `@tensorflow/tfjs-backend-wasm` (with cached `GraphModel`) plus major-key detection, IOI tempo/phase estimation, vocal scoop smoothing, and 4/4 beat-grid quantization to generate standard Jianpu notation (rendered visually by `JianpuView.tsx` or editable as text, with on-demand regeneration via `generate-song-nmn`).

### 2. Renderer Process (`src/renderer/App.tsx`)
The React frontend handles the UI and real-time Web Audio API processing. The logic is cleanly modularized into custom hooks:
- **`useAudioContexts`:** Manages the Audience and Monitor `AudioContext`s, Blob-backed SoundTouch `AudioWorklet` registration, and `setSinkId` output routing.
- **`useAudioDevices`:** Probes audio permissions cleanly and listens to `devicechange` events to keep input/output device lists up to date.
- **`useMicEngine` & `utils/micGraph.ts`:** Processes microphone input with a live DSP chain (Auto-Tune pitch shifter, BiquadFilter EQ, lazy-allocated Tone.js Freeverb disposed immediately at `0` for zero bypass overhead, DynamicsCompressorNode) with reusable global Reverb Profiles persisted in `global-config.json`.
- **`usePlaybackEngine` & `utils/playbackGraph.ts`:** Manages split-stem playback with parallel off-thread WAV decoding (`decodeAudioData` + fast TypedArray fallback), hardware `outputLatency` compensation between Audience and Monitor contexts, automatic SoundTouch bypass at 0 semitones, click-free 15ms routing matrix crossfades, and mic-preserving source rescheduling during seeks/offset changes.
- **`usePanelLayout`:** Manages draggable edge and 2D corner panel resizing across columns, center-row heights, and inner splits, automatically persisting `panelLayout` in `global-config.json` with double-click reset.
- **`KaraokeStage`, `KaraokeLyricsView`, `MergedScoreView`, `RoutingMatrix`, & `DeviceSelector`:** Zero-scroll viewport-locked studio layout with permanent Audio Devices + Mic EQ/Reverb panel, side-by-side Live Mix & Routing Matrix, dedicated 3-tab Lyrics/Score right panel (`Lyrics + Score` default merged view / `Lyrics (.lrc)` / `Jianpu Score`), 3-way stage mode (`video` / `overlay` with outlined+shadowed lyrics / `lyrics`), smooth `playbackRate`-locked `<video>` sync, and playback-gated `rAF` loops (zero idle CPU).
- **`UpdateButton`:** Header version badge and interactive button that triggers `check-for-updates` / `install-update` and reflects live download/build progress.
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
The GitHub Action will automatically build the NSIS installer and publish it as a GitHub Release. The app checks for updates on startup and also provides a manual **Check for Updates** button in the header.
