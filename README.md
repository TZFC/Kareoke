# Peachy Karaoke

Welcome to **Peachy Karaoke**, the ultimate completely offline, AI-powered karaoke application. Simply drag and drop your favorite songs into the app, and Peachy will automatically separate the vocals, extract the lyrics, and generate musical notation—all right on your machine!

![Peachy Karaoke](media/screenshot.png)

## Features

### 🎙️ AI Audio & Video Separation (GPU-Accelerated)
Peachy Karaoke features the state-of-the-art **Demucs** AI model built right in, accelerated via **DirectML GPU execution** on Windows (with automatic CPU fallback) and cached across imports.
Drop any audio (`.mp3`, `.wav`, `.flac`, `.m4a`, `.aac`, `.ogg`, `.opus`, `.wma`, `.aiff`, `.aif`, `.alac`, `.ape`, `.wv`, `.ac3`, `.mka`, `.amr`, `.mp2`) or video (`.mp4`, `.webm`, `.mov`, `.mkv`, `.avi`, `.m4v`, `.flv`, `.wmv`) file into the app to automatically extract and separate the instrumental backing track from the vocals.

### 🎬 Studio Layout & Karaoke Stage
- **Resizable Zero-Scroll Studio Workspace:** Compact header bar, full scrollable song library on the left, always-visible Stage + Transport + permanent Audio Devices & Mic/Reverb panel + Live Mix & Routing Matrix in the center, and a dedicated 3-tab right panel (**Lyrics + Score** default merged songbook view, **Lyrics (.lrc)**, **Jianpu Score**). Drag any panel edge or corner to resize (double-click to reset); layout dimensions are saved automatically.
- **Original Video / Video + Lyrics / Karaoke Toggle:** For video imports, switch seamlessly between playing the synchronized original video (smooth `playbackRate`-locked sync), **Video + Lyrics** (overlaid karaoke lyrics with crisp dark border and drop shadow for readability), and the standalone **Karaoke Lyrics** view. Audio-only songs automatically use the Karaoke Lyrics render.
- **Smooth-Scrolling Word-Synced Lyrics:** Displays 2 past lines, the current line, and a configurable number (**N**) of upcoming lines with uniform typography (no line jumping or re-wrapping), smoothly gliding each line into place while sweeping from white (not sung yet) to blue (already sung).
- **Countdown Cue Bar:** Automatically displays a shrinking countdown bar during long intros or instrumental pauses so the singer knows exactly when to start the next line.
- **Vocal & Video Lead Offsets:** Shift the guide vocal early to compensate for reactive singing delay, and pull video playback ahead so burned-in MV lyrics appear early.
- **Right-Pane Lyrics Editor & Edit Lock:** Edit `.lrc` lyrics live with a built-in Edit Lock toggle to prevent accidental changes while singing.
- **Fullscreen Stage:** Expand the video or karaoke lyrics view to fullscreen for a true KTV experience.

### 📜 AI & Traditional Lyrics Generation (.lrc)
No lyrics? No problem. When importing a song, Peachy first checks for an existing sidecar `.lrc` file or embedded synchronized lyrics tag. If none is found, it runs adaptive Voice Activity Detection (VAD) and acoustic humming rejection on the isolated **vocal stem** to skip silent breaks and closed-mouth humming, then transcribes articulated vocal phrases with quantized **Whisper** (`Small` default, plus `Tiny`, `Base`, and **`Large v3 Turbo`**) using `<|nocaptions|>` gating, song-level language detection, and compression-ratio / filler hallucination trimming. You can switch models or languages and regenerate LRC anytime directly from the Lyrics panel.

### 🎵 AI Musical Notation (Jianpu)
Whether you are practicing pitch or learning a song, Peachy uses **Spotify Basic Pitch** to detect the song's key (`1 = D`), tempo (`♩=80`), and 4/4 beat grid from the vocal stem, converting the lead melody into authentic **Jianpu (Numbered Musical Notation)** with single/double duration underlines (`4_`, `4__`), augmentation dots (`5.`), sustain dashes (`2 -`), rests (`0`), octave dots above/below (`5̇`, `5̣`), and barlines (`|`). View it as a formatted sheet or unlock to edit text, and click **Generate Score (AI)** anytime to regenerate from the vocal stem.

### 🎛️ Real-Time DSP Microphone Processing
- **Hardware Routing Matrix:** Route your microphone independently to your headphones (Monitor) or your main speakers (Audience).
- **Live Reverb, Reusable Profiles & True Bypass:** Apply algorithmic reverb (with Room Size and Dampening), save and reuse custom Reverb Profiles across all songs, or click **Reset** to set reverb to `0` and completely skip/dispose reverb DSP processing for lower CPU and latency.
- **Real-Time Pitch Correction:** Auto-tune snaps your vocal pitch to key with zero latency.
- **Audio Limiter:** Built-in Dynamics Compressor protects against digital clipping and distortion when singing loudly.
- **Pitch & Volume Control:** Pitch-shift and volume-control the instrumental and vocal tracks—with a toggle to link both pitch shifts together or adjust them independently.
- **Low-Latency Hardware Sync & Zero-Dropout Seeking:** Automatically aligns Audience and Monitor hardware `outputLatency`, bypasses SoundTouch DSP at 0 semitones for zero extra latency, and keeps the live microphone active while scrubbing or adjusting offsets.
- **Hot-Plug Device Detection:** Automatically refreshes available microphones, speakers, and headphones when audio hardware is connected or disconnected.

### 🎨 Dynamic Theme
- **System Integrated:** Automatically switches between Dark and Light mode based on your Windows OS preference.

### 💾 Persistent Configuration & One-Click GitHub Updates
- **Per-Song Memory:** Once you dial in the perfect pitch shift, reverb setting, or lyric offset for a song, Peachy remembers it automatically.
- **In-App Update Button:** Click **Check for Updates** in the header bar at any time to pull the latest version from GitHub (auto-downloads and installs GitHub Releases on packaged builds, or pulls and rebuilds from `origin/main` when running from source).

## Getting Started

1. **Launch the App:** Open Peachy Karaoke.
2. **Add Music or Video:** Drag and drop any supported audio (`.mp3`, `.wav`, `.flac`, `.m4a`, `.aac`, `.ogg`, `.opus`, `.wma`, `.aiff`, `.ape`, etc.) or video (`.mp4`, `.webm`, `.mov`, `.mkv`, `.avi`, etc.) file directly into the application window.
3. **Sing While AI Works in the Background:** Imports run asynchronously in a dedicated background worker process with a compact progress bar and checkpoints (**Vocal Separation** → **Lyrics**), so you can keep browsing and singing existing songs without any stutter.
4. **Sing!:** Select your Microphone from the dropdown menu, adjust your reverb, and enjoy!

## System Requirements
- Windows 10 / 11
- At least 4GB of RAM (8GB+ recommended for faster AI processing)
- No internet connection required! All AI processing is 100% offline.

