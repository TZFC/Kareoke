import * as path from 'path';
import * as fs from 'fs/promises';
import { importESMFromNodeModules, resolveNodeModuleFile } from './esmLoader';

let cachedDemucsPromise: Promise<any> | null = null;

async function getDemucsModel(log: any): Promise<any> {
  if (cachedDemucsPromise) return cachedDemucsPromise;

  cachedDemucsPromise = (async () => {
    const { ONNXHTDemucs } = await importESMFromNodeModules('demucs/dist/onnx-htdemucs.js');
    const actualModelPath = resolveNodeModuleFile('demucs/htdemucs.onnx');

    // On Windows, prefer DirectML GPU execution (~3x faster than CPU) with automatic CPU fallback
    if (process.platform === 'win32') {
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const ort = require(resolveNodeModuleFile('onnxruntime-node/dist/index.js'));
        const session = await ort.InferenceSession.create(actualModelPath, {
          executionProviders: ['dml', 'cpu']
        });
        const instance = new ONNXHTDemucs();
        instance.session = session;
        instance.inputNames = session.inputNames;
        instance.outputNames = session.outputNames;
        log.info('Demucs initialized with DirectML GPU acceleration.');
        return instance;
      } catch (err: any) {
        log.warn(`Demucs DirectML init failed, falling back to CPU: ${err?.message || err}`);
      }
    }

    log.info('Demucs initialized on CPU.');
    return ONNXHTDemucs.init(actualModelPath);
  })().catch((err) => {
    cachedDemucsPromise = null;
    throw err;
  });

  return cachedDemucsPromise;
}

export async function separateStems(
  tempWavPath: string,
  targetName: string,
  vocalDir: string,
  instrumentalDir: string,
  sendProgress: (percent: number, message: string) => void,
  log: any
): Promise<{ finalVocalPath: string; finalInstPath: string }> {
  const { separateTracks } = await importESMFromNodeModules('demucs/dist/apply.js');
  const { wavToSamples, samplesToWav } = await importESMFromNodeModules('demucs/dist/wav-utils.js');

  sendProgress(15, 'Loading Demucs AI model...');
  const model = await getDemucsModel(log);

  sendProgress(25, 'Loading audio into memory...');
  const wavBuffer = await fs.readFile(tempWavPath);
  const rawAudio = wavToSamples(wavBuffer);

  log.info(`Starting stem separation for ${targetName}...`);
  sendProgress(30, 'Running AI separation...');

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
