# Peachy Karaoke - 开发者文档

欢迎查阅 Peachy Karaoke 的开发者文档。本项目是一个使用 Electron、React 和 TypeScript 构建的桌面应用程序，提供完全离线的高级 AI 音频分离、歌词转录和简谱生成功能。

## 架构说明

应用程序主要分为两个进程：

### 1. 主进程 (`src/main.ts`)
Node.js 后端，负责处理繁重的工作、文件处理和 AI 推理。
- **IPC 桥接：** 通过 `src/preload.ts` 监听来自渲染进程的命令。
- **FFmpeg：** 将用户音频标准化为标准的 WAV 以及供 AI 推理使用的原始 PCM 格式。
- **ESM 模块加载器 (`src/ai/esmLoader.ts`)：** 为 Electron CommonJS 主进程提供原生 ESM 动态导入与兼容 ASAR 打包的路径解析能力。
- **AI 提取伴奏 (`src/ai/separateStems.ts`)：** 在持久化工作进程中缓存 `onnxruntime-node` 会话，在 Windows 上优先启用 **DirectML GPU 加速**（自动回退至 CPU）运行 HTDemucs 分离伴奏与人声，并与非原生视频转码并行执行。
- **本地媒体 HTTP 服务 (`src/main.ts`)：** 在本地回环地址提供分离音轨与视频文件流式传输，支持自动 MIME 识别和 HTTP `Range` (`206 Partial Content`) 请求，实现流畅的 `<video>` 进度跳转。
- **后台处理队列与工作进程 (`src/processingQueue.ts`, `src/processingWorker.ts`)：** 通过独立的 Electron `utilityProcess` 与 FIFO 任务队列执行耗时的 FFmpeg、Demucs、Whisper 和 Basic Pitch 推理任务，确保导入期间主进程、本地媒体服务与渲染界面完全不卡顿。
- **歌曲导入接收 (`src/songProcessing.ts`)：** 校验音频（通过 FFmpeg 支持 MP3、WAV、FLAC、M4A、AAC、OGG、OPUS、WMA、AIFF、ALAC、APE、WV、AC3、MKA、AMR、MP2 等 17 种格式）与视频输入，处理重名提示、复制源文件并立即将任务推入后台工作队列。
- **传统 LRC 提取 (`src/ai/lrcMetadata.ts`)：** 在回退到 AI 转录之前，优先检查同目录 `.lrc` 侧车文件以及音频内嵌 `ffmetadata` 歌词标签。
- **人声音轨 VAD 与哼唱/幻觉过滤 (`src/ai/vocalVad.ts`, `src/ai/lrcPostProcess.ts`)：** 16kHz 人声音轨自适应能量 VAD 配合声学哼唱分类（高频辅音能量比、95 分位过零率、音节能量调制），以及 gzip 压缩比（`> 2.4`）、语速合理性、纯语气词、多语言黑名单和异常语种孤立行裁剪。
- **AI 生成歌词 (`src/ai/generateLRC.ts`)：** 使用 `@huggingface/transformers` v4（默认量化版 `onnx-community/whisper-small`，可选 `tiny` / `base` / `whisper-large-v3-turbo`，本地缓存于 `userData/models`），内置整曲语言自动检测、复用 `encoder_outputs` 的单次编码 `<|nocaptions|>` (`no_speech_prob`) 门控与防循环解码参数（`condition_on_previous_text: false`、`no_repeat_ngram_size: 4`）。
- **GitHub 更新模块 (`src/updater.ts`)：** 打包版本使用 `electron-updater` 对接 GitHub Releases (`TZFC/Kareoke`) 自动下载安装，源码运行环境通过 `git fetch` / `git pull --ff-only` 与自动构建（并回退至 GitHub Releases API）拉取更新，并通过 IPC 实时广播 `update-status` 状态。
- **AI 生成简谱 (`src/ai/generateNMN.ts`, `src/ai/jianpuFormatter.ts`)：** 使用 `@spotify/basic-pitch`（缓存 `GraphModel`，运行于 `@tensorflow/tfjs-backend-wasm`）提取人声主旋律，经大调调号识别、IOI 速度/节拍相位估计、滑音过滤与 4/4 小节量化生成标准简谱（由 `JianpuView.tsx` 排版渲染或解锁文本编辑，并支持通过 `generate-song-nmn` 按需重新生成）。

