/**
 * WHIP (WebRTC-HTTP Ingestion Protocol) live output.
 * This is the one live transport a mobile browser can perform natively:
 * the browser encodes the canvas + audio, negotiates SDP over HTTP POST and
 * streams the media to a WHIP-compatible endpoint.
 */

export type WhipState = 'connecting' | 'live' | 'closed' | 'error';

export interface WhipHandle {
  stop(): Promise<void>;
  pc: RTCPeerConnection;
}

export interface StartWhipOptions {
  url: string;
  stream: MediaStream;
  onState?: (state: WhipState, detail?: string) => void;
}

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', onChange);
      window.clearTimeout(timer);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = window.setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

export async function startWhip({ url, stream, onState }: StartWhipOptions): Promise<WhipHandle> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('The WHIP endpoint must be a full URL (https://… or http://…).');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('WHIP endpoints must use http:// or https://.');
  }
  if (typeof RTCPeerConnection === 'undefined') {
    throw new Error('This browser does not support WebRTC, so WHIP live output is unavailable.');
  }

  onState?.('connecting');

  const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
  const stopTracks = () => {
    try {
      pc.close();
    } catch {
      /* ignore */
    }
  };

  try {
    for (const track of stream.getTracks()) {
      pc.addTrack(track, stream);
    }

    pc.addEventListener('connectionstatechange', () => {
      const s = pc.connectionState;
      if (s === 'connected') onState?.('live');
      else if (s === 'failed' || s === 'disconnected') onState?.('error', `WebRTC connection ${s}`);
      else if (s === 'closed') onState?.('closed');
    });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc, 3000);
    const localSdp = pc.localDescription?.sdp;
    if (!localSdp) throw new Error('Could not build a local WebRTC description.');

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/sdp' },
      body: localSdp,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`WHIP endpoint rejected the stream: HTTP ${res.status}${text ? ` — ${text.slice(0, 160)}` : ''}`);
    }
    const answerSdp = await res.text();
    const location = res.headers.get('Location');

    await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });

    let stopped = false;
    const handle: WhipHandle = {
      pc,
      async stop() {
        if (stopped) return;
        stopped = true;
        stopTracks();
        onState?.('closed');
        if (location) {
          try {
            await fetch(new URL(location, url).toString(), { method: 'DELETE' });
          } catch {
            /* endpoint may expire resources on its own */
          }
        }
      },
    };
    return handle;
  } catch (err) {
    stopTracks();
    onState?.('error', err instanceof Error ? err.message : String(err));
    throw err;
  }
}
