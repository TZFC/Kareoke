export interface RawMelodyNote {
  startTimeSeconds: number;
  durationSeconds: number;
  pitchMidi: number;
  amplitude?: number;
}

interface CleanNote {
  start: number;
  end: number;
  pitchMidi: number;
  amplitude: number;
}

interface GridNote {
  startUnit: number; // in 16th-note units (4 units = 1 beat, 16 units = 1 bar in 4/4)
  endUnit: number;
  pitchMidi: number;
}

const KEY_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

// Semitone offset (0..11) from major tonic -> Jianpu scale degree + optional accidental
const DEGREE_MAP: ReadonlyArray<{ degree: string; accidental: string; isDiatonic: boolean }> = [
  { degree: '1', accidental: '', isDiatonic: true },
  { degree: '1', accidental: '#', isDiatonic: false },
  { degree: '2', accidental: '', isDiatonic: true },
  { degree: '2', accidental: '#', isDiatonic: false },
  { degree: '3', accidental: '', isDiatonic: true },
  { degree: '4', accidental: '', isDiatonic: true },
  { degree: '4', accidental: '#', isDiatonic: false },
  { degree: '5', accidental: '', isDiatonic: true },
  { degree: '5', accidental: '#', isDiatonic: false },
  { degree: '6', accidental: '', isDiatonic: true },
  { degree: '7', accidental: 'b', isDiatonic: false },
  { degree: '7', accidental: '', isDiatonic: true }
];

const MAJOR_PROFILE = [1.45, -1.25, 1.0, -1.2, 1.2, 1.0, -1.3, 1.35, -1.25, 1.15, -1.1, 0.9];

const COMBINING_DOT_ABOVE = '\u0307';
const COMBINING_DOT_BELOW = '\u0323';

