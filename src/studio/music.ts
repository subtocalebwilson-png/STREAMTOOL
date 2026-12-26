/**
 * Free procedural music bed.
 * - `startMusicBed` schedules live WebAudio notes for the studio mixer.
 * - `createOfflineMusic` synthesizes sample-accurate stereo audio in chunks
 *   for the on-device video renderer (no files, no licenses, no credits).
 */

export type Mood = 'energetic' | 'chill' | 'epic';

export interface MusicPattern {
  bpm: number;
  root: number;
  scale: number[];
  chords: number[];
  arpType: 'triangle' | 'sine';
  padType: 'triangle' | 'sine';
  kick: boolean;
  hats: boolean;
  arpGain: number;
  padGain: number;
  bassGain: number;
}

export function getPattern(mood: Mood): MusicPattern {
  switch (mood) {
    case 'energetic':
      return {
        bpm: 124,
        root: 45,
        scale: [0, 3, 5, 7, 10],
        chords: [0, 1, 3, 4],
        arpType: 'triangle',
        padType: 'triangle',
        kick: true,
        hats: true,
        arpGain: 0.05,
        padGain: 0.05,
        bassGain: 0.15,
      };
    case 'epic':
      return {
        bpm: 92,
        root: 38,
        scale: [0, 2, 3, 5, 7, 8, 10],
        chords: [0, 5, 3, 4],
        arpType: 'triangle',
        padType: 'sine',
        kick: true,
        hats: false,
        arpGain: 0.055,
        padGain: 0.07,
        bassGain: 0.17,
      };
    default:
      return {
        bpm: 82,
        root: 48,
        scale: [0, 2, 4, 7, 9],
        chords: [0, 3, 1, 2],
        arpType: 'sine',
        padType: 'triangle',
        kick: false,
        hats: false,
        arpGain: 0.045,
        padGain: 0.055,
        bassGain: 0.11,
      };
  }
}

export function midiToFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

export type Wave = 'sine' | 'triangle' | 'kick' | 'hat';

export interface MusicEvent {
  freq: number;
  startSec: number; // relative to the start of the bar for bar events
  durSec: number;
  gain: number;
  wave: Wave;
}

export interface MusicBar {
  durationSec: number;
  events: MusicEvent[];
}

/** Builds one bar (4 beats, eighth-note grid) of music events. */
export function buildBar(pattern: MusicPattern, barIndex: number): MusicBar {
  const step = 30 / pattern.bpm; // eighth note
  const durationSec = step * 8;
  const events: MusicEvent[] = [];
  const degree = pattern.chords[barIndex % pattern.chords.length];
  const chordMidi = [0, 2, 4].map((k) => {
    const idx = degree + k;
    return pattern.root + pattern.scale[idx % pattern.scale.length] + 12 * Math.floor(idx / pattern.scale.length);
  });

  for (let inBar = 0; inBar < 8; inBar++) {
    const t = inBar * step;
    if (inBar === 0 || inBar === 4) {
      for (const m of chordMidi) {
        events.push({ freq: midiToFreq(m + 12), startSec: t, durSec: step * 3.6, gain: pattern.padGain, wave: pattern.padType });
      }
      events.push({ freq: midiToFreq(chordMidi[0] - 12), startSec: t, durSec: step * 1.7, gain: pattern.bassGain, wave: 'sine' });
    }
    if (pattern.kick && inBar % 2 === 0) {
      events.push({ freq: 0, startSec: t, durSec: 0.2, gain: 0.2, wave: 'kick' });
    }
    if (pattern.hats && inBar % 2 === 1) {
      events.push({ freq: 0, startSec: t, durSec: 0.06, gain: 0.028, wave: 'hat' });
    }
    const arpNote = chordMidi[inBar % 4 === 3 ? 1 : inBar % 4] + 12;
    events.push({ freq: midiToFreq(arpNote), startSec: t, durSec: step * 0.85, gain: pattern.arpGain, wave: pattern.arpType });
  }
  return { durationSec, events };
}

/* ------------------------------------------------------------------ */
/* Live WebAudio studio bed                                            */
/* ------------------------------------------------------------------ */

export interface MusicBed {
  stop(): void;
  setVolume(v: number): void;
}

