export const parseWavToAudioBuffer = (arrayBuffer: ArrayBuffer, context: AudioContext): AudioBuffer => {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 44) {
    throw new Error('WAV file is too small or corrupted.');
  }

  const readTag = (offset: number) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );

  if (readTag(0) !== 'RIFF' || readTag(8) !== 'WAVE') {
    throw new Error('Invalid WAV header (missing RIFF/WAVE).');
  }

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const chunkId = readTag(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkBody = offset + 8;

    if (chunkId === 'fmt ' && chunkBody + 16 <= view.byteLength) {
      audioFormat = view.getUint16(chunkBody, true);
      numChannels = view.getUint16(chunkBody + 2, true);
      sampleRate = view.getUint32(chunkBody + 4, true);
      bitsPerSample = view.getUint16(chunkBody + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkBody;
      dataSize = Math.min(chunkSize, view.byteLength - chunkBody);
      break;
    }

    // RIFF chunks are padded to an even byte boundary
    offset = chunkBody + chunkSize + (chunkSize % 2);
  }

  if (numChannels <= 0 || sampleRate <= 0 || bitsPerSample <= 0 || dataOffset < 0 || dataSize <= 0) {
    throw new Error('WAV file is missing valid fmt or data chunks.');
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameSize = bytesPerSample * numChannels;
  const samplesPerChannel = Math.floor(dataSize / frameSize);
  if (samplesPerChannel <= 0) {
    throw new Error('WAV file contains zero audio samples.');
  }

  window.electronAPI.log(
    'info',
    `parseWav: format=${audioFormat}, channels=${numChannels}, sampleRate=${sampleRate}, bits=${bitsPerSample}, samples/ch=${samplesPerChannel}`
  );

  const audioBuffer = context.createBuffer(numChannels, samplesPerChannel, sampleRate);

  // Fast TypedArray deinterleave for aligned 16-bit PCM and 32-bit float WAVs
  if (audioFormat === 1 && bitsPerSample === 16 && dataOffset % 2 === 0) {
    const pcm = new Int16Array(arrayBuffer, dataOffset, samplesPerChannel * numChannels);
    const inv = 1 / 32768;
    for (let ch = 0; ch < numChannels; ch++) {
      const channelData = audioBuffer.getChannelData(ch);
      for (let i = 0, p = ch; i < samplesPerChannel; i++, p += numChannels) {
        channelData[i] = pcm[p] * inv;
      }
    }
    return audioBuffer;
  }

  if (audioFormat === 3 && bitsPerSample === 32 && dataOffset % 4 === 0) {
    const pcm = new Float32Array(arrayBuffer, dataOffset, samplesPerChannel * numChannels);
    for (let ch = 0; ch < numChannels; ch++) {
      const channelData = audioBuffer.getChannelData(ch);
      for (let i = 0, p = ch; i < samplesPerChannel; i++, p += numChannels) {
        channelData[i] = pcm[p];
      }
    }
    return audioBuffer;
  }

  for (let ch = 0; ch < numChannels; ch++) {
    const channelData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < samplesPerChannel; i++) {
      const byteIndex = dataOffset + i * frameSize + ch * bytesPerSample;
      if (audioFormat === 3 && bitsPerSample === 32) {
        channelData[i] = view.getFloat32(byteIndex, true);
      } else if (bitsPerSample === 16) {
        channelData[i] = view.getInt16(byteIndex, true) / 32768;
      } else if (bitsPerSample === 32) {
        channelData[i] = view.getInt32(byteIndex, true) / 2147483648;
      } else if (bitsPerSample === 24) {
        const sampleVal =
          view.getUint8(byteIndex) |
          (view.getUint8(byteIndex + 1) << 8) |
          (view.getInt8(byteIndex + 2) << 16);
        channelData[i] = sampleVal / 8388608;
      }
    }
  }

  return audioBuffer;
};

export const loadAudioBuffer = async (filePath: string, context: AudioContext): Promise<AudioBuffer> => {
  const url = `http://127.0.0.1:42899/?path=${encodeURIComponent(filePath)}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP error ${response.status} for ${filePath}`);
  const arrayBuffer = await response.arrayBuffer();

  // Prefer Chromium's native C++ off-main-thread decoder (also pre-resamples to AudioContext rate);
  // fall back to fast TypedArray WAV parser if decodeAudioData rejects an unusual WAV header.
  try {
    return await context.decodeAudioData(arrayBuffer.slice(0));
  } catch {
    return parseWavToAudioBuffer(arrayBuffer, context);
  }
};
