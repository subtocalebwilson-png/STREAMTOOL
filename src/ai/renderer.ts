/**
 * On-device video renderer: turns a VideoPlan into a downloadable WebM file.
 *
 * Primary engine: WebCodecs (VideoEncoder + AudioEncoder) + WebM muxer. It
 * renders and encodes faster than real time, so a 20-minute video finishes in
 * roughly a minute on a modern phone — fully offline, no credits, no upload.
 * Fallback engine: real-time canvas capture with MediaRecorder.
 */
import { ArrayBufferTarget, Muxer } from 'webm-muxer';
import type { VideoPlan } from '../lib/types';
import { createMusicSynth, type MusicSynth } from '../studio/music';
import { createPlanRenderer } from './planDraw';

export interface RenderProgress {
  phase: 'prepare' | 'audio' | 'video' | 'finish';
  fraction: number;
  frame: number;
  totalFrames: number;
  etaSeconds: number;
  message: string;
}

export interface RenderResult {
  blob: Blob;
  filename: string;
  engine: 'webcodecs' | 'realtime';
  mimeType: string;
  durationSeconds: number;
  sizeBytes: number;
  hasAudio: boolean;
}

export function fastRenderSupported(): boolean {
  return (
    typeof VideoEncoder !== 'undefined' &&
    typeof EncodedVideoChunk !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof AudioEncoder !== 'undefined' &&
    typeof AudioData !== 'undefined' &&
    typeof EncodedAudioChunk !== 'undefined'
  );
}

function abortError(): DOMException {
  return new DOMException('Render cancelled', 'AbortError');
}

function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D is not available in this browser.');
  return { canvas, ctx };
}

function pickRecorderMime(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  if (typeof MediaRecorder === 'undefined') return '';
  for (const m of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      /* keep probing */
    }
  }
  return '';
}

// ---------------------------------------------------------------------------
// Fast engine (WebCodecs)
// ---------------------------------------------------------------------------

