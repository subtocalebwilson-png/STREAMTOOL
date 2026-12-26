import { useEffect, useState } from 'react';
import { fetchPlatforms } from '../lib/api';
import { loadSetting, saveSetting } from '../lib/storage';
import type { Platform } from '../lib/types';

function badgeFor(p: Platform): { text: string; cls: string } {
  if (p.ingest === 'whip') return { text: 'Browser direct · WHIP', cls: 'ok' };
  if (p.ingest === 'app') return { text: 'Phone app only', cls: 'warn' };
  return { text: 'RTMP · needs free relay', cls: '' };
}

export default function Connect() {
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [vault, setVault] = useState<Record<string, string>>(() => loadSetting<Record<string, string>>('vault', {}));
  const [whipUrl, setWhipUrl] = useState<string>(() => loadSetting('whipUrl', ''));
  const [copied, setCopied] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetchPlatforms()
      .then((list) => {
        if (!alive) return;
        setPlatforms(list);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setLoadError(err instanceof Error ? err.message : 'Could not load destinations.');
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  async function copy(text: string, tag: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(tag);
      window.setTimeout(() => setCopied((c) => (c === tag ? null : c)), 1600);
    } catch {
      setFlash('Clipboard is blocked in this browser — long-press the field to copy it manually.');
    }
  }

  function updateWhipUrl(value: string) {
    setWhipUrl(value);
    saveSetting('whipUrl', value.trim());
  }

  function updateKey(platformId: string, value: string) {
    const next = { ...vault, [platformId]: value };
    setVault(next);
    saveSetting('vault', next);
  }

  function clearKey(platformId: string) {
    const next = { ...vault };
    delete next[platformId];
    setVault(next);
    saveSetting('vault', next);
  }

  function clearEverything() {
    if (!window.confirm('Remove all saved stream keys, the WHIP URL and preferences from this browser?')) return;
    try {
      const doomed: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('streamtool.')) doomed.push(k);
      }
      doomed.forEach((k) => localStorage.removeItem(k));
    } catch {
      /* storage may be unavailable */
    }
    setVault({});
    setWhipUrl('');
    setFlash('Saved keys and settings were removed from this browser.');
  }

  const whipPlatform = platforms.find((p) => p.id === 'whip');

  return (
    <>
      <div className="card">
        <h2>Connect your platforms</h2>
        <p className="muted">
          STREAMTOOL runs entirely in your phone browser. Keys you paste here stay on this device (browser storage) and are never
          uploaded anywhere. Here is exactly how each platform works from a phone, and what to paste where.
        </p>
        <div className="row">
          <span className="chip ok">100% free</span>
          <span className="chip">No accounts</span>
          <span className="chip">No credits</span>
          <span className="chip">Keys stay on-device</span>
        </div>
      </div>

      <div className="card">
        <h2>Direct live output · WHIP</h2>
        <p className="muted">
          The one live protocol a phone browser can send straight to is <strong>WHIP</strong> (WebRTC-HTTP Ingestion Protocol). It is an
          open, royalty-free standard supported by free servers such as MediaMTX, Cloudflare Stream, and many WHIP bridges. Paste your
          WHIP ingest URL here (or in Studio → Go live) and tap <strong>Go live</strong> — your camera, game screen, mic and music mix
          go out live.
        </p>
        <div className="field">
          <label htmlFor="connect-whip">WHIP ingest URL</label>
          <input
            id="connect-whip"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://your-relay.example.com/whip/endpoint"
            value={whipUrl}
            onChange={(e) => updateWhipUrl(e.target.value)}
          />
        </div>
        <p className="muted small">
          {whipPlatform ? whipPlatform.note : 'WHIP endpoints are provided by the relay or bridge you run or subscribe to — STREAMTOOL does not host a relay.'}
        </p>
      </div>

      {flash && (
        <div className="notice" role="status">
          <span>{flash}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setFlash(null)}>
            ✕
          </button>
        </div>
      )}
      {loadError && (
        <div className="notice error" role="alert">
          <span>{loadError}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setLoadError(null)}>
            ✕
          </button>
        </div>
      )}

      {loading && <p className="muted">Loading platform guides…</p>}

      <div className="platform-grid">
        {platforms.map((p) => {
          const badge = badgeFor(p);
          return (
            <article className="card" key={p.id}>
              <div className="platform-head">
                <span className="dot" style={{ background: p.color }} />
                <h3>{p.name}</h3>
                <span className={`chip ${badge.cls}`}>{badge.text}</span>
              </div>
              <p className="muted">{p.note}</p>
              <ol className="steps">
                {p.steps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>

              {p.rtmpUrl && (
                <div className="copy-field">
                  <code>{p.rtmpUrl}</code>
                  <button type="button" className="btn small" onClick={() => void copy(p.rtmpUrl ?? '', `url-${p.id}`)}>
                    {copied === `url-${p.id}` ? 'Copied ✓' : 'Copy URL'}
                  </button>
                </div>
              )}

              {p.needsStreamKey && (
                <div className="field">
                  <label htmlFor={`key-${p.id}`}>Stream key · stored only on this device</label>
                  <input
                    id={`key-${p.id}`}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Paste your stream key…"
                    value={vault[p.id] ?? ''}
                    onChange={(e) => updateKey(p.id, e.target.value)}
                  />
                  {vault[p.id] ? (
                    <div className="row">
                      <button type="button" className="btn small" onClick={() => void copy(vault[p.id] ?? '', `key-${p.id}`)}>
                        {copied === `key-${p.id}` ? 'Copied ✓' : 'Copy key'}
                      </button>
                      <button type="button" className="btn small danger" onClick={() => clearKey(p.id)}>
                        Remove key
                      </button>
                    </div>
                  ) : null}
                </div>
              )}

              <div className="row between">
                <a className="link" href={p.dashboardUrl} target="_blank" rel="noreferrer noopener">
                  Open {p.name} dashboard ↗
                </a>
                {p.ingest === 'rtmp' && <span className="muted small">Pair with an RTMP → WHIP relay</span>}
              </div>
            </article>
          );
        })}
      </div>

      <div className="card">
        <h2>How RTMP platforms go live from a phone</h2>
        <p className="muted">
          Twitch, YouTube, Kick, X and Facebook ingest <strong>RTMP</strong> — a raw TCP protocol that browsers are not allowed to open.
          The free, standard fix: run a small relay/bridge (for example the open-source MediaMTX server with its WHIP input and RTMP
          output, or a WHIP bridge offered by your provider). STREAMTOOL sends WebRTC (WHIP) to the relay, and the relay forwards RTMP
          to your platform using your stream key and the RTMP URL shown on each card above. You can self-host the relay for free, or use
          the bridge your platform/provider gives you.
        </p>
        <p className="muted small">
          TikTok and Instagram Live do not offer public third-party ingest keys — use their in-app live feature for those two, or stream
          through a platform that does support it (e.g. YouTube with a low-latency stream).
        </p>
      </div>

      <div className="card">
        <h2>Privacy & saved data</h2>
        <p className="muted">
          Stream keys and preferences are saved in this browser's local storage only. They are not sent to STREAMTOOL's server. Clearing
          your browser data or tapping the button below removes them.
        </p>
        <button type="button" className="btn small danger" onClick={clearEverything}>
          Clear saved keys & preferences
        </button>
      </div>
    </>
  );
}
