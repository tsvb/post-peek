// Post Peek: the frame that holds X's embed.
// content.js frames this extension page in the popup, and this page frames
// X's own embed (platform.twitter.com/embed/Tweet.html). The extra layer keeps
// the embed away from the page you are reading:
// - The embed posts its height and the post id to window.parent with
//   targetOrigin "*". Its parent is this page, not the site, so the site sees
//   none of it.
// - The embed's URL lands in this page's resource timing, not the site's.
// - An extension frame is exempt from the site's CSP, so a site that forbids
//   frames cannot block the embed.
// This page reports back through the service worker, which passes the message
// to the content script of the tab that holds this frame, so nothing about the
// post goes through the site's window either.
//
// The embed frame itself:
// - credentialless: fresh, throwaway storage, so no X cookie rides along even
//   if you are signed in to X. (Chrome. Firefox ignores the attribute; there,
//   Total Cookie Protection keeps x.com's cookies out of a frame on another site.)
// - referrerpolicy="no-referrer", and this page's own no-referrer policy.
// - sandbox without allow-top-navigation, so it cannot navigate the tab. It
//   needs allow-same-origin (X's API checks the Origin header) and
//   allow-scripts, and its links open in new tabs that escape the sandbox.
//
// Any site may load a web-accessible page, so everything read from this page's
// URL is checked as untrusted input.
(() => {
  const X_EMBED = 'https://platform.twitter.com/embed/Tweet.html';
  const X_EMBED_ORIGIN = 'https://platform.twitter.com';

  // The embed's messages: {"twttr.embed": {method: "twttr.private.<key>", params: [{...}]}},
  // sometimes sent as a JSON string.
  function embedMessage(data) {
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return null; } }
    const m = data?.['twttr.embed'];
    if (!m || typeof m.method !== 'string') return null;
    return { method: m.method.replace(/^twttr\.private\./, ''), params: m.params?.[0] || {} };
  }

  // The hash content.js wrote, or null if any part of it is off.
  function readParams(hash) {
    const p = new URLSearchParams(hash.replace(/^#/, ''));
    const id = p.get('id'), n = p.get('n'), theme = p.get('theme'), lang = p.get('lang');
    if (!/^\d{1,25}$/.test(id || '')) return null;
    if (!/^[0-9a-f]{32}$/.test(n || '')) return null;
    if (theme !== 'dark' && theme !== 'light') return null;
    if (!/^[a-z]{2,3}$/.test(lang || '')) return null;
    return { id, n, theme, lang };
  }

  function report(n, event, height) {
    try {
      chrome.runtime.sendMessage({ type: 'xEmbedEvent', n, event, height }, () => void chrome.runtime.lastError);
    } catch { /* extension reloaded */ }
  }

  function start() {
    const params = readParams(location.hash);
    if (!params) return;
    // Tells the popup that this page was allowed to load at all.
    report(params.n, 'ready');
    const url = new URL(X_EMBED);
    url.searchParams.set('id', params.id);
    url.searchParams.set('dnt', 'true');
    url.searchParams.set('theme', params.theme);
    url.searchParams.set('lang', params.lang);

    const frame = document.createElement('iframe');
    frame.title = 'Post on X';
    frame.setAttribute('credentialless', '');
    frame.credentialless = true;
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    frame.setAttribute('scrolling', 'no');

    window.addEventListener('message', (e) => {
      if (e.source !== frame.contentWindow || e.origin !== X_EMBED_ORIGIN) return;
      const m = embedMessage(e.data);
      if (!m) return;
      if (m.method === 'resize') {
        const h = Math.ceil(Number(m.params.height));
        if (!(h > 0 && h < 20000)) return;
        frame.style.height = `${h}px`;
        report(params.n, 'resize', h);
      } else if (m.method === 'rendered' || m.method === 'no_results') {
        report(params.n, m.method);
      }
    });

    document.body.append(frame);
    frame.src = url.href;
  }

  if (typeof document !== 'undefined' && typeof chrome !== 'undefined') start();
  if (typeof module !== 'undefined') module.exports = { embedMessage, readParams };
})();