async function renderWebCodecs(
  plan: VideoPlan,
  onProgress: (p: RenderProgress) => void,
  signal?: AbortSignal,
): Promise<RenderResult> {
  const { width, height, fps } = plan;
  const totalFrames = Math.max(1, Math.round(plan.totalSeconds * fps));
  const { canvas, ctx } = makeCanvas(width, height);
  const renderer = createPlanRenderer(plan);

  onProgress({
    phase: 'prepare',
    fraction: 0,
    frame: 0,
    totalFrames,
    etaSeconds: 0,
    message: 'Checking encoder support…',
  });

  const pixels = width * height;
  let bitrate = Math.round(Math.min(2_400_000, Math.max(900_000, pixels * 1.9)));
  if (plan.totalSeconds > 600) bitrate = Math.round(bitrate * 0.75);

  const videoCandidates: Array<{ codec: string; muxer: 'V_VP8' | 'V_VP9' }> = [
    { codec: 'vp8', muxer: 'V_VP8' },
    { codec: 'vp09.00.10.08', muxer: 'V_VP9' },
  ];
  let videoChoice: { codec: string; muxer: 'V_VP8' | 'V_VP9' } | null = null;
  for (const candidate of videoCandidates) {
    try {
      const cfg: VideoEncoderConfig = {
        codec: candidate.codec,
        width,
        height,
        bitrate,
        framerate: fps,
        latencyMode: 'realtime',
      };
      const support = await VideoEncoder.isConfigSupported(cfg);
      if (support.supported) {
        videoChoice = candidate;
        break;
      }
    } catch {
      /* try next codec */
    }
  }
  if (!videoChoice) throw new Error('No supported WebCodecs video encoder (VP8/VP9) on this device.');

  let audioSupported = false;
  try {
    const audioSupport = await AudioEncoder.isConfigSupported({
      codec: 'opus',
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: 112_000,
    });
    audioSupported = Boolean(audioSupport.supported);
  } catch {
    audioSupported = false;
  }

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: videoChoice.muxer, width, height, frameRate: fps },
    audio: audioSupported ? { codec: 'A_OPUS', sampleRate: 48000, numberOfChannels: 2 } : undefined,
    firstTimestampBehavior: 'offset',
  });

  let fatalError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addVideoChunk(chunk, meta);
      } catch (e) {
        fatalError = e instanceof Error ? e : new Error(String(e));
      }
    },
    error: (e) => {
      fatalError = e instanceof Error ? e : new Error(String(e));
    },
  });
  videoEncoder.configure({
    codec: videoChoice.codec,
    width,
    height,
    bitrate,
    framerate: fps,
    latencyMode: 'realtime',
  });

  let audioEncoder: AudioEncoder | null = null;
  if (audioSupported) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        try {
          muxer.addAudioChunk(chunk, meta);
        } catch (e) {
          fatalError = fatalError ?? (e instanceof Error ? e : new Error(String(e)));
        }
      },
      error: (e) => {
        fatalError = fatalError ?? (e instanceof Error ? e : new Error(String(e)));
      },
    });
    audioEncoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 112_000 });
  }

  const sampleRate = 48000;
  const AUDIO_FRAMES = 4096;
  const totalAudioFrames = Math.floor(plan.totalSeconds * sampleRate);
  let audioPos = 0;
  let synth: MusicSynth | null = audioSupported ? createMusicSynth(sampleRate, plan.musicMood, plan.totalSeconds) : null;

  const pumpAudio = async (upToSeconds: number) => {
    if (!audioEncoder || !synth) return;
    while (audioPos + AUDIO_FRAMES <= totalAudioFrames && audioPos / sampleRate <= upToSeconds) {
      const { left, right } = synth.render(audioPos, AUDIO_FRAMES);
      const planar = new Float32Array(AUDIO_FRAMES * 2);
      planar.set(left, 0);
      planar.set(right, AUDIO_FRAMES);
      const data = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: AUDIO_FRAMES,
        numberOfChannels: 2,
        timestamp: Math.round((audioPos / sampleRate) * 1_000_000),
        data: planar,
      });
      audioEncoder.encode(data);
      data.close();
      audioPos += AUDIO_FRAMES;
      if (audioEncoder.encodeQueueSize > 24) {
        await new Promise<void>((resolve) => {
          const done = () => resolve();
          audioEncoder!.addEventListener('dequeue', done, { once: true });
        });
      }
    }
  };

  const startedAt = performance.now();
  let lastYield = startedAt;
  const microsPerFrame = 1_000_000 / fps;

  for (let frame = 0; frame < totalFrames; frame++) {
    if (signal?.aborted) {
      videoEncoder.close();
      audioEncoder?.close();
      throw abortError();
    }
    if (fatalError) throw fatalError;

    const t = frame / fps;
    renderer.draw(ctx, t, width, height);
    const videoFrame = new VideoFrame(canvas, {
      timestamp: Math.round(frame * microsPerFrame),
      duration: Math.round(microsPerFrame),
      alpha: 'discard',
    });
    videoEncoder.encode(videoFrame, { keyFrame: frame % (fps * 2) === 0 });
    videoFrame.close();

    await pumpAudio(t);
    if (fatalError) throw fatalError;

    // Backpressure: keep the encoder queue bounded so phones never run out of memory.
    if (videoEncoder.encodeQueueSize > 18) {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        videoEncoder.addEventListener('dequeue', done, { once: true });
      });
    }

    const now = performance.now();
    if (now - lastYield > 16 || frame % 8 === 0) {
      const elapsed = (now - startedAt) / 1000;
      const done = frame + 1;
      const perFrame = elapsed / done;
      const eta = Math.max(0, perFrame * (totalFrames - done));
      onProgress({
        phase: 'video',
        fraction: done / totalFrames,
        frame: done,
        totalFrames,
        etaSeconds: eta,
        message: `Rendering frame ${done.toLocaleString()} / ${totalFrames.toLocaleString()}`,
      });
      // Give the browser a breath so progress UI repaints and the tab stays responsive.
      await new Promise((resolve) => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }

  onProgress({
    phase: 'finish',
    fraction: 1,
    frame: totalFrames,
    totalFrames,
    etaSeconds: 0,
    message: 'Muxing audio and video…',
  });

  while (audioEncoder && synth && audioPos + AUDIO_FRAMES <= totalAudioFrames) {
    await pumpAudio(plan.totalSeconds + 1);
  }

  await videoEncoder.flush();
  if (audioEncoder) await audioEncoder.flush();
  if (fatalError) throw fatalError;

  videoEncoder.close();
  audioEncoder?.close();
  muxer.finalize();

  const buffer = (muxer.target as ArrayBufferTarget).buffer;
  const blob = new Blob([buffer], { type: 'video/webm' });
  return {
    blob,
    filename: `streamtool-${plan.slug}-${width}x${height}.webm`,
    engine: 'webcodecs',
    mimeType: 'video/webm',
    durationSeconds: plan.totalSeconds,
    sizeBytes: blob.size,
    hasAudio: audioSupported,
  };
}

// ---------------------------------------------------------------------------
// Fallback engine (real-time MediaRecorder)
// ---------------------------------------------------------------------------