function formatMmSs(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

/**
 * 1. Cleans raw Basic Pitch polyphonic notes into a smooth monophonic vocal melody:
 *    - Drops faint bleed, short blips, and harmonic overtones
 *    - Smooths brief vibrato oscillations and merges split identical pitches
 */
function extractMonophonicMelody(rawNotes: RawMelodyNote[]): CleanNote[] {
  const valid = rawNotes
    .filter((n) => n.durationSeconds >= 0.1 && n.pitchMidi >= 36 && n.pitchMidi <= 96)
    .map((n) => ({
      start: n.startTimeSeconds,
      end: n.startTimeSeconds + n.durationSeconds,
      pitchMidi: Math.round(n.pitchMidi),
      amplitude: n.amplitude ?? 0.5
    }))
    .sort((a, b) => a.start - b.start || b.amplitude - a.amplitude);

  if (valid.length === 0) return [];

  const amps = valid.map((n) => n.amplitude).sort((a, b) => a - b);
  const medianAmp = amps[Math.floor(amps.length * 0.5)] || 0.3;
  const ampFloor = medianAmp * 0.4;

  const filtered = valid.filter((n) => n.amplitude >= ampFloor && n.end - n.start >= 0.11);
  if (filtered.length === 0) return [];

  const mono: CleanNote[] = [];
  for (const note of filtered) {
    const prev = mono[mono.length - 1];
    if (!prev) {
      mono.push({ ...note });
      continue;
    }

    // Simultaneous onset (< 80ms): keep stronger note
    if (note.start - prev.start < 0.08) {
      if (note.amplitude > prev.amplitude) {
        mono[mono.length - 1] = { ...note };
      }
      continue;
    }

    // Drop octave harmonic overlapping a sounding fundamental
    if (
      note.start < prev.end - 0.05 &&
      Math.abs(note.pitchMidi - prev.pitchMidi) === 12 &&
      note.amplitude < prev.amplitude * 1.2
    ) {
      continue;
    }

    // Merge adjacent identical pitch across brief gap (< 100ms)
    if (note.pitchMidi === prev.pitchMidi && note.start - prev.end < 0.1) {
      prev.end = Math.max(prev.end, note.end);
      prev.amplitude = Math.max(prev.amplitude, note.amplitude);
      continue;
    }

    if (note.start < prev.end) {
      prev.end = note.start;
    }
    if (prev.end - prev.start < 0.09) {
      mono.pop();
    }

    mono.push({ ...note });
  }

  // Smooth brief 1-semitone vibrato/scoop glitches
  const smoothed: CleanNote[] = [];
  for (let i = 0; i < mono.length; i++) {
    const cur = mono[i];
    const prev = smoothed[smoothed.length - 1];
    const next = mono[i + 1];
    if (
      prev &&
      next &&
      prev.pitchMidi === next.pitchMidi &&
      Math.abs(cur.pitchMidi - prev.pitchMidi) <= 1 &&
      cur.end - cur.start < 0.14 &&
      cur.start - prev.end < 0.07 &&
      next.start - cur.end < 0.07
    ) {
      prev.end = next.end;
      i++;
      continue;
    }
    smoothed.push(cur);
  }

  return smoothed;
}

/**
 * 2. Detects Major tonic (1 = X), cleans off-scale vocal scoop blips, and chooses the
 *    reference octave that minimizes octave dots across the melody.
 */
function detectKeyAndBaseMidi(notes: CleanNote[]): { tonic: number; keyName: string; baseMidi: number } {
  const pcWeights = new Float64Array(12);
  for (const n of notes) {
    pcWeights[((n.pitchMidi % 12) + 12) % 12] += Math.max(0.05, n.end - n.start);
  }

  let bestTonic = 0;
  let bestScore = -Infinity;
  for (let tonic = 0; tonic < 12; tonic++) {
    let score = 0;
    for (let deg = 0; deg < 12; deg++) {
      score += pcWeights[(tonic + deg) % 12] * MAJOR_PROFILE[deg];
    }
    if (score > bestScore) {
      bestScore = score;
      bestTonic = tonic;
    }
  }

  // Pick the octave of `bestTonic` that minimizes total duration-weighted octave dots
  let bestBaseMidi = bestTonic + 48;
  let minDotPenalty = Infinity;
  for (let oct = 2; oct <= 6; oct++) {
    const candidateBase = bestTonic + oct * 12;
    let penalty = 0;
    for (const n of notes) {
      const octOff = Math.floor((n.pitchMidi - candidateBase) / 12);
      penalty += Math.abs(octOff) * Math.max(0.05, n.end - n.start);
    }
    if (penalty < minDotPenalty) {
      minDotPenalty = penalty;
      bestBaseMidi = candidateBase;
    }
  }

  return {
    tonic: bestTonic,
    keyName: KEY_NAMES[bestTonic],
    baseMidi: bestBaseMidi
  };
}

/**
 * Removes short off-scale vocal scoop artifacts (< 160ms) that immediately precede or follow
 * an adjacent diatonic note (e.g., singer sliding up 1 semitone into the target note).
 */
function cleanVocalScoops(notes: CleanNote[], tonic: number): CleanNote[] {
  const isDiatonic = (midi: number) => DEGREE_MAP[((midi - tonic) % 12 + 12) % 12].isDiatonic;
  const out: CleanNote[] = [];

  for (let i = 0; i < notes.length; i++) {
    const cur = notes[i];
    const dur = cur.end - cur.start;
    if (!isDiatonic(cur.pitchMidi) && dur < 0.17) {
      const next = notes[i + 1];
      const prev = out[out.length - 1];
      // Brief chromatic scoop directly into next diatonic note -> absorb into next note
      if (next && isDiatonic(next.pitchMidi) && Math.abs(next.pitchMidi - cur.pitchMidi) <= 1 && next.start - cur.end < 0.06) {
        next.start = cur.start;
        continue;
      }
      // Brief chromatic release tail off previous diatonic note -> absorb into previous note
      if (prev && isDiatonic(prev.pitchMidi) && Math.abs(prev.pitchMidi - cur.pitchMidi) <= 1 && cur.start - prev.end < 0.06) {
        prev.end = cur.end;
        continue;
      }
    }
    out.push(cur);
  }
  return out;
}

/**
 * 3. Estimates tempo (BPM) and beat phase from vocal note inter-onset intervals (IOIs).
 */
function estimateTempoAndGrid(notes: CleanNote[]): { bpm: number; beatSec: number; gridOrigin: number } {
  if (notes.length < 4) {
    return { bpm: 96, beatSec: 60 / 96, gridOrigin: notes[0]?.start ?? 0 };
  }

  const onsets = notes.map((n) => n.start);
  const iois: number[] = [];
  for (let i = 1; i < onsets.length; i++) {
    const dt = onsets[i] - onsets[i - 1];
    if (dt >= 0.16 && dt <= 2.2) iois.push(dt);
  }

  let bestBpm = 96;
  let bestScore = -Infinity;
  for (let bpm = 64; bpm <= 144; bpm += 2) {
    const beat = 60 / bpm;
    const eighth = beat / 2;
    let score = 0;

    for (const dt of iois) {
      const units = dt / eighth;
      const nearest = Math.max(1, Math.round(units));
      const err = Math.abs(units - nearest);
      const align = Math.exp(-(err * err) / 0.04);
      score += align * (nearest % 2 === 0 ? 1.15 : 0.9);
    }

    const tempoPrior = Math.exp(-Math.pow((bpm - 94) / 36, 2));
    const total = score * (0.85 + 0.15 * tempoPrior);
    if (total > bestScore) {
      bestScore = total;
      bestBpm = bpm;
    }
  }

  const beatSec = 60 / bestBpm;
  const eighth = beatSec / 2;

  let bestOrigin = onsets[0] % beatSec;
  let bestPhaseScore = -Infinity;
  const steps = 24;
  for (let s = 0; s < steps; s++) {
    const origin = (s / steps) * beatSec;
    let score = 0;
    for (const t of onsets) {
      const pos = (((t - origin) % beatSec) + beatSec) % beatSec;
      const subPos = pos / eighth; // 0..2
      const nearestSub = Math.round(subPos) % 2;
      const err = Math.min(Math.abs(subPos - nearestSub), Math.abs(subPos - 2));
      score += Math.exp(-(err * err) / 0.08) * (nearestSub === 0 ? 1.35 : 1.0);
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestOrigin = origin;
    }
  }

  return { bpm: bestBpm, beatSec, gridOrigin: bestOrigin };
}

/**
 * 4. Quantizes cleaned notes onto a musical 16th-note grid (4 units = 1 beat, 16 units = 1 bar),
 *    preferring clean 8th-note (2-unit) boundaries unless notes genuinely move at 16th-note speed.
 */
function quantizeToGrid(notes: CleanNote[], beatSec: number, gridOrigin: number): GridNote[] {
  const unitSec = beatSec / 4; // 16th note
  const quantized: GridNote[] = [];

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const rawStart = (n.start - gridOrigin) / unitSec;
    const rawEnd = (n.end - gridOrigin) / unitSec;

    // Snap to nearest 8th-note (even unit) unless note is genuinely fast (< 1.5 units)
    const isFastNote = rawEnd - rawStart < 1.5;
    let startUnit = isFastNote ? Math.round(rawStart) : Math.round(rawStart / 2) * 2;
    let endUnit = isFastNote ? Math.round(rawEnd) : Math.round(rawEnd / 2) * 2;

    if (startUnit < 0) {
      endUnit -= startUnit;
      startUnit = 0;
    }
    if (endUnit <= startUnit) {
      endUnit = startUnit + (isFastNote ? 1 : 2);
    }

    // Avoid awkward 1-unit sustain tail crossing a beat boundary (causes stray `-__` on next beat)
    if (endUnit > startUnit + 1 && endUnit % 4 === 1) {
      endUnit -= 1;
    }
    // Avoid awkward 1-unit anticipatory pick-up across a beat or barline (snap onto beat)
    if (startUnit % 4 === 3 && endUnit > startUnit + 1) {
      startUnit += 1;
    }

    const prev = quantized[quantized.length - 1];
    if (prev) {
      if (startUnit < prev.endUnit) {
        prev.endUnit = startUnit;
        if (prev.endUnit <= prev.startUnit) {
          quantized.pop();
        }
      } else if (startUnit - prev.endUnit === 1) {
        // If `startUnit` is 1 sixteenth past a beat boundary, snap it onto the beat instead of stretching `prev` across the beat!
        if (startUnit % 4 === 1 && endUnit > startUnit + 1) {
          startUnit -= 1;
        } else {
          prev.endUnit = startUnit;
        }
      }
    }

    quantized.push({ startUnit, endUnit, pitchMidi: n.pitchMidi });
  }

  // Final pass: eliminate any 1-sixteenth sustain overhang past a beat boundary
  for (let i = 0; i < quantized.length; i++) {
    const g = quantized[i];
    if (g.endUnit - g.startUnit > 2 && g.endUnit % 4 === 1) {
      g.endUnit -= 1;
      const next = quantized[i + 1];
      if (next && next.startUnit === g.endUnit + 1) {
        next.startUnit = g.endUnit;
      }
    }
  }

  // Merge any consecutive identical notes left adjacent after snapping
  const merged: GridNote[] = [];
  for (const g of quantized) {
    const prev = merged[merged.length - 1];
    if (prev && prev.pitchMidi === g.pitchMidi && prev.endUnit === g.startUnit && g.endUnit - g.startUnit <= 1) {
      prev.endUnit = g.endUnit;
      continue;
    }
    merged.push(g);
  }

  return merged;
}

