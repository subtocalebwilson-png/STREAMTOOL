/**
 * STREAMTOOL free on-device video plan generator.
 *
 * Procedural, deterministic and completely free: it runs locally on the server
 * (and needs no API key, no account and no credits). It turns a prompt +
 * duration (3–20 minutes) into a structured scene plan that the browser renders
 * into a real downloadable WebM video using WebCodecs.
 */

export const MIN_MINUTES = 3;
export const MAX_MINUTES = 20;
export const FPS = 30;

const STYLES = {
  auto: null,
  neon: {
    id: 'neon',
    label: 'Neon Arcade',
    bg1: '#070b1f',
    bg2: '#1a0b3a',
    accent: '#22d3ee',
    accent2: '#a855f7',
    text: '#f8fafc',
    mood: 'energetic',
  },
  gaming: {
    id: 'gaming',
    label: 'Game Day',
    bg1: '#0f172a',
    bg2: '#111827',
    accent: '#22c55e',
    accent2: '#f97316',
    text: '#f8fafc',
    mood: 'energetic',
  },
  minimal: {
    id: 'minimal',
    label: 'Clean Minimal',
    bg1: '#f8fafc',
    bg2: '#e2e8f0',
    accent: '#2563eb',
    accent2: '#0f172a',
    text: '#0f172a',
    mood: 'chill',
  },
  cinematic: {
    id: 'cinematic',
    label: 'Cinematic',
    bg1: '#0a0a0a',
    bg2: '#1c1917',
    accent: '#f59e0b',
    accent2: '#ef4444',
    text: '#fafaf9',
    mood: 'epic',
  },
  podcast: {
    id: 'podcast',
    label: 'Talk Show',
    bg1: '#111827',
    bg2: '#312e81',
    accent: '#f472b6',
    accent2: '#38bdf8',
    text: '#f8fafc',
    mood: 'chill',
  },
};

const STYLE_IDS = ['neon', 'gaming', 'minimal', 'cinematic', 'podcast'];

const STOPWORDS = new Set(
  `a an the and or but of to in on for with about into over after before from by is are was were be been being this that these those it its my your our their me you we they he she i do does did how what why when where who which make making made create creating video videos clip clips short shorts long minute minutes min longform please want need show tell explain explained tutorial guide tips tip best top new using use used can could should would will just like just very really some any all more most much many lot lots thing things stuff get gets getting got let lets go going also then than there here so if as at up out off not no yes oh uh um hey okay ok intro outro part step steps easy simple quick fast free ai`
    .split(/\s+/)
    .filter(Boolean),
);

export class PlanError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PlanError';
    this.status = 400;
  }
}

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function titleCase(str) {
  const small = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'vs', 'at', 'by']);
  return str
    .split(/\s+/)
    .map((w, i) => {
      if (w.length > 3 && w === w.toUpperCase()) return w; // keep acronyms
      if (i > 0 && small.has(w.toLowerCase())) return w.toLowerCase();
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
}

export function normalizePrompt(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 240);
}

function extractKeywords(prompt) {
  const words = prompt
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ''))
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  const seen = new Set();
  const out = [];
  for (const w of words) {
    if (!seen.has(w)) {
      seen.add(w);
      out.push(w);
    }
  }
  return out;
}

const INTRO_LINES = [
  'Welcome to {title}.',
  'In the next {minutes} minutes we break {topic} down into {chapters} clear chapters.',
  'No fluff, no filler — just the parts that actually matter.',
  'Grab a snack, get comfortable, and let us get into it.',
];

