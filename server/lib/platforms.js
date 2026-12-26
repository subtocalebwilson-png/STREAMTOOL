/**
 * STREAMTOOL destination catalog.
 *
 * Honest data about how each platform accepts streams:
 * - rtmp:  needs an RTMP relay (browsers cannot open raw RTMP sockets);
 * - whip:  WebRTC WHIP ingest works straight from the browser;
 * - app:   platform has no public third-party ingest for mobile browsers.
 */
export const PLATFORMS = [
  {
    id: 'twitch',
    name: 'Twitch',
    color: '#9146FF',
    ingest: 'rtmp',
    rtmpUrl: 'rtmp://live.twitch.tv/app',
    dashboardUrl: 'https://dashboard.twitch.tv/settings/stream',
    needsStreamKey: true,
    steps: [
      'Open Twitch Dashboard → Settings → Stream.',
      'Tap “Copy” next to Primary Stream Key.',
      'Paste the key into STREAMTOOL → Connect → Stream key vault.',
      'Pick Twitch in Studio → Live, then start your relay or WHIP bridge.',
    ],
    note: 'Twitch accepts RTMP(S) only. A browser cannot open raw RTMP sockets, so pair STREAMTOOL with any RTMP relay you control.',
  },
  {
    id: 'youtube',
    name: 'YouTube Live',
    color: '#FF0000',
    ingest: 'rtmp',
    rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2',
    dashboardUrl: 'https://studio.youtube.com/',
    needsStreamKey: true,
    steps: [
      'Open YouTube Studio → Create → Go live → Stream.',
      'Copy the Stream URL and Stream key.',
      'Paste the key into STREAMTOOL → Connect → Stream key vault.',
      'Use the Stream URL above in Studio → Live.',
    ],
    note: 'YouTube also offers an RTMPS endpoint (rtmps://a.rtmps.youtube.com/live2). Mobile browsers still need a relay for RTMP output.',
  },
  {
    id: 'kick',
    name: 'Kick',
    color: '#53FC18',
    ingest: 'rtmp',
    rtmpUrl: null,
    dashboardUrl: 'https://kick.com/dashboard/settings/stream',
    needsStreamKey: true,
    steps: [
      'Open Kick → Dashboard → Settings → Stream.',
      'Copy the Stream URL and the Stream Key shown for your channel.',
      'Paste the key here; Kick’s ingest URL is per-channel, so copy it from your dashboard too.',
    ],
    note: 'Kick assigns a per-channel ingest URL. Keep both the URL and the key from your Kick dashboard handy.',
  },
  {
    id: 'tiktok',
    name: 'TikTok LIVE',
    color: '#FE2C55',
    ingest: 'app',
    rtmpUrl: null,
    dashboardUrl: 'https://www.tiktok.com/live',
    needsStreamKey: false,
    steps: [
      'TikTok does not publish RTMP stream keys for third-party mobile apps.',
      'For mobile, go live inside the TikTok app, or use TikTok LIVE Studio on a desktop.',
      'Use STREAMTOOL to record a clip locally, then upload it to TikTok.',
    ],
    note: 'No public mobile RTMP ingest exists for TikTok. STREAMTOOL can still record high-quality clips for TikTok uploads.',
  },
  {
    id: 'x',
    name: 'X (Twitter) Live',
    color: '#e7e9ea',
    ingest: 'rtmp',
    rtmpUrl: null,
    dashboardUrl: 'https://studio.x.com/',
    needsStreamKey: true,
    steps: [
      'Open X Media Studio → Create Live.',
      'Copy the ingest URL and stream key from the producer page.',
      'Paste the key in STREAMTOOL → Connect; keep the URL with it.',
    ],
    note: 'X provides a per-stream RTMP URL and key that change every time you create a new live broadcast.',
  },
  {
    id: 'facebook',
    name: 'Facebook Live',
    color: '#1877F2',
    ingest: 'rtmp',
    rtmpUrl: 'rtmps://live-api-s.facebook.com:443/rtmp/',
    dashboardUrl: 'https://www.facebook.com/live/producer',
    needsStreamKey: true,
    steps: [
      'Open Facebook Live Producer → Streaming Software.',
      'Copy the Stream Key.',
      'Paste the key here; the server URL above is Facebook’s standard RTMPS ingest.',
    ],
    note: 'Facebook Live Producer issues a fresh stream key per broadcast.',
  },
  {
    id: 'instagram',
    name: 'Instagram Live',
    color: '#E1306C',
    ingest: 'app',
    rtmpUrl: null,
    dashboardUrl: 'https://www.instagram.com/',
    needsStreamKey: false,
    steps: [
      'Instagram Live is in-app only and does not expose public RTMP keys.',
      'Record your clip in STREAMTOOL and publish it to Instagram after the session.',
    ],
    note: 'Instagram offers no third-party mobile ingest.',
  },
  {
    id: 'custom',
    name: 'Custom RTMP / RTMPS',
    color: '#22d3ee',
    ingest: 'rtmp',
    rtmpUrl: null,
    dashboardUrl: 'https://owncast.online/docs/broadcasting/',
    needsStreamKey: true,
    steps: [
      'Bring any RTMP(S) endpoint (Owncast, Nginx-RTMP, MediaMTX, cloud relay).',
      'Paste its URL and stream key in STREAMTOOL.',
    ],
    note: 'Great for self-hosted Owncast or MediaMTX setups that accept RTMP push.',
  },
  {
    id: 'whip',
    name: 'WebRTC (WHIP) — works directly from your browser',
    color: '#a855f7',
    ingest: 'whip',
    rtmpUrl: null,
    dashboardUrl: 'https://www.w3.org/TR/webrtc-http-ingestion/',
    needsStreamKey: false,
    steps: [
      'Create a WHIP endpoint (for example Cloudflare Stream Live or your own media server).',
      'Paste the full WHIP URL into Studio → Live → WHIP endpoint.',
      'Tap “Go live”: STREAMTOOL sends WebRTC video + audio straight from the browser, no relay needed.',
    ],
    note: 'WHIP (WebRTC HTTP Ingestion) is the only live transport a mobile browser can do directly. Token-based endpoints work too: append the token to the URL or set the Authorization header in the URL query.',
  },
];

export function getPlatformCatalog() {
  return PLATFORMS;
}
