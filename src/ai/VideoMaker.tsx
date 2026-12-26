import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchPlan } from '../lib/api';
import { formatBytes, formatClock, loadSetting, saveSetting } from '../lib/storage';
import type { VideoPlan } from '../lib/types';
import { createPlanRenderer } from './planDraw';
import { fastRenderSupported, renderPlan, type RenderProgress, type RenderResult } from './renderer';

interface RenderOutput extends RenderResult {
  url: string;
  file: File;
}

const STYLE_OPTIONS = [
  { value: 'auto', label: 'Auto (surprise me)' },
  { value: 'neon', label: 'Neon' },
  { value: 'gaming', label: 'Gaming' },
  { value: 'minimal', label: 'Minimal' },
  { value: 'cinematic', label: 'Cinematic' },
  { value: 'podcast', label: 'Podcast' },
];

function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'almost done';
  if (seconds < 5) return 'a few seconds';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export default function VideoMaker() {
  const [prompt, setPrompt] = useState<string>(() => loadSetting('makerPrompt', ''));
  const [minutes, setMinutes] = useState<number>(5);
  const [style, setStyle] = useState<string>('auto');
  const [aspect, setAspect] = useState<'16:9' | '9:16'>(() => loadSetting<'16:9' | '9:16'>('makerAspect', '16:9'));
  const [plan, setPlan] = useState<VideoPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState<RenderProgress | null>(null);
  const [output, setOutput] = useState<RenderOutput | null>(null);
  const [fast] = useState<boolean>(() => fastRenderSupported());

  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const outputRef = useRef<RenderOutput | null>(null);
  outputRef.current = output;

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (outputRef.current) URL.revokeObjectURL(outputRef.current.url);
    };
  }, []);

  // Live looping preview of the generated plan.
  useEffect(() => {
    if (!plan) return;
    const canvas = previewRef.current;
    if (!canvas) return;
    const pw = plan.aspect === '9:16' ? 360 : 640;
    const ph = plan.aspect === '9:16' ? 640 : 360;
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const renderer = createPlanRenderer(plan);
    const started = performance.now();
    const cycle = plan.totalSeconds + 1.4;
    let raf = 0;
    const loop = () => {
      const elapsed = ((performance.now() - started) / 1000) % cycle;
      renderer.draw(ctx, Math.min(elapsed, plan.totalSeconds), pw, ph);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [plan]);

  async function handleGenerate() {
    if (planning) return;
    const text = prompt.trim();
    if (text.length < 3) {
      setPlanError('Describe your video idea first (at least 3 characters).');
      return;
    }
    setPlanning(true);
    setPlanError(null);
    saveSetting('makerPrompt', text);
    saveSetting('makerAspect', aspect);
    try {
      const p = await fetchPlan({ prompt: text, durationMinutes: minutes, style, aspect });
      if (output) {
        URL.revokeObjectURL(output.url);
        setOutput(null);
      }
      setProgress(null);
      setError(null);
      setPlan(p);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Could not build the video plan.');
    } finally {
      setPlanning(false);
    }
  }

  async function handleRender(forceRealtime = false) {
    if (!plan || rendering) return;
    if (output) {
      URL.revokeObjectURL(output.url);
      setOutput(null);
    }
    setRendering(true);
    setError(null);
    setProgress(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await renderPlan(plan, {
        onProgress: (p) => setProgress(p),
        signal: controller.signal,
        forceRealtime,
      });
      const file = new File([res.blob], res.filename, { type: res.mimeType });
      setOutput({ ...res, url: URL.createObjectURL(res.blob), file });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Render cancelled.');
      } else {
        setError(err instanceof Error ? err.message : 'The video render failed on this device.');
      }
    } finally {
      setRendering(false);
      abortRef.current = null;
    }
  }

  function cancelRender() {
    abortRef.current?.abort();
  }

  function downloadOutput() {
    if (!output) return;
    const a = document.createElement('a');
    a.href = output.url;
    a.download = output.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function shareOutput() {
    if (!output) return;
    try {
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [output.file] })) {
        await navigator.share({ files: [output.file], title: plan?.title ?? 'STREAMTOOL video' });
      } else {
        setError('Direct file sharing is not supported in this browser — tap Download and share from your Files or Gallery app.');
      }
    } catch {
      /* share sheet dismissed */
    }
  }

  const fastNote = useMemo(
    () =>
      fast
        ? 'Your browser supports WebCodecs: videos render faster than real time on this device. A 20-minute video typically finishes in about a minute.'
        : 'This browser will render in real time (as long as the video itself). For fast rendering use a recent Chrome, Edge or Safari with WebCodecs.',
    [fast],
  );

  const pct = progress ? Math.round(progress.fraction * 100) : 0;

  return (
    <>
      <div className="card">
        <div className="row between">
          <h2>Free AI Video maker</h2>
          <span className="chip ok">3–20 min · $0</span>
        </div>
        <p className="muted">
          Type an idea, pick a length from 3 to 20 minutes, and STREAMTOOL writes a chapter-by-chapter script and renders a complete
          animated video with captions, progress bar and an original synthesized soundtrack — entirely on your device, with no accounts,
          API keys, watermarks, credits or payments. It is a built-in procedural script + motion-graphics generator (not a cloud model),
          which is exactly why it can make unlimited long videos for free.
        </p>

        <div className="field">
          <label htmlFor="vm-prompt">Video idea</label>
          <textarea
            id="vm-prompt"
            placeholder="e.g. 7 tips to win more games on mobile"
            value={prompt}
            maxLength={600}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="vm-minutes">
            Length · {minutes} minute{minutes === 1 ? '' : 's'}
          </label>
          <input
            id="vm-minutes"
            type="range"
            min={3}
            max={20}
            step={1}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
          />
          <div className="row between">
            <span className="muted small">3 min</span>
            <span className="muted small">{formatClock(minutes * 60)}</span>
            <span className="muted small">20 min</span>
          </div>
        </div>

        <div className="row">
          <div className="field grow">
            <label htmlFor="vm-style">Style</label>
            <select id="vm-style" value={style} onChange={(e) => setStyle(e.target.value)}>
              {STYLE_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Format</label>
            <div className="seg" role="group" aria-label="Aspect ratio">
              <button
                type="button"
                className={aspect === '16:9' ? 'active' : ''}
                onClick={() => setAspect('16:9')}
              >
                16:9
              </button>
              <button
                type="button"
                className={aspect === '9:16' ? 'active' : ''}
                onClick={() => setAspect('9:16')}
              >
                9:16
              </button>
            </div>
          </div>
        </div>

        {planError && (
          <div className="notice error" role="alert">
            <span>{planError}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setPlanError(null)}>
              ✕
            </button>
          </div>
        )}

        <button type="button" className="btn primary block" onClick={() => void handleGenerate()} disabled={planning}>
          {planning ? 'Building your script…' : 'Generate script (free)'}
        </button>
      </div>

      {plan && (
        <div className="card">
          <div className="row between">
            <h2>{plan.title}</h2>
            <span className="chip">{plan.styleLabel}</span>
          </div>
          <div className={`preview-frame${plan.aspect === '9:16' ? ' portrait' : ''}`}>
            <canvas ref={previewRef} aria-label="Animated preview of your video" />
          </div>
          <div className="row">
            <span className="chip">{formatClock(plan.totalSeconds)}</span>
            <span className="chip">{plan.chapters.length} chapters</span>
            <span className="chip">{plan.width}×{plan.height} · {plan.fps} fps</span>
            <span className="chip ok">generator: {plan.generator.engine} · ${plan.generator.cost}</span>
          </div>
          <p className="muted small">Live preview loops the whole video before you render. Keyword focus: {plan.keywords.join(', ')}.</p>

          <div className="chapter-list">
            {plan.chapters.map((ch) => (
              <div className="chapter-item" key={ch.index}>
                <span className="t">{formatClock(ch.startSecond)}</span>
                <span>
                  <strong>{ch.title}</strong>
                  <br />
                  <span className="muted">{ch.lines[0]}</span>
                </span>
              </div>
            ))}
          </div>

          {error && (
            <div className="notice error" role="alert">
              <span>{error}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setError(null)}>
                ✕
              </button>
            </div>
          )}

          {!rendering && (
            <button type="button" className="btn primary block" onClick={() => void handleRender(false)}>
              Render full {minutesLabel(plan.durationMinutes)} video (free, on-device)
            </button>
          )}

          {rendering && progress && (
            <div className="field">
              <div className="progress" aria-hidden="true">
                <span style={{ width: `${pct}%` }} />
              </div>
              <div className="row between">
                <span className="muted small">{progress.message}</span>
                <span className="chip">{pct}%</span>
              </div>
              <div className="row between">
                <span className="muted small">Time left: {formatEta(progress.etaSeconds)}</span>
                {progress.phase === 'video' && (
                  <button type="button" className="btn small danger" onClick={cancelRender}>
                    Cancel
                  </button>
                )}
              </div>
            </div>
          )}
          {rendering && !progress && <p className="muted">Preparing renderer…</p>}

          <p className="muted small">{fastNote}</p>
          <p className="muted small">
            100% free forever: {plan.generator.engine} runs locally, needs no API key, uses {plan.generator.creditsUsed} credits and costs $
            {plan.generator.cost}. Nothing is uploaded.
          </p>
        </div>
      )}

      {output && plan && (
        <div className="card">
          <div className="row between">
            <h2>Your video is ready 🎉</h2>
            <span className="chip ok">free · no watermark</span>
          </div>
          <video className="result-video" src={output.url} controls playsInline />
          <div className="row">
            <span className="chip">{formatClock(output.durationSeconds)}</span>
            <span className="chip">{formatBytes(output.sizeBytes)}</span>
            <span className="chip">{output.engine === 'webcodecs' ? 'Fast on-device render' : 'Real-time on-device capture'}</span>
            <span className="chip">{output.hasAudio ? 'with music' : 'silent'}</span>
          </div>
          <div className="row">
            <button type="button" className="btn primary grow" onClick={downloadOutput}>
              Download video
            </button>
            <button type="button" className="btn grow" onClick={() => void shareOutput()}>
              Share
            </button>
          </div>
          <p className="muted small">
            Saved as {output.filename}. If the preview does not play here, download the file — it plays in your phone's photo gallery and
            video apps.
          </p>
        </div>
      )}
    </>
  );
}

function minutesLabel(minutes: number): string {
  return `${minutes}-min`;
}