const BODY_LINES = [
  'First up: {kw}. That is where {topic} really starts.',
  'Think of {kw} as the foundation everything else sits on.',
  'Most people skip this part — and that is exactly why it matters.',
  'Keep {kw} simple: one goal, one habit, one small win at a time.',
  'Here is a quick way to test it yourself before you move on.',
  'Notice how {kw} connects back to {topic} in a way that is easy to miss.',
  'If you only remember one thing from this chapter, make it this one.',
  'Try it in small steps, then build on what worked.',
  'The trick is to stay consistent, not perfect.',
  'Now let us raise the bar a little higher.',
  'A common mistake is overthinking {kw} before trying it.',
  'Short feedback loops make {kw} a lot easier to improve.',
  'There are plenty of tools out there — pick one and master it.',
  'Write it down, look at it again later, and notice what changed.',
  'This is the part where {topic} starts to feel natural.',
  'Stream it, share it, or save it — whatever keeps the momentum going.',
  'The details matter here, so take it slow if you need to.',
  'Once {kw} clicks, the rest of this chapter falls into place.',
];

const OUTRO_LINES = [
  'That is {title} — you made it to the end.',
  'Quick recap: {recap}.',
  'If this helped, send it to a friend who needs it.',
  'Pick one thing from this video and try it today.',
  'Thanks for watching — go make something awesome.',
];

const BULLET_TEMPLATES = [
  'Start with {kw}',
  'Keep it simple and repeatable',
  'One small step at a time',
  'Measure what actually works',
  'Avoid the busywork trap',
  'Share your progress',
  'Build a routine around it',
  'Adjust, do not quit',
  'Look for feedback',
  'Protect your momentum',
  'Make it fun',
  'Stay curious about {kw}',
];

const QUOTES = [
  '{topic} works best when you keep showing up.',
  'Small steps still move {topic} forward.',
  'Clarity beats complexity — especially with {topic}.',
  'The best time to start {topic} is right now.',
  'Progress on {topic} comes from curiosity, not pressure.',
];

const TITLE_PATTERNS = [
  'Why {kw} Matters',
  '{kw}: The Basics',
  'Getting Started With {kw}',
  'The {kw} Playbook',
  'Level Up Your {kw}',
  'Common {kw} Mistakes',
  'Your {kw} Toolkit',
  'Behind the Scenes: {kw}',
  'The Next Step: {kw}',
];

function fill(tpl, vars) {
  return tpl
    .replace(/\{kw\}/g, vars.kw || vars.topic)
    .replace(/\{kwTitle\}/g, titleCase(vars.kw || vars.topic))
    .replace(/\{topic\}/g, vars.topic)
    .replace(/\{title\}/g, vars.title)
    .replace(/\{minutes\}/g, String(vars.minutes))
    .replace(/\{chapters\}/g, String(vars.chapters))
    .replace(/\{recap\}/g, vars.recap || '');
}

