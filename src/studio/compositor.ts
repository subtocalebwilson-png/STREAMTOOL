/**
 * Studio compositor: draws camera / game-screen / image / text layers onto a
 * single canvas so it can be previewed, recorded, and sent live over WebRTC.
 */

export type LayerKind = 'camera' | 'screen' | 'image' | 'text';

export interface StudioLayer {
  id: string;
  kind: LayerKind;
  label: string;
  /** Normalized geometry relative to the canvas (0..1). */
  x: number;
  y: number;
  w: number;
  h: number;
  fit: 'cover' | 'contain';
  mirror: boolean;
  /** Corner radius as a fraction of half the shorter layer side (0..0.5). */
  radius: number;
  text?: string;
  /** Font size in px at the 720 baseline (scaled to the canvas). */
  fontSize?: number;
  weight?: number;
  color?: string;
  pill?: boolean;
}

export type DrawableMedia = HTMLVideoElement | HTMLImageElement | ImageBitmap | OffscreenCanvas;

export interface FrameOptions {
  selectedId?: string | null;
  time: number;
  showHint?: boolean;
  recording?: boolean;
}

const FONT_FAMILY = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export function mediaSize(media: DrawableMedia): { w: number; h: number } {
  if (media instanceof HTMLVideoElement) {
    return { w: media.videoWidth, h: media.videoHeight };
  }
  if (media instanceof HTMLImageElement) {
    return { w: media.naturalWidth, h: media.naturalHeight };
  }
  if (media instanceof ImageBitmap) {
    return { w: media.width, h: media.height };
  }
  const oc = media as OffscreenCanvas;
  return { w: oc.width, h: oc.height };
}

export function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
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

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  const paragraphs = text.split(/\n+/);
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${line} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        out.push(line);
        line = words[i];
      }
    }
    out.push(line);
  }
  return out.length ? out : [' '];
}

export interface TextLayout {
  fontPx: number;
  weight: number;
  padX: number;
  padY: number;
  lines: string[];
  lineH: number;
  boxW: number;
  boxH: number;
}

export function layoutTextLayer(ctx: CanvasRenderingContext2D, layer: StudioLayer, canvasW: number, canvasH: number): TextLayout {
  const base = Math.min(canvasW, canvasH) / 720;
  const fontPx = (layer.fontSize ?? 44) * base;
  const weight = layer.weight ?? 800;
  ctx.font = `${weight} ${fontPx}px ${FONT_FAMILY}`;
  const padX = fontPx * 0.5;
  const padY = fontPx * 0.32;
  const maxW = Math.max(48, layer.w * canvasW - padX * 2);
  const lines = wrapLines(ctx, (layer.text || '').trim() || 'Add your text', maxW);
  const lineH = fontPx * 1.18;
  let maxLineW = 0;
  for (const l of lines) maxLineW = Math.max(maxLineW, ctx.measureText(l).width);
  const boxW = Math.min(layer.w * canvasW, maxLineW + padX * 2);
  const boxH = lines.length * lineH + padY * 2;
  return { fontPx, weight, padX, padY, lines, lineH, boxW, boxH };
}

function drawMediaLayer(
  ctx: CanvasRenderingContext2D,
  layer: StudioLayer,
  media: DrawableMedia | null | undefined,
  canvasW: number,
  canvasH: number,
): void {
  if (!media) return;
  const size = mediaSize(media);
  if (!size.w || !size.h) return;

  const dx = layer.x * canvasW;
  const dy = layer.y * canvasH;
  const dw = layer.w * canvasW;
  const dh = layer.h * canvasH;
  const radiusPx = layer.radius * Math.min(dw, dh);

  let sx = 0;
  let sy = 0;
  let sw = size.w;
  let sh = size.h;
  let tx = dx;
  let ty = dy;
  let tw = dw;
  let th = dh;

  if (layer.fit === 'cover') {
    const targetAspect = dw / dh;
    const srcAspect = size.w / size.h;
    if (srcAspect > targetAspect) {
      sw = size.h * targetAspect;
      sx = (size.w - sw) / 2;
    } else {
      sh = size.w / targetAspect;
      sy = (size.h - sh) / 2;
    }
  } else {
    const scale = Math.min(dw / size.w, dh / size.h);
    tw = size.w * scale;
    th = size.h * scale;
    tx = dx + (dw - tw) / 2;
    ty = dy + (dh - th) / 2;
  }

  ctx.save();
  if (radiusPx > 0) {
    roundRectPath(ctx, tx, ty, tw, th, radiusPx);
    ctx.clip();
  }
  if (layer.mirror) {
    ctx.translate(tx + tw, ty);
    ctx.scale(-1, 1);
    ctx.drawImage(media, sx, sy, sw, sh, 0, 0, tw, th);
  } else {
    ctx.drawImage(media, sx, sy, sw, sh, tx, ty, tw, th);
  }
  ctx.restore();

  if (radiusPx > 0) {
    ctx.save();
    roundRectPath(ctx, tx, ty, tw, th, radiusPx);
    ctx.lineWidth = Math.max(2, Math.min(tw, th) * 0.012);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.stroke();
    ctx.restore();
  }
}

