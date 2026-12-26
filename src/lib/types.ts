export type PlanVisual = 'title' | 'points' | 'quote' | 'stat' | 'recap';
export type MusicMood = 'energetic' | 'chill' | 'epic';

export interface PlanChapter {
  index: number;
  title: string;
  visual: PlanVisual;
  accent: string;
  startSecond: number;
  durationSeconds: number;
  lines: string[];
  bullets: string[];
  quote: string | null;
  stat: number | null;
}

export interface VideoPlan {
  prompt: string;
  title: string;
  slug: string;
  topic: string;
  style: string;
  styleLabel: string;
  palette: { bg1: string; bg2: string; accent: string; accent2: string; text: string };
  musicMood: MusicMood;
  aspect: '16:9' | '9:16';
  width: number;
  height: number;
  fps: number;
  durationMinutes: number;
  totalSeconds: number;
  keywords: string[];
  chapters: PlanChapter[];
  generator: {
    engine: string;
    provider: string;
    cost: number;
    creditsUsed: number;
    needsApiKey: boolean;
  };
}

export interface Platform {
  id: string;
  name: string;
  color: string;
  ingest: 'rtmp' | 'whip' | 'app';
  rtmpUrl: string | null;
  dashboardUrl: string;
  needsStreamKey: boolean;
  steps: string[];
  note: string;
}
