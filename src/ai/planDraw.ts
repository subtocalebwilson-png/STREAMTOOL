/**
 * Draws a VideoPlan frame for time t onto any 2D canvas.
 * Shared by the live preview and the WebCodecs video renderer.
 */
import type { PlanChapter, VideoPlan } from '../lib/types';

const FAMILY = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function clamp(v: number, lo = 0, hi = 1): number {
  return Math.max(lo, Math.min(hi, v));
}

function isLightColor(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
}

function withAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

export interface PlanFrameRenderer {
  draw(ctx: CanvasRenderingContext2D, tSeconds: number, w: number, h: number): void;
}

export function createPlanRenderer(plan: VideoPlan): PlanFrameRenderer {
  const wrapCache = new Map<string, string[]>();
  const light = isLightColor(plan.palette.bg1);
  const panelBg = light ? 'rgba(255,255,255,0.78)' : 'rgba(9,13,28,0.66)';
  const subtle = light ? 'rgba(15,23,42,0.14)' : 'rgba(248,250,252,0.12)';
  const muted = light ? 'rgba(15,23,42,0.66)' : 'rgba(203,213,225,0.78)';

  function chapterAt(t: number): PlanChapter {
    let idx = 0;
    for (let i = 0; i < plan.chapters.length; i++) {
      if (t >= plan.chapters[i].startSecond) idx = i;
      else break;
    }
    return plan.chapters[idx];
  }

  function wrap(ctx: CanvasRenderingContext2D, text: string, font: string, maxW: number): string[] {
    const key = `${font}|${Math.round(maxW)}|${text}`;
    const cached = wrapCache.get(key);
    if (cached) return cached;
    ctx.font = font;
    const lines: string[] = [];
    for (const para of text.split(/\n+/)) {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      let line = words[0];
      for (let i = 1; i < words.length; i++) {
        const candidate = `${line} ${words[i]}`;
        if (ctx.measureText(candidate).width <= maxW) line = candidate;
        else {
          lines.push(line);
          line = words[i];
        }
      }
      lines.push(line);
    }
    const out = lines.length ? lines : [' '];
    if (wrapCache.size > 500) wrapCache.clear();
    wrapCache.set(key, out);
    return out;
  }

  function paragraph(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxW: number,
    fontPx: number,
    weight: number,
    color: string,
    align: 'left' | 'center',
    alpha = 1,
  ): number {
    const font = `${weight} ${fontPx}px ${FAMILY}`;
    const lines = wrap(ctx, text, font, maxW);
    const lineH = fontPx * 1.22;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textBaseline = 'top';
    ctx.textAlign = align === 'center' ? 'center' : 'left';
    let cy = y;
    for (const line of lines) {
      ctx.fillText(line, align === 'center' ? x + maxW / 2 : x, cy);
      cy += lineH;
    }
    ctx.restore();
    return cy;
  }

  function drawBackground(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, accent: string, accent2: string): void {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, plan.palette.bg1);
    grad.addColorStop(1, plan.palette.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const u = Math.min(w, h);
    const glow = (cx: number, cy: number, radius: number, color: string) => {
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    };
    const glowAlpha = light ? 0.16 : 0.26;
    glow(w * (0.5 + 0.3 * Math.sin(t * 0.18)), h * (0.4 + 0.26 * Math.cos(t * 0.14)), u * 0.85, withAlpha(accent, glowAlpha));
    glow(w * (0.5 + 0.26 * Math.cos(t * 0.12 + 1.4)), h * (0.6 + 0.24 * Math.sin(t * 0.16 + 0.8)), u * 0.8, withAlpha(accent2, glowAlpha));

    // Decorative rings that slowly drift.
    ctx.save();
    ctx.strokeStyle = subtle;
    ctx.lineWidth = Math.max(1, u * 0.004);
    for (let i = 0; i < 3; i++) {
      const r = u * (0.3 + i * 0.16) + Math.sin(t * 0.4 + i) * u * 0.012;
      ctx.beginPath();
      ctx.arc(w * 0.86, h * 0.16, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawHeader(ctx: CanvasRenderingContext2D, w: number, h: number, chapter: PlanChapter, t: number, u: number): void {
    const k = u / 720;
    const padX = Math.round(w * 0.045);
    const top = Math.round(h * 0.045);
    const chipFont = `700 ${18 * k}px ${FAMILY}`;
    const label = `CHAPTER ${chapter.index + 1}/${plan.chapters.length}`;
    ctx.save();
    ctx.font = chipFont;
    ctx.textBaseline = 'middle';
    const chipW = ctx.measureText(label).width + 30 * k;
    const chipH = 34 * k;
    ctx.fillStyle = panelBg;
    roundRect(ctx, padX, top, chipW, chipH, chipH / 2);
    ctx.fill();
    ctx.fillStyle = chapter.accent;
    ctx.beginPath();
    ctx.arc(padX + 15 * k, top + chipH / 2, 5.5 * k, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = plan.palette.text === '#0f172a' ? '#0f172a' : '#e2e8f0';
    ctx.fillText(label, padX + 26 * k, top + chipH / 2 + 1);

    const tc = `${clock(t)} / ${clock(plan.totalSeconds)}`;
    ctx.font = `600 ${18 * k}px ${FAMILY}`;
    const tcW = ctx.measureText(tc).width + 30 * k;
    ctx.fillStyle = panelBg;
    roundRect(ctx, w - padX - tcW, top, tcW, chipH, chipH / 2);
    ctx.fill();
    ctx.fillStyle = muted;
    ctx.textAlign = 'center';
    ctx.fillText(tc, w - padX - tcW / 2, top + chipH / 2 + 1);
    ctx.restore();
  }

  function drawProgress(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, u: number): void {
    const margin = Math.round(w * 0.045);
    const barH = Math.max(4, Math.round(u * 0.008));
    const y = h - margin * 0.62;
    ctx.save();
    ctx.fillStyle = subtle;
    roundRect(ctx, margin, y, w - margin * 2, barH, barH / 2);
    ctx.fill();
    const frac = clamp(t / plan.totalSeconds);
    if (frac > 0) {
      const grad = ctx.createLinearGradient(margin, y, w - margin, y);
      grad.addColorStop(0, plan.palette.accent);
      grad.addColorStop(1, plan.palette.accent2);
      ctx.fillStyle = grad;
      roundRect(ctx, margin, y, Math.max(barH, (w - margin * 2) * frac), barH, barH / 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawBody(ctx: CanvasRenderingContext2D, w: number, h: number, chapter: PlanChapter, local: number, ui: number): void {
    const k = ui / 720; // ui = min(w,h)
    const margin = Math.round(w * 0.075);
    const contentW = w - margin * 2;
    const dur = chapter.durationSeconds;
    const inAlpha = clamp(local / 0.45);
    const outAlpha = clamp((dur - local) / 0.45);
    const alpha = Math.min(inAlpha, outAlpha || 1);
    const slide = (1 - inAlpha) * 0.022 * ui;
    const top = h * 0.17 + slide;
    const text = plan.palette.text;

    if (chapter.visual === 'title') {
      const fontPx = 0.098 * ui;
      let y = h * 0.3 + slide;
      const lines = wrap(ctx, plan.title, `900 ${fontPx}px ${FAMILY}`, contentW);
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = `900 ${fontPx}px ${FAMILY}`;
      ctx.fillStyle = text;
      for (const line of lines) {
        ctx.fillText(line, w / 2, y);
        y += fontPx * 1.14;
      }
      // Accent underline
      ctx.fillStyle = chapter.accent;
      const barW = Math.min(contentW * 0.24, 0.24 * ui);
      roundRect(ctx, w / 2 - barW / 2, y + 0.018 * ui, barW, 0.012 * ui, 0.006 * ui);
      ctx.fill();
      y += 0.07 * ui;
      ctx.font = `600 ${0.04 * ui}px ${FAMILY}`;
      ctx.fillStyle = muted;
      ctx.fillText(plan.styleLabel + ' · free on-device video', w / 2, y);
      ctx.restore();
      return;
    }

    if (chapter.visual === 'quote') {
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.fillStyle = chapter.accent;
      ctx.font = `900 ${0.15 * ui}px ${FAMILY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('“', margin, h * 0.2 + slide);
      ctx.restore();

      const fontPx = 0.062 * ui;
      const quote = chapter.quote || chapter.lines[0];
      const lines = wrap(ctx, quote, `800 ${fontPx}px ${FAMILY}`, contentW);
      const lineH = fontPx * 1.26;
      const blockH = lines.length * lineH;
      let y = Math.max(h * 0.3, h * 0.45 - blockH / 2) + slide;
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = `800 ${fontPx}px ${FAMILY}`;
      ctx.fillStyle = text;
      for (const l of lines) {
        ctx.fillText(l, w / 2, y);
        y += lineH;
      }
      ctx.strokeStyle = withAlpha(chapter.accent, 0.85);
      ctx.lineWidth = Math.max(2, 0.005 * ui);
      ctx.beginPath();
      ctx.moveTo(w / 2 - 0.06 * ui, y + 0.02 * ui);
      ctx.lineTo(w / 2 + 0.06 * ui, y + 0.02 * ui);
      ctx.stroke();
      ctx.font = `600 ${0.034 * ui}px ${FAMILY}`;
      ctx.fillStyle = muted;
      ctx.fillText(chapter.title, w / 2, y + 0.05 * ui);
      ctx.restore();
      return;
    }

    // 'points', 'stat' and 'recap' share a heading + bullets layout.
    const heading = chapter.visual === 'recap' ? 'Recap & Next Steps' : chapter.title;
    const headingPx = chapter.visual === 'recap' ? 0.06 * ui : 0.062 * ui;
    let y = top;

    if (chapter.visual === 'stat') {
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.fillStyle = chapter.accent;
      ctx.font = `900 ${0.14 * ui}px ${FAMILY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const num = String(chapter.stat ?? chapter.index + 1).padStart(2, '0');
      ctx.fillText(num, margin - 0.004 * ui, y - 0.02 * ui);
      ctx.font = `700 ${0.026 * ui}px ${FAMILY}`;
      ctx.fillStyle = muted;
      ctx.fillText('PART', margin + ctx.measureText(num).width * 0.0 + 0.004 * ui, y - 0.055 * ui);
      ctx.restore();
      y += 0.16 * ui;
    }

    y = paragraph(ctx, heading, margin, y, contentW, headingPx, 900, text, 'left', alpha);
    y += 0.035 * ui;

    ctx.save();
    ctx.fillStyle = chapter.accent;
    roundRect(ctx, margin, y, Math.min(contentW, 0.09 * ui), 0.008 * ui, 0.004 * ui);
    ctx.fill();
    ctx.restore();
    y += 0.045 * ui;

    const bulletPx = 0.045 * ui;
    const bulletFont = `700 ${bulletPx}px ${FAMILY}`;
    const bulletStart = 0.12;
    for (let i = 0; i < chapter.bullets.length; i++) {
      const appearAt = bulletStart + i * (0.62 / Math.max(1, chapter.bullets.length));
      const appear = chapter.visual === 'recap' ? 1 : clamp((local / dur - appearAt) / 0.12);
      if (appear <= 0) continue;
      ctx.save();
      ctx.globalAlpha *= appear * alpha;
      ctx.fillStyle = chapter.accent;
      ctx.beginPath();
      ctx.arc(margin + 0.012 * ui, y + bulletPx * 0.62, 0.011 * ui, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      const endY = paragraph(ctx, chapter.bullets[i], margin + 0.04 * ui, y, contentW - 0.04 * ui, bulletPx, 700, text, 'left', appear * alpha);
      y = endY + 0.024 * ui;
    }

    if (chapter.visual === 'recap') {
      const thanks = clamp((local / dur - 0.8) / 0.15);
      if (thanks > 0) {
        paragraph(ctx, 'Thanks for watching — go make something awesome.', margin, Math.min(y + 0.01 * ui, h * 0.66), contentW, 0.036 * ui, 700, chapter.accent, 'left', thanks * alpha);
      }
    }
  }

  function drawCaption(ctx: CanvasRenderingContext2D, w: number, h: number, chapter: PlanChapter, local: number, ui: number): void {
    const lines = chapter.lines;
    if (!lines.length) return;
    const rel = clamp(local / chapter.durationSeconds, 0, 0.9999);
    const idx = Math.min(lines.length - 1, Math.floor(rel * lines.length));
    const lineLocal = rel * lines.length - idx;
    const pop = clamp(lineLocal / 0.14);
    const fontPx = 0.034 * ui;
    const font = `600 ${fontPx}px ${FAMILY}`;
    const margin = Math.round(w * 0.075);
    const maxTextW = w - margin * 2 - 0.05 * ui;
    const wrapped = wrap(ctx, lines[idx], font, maxTextW);
    const lineH = fontPx * 1.28;
    const padX = 0.026 * ui;
    const padY = 0.02 * ui;
    let boxW = 0;
    ctx.save();
    ctx.font = font;
    for (const l of wrapped) boxW = Math.max(boxW, ctx.measureText(l).width);
    boxW += padX * 2;
    const boxH = wrapped.length * lineH + padY * 2;
    const bx = w / 2 - boxW / 2;
    const by = h - Math.round(h * 0.045) - boxH + (1 - pop) * 0.012 * ui;
    ctx.globalAlpha = 0.35 + 0.65 * pop;
    ctx.fillStyle = panelBg;
    roundRect(ctx, bx, by, boxW, boxH, 0.022 * ui);
    ctx.fill();
    ctx.strokeStyle = withAlpha(plan.palette.accent, 0.55);
    ctx.lineWidth = Math.max(1.5, 0.0035 * ui);
    ctx.stroke();
    ctx.globalAlpha = pop;
    ctx.fillStyle = plan.palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = font;
    for (let i = 0; i < wrapped.length; i++) {
      ctx.fillText(wrapped[i], w / 2, by + padY + i * lineH);
    }
    ctx.restore();
  }

  return {
    draw(ctx, tSeconds, w, h) {
      const t = clamp(tSeconds, 0, plan.totalSeconds);
      const chapter = chapterAt(t);
      const local = Math.max(0, t - chapter.startSecond);
      const ui = Math.min(w, h);

      drawBackground(ctx, w, h, t, chapter.accent, plan.palette.accent2);
      drawHeader(ctx, w, h, chapter, t, ui);
      drawBody(ctx, w, h, chapter, local, ui);
      drawCaption(ctx, w, h, chapter, local, ui);
      drawProgress(ctx, w, h, t, ui);

      // Short fade-in at the very beginning of the video.
      if (t < 0.35) {
        ctx.save();
        ctx.globalAlpha = 1 - t / 0.35;
        ctx.fillStyle = plan.palette.bg1;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    },
  };
}