export function drawStudioFrame(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  layers: StudioLayer[],
  resolve: (layer: StudioLayer) => DrawableMedia | null | undefined,
  opts: FrameOptions,
): void {
  // Backdrop
  const bg = ctx.createLinearGradient(0, 0, canvasW, canvasH);
  bg.addColorStop(0, '#0b1022');
  bg.addColorStop(1, '#1a0f36');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvasW, canvasH);

  const minSide = Math.min(canvasW, canvasH);
  const t = opts.time;
  const blob = (cx: number, cy: number, radius: number, color: string) => {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvasW, canvasH);
  };
  blob(
    canvasW * (0.5 + 0.28 * Math.sin(t * 0.21)),
    canvasH * (0.45 + 0.25 * Math.cos(t * 0.16)),
    minSide * 0.75,
    'rgba(34,211,238,0.17)',
  );
  blob(
    canvasW * (0.5 + 0.24 * Math.cos(t * 0.13 + 1.2)),
    canvasH * (0.55 + 0.22 * Math.sin(t * 0.19 + 0.6)),
    minSide * 0.7,
    'rgba(168,85,247,0.18)',
  );

  for (const layer of layers) {
    if (layer.kind === 'text') {
      const l = layoutTextLayer(ctx, layer, canvasW, canvasH);
      const bx = layer.x * canvasW;
      const by = layer.y * canvasH;
      ctx.save();
      if (layer.pill !== false) {
        ctx.fillStyle = 'rgba(7,11,31,0.74)';
        roundRectPath(ctx, bx, by, l.boxW, l.boxH, Math.min(l.fontPx * 0.5, l.boxH / 2));
        ctx.fill();
        ctx.strokeStyle = 'rgba(34,211,238,0.5)';
        ctx.lineWidth = Math.max(1.5, l.fontPx * 0.04);
        ctx.stroke();
      }
      ctx.fillStyle = layer.color || '#f8fafc';
      ctx.textBaseline = 'middle';
      ctx.font = `${l.weight} ${l.fontPx}px ${FONT_FAMILY}`;
      for (let i = 0; i < l.lines.length; i++) {
        ctx.fillText(l.lines[i], bx + l.padX, by + l.padY + l.lineH * (i + 0.5));
      }
      ctx.restore();
      continue;
    }
    drawMediaLayer(ctx, layer, resolve(layer), canvasW, canvasH);
  }

  if (opts.showHint && layers.length === 0) {
    ctx.save();
    ctx.fillStyle = 'rgba(248,250,252,0.72)';
    const size = Math.min(canvasW, canvasH) * 0.055;
    ctx.font = `700 ${size}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Tap “Camera” or “Game screen” to start', canvasW / 2, canvasH / 2 - size * 0.5);
    ctx.font = `500 ${size * 0.62}px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(148,163,184,0.9)';
    ctx.fillText('Everything stays on your device — free, no account', canvasW / 2, canvasH / 2 + size * 0.7);
    ctx.restore();
  }

  if (opts.selectedId && !opts.recording) {
    const layer = layers.find((l) => l.id === opts.selectedId);
    if (layer) {
      let bx = layer.x * canvasW;
      let by = layer.y * canvasH;
      let bw = layer.w * canvasW;
      let bh = layer.h * canvasH;
      if (layer.kind === 'text') {
        const l = layoutTextLayer(ctx, layer, canvasW, canvasH);
        bw = l.boxW;
        bh = l.boxH;
      }
      ctx.save();
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = Math.max(2, minSide * 0.005);
      ctx.setLineDash([minSide * 0.02, minSide * 0.014]);
      roundRectPath(ctx, bx - 2, by - 2, bw + 4, bh + 4, minSide * 0.02);
      ctx.stroke();
      ctx.restore();
    }
  }
}

/** Returns the top-most layer under a normalized point, or null. */
export function pickLayerAt(
  ctx: CanvasRenderingContext2D,
  layers: StudioLayer[],
  canvasW: number,
  canvasH: number,
  nx: number,
  ny: number,
): StudioLayer | null {
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    const px = nx * canvasW;
    const py = ny * canvasH;
    let bw = layer.w * canvasW;
    let bh = layer.h * canvasH;
    if (layer.kind === 'text') {
      const l = layoutTextLayer(ctx, layer, canvasW, canvasH);
      bw = l.boxW;
      bh = l.boxH;
    }
    const bx = layer.x * canvasW;
    const by = layer.y * canvasH;
    if (px >= bx - 8 && px <= bx + bw + 8 && py >= by - 8 && py <= by + bh + 8) {
      return layer;
    }
  }
  return null;
}