### 2. 渲染进程 (`src/renderer/App.tsx`)
React 前端，负责 UI 呈现和 Web Audio API 实时音频处理。逻辑被清晰地模块化为多个自定义 Hook：
- **`useAudioContexts`：** 管理观众与耳返 `AudioContext`、基于 Blob 的 SoundTouch `AudioWorklet` 注册以及 `setSinkId` 输出路由。
- **`useAudioDevices`：** 权限探测后立即释放麦克风占用，并监听 `devicechange` 事件实时更新设备列表。
- **`useMicEngine` 与 `utils/micGraph.ts`：** 处理麦克风输入，配备实时 DSP 效果链（Auto-Tune 修音、双二阶滤波器 EQ、按需创建并在归零时立即销毁释放的 Tone.js Freeverb 混响、DynamicsCompressorNode 限幅器），支持持久化于 `global-config.json` 的跨曲复用混响预设。
- **`usePlaybackEngine` 与 `utils/playbackGraph.ts`：** 支持并行离线线程 WAV 解码（`decodeAudioData` + TypedArray 快速回退）、观众与耳返双设备硬件 `outputLatency` 延迟对齐、0 半音自动绕过 SoundTouch、15ms 无爆音路由矩阵交叉淡入淡出，以及拖动/调偏移时不断麦重调度。
- **`usePanelLayout`：** 管理各面板边缘与二维角落拖拽缩放（列宽、中间各行高度及内部左右分割比例），支持双击重置，并将 `panelLayout` 自动持久化保存至 `global-config.json`。
- **`KaraokeStage`、`KaraokeLyricsView`、`MergedScoreView`、`RoutingMatrix` 与 `DeviceSelector`：** 零滚动全视口工作室布局，包含常驻音频设备与麦克风均衡/混响面板、舞台下方实时混音与路由矩阵、右侧独立三标签歌谱面板（默认**歌词 + 简谱**合并视图 / `歌词 (.lrc)` / `简谱`）、三模式舞台切换（`原画视频` / 带描边阴影的 `视频 + 歌词` 叠加 / `卡拉OK歌词`）、基于 `playbackRate` 的平滑 `<video>` 锁相以及按需运行的 `rAF` 循环（空闲零 CPU 占用）。
- **`UpdateButton`：** 顶部栏版本号徽章与交互式更新按钮，触发 `check-for-updates` / `install-update` 并实时展示下载或构建进度。
- **`useSongLibrary`：** 管理文件系统状态和曲库目录。

## 开发环境设置

### 前置要求
- Node.js 18+
- npm 或 yarn

### 安装依赖
```bash
npm install
```

### 本地运行
以开发模式启动 Electron 应用程序，支持 React 热模块替换 (HMR)：
```bash
npm run dev
```

### 构建生产版本
将应用程序打包为 Windows 独立可执行文件：
```bash
npm run build
```

## AI 模型
所有 AI 依赖项均在本地加载运行：
- **Demucs**: 存储于 `node_modules/demucs/htdemucs.onnx`
- **Whisper**: 通过 `transformers.js` 获取或从缓存加载
- **Basic Pitch**: 存储于 `node_modules/@spotify/basic-pitch/model/model.json`

## 自动更新与发布
如需触发新的生产环境发布与自动更新：
1. 更新 `package.json` 中的版本号。
2. 提交并将代码推送到 GitHub。
3. 转到 GitHub 上的 **Actions** 选项卡，选择 **Release** 工作流，然后点击 **Run workflow**。
GitHub Action 将自动构建 NSIS 安装包并作为 GitHub Release 发布。应用程序不仅在启动时自动检查更新，也在顶部栏提供手动**检查更新**按钮。