async function renderRealtime(
  plan: VideoPlan,
  onProgress: (p: RenderProgress) => void,
  signal?: AbortSignal,
): Promise<RenderResult> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser supports neither WebCodecs nor MediaRecorder video capture.');
  }
  const mime = pickRecorderMime();
  if (!mime) throw new Error('No recording video format is supported by this browser.');

  const { canvas, ctx } = makeCanvas(plan.width, plan.height);
  const renderer = createPlanRenderer(plan);
  const stream = canvas.captureStream(plan.fps);

  const Ctor: typeof AudioContext | undefined =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  let actx: AudioContext | null = null;
  if (Ctor) {
    try {
      actx = new Ctor();
      if (actx.state === 'suspended') await actx.resume();
      const dest = actx.createMediaStreamDestination();
      const synth = createMusicSynth(actx.sampleRate, plan.musicMood, plan.totalSeconds);
      const gain = actx.createGain();
      gain.gain.value = 0.8;
      gain.connect(dest);
      // Stream the synthesized music into the recorder destination in real time.
      const CHUNK = Math.round(actx.sampleRate * 0.25);
      let pos = 0;
      const push = () => {
        if (!actx || !dest) return;
        if (pos >= plan.totalSeconds * actx.sampleRate) return;
        const { left, right } = synth.render(pos, CHUNK);
        const buf = actx.createBuffer(2, CHUNK, actx.sampleRate);
        buf.copyToChannel(left as Float32Array<ArrayBuffer>, 0);
        buf.copyToChannel(right as Float32Array<ArrayBuffer>, 1);
        const node = actx.createBufferSource();
        node.buffer = buf;
        node.connect(gain);
        node.start(Math.max(actx.currentTime + 0.05, pos / actx.sampleRate + 0.05));
        pos += CHUNK;
      };
      const feeder = window.setInterval(push, 120);
      push();
      stream.getAudioTracks().forEach((tr) => {
        tr.addEventListener('ended', () => window.clearInterval(feeder));
      });
      const stopFeeder = () => window.clearInterval(feeder);
      stream.addEventListener('inactive', stopFeeder);
      (stream as MediaStream & { __feeder?: number }).__feeder = feeder;
    } catch {
      actx = null;
    }
  }

  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: 2_600_000,
    audioBitsPerSecond: 128_000,
  });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.start(1000);

  await new Promise<void>((resolve, reject) => {
    const startedAt = performance.now();
    const loop = () => {
      if (signal?.aborted) {
        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {
          /* noop */
        }
        reject(abortError());
        return;
      }
      const elapsed = (performance.now() - startedAt) / 1000;
      renderer.draw(ctx, Math.min(elapsed, plan.totalSeconds), plan.width, plan.height);
      onProgress({
        phase: 'video',
        fraction: Math.min(1, elapsed / plan.totalSeconds),
        frame: Math.round(Math.min(elapsed, plan.totalSeconds) * plan.fps),
        totalFrames: Math.round(plan.totalSeconds * plan.fps),
        etaSeconds: Math.max(0, plan.totalSeconds - elapsed),
        message: `Recording in real time — ${Math.max(0, Math.ceil(plan.totalSeconds - elapsed))}s left`,
      });
      if (elapsed >= plan.totalSeconds) {
        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {
          /* noop */
        }
        resolve();
        return;
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }).catch((err) => {
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {
      /* noop */
    }
    throw err;
  });

  await stopped;
  const feeder = (stream as MediaStream & { __feeder?: number }).__feeder;
  if (feeder) window.clearInterval(feeder);
  stream.getTracks().forEach((t) => t.stop());
  if (actx) await actx.close().catch(() => undefined);

  const type = mime.split(';')[0];
  const blob = new Blob(chunks, { type });
  const ext = type === 'video/mp4' ? 'mp4' : 'webm';
  return {
    blob,
    filename: `streamtool-${plan.slug}-${plan.width}x${plan.height}.${ext}`,
    engine: 'realtime',
    mimeType: type,
    durationSeconds: plan.totalSeconds,
    sizeBytes: blob.size,
    hasAudio: stream.getAudioTracks().length > 0 || Boolean(actx),
  };
}

export async function renderPlan(
  plan: VideoPlan,
  opts: { onProgress?: (p: RenderProgress) => void; signal?: AbortSignal; forceRealtime?: boolean } = {},
): Promise<RenderResult> {
  const onProgress = opts.onProgress ?? (() => undefined);
  if (!opts.forceRealtime && fastRenderSupported()) {
    try {
      return await renderWebCodecs(plan, onProgress, opts.signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      // Fast engine unavailable for this codec/device — fall through to real-time capture.
    }
  }
  return renderRealtime(plan, onProgress, opts.signal);
}
