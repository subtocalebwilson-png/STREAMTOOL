import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';

let server;
let base;

before(async () => {
  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '0.0.0.0', resolve);
  });
  const { port } = server.address();
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function postPlan(body) {
  const res = await fetch(`${base}/api/video/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { res, json: await res.json() };
}

test('health endpoint reports the free local generator', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.services.cost, 0);
  assert.equal(json.services.planGenerator, 'local');
});

test('platform catalog covers the requested destinations', async () => {
  const res = await fetch(`${base}/api/platforms`);
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.ok(Array.isArray(json.platforms));
  const ids = json.platforms.map((p) => p.id);
  for (const id of ['twitch', 'youtube', 'kick', 'tiktok', 'whip']) {
    assert.ok(ids.includes(id), `missing ${id}`);
  }
  const twitch = json.platforms.find((p) => p.id === 'twitch');
  assert.equal(twitch.rtmpUrl, 'rtmp://live.twitch.tv/app');
  assert.equal(twitch.needsStreamKey, true);
  const tiktok = json.platforms.find((p) => p.id === 'tiktok');
  assert.equal(tiktok.ingest, 'app');
  for (const p of json.platforms) {
    assert.ok(p.steps.length >= 2, `${p.id} needs steps`);
    assert.ok(p.note.length > 10, `${p.id} needs a note`);
    assert.ok(p.dashboardUrl.startsWith('https://'), `${p.id} needs https dashboard`);
  }
});

test('plan generator creates a free 3-minute plan with correct chapter math', async () => {
  const { res, json } = await postPlan({
    prompt: '7 tips to win more games on mobile',
    durationMinutes: 3,
    style: 'gaming',
    aspect: '16:9',
  });
  assert.equal(res.status, 200);
  assert.equal(json.totalSeconds, 180);
  assert.equal(json.durationMinutes, 3);
  assert.equal(json.generator.cost, 0);
  assert.equal(json.generator.creditsUsed, 0);
  assert.equal(json.generator.needsApiKey, false);
  assert.ok(json.chapters.length >= 4, 'expected several chapters');
  assert.ok(json.slug.length > 0, 'expected a filename slug');
  assert.equal(json.chapters[0].startSecond, 0);
  let cursor = 0;
  for (const ch of json.chapters) {
    assert.equal(ch.startSecond, cursor);
    assert.ok(ch.durationSeconds >= 8, 'chapter too short');
    assert.ok(ch.lines.length >= 1);
    cursor += ch.durationSeconds;
  }
  assert.equal(cursor, 180, 'chapters must cover the full duration');
  assert.equal(json.width, 1280);
  assert.equal(json.height, 720);
  assert.ok(json.keywords.length > 0);
});

test('plan generator clamps duration into the free 3–20 minute range', async () => {
  const low = await postPlan({ prompt: 'speedrun strategy guide', durationMinutes: 1 });
  assert.equal(low.res.status, 200);
  assert.equal(low.json.totalSeconds, 180);
  assert.equal(low.json.durationMinutes, 3);

  const high = await postPlan({ prompt: 'speedrun strategy guide', durationMinutes: 45 });
  assert.equal(high.res.status, 200);
  assert.equal(high.json.totalSeconds, 1200);
  assert.equal(high.json.durationMinutes, 20);
});

test('plan generator supports vertical 9:16 output', async () => {
  const { res, json } = await postPlan({
    prompt: 'minecraft build battle highlights',
    durationMinutes: 10,
    aspect: '9:16',
  });
  assert.equal(res.status, 200);
  assert.equal(json.aspect, '9:16');
  assert.equal(json.width, 720);
  assert.equal(json.height, 1280);
  assert.equal(json.totalSeconds, 600);
});

test('plan generator rejects bad input with helpful errors', async () => {
  const empty = await postPlan({ prompt: '', durationMinutes: 5 });
  assert.equal(empty.res.status, 400);
  assert.ok(empty.json.error.length > 0);
  assert.equal(empty.json.minMinutes, 3);
  assert.equal(empty.json.maxMinutes, 20);

  const badStyle = await postPlan({ prompt: 'valid idea here', durationMinutes: 5, style: 'nope' });
  assert.equal(badStyle.res.status, 400);
  assert.match(badStyle.json.error, /Unknown style/);

  const nanDuration = await postPlan({ prompt: 'valid idea here', durationMinutes: 'abc' });
  assert.equal(nanDuration.res.status, 400);
});

test('unknown API route returns JSON 404', async () => {
  const res = await fetch(`${base}/api/does-not-exist`);
  assert.equal(res.status, 404);
  const json = await res.json();
  assert.ok(json.error);
});

test('plan endpoints answer unsupported methods with 405 and Allow: POST', async () => {
  for (const path of ['/api/video/plan', '/api/plan']) {
    const res = await fetch(`${base}${path}`);
    assert.equal(res.status, 405, `${path} GET should be 405`);
    assert.equal(res.headers.get('allow'), 'POST');
    const json = await res.json();
    assert.ok(json.error);
  }
});

test('POST /api/plan alias returns the same free plan', async () => {
  const res = await fetch(`${base}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'mobile streaming tips for new creators', durationMinutes: 3 }),
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.totalSeconds, 180);
  assert.equal(json.generator.cost, 0);
  assert.equal(json.generator.creditsUsed, 0);
});