function formatJianpuPitch(pitchMidi: number, baseMidi: number): string {
  const rel = pitchMidi - baseMidi;
  const octaveOffset = Math.floor(rel / 12);
  const semitone = ((rel % 12) + 12) % 12;
  const { degree, accidental } = DEGREE_MAP[semitone];

  let dotModifier = '';
  if (octaveOffset > 0) {
    dotModifier = COMBINING_DOT_ABOVE.repeat(Math.min(2, octaveOffset));
  } else if (octaveOffset < 0) {
    dotModifier = COMBINING_DOT_BELOW.repeat(Math.min(2, -octaveOffset));
  }
  return `${accidental}${degree}${dotModifier}`;
}

/**
 * Formats one 4/4 bar (16 sixteenth-note slots = 4 beats) strictly beat-aligned:
 * - Multi-beat notes emit `2 -`, `2 - -`, `2 - - -`, or `5.` (1.5 beats)
 * - Within each beat, sub-beat notes join cleanly (`4_4_`, `4_.5__`, `4__5__6_`)
 * - Every bar always accounts for exactly 4 beats
 */
function formatBar(
  barStartUnit: number,
  notes: GridNote[],
  baseMidi: number
): { text: string; hasNotes: boolean } {
  // Fill 16 slots: -1 = rest, >= 0 = note index, plus flag for onset vs sustain
  const slotPitch = new Int16Array(16).fill(-1);
  const slotIsOnset = new Uint8Array(16);
  let hasNotes = false;

  for (const n of notes) {
    if (n.endUnit <= barStartUnit) continue;
    if (n.startUnit >= barStartUnit + 16) break;
    const s = Math.max(0, n.startUnit - barStartUnit);
    const e = Math.min(16, n.endUnit - barStartUnit);
    for (let u = s; u < e; u++) {
      slotPitch[u] = n.pitchMidi;
      slotIsOnset[u] = u === s && n.startUnit >= barStartUnit ? 1 : 0;
      hasNotes = true;
    }
  }

  if (!hasNotes) return { text: '', hasNotes: false };

  // Emit beat-aligned tokens walking u from 0 to 16
  const beatGroups: string[] = [];
  let u = 0;

  while (u < 16) {
    const pitch = slotPitch[u];
    const isOnset = slotIsOnset[u] === 1;

    // Count contiguous run of the same slot state (same pitch, no new onset)
    let runEnd = u + 1;
    while (runEnd < 16 && slotPitch[runEnd] === pitch && slotIsOnset[runEnd] === 0) {
      runEnd++;
    }
    const runLen = runEnd - u;

    // Case A: Starts on a beat boundary (u % 4 === 0) and spans >= 1 full beat (4+ units)
    if (u % 4 === 0 && runLen >= 4) {
      if (pitch === -1) {
        // Full-beat rests (`0`)
        const fullRestBeats = Math.floor(runLen / 4);
        for (let b = 0; b < fullRestBeats; b++) beatGroups.push('0');
        u += fullRestBeats * 4;
        continue;
      }

      if (!isOnset) {
        // Tie continuation from previous bar -> whole-beat sustain dashes `-`
        const holdBeats = Math.floor(runLen / 4);
        for (let b = 0; b < holdBeats; b++) beatGroups.push('-');
        u += holdBeats * 4;
        continue;
      }

      const pTok = formatJianpuPitch(pitch, baseMidi);
      if (runLen === 4) {
        beatGroups.push(pTok);
        u += 4;
        continue;
      }
      if (runLen === 6) {
        // Dotted quarter note (1.5 beats, e.g. `5.`), followed by remaining 0.5 beat in next beat
        beatGroups.push(`${pTok}.`);
        u += 6;
        continue;
      }
      if (runLen >= 8) {
        const wholeBeats = Math.floor(runLen / 4);
        const rem = runLen % 4;
        if (rem === 2 && wholeBeats === 1) {
          beatGroups.push(`${pTok}.`);
          u += 6;
        } else {
          beatGroups.push(pTok);
          for (let b = 1; b < wholeBeats; b++) beatGroups.push('-');
          u += wholeBeats * 4;
        }
        continue;
      }
      // runLen === 5 or 7: emit quarter note (4 units) cleanly, remaining sub-beat continues below
      beatGroups.push(pTok);
      u += 4;
      continue;
    }

    // Case B: Sub-beat group up to the next beat boundary (e.g., `4_4_`, `4_.5__`, `6_`, `0_5_`)
    const nextBeatBoundary = Math.min(16, (Math.floor(u / 4) + 1) * 4);
    let beatStr = '';
    while (u < nextBeatBoundary) {
      const subPitch = slotPitch[u];
      const subOnset = slotIsOnset[u] === 1;
      let subEnd = u + 1;
      while (subEnd < nextBeatBoundary && slotPitch[subEnd] === subPitch && slotIsOnset[subEnd] === 0) {
        subEnd++;
      }
      const subLen = subEnd - u;

      if (subPitch === -1) {
        beatStr += subLen === 3 ? '0_.' : subLen === 2 ? '0_' : '0__';
      } else if (!subOnset) {
        // Real Jianpu never puts underscores under `-`: extend a preceding quarter with `.` or tie cleanly
        const lastGroup = beatGroups[beatGroups.length - 1];
        if (subLen === 2 && beatStr === '' && lastGroup && !lastGroup.endsWith('_') && lastGroup !== '-') {
          beatGroups[beatGroups.length - 1] += '.';
        } else {
          const pTok = formatJianpuPitch(subPitch, baseMidi);
          beatStr += subLen === 3 ? `${pTok}_.` : subLen === 2 ? `${pTok}_` : `${pTok}__`;
        }
      } else {
        const pTok = formatJianpuPitch(subPitch, baseMidi);
        beatStr += subLen === 3 ? `${pTok}_.` : subLen === 2 ? `${pTok}_` : `${pTok}__`;
      }
      u = subEnd;
    }
    if (beatStr) beatGroups.push(beatStr);
  }

  return { text: beatGroups.join(' '), hasNotes: true };
}