export function generateVideoPlan(input = {}) {
  const prompt = normalizePrompt(input.prompt);
  if (prompt.length < 3) {
    throw new PlanError('Tell us what the video should be about (at least 3 characters).');
  }

  const rawMinutes = Number(input.durationMinutes);
  if (!Number.isFinite(rawMinutes)) {
    throw new PlanError(`Duration must be a number between ${MIN_MINUTES} and ${MAX_MINUTES} minutes.`);
  }
  const durationMinutes = Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(rawMinutes)));
  const totalSeconds = durationMinutes * 60;

  const requestedStyle = typeof input.style === 'string' ? input.style : 'auto';
  if (requestedStyle !== 'auto' && !STYLES[requestedStyle]) {
    throw new PlanError(`Unknown style. Choose one of: auto, ${STYLE_IDS.join(', ')}.`);
  }

  const requestedAspect = typeof input.aspect === 'string' ? input.aspect : '16:9';
  if (requestedAspect !== '16:9' && requestedAspect !== '9:16') {
    throw new PlanError('Aspect must be 16:9 or 9:16.');
  }

  const seed = hashString(`${prompt}|${durationMinutes}|${requestedStyle}|${requestedAspect}`);
  const rng = mulberry32(seed);

  const styleId = requestedStyle === 'auto' ? STYLE_IDS[seed % STYLE_IDS.length] : requestedStyle;
  const style = STYLES[styleId];

  const keywords = extractKeywords(prompt);
  const primaryKw = keywords[0] || prompt.toLowerCase();
  const topic = prompt.length > 60 ? prompt.slice(0, 57).trimEnd() + '…' : prompt;
  const titleSource = keywords.length >= 2 ? keywords.slice(0, 4).join(' ') : prompt;
  const title = titleCase(titleSource.length > 52 ? titleSource.slice(0, 49).trimEnd() + '…' : titleSource);

  // Roughly one chapter per 45–55 seconds; 3 min → 4 chapters, 20 min → 22–24.
  const chapterCount = Math.max(4, Math.min(24, Math.round(totalSeconds / 50)));
  const base = Math.floor(totalSeconds / chapterCount);
  let remainder = totalSeconds - base * chapterCount;

  const usedTitles = new Set();
  const usedLines = new Set();

  const chapters = [];
  for (let i = 0; i < chapterCount; i++) {
    const isFirst = i === 0;
    const isLast = i === chapterCount - 1;
    const chapterSeconds = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;

    const kw = keywords.length ? keywords[i % keywords.length] : primaryKw;

    let chTitle;
    if (isFirst) {
      chTitle = 'Intro';
    } else if (isLast) {
      chTitle = 'Recap & Next Steps';
    } else {
      let attempt = 0;
      do {
        const pattern = pick(rng, TITLE_PATTERNS);
        chTitle = fill(pattern, { kw: kw, topic, title });
        attempt++;
      } while (usedTitles.has(chTitle) && attempt < 12);
    }
    usedTitles.add(chTitle);

    const visual = isFirst
      ? 'title'
      : isLast
      ? 'recap'
      : i % 3 === 1
      ? 'points'
      : i % 3 === 2
      ? 'quote'
      : 'stat';

    // ~9 seconds per narration line, at least 3 and at most 8 lines per chapter.
    const lineCount = Math.max(3, Math.min(8, Math.round(chapterSeconds / 9)));
    const lines = [];
    for (let l = 0; l < lineCount; l++) {
      let line;
      let attempt = 0;
      do {
        if (isFirst) {
          line = fill(INTRO_LINES[Math.min(l, INTRO_LINES.length - 1)], {
            title,
            topic: title,
            minutes: durationMinutes,
            chapters: chapterCount,
          });
        } else if (isLast) {
          line = fill(OUTRO_LINES[Math.min(l, OUTRO_LINES.length - 1)], {
            title,
            topic: title,
            recap: 'the key ideas from every chapter',
          });
        } else {
          line = fill(pick(rng, BODY_LINES), { kw, topic });
        }
        attempt++;
      } while (usedLines.has(line) && attempt < 8);
      usedLines.add(line);
      lines.push(line);
    }

    const bullets = [];
    const bulletCount = visual === 'points' ? 3 : 2;
    for (let b = 0; b < bulletCount; b++) {
      bullets.push(fill(BULLET_TEMPLATES[(i * 3 + b * 5) % BULLET_TEMPLATES.length], { kw, topic }));
    }

    chapters.push({
      index: i,
      title: chTitle,
      visual,
      accent: i % 2 === 0 ? style.accent : style.accent2,
      startSecond: chapters.length ? chapters[chapters.length - 1].startSecond + chapters[chapters.length - 1].durationSeconds : 0,
      durationSeconds: chapterSeconds,
      lines,
      bullets,
      quote: visual === 'quote' ? fill(pick(rng, QUOTES), { topic: title }) : null,
      stat: visual === 'stat' ? i + 1 : null,
    });
  }

  const slug =
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'video';

  return {
    prompt,
    title,
    slug,
    topic,
    style: styleId,
    styleLabel: style.label,
    palette: {
      bg1: style.bg1,
      bg2: style.bg2,
      accent: style.accent,
      accent2: style.accent2,
      text: style.text,
    },
    musicMood: style.mood,
    aspect: requestedAspect,
    width: requestedAspect === '9:16' ? 720 : 1280,
    height: requestedAspect === '9:16' ? 1280 : 720,
    fps: FPS,
    durationMinutes,
    totalSeconds,
    keywords,
    chapters,
    generator: {
      engine: 'streamtool-ondevice-procedural-v1',
      provider: 'local',
      cost: 0,
      creditsUsed: 0,
      needsApiKey: false,
    },
  };
}
