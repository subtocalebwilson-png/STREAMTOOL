import type { Platform, VideoPlan } from './types';

export interface PlanRequest {
  prompt: string;
  durationMinutes: number;
  style?: string;
  aspect?: '16:9' | '9:16';
}

export async function fetchPlan(req: PlanRequest): Promise<VideoPlan> {
  const res = await fetch('/api/video/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Plan request failed (${res.status})`);
  }
  return data as VideoPlan;
}

export async function fetchPlatforms(): Promise<Platform[]> {
  const res = await fetch('/api/platforms');
  if (!res.ok) throw new Error(`Could not load destinations (${res.status})`);
  const data = await res.json();
  return data.platforms as Platform[];
}