/**
 * Converts Basic Pitch raw polyphonic notes into authentic, bar-quantized Jianpu notation:
 *   1 = D  4/4  ♩=80
 *   [00:14]  4_4_ 3 5. 6_ | 2 2 2 - |
 */
export function formatJianpuScore(rawNotes: RawMelodyNote[]): string {
  const rawMelody = extractMonophonicMelody(rawNotes);
  if (rawMelody.length === 0) return '';

  const { tonic, keyName, baseMidi } = detectKeyAndBaseMidi(rawMelody);
  const melody = cleanVocalScoops(rawMelody, tonic);
  if (melody.length === 0) return '';

  const { bpm, beatSec, gridOrigin } = estimateTempoAndGrid(melody);
  const gridNotes = quantizeToGrid(melody, beatSec, gridOrigin);
  if (gridNotes.length === 0) return '';

  const firstBar = Math.floor(gridNotes[0].startUnit / 16);
  const lastBar = Math.floor((gridNotes[gridNotes.length - 1].endUnit - 1) / 16);

  const lines: string[] = [`1 = ${keyName}  4/4  ♩=${bpm}`];
  let currentLineBars: string[] = [];
  let currentLineStartSec = 0;

  const flushLine = () => {
    if (currentLineBars.length === 0) return;
    lines.push(`[${formatMmSs(currentLineStartSec)}]  ${currentLineBars.join(' | ')} |`);
    currentLineBars = [];
  };

  for (let bar = firstBar; bar <= lastBar; bar++) {
    const barStartUnit = bar * 16;
    const { text, hasNotes } = formatBar(barStartUnit, gridNotes, baseMidi);

    if (!hasNotes) {
      if (currentLineBars.length > 0) flushLine();
      continue;
    }

    if (currentLineBars.length === 0) {
      currentLineStartSec = Math.max(0, gridOrigin + barStartUnit * (beatSec / 4));
    }

    currentLineBars.push(text);
    if (currentLineBars.length >= 2) {
      flushLine();
    }
  }
  flushLine();

  return lines.join('\n') + '\n';
}
