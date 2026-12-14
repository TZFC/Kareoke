import * as path from 'path';
import * as fs from 'fs/promises';
import { importESMFromNodeModules, resolveNodeModuleFile } from './esmLoader';

export async function separateStems(
  tempWavPath: string,
  targetName: string,
  vocalDir: string,
  instrumentalDir: string,
  sendProgress: (percent: number, message: string) => void,
  log: any
): Promise<{ finalVocalPath: string; finalInstPath: string }> {
  const { ONNXHTDemucs } = await importESMFromNodeModules('demucs/dist/onnx-htdemucs.js');
  const { separateTracks } = await importESMFromNodeModules('demucs/dist/apply.js');
  const { wavToSamples, samplesToWav } = await importESMFromNodeModules('demucs/dist/wav-utils.js');

  sendProgress(15, 'Loading Demucs AI model...');
  const actualModelPath = resolveNodeModuleFile('demucs/htdemucs.onnx');

  // Pass file path directly to onnxruntime-node (avoids duplicating 174MB in JS heap)
  const model = await ONNXHTDemucs.init(actualModelPath);

  sendProgress(25, 'Loading audio into memory...');
  const wavBuffer = await fs.readFile(tempWavPath);
  const rawAudio = wavToSamples(wavBuffer);

  log.info(`Starting stem separation for ${targetName}...`);
  sendProgress(30, 'Running AI separation (this will take a while)...');

  const separated = await separateTracks(model, rawAudio, (step: number, total: number) => {
    const ratio = total > 0 ? step / total : 0;
    const progress = 30 + Math.floor(ratio * 58);
    sendProgress(progress, `Running AI separation... (${Math.floor(ratio * 100)}%)`);
  });

  sendProgress(89, 'Generating vocal track...');
  const vocalRaw = separated['vocals'];
  const vocalWav = samplesToWav(vocalRaw.channelData, vocalRaw.sampleRate);
  const finalVocalPath = path.join(vocalDir, `${targetName}.wav`);
  await fs.writeFile(finalVocalPath, vocalWav);

  sendProgress(91, 'Mixing backing track...');
  // Sum drums, bass, and other
  const drums = separated['drums'].channelData;
  const bass = separated['bass'].channelData;
  const other = separated['other'].channelData;

  const instChannels: Float32Array[] = [];
  for (let c = 0; c < model.audioChannels; c++) {
    const len = drums[c].length;
    const combined = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      combined[i] = drums[c][i] + bass[c][i] + other[c][i];
    }
    instChannels.push(combined);
  }

  const instWav = samplesToWav(instChannels, vocalRaw.sampleRate);
  const finalInstPath = path.join(instrumentalDir, `${targetName}.wav`);
  await fs.writeFile(finalInstPath, instWav);

  return { finalVocalPath, finalInstPath };
}
