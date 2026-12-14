# Peachy Karaoke - 开发者文档

欢迎查阅 Peachy Karaoke 的开发者文档。本项目是一个使用 Electron、React 和 TypeScript 构建的桌面应用程序，提供完全离线的高级 AI 音频分离、歌词转录和简谱生成功能。

## 架构说明

应用程序主要分为两个进程：

### 1. 主进程 (`src/main.ts`)
Node.js 后端，负责处理繁重的工作、文件处理和 AI 推理。
- **IPC 桥接：** 通过 `src/preload.ts` 监听来自渲染进程的命令。
- **FFmpeg：** 将用户音频标准化为标准的 WAV 以及供 AI 推理使用的原始 PCM 格式。
- **ESM 模块加载器 (`src/ai/esmLoader.ts`)：** 为 Electron CommonJS 主进程提供原生 ESM 动态导入与兼容 ASAR 打包的路径解析能力。
- **AI 提取伴奏 (`src/ai/separateStems.ts`)：** 使用 `demucs` 包加载 ONNX HTDemucs 模型，将音频分离为伴奏和人声轨。
- **本地媒体 HTTP 服务 (`src/main.ts`)：** 在本地回环地址提供分离音轨与视频文件流式传输，支持自动 MIME 识别和 HTTP `Range` (`206 Partial Content`) 请求，实现流畅的 `<video>` 进度跳转。
- **歌曲导入与处理 (`src/songProcessing.ts`)：** 支持音频与视频输入，为非浏览器原生视频容器生成兼容 MP4 副本，并编排传统 LRC 检测、FFmpeg 提取、Demucs 音轨分离、Whisper 歌词生成与 Basic Pitch 简谱提取。
- **传统 LRC 提取 (`src/ai/lrcMetadata.ts`)：** 在回退到 AI 转录之前，优先检查同目录 `.lrc` 侧车文件以及音频内嵌 `ffmetadata` 歌词标签。
- **人声音轨 VAD 与后处理 (`src/ai/vocalVad.ts`)：** 在 16kHz 人声音轨上运行自适应能量人声活动检测（并在 22 秒内按气息低谷切分），同时过滤 Whisper 幻觉与重复循环文本。
- **AI 生成歌词 (`src/ai/generateLRC.ts`)：** 使用 `@xenova/transformers`（默认量化版 `Xenova/whisper-base`，可选 `tiny` / `small`，本地缓存于 `userData/models`）逐段转录人声短语并生成带精准时间轴的 `.lrc` 文本。
- **AI 生成简谱 (`src/ai/generateNMN.ts`)：** 使用 `@spotify/basic-pitch` 配合本地文件系统 TFJS `IOHandler` 评估 22050Hz 单声道人声轨，提取 MIDI 音高并将其映射到简谱记号。

### 2. 渲染进程 (`src/renderer/App.tsx`)
React 前端，负责 UI 呈现和 Web Audio API 实时音频处理。逻辑被清晰地模块化为多个自定义 Hook：
- **`useAudioContexts`：** 管理观众与耳返 `AudioContext`、基于 Blob 的 SoundTouch `AudioWorklet` 注册以及 `setSinkId` 输出路由。
- **`useAudioDevices`：** 权限探测后立即释放麦克风占用，并监听 `devicechange` 事件实时更新设备列表。
- **`useMicEngine` 与 `utils/micGraph.ts`：** 处理麦克风输入，配备实时 DSP 效果链（Auto-Tune 修音、双二阶滤波器 EQ、Tone.js Freeverb 混响、DynamicsCompressorNode 限幅器）及完整资源回收。
- **`usePlaybackEngine` 与 `utils/playbackGraph.ts`：** 管理分离音轨（人声与伴奏）的播放、实时 SoundTouch 变调、音频路由矩阵切换及监听偏移调度。播放进度通过 `MutableRefObject` 跟踪，实现 60fps 流畅更新。
- **`useConfigSync`：** 防抖并持久化保存用户的配置更改至本地磁盘。
- **`KaraokeStage`、`KaraokeLyricsView` 与 `utils/karaokeLyrics.ts`：** 提供演唱舞台视图，支持视频源的原画视频 / 卡拉OK歌词切换、静音 `<video>` 与 `currentTimeRef` 同步、匀速白转蓝逐字染色、可配置预告行数 **N**、长停顿收缩倒计时条以及全屏模式。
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
GitHub Action 将自动构建 NSIS 安装包并作为 GitHub Release 发布。应用程序启动时会自动检查更新。