export function startMusicBed(ctx: BaseAudioContext, dest: AudioNode, mood: Mood, volume = 0.6): MusicBed {
  const pattern = getPattern(mood);
  const master = ctx.createGain();
  master.gain.value = volume * 0.5;
  master.connect(dest);

  // Short noise buffer for hats.
  const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.08), ctx.sampleRate);
  const noiseData = noise.getChannelData(0);
  for (let i = 0; i < noiseData.length; i++) noiseData[i] = (Math.random() * 2 - 1) * (1 - i / noiseData.length);

  const barsAhead = 2;
  let nextBarTime = ctx.currentTime + 0.12;
  let barIndex = 0;

  const scheduleEvent = (ev: MusicEvent, at: number) => {
    const end = at + ev.durSec;
    if (ev.wave === 'hat') {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const g = ctx.createGain();
      g.gain.setValueAtTime(ev.gain, at);
      g.gain.exponentialRampToValueAtTime(0.0001, end);
      src.connect(g).connect(master);
      src.start(at);
      src.stop(end + 0.02);
      return;
    }
    if (ev.wave === 'kick') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(120, at);
      osc.frequency.exponentialRampToValueAtTime(42, at + 0.16);
      const g = ctx.createGain();
      g.gain.setValueAtTime(ev.gain, at);
      g.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(g).connect(master);
      osc.start(at);
      osc.stop(end + 0.02);
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = ev.wave;
    osc.frequency.value = ev.freq;
    const g = ctx.createGain();
    const attack = ev.wave === 'sine' && ev.durSec > 0.5 ? Math.min(0.35, ev.durSec * 0.25) : 0.02;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(ev.gain, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(g).connect(master);
    osc.start(at);
    osc.stop(end + 0.03);
  };

  const tick = () => {
    const horizon = ctx.currentTime + 1.2;
    while (nextBarTime < horizon) {
      const bar = buildBar(pattern, barIndex);
      for (const ev of bar.events) scheduleEvent(ev, nextBarTime + ev.startSec);
      nextBarTime += bar.durationSec;
      barIndex++;
    }
  };
  tick();
  const timer = window.setInterval(tick, 350);

  return {
    stop() {
      window.clearInterval(timer);
      try {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      } catch {
        /* ignore */
      }
      window.setTimeout(() => master.disconnect(), 350);
    },
    setVolume(v: number) {
      master.gain.setTargetAtTime(v * 0.5, ctx.currentTime, 0.03);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Offline chunk synthesis (video renderer)                            */
/* ------------------------------------------------------------------ */

interface ScheduledEvent extends MusicEvent {
  absStart: number;
  absEnd: number;
}

export interface OfflineMusic {
  sampleRate: number;
  render(startSample: number, frames: number): { left: Float32Array; right: Float32Array };
}

/** Alias used by the video renderer. */
export type MusicSynth = OfflineMusic;
export const createMusicSynth = createOfflineMusic;

function hashNoise(i: number): number {
  let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 2147483648 - 1;
}

export function createOfflineMusic(sampleRate: number, mood: Mood, durationSeconds: number): OfflineMusic {
  const pattern = getPattern(mood);
  const events: ScheduledEvent[] = [];
  let t = 0;
  let barIndex = 0;
  while (t < durationSeconds + 0.5) {
    const bar = buildBar(pattern, barIndex);
    for (const ev of bar.events) {
      events.push({ ...ev, absStart: t + ev.startSec, absEnd: t + ev.startSec + ev.durSec });
    }
    t += bar.durationSec;
    barIndex++;
  }

  let nextIdx = 0;
  let active: ScheduledEvent[] = [];

  return {
    sampleRate,
    render(startSample: number, frames: number) {
      const left = new Float32Array(frames);
      const right = new Float32Array(frames);
      const chunkStartSec = startSample / sampleRate;
      const chunkEndSec = (startSample + frames) / sampleRate;

      while (nextIdx < events.length && events[nextIdx].absStart < chunkEndSec) {
        active.push(events[nextIdx++]);
      }
      active = active.filter((ev) => ev.absEnd > chunkStartSec);

      for (const ev of active) {
        const s0 = Math.max(startSample, Math.floor(ev.absStart * sampleRate));
        const s1 = Math.min(startSample + frames, Math.ceil(ev.absEnd * sampleRate));
        if (s1 <= s0) continue;
        const len = ev.durSec;
        if (ev.wave === 'hat') {
          const idxBase = s0 - Math.floor(ev.absStart * sampleRate);
          for (let s = s0; s < s1; s++) {
            const local = s / sampleRate - ev.absStart;
            const env = Math.max(0, 1 - local / len);
            const v = hashNoise(idxBase + (s - s0) + Math.floor(ev.absStart * sampleRate)) * env * env * ev.gain;
            left[s - startSample] += v;
            right[s - startSample] += v;
          }
          continue;
        }
        if (ev.wave === 'kick') {
          for (let s = s0; s < s1; s++) {
            const local = s / sampleRate - ev.absStart;
            const env = Math.exp(-local * 16) * Math.min(1, local / 0.004);
            const phase = 2 * Math.PI * (46 * local + (86 / 28) * (1 - Math.exp(-28 * local)));
            const v = Math.sin(phase) * env * ev.gain;
            left[s - startSample] += v;
            right[s - startSample] += v;
          }
          continue;
        }
        const attack = ev.durSec > 0.5 ? Math.min(0.3, ev.durSec * 0.25) : 0.015;
        const w = 2 * Math.PI * ev.freq;
        const wR = w * 1.004;
        for (let s = s0; s < s1; s++) {
          const local = s / sampleRate - ev.absStart;
          let env: number;
          if (local < attack) env = local / attack;
          else env = Math.max(0, 1 - (local - attack) / Math.max(0.0001, len - attack));
          if (ev.durSec > 0.5) env *= env < 1 ? Math.pow(env, 0.6) : 1;
          let v: number;
          let vR: number;
          if (ev.wave === 'triangle') {
            v = (2 / Math.PI) * Math.asin(Math.sin(w * local));
            vR = (2 / Math.PI) * Math.asin(Math.sin(wR * local + 0.3));
          } else {
            v = Math.sin(w * local);
            vR = Math.sin(wR * local + 0.3);
          }
          const g = env * ev.gain;
          left[s - startSample] += v * g;
          right[s - startSample] += vR * g;
        }
      }

      // Gentle soft clip so long layered sections never distort.
      for (let i = 0; i < frames; i++) {
        left[i] = Math.tanh(left[i] * 1.15) * 0.82;
        right[i] = Math.tanh(right[i] * 1.15) * 0.82;
      }
      return { left, right };
    },
  };
}
