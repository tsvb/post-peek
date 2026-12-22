// Post Peek: the extension page that holds a Bluesky video.
// content.js frames this page in the popup, and this page frames the player
// itself: a sandboxed document with no script in it (see player-doc.js). The
// extra layer is there because a sandboxed srcdoc frame inherits the CSP of the
// document that holds it. Held by the site you are reading, the video would be
// blocked wherever that site limits media to its own hosts. This page's CSP is
// the extension's own.
//
// Any site may load a web-accessible page, so everything read from this page's
// URL is checked as untrusted input.
(() => {
  const VIDEO_HOSTS = new Set(['video.bsky.app', 'video.cdn.bsky.app']);

  function videoUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' && VIDEO_HOSTS.has(u.hostname)) return u.href;
    } catch { /* invalid */ }
    return null;
  }

  // The hash content.js wrote, or null if it names no video or no nonce. A
  // thumbnail from anywhere else is left out.
  function readParams(hash) {
    const p = new URLSearchParams(hash.replace(/^#/, ''));
    const src = videoUrl(p.get('src')), n = p.get('n');
    if (!src || !/^[0-9a-f]{32}$/.test(n || '')) return null;
    return { src, poster: videoUrl(p.get('poster')), gif: p.get('gif') === '1', n };
  }

  function start() {
    const params = readParams(location.hash);
    if (!params) return;
    const send = (msg, done) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => { void chrome.runtime.lastError; done?.(res); });
      } catch { done?.(null); /* extension reloaded */ }
    };
    // Tells the popup that this page was allowed to load at all.
    send({ type: 'playerEvent', n: params.n, event: 'ready' });

    const frame = document.createElement('iframe');
    frame.title = 'Video';
    frame.setAttribute('sandbox', params.gif ? 'allow-scripts' : '');
    frame.setAttribute('allowfullscreen', '');
    frame.setAttribute('scrolling', 'no');
    const show = (still) => {
      frame.srcdoc = postPeekPlayerDoc(params.src, still, params.gif);
      document.body.append(frame);
    };
    if (params.poster) send({ type: 'fetchMedia', url: params.poster }, (res) => show(res?.ok ? res.data : null));
    else show(null);
  }

  if (typeof document !== 'undefined' && typeof chrome !== 'undefined') start();
  if (typeof module !== 'undefined') module.exports = { readParams, VIDEO_HOSTS };
})();
