// Dependency-free tests for the packaged extension, run with `npm test`
// (node --test). They assert the invariants the privacy claims in PRIVACY.md
// and store/LISTING.md rest on, plus the packaging rules the Chrome Web Store
// enforces at upload time.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
// Line endings are normalized so the source-matching below also holds in a
// checkout that Git converted to CRLF (core.autocrlf=true on Windows).
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const manifest = JSON.parse(read('manifest.json'));
const pkg = JSON.parse(read('package.json'));
const contentJs = read('src/content.js');
// content.js less X's embed, which follows rules of its own.
const withoutXEmbed = contentJs.replace(sliceFn(contentJs, 'showXEmbed'), '');
const playerJs = read('src/player.js');
const contentCss = read('src/content.css');
const backgroundJs = read('src/background.js');
const { toFirefoxManifest } = require('../scripts/firefox-manifest');
const firefoxManifest = toFirefoxManifest(manifest);

const MEDIA_HOSTS = [
  'cdn.bsky.app', 'video.bsky.app', 'video.cdn.bsky.app',
];
const PREFIXES = ['', 'www.', 'mobile.', 'm.'];
const DOMAINS = ['x.com', 'twitter.com', 'fxtwitter.com', 'vxtwitter.com', 'fixupx.com', 'fixvx.com'];

// ----------------------------------------------------------------- helpers

// Pull a named function's source out of a file so it can be exercised
// directly. Fails loudly if the guard is renamed or removed.
function extractFn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.notStrictEqual(start, -1, `expected a function named ${name}`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`unbalanced braces in ${name}`);
}

function evalExpr(src, re, label) {
  const m = src.match(re);
  assert.ok(m, `could not find ${label}`);
  return new Function(`return ${m[1]}`)();
}

const POST_RE = evalExpr(contentJs, /const POST_RE\s*=\s*([\s\S]*?);\n/, 'POST_RE');

// parseLink with both sites' patterns, run as-is.
const { parseLink } = new Function(`
  ${contentJs.match(/const POST_RE\s*=[\s\S]*?;\n/)[0]}
  ${contentJs.match(/const BSKY_RE\s*=[\s\S]*?;\n/)[0]}
  ${contentJs.match(/const BSKY_ACTOR_RE\s*=.*;\n/)[0]}
  ${extractFn(contentJs, 'parseLink')}
  return { parseLink };
`)();

// The X hosts the dot rule names, one per https:// selector.
const dottedHosts = () => [...contentCss.matchAll(/href\^="https:\/\/([^"/]+)\/"/g)].map((m) => m[1]);

// A function's source by indentation, for the ones extractFn cannot cut
// because their parameter list has braces of its own.
function sliceFn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.notStrictEqual(start, -1, `expected a function named ${name}`);
  return src.slice(start, src.indexOf('\n  }\n', start) + 4);
}

// The real service worker, run against a stubbed fetch. Timers are collected
// rather than started, so a test can fire them by hand.
function loadBackground(fetchStub) {
  const timers = [];
  const sent = [];
  const listeners = [];
  const listener = { addListener() {} };
  const chrome = {
    runtime: { id: 'ext', onMessage: { addListener: (fn) => listeners.push(fn) }, onInstalled: listener },
    tabs: { sendMessage: (...args) => sent.push(args.slice(0, 3)) },
  };
  const api = new Function('chrome', 'fetch', 'setTimeout', `${backgroundJs}
    return { fetchBsky, fetchMedia, relayEmbed, cache, CACHE_TTL };`)(chrome, fetchStub, (fn, ms) => timers.push({ fn, ms }));
  return { ...api, timers, sent, listeners };
}

const jsonResponse = (body) => ({
  ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body),
});

// safeHref and safeMediaUrl only touch URL and Set, so they run as-is.
const guards = new Function(`
  ${contentJs.match(/const MEDIA_HOSTS = new Set\(\[[^\]]*\]\);/)[0]}
  ${extractFn(contentJs, 'safeHref')}
  ${extractFn(contentJs, 'safeMediaUrl')}
  return { safeHref, safeMediaUrl, MEDIA_HOSTS };
`)();

// ---------------------------------------------------------------- manifest

test('manifest version matches package.json', () => {
  assert.strictEqual(manifest.version, pkg.version);
});

// The Web Store rejects the upload above 132. This shipped broken through v1.1.1.
test('manifest description fits the 132-character limit', () => {
  assert.ok(
    manifest.description.length <= 132,
    `description is ${manifest.description.length} chars`,
  );
});

test('manifest asks for only the declared permissions', () => {
  assert.deepStrictEqual(manifest.permissions, ['storage']);
  assert.deepStrictEqual(manifest.host_permissions.slice().sort(), [
    'https://public.api.bsky.app/*',
    'https://cdn.bsky.app/*',
    'https://video.bsky.app/*',
    'https://video.cdn.bsky.app/*',
  ].sort());
});

// A web-accessible resource gives any site a chrome-extension:// URL to probe.
// The exceptions are the frames that hold X's embed and a Bluesky video, marked
// use_dynamic_url so websites cannot load them to detect the extension (Chrome 159 refuses a
// page's request, though it still serves them at the fixed extension ID).
// Firefox already gives each browser instance a random UUID.
test('the only web-accessible resources are the X embed and video frames, behind a dynamic URL', () => {
  assert.deepStrictEqual(manifest.web_accessible_resources, [{
    resources: ['src/x-embed.html', 'src/player.html'],
    matches: ['http://*/*', 'https://*/*'],
    use_dynamic_url: true,
  }]);
});

test('content scripts load popup-css.js first, at document_start', () => {
  const cs = manifest.content_scripts[0];
  assert.deepStrictEqual(cs.js, ['src/popup-css.js', 'src/player-doc.js', 'src/content.js']);
  // document_start is what keeps the dot setting ahead of first paint.
  assert.strictEqual(cs.run_at, 'document_start');
  assert.strictEqual(cs.all_frames, false);
  for (const host of ['https://x.com/*', 'https://twitter.com/*', 'https://bsky.app/*']) {
    assert.ok(cs.exclude_matches.includes(host), `should not run on ${host}`);
  }
  assert.ok(!cs.matches.some((m) => m.startsWith('file://')), 'must not run on file://');
});

test('every file the manifest references exists', () => {
  const cs = manifest.content_scripts[0];
  const refs = new Set([
    ...Object.values(manifest.icons),
    manifest.background.service_worker,
    ...firefoxManifest.background.scripts,
    ...cs.js,
    ...cs.css,
    manifest.options_ui.page,
    manifest.action.default_popup,
    ...manifest.web_accessible_resources.flatMap((w) => w.resources),
    'src/x-embed.js',
    'src/player.js',
  ]);
  for (const f of refs) {
    assert.ok(fs.existsSync(path.join(root, f)), `missing ${f}`);
  }
});

// ---------------------------------------------------------------- firefox

// The Firefox zip is the Chrome zip with only the manifest rewritten, and the
// rewrite must touch nothing but the background key, the description and the
// gecko block.
test('the Firefox manifest differs from Chrome only where Firefox requires', () => {
  assert.deepStrictEqual(firefoxManifest.background, { scripts: [manifest.background.service_worker] });
  assert.ok(!('service_worker' in firefoxManifest.background), 'Firefox has no service workers');

  const gecko = firefoxManifest.browser_specific_settings.gecko;
  assert.match(gecko.id, /^[^@\s]+@[^@\s]+$/, 'gecko.id must be email-shaped');
  assert.match(gecko.strict_min_version, /^\d+\.\d+$/);
  assert.ok(Number(gecko.strict_min_version) >= 127, 'MV3 host permissions are install-time only from Firefox 127');
  // AMO requires this for new submissions; "none" is the claim PRIVACY.md makes.
  assert.deepStrictEqual(gecko.data_collection_permissions, { required: ['none'] });

  // Whether X gets its cookies in Firefox depends on a setting of the user's,
  // so the Firefox description must not promise that it never does.
  assert.ok(!/cookie/i.test(firefoxManifest.description));
  assert.ok(firefoxManifest.description.length <= 132);

  const rest = { ...firefoxManifest };
  delete rest.background;
  delete rest.browser_specific_settings;
  delete rest.description;
  const chromeRest = { ...manifest };
  delete chromeRest.background;
  delete chromeRest.description;
  assert.deepStrictEqual(rest, chromeRest);
});

test('the Chrome manifest carries no Firefox-only keys', () => {
  assert.ok(!('browser_specific_settings' in manifest));
  assert.ok(!('scripts' in manifest.background));
});

// Firefox before 153 throws on adoptedStyleSheets from a content script, so
// the popup must fall back to a <style> in the closed shadow root.
test('popup styling falls back to a <style> when adoptedStyleSheets throws', () => {
  const fn = extractFn(contentJs, 'ensureHost');
  assert.match(fn, /try\s*\{[^}]*adoptedStyleSheets[^}]*\}\s*catch/);
  assert.match(fn, /el\('style', \{ text: POST_PEEK_CSS \}\)/);
});

// -------------------------------------------------------------- dot marker

// Dots must be opt-in: the rule may only apply once content.js has read the
// setting, or a user with dots off sees them flash on every page load.
test('dot rule is gated on the opt-in attribute', () => {
  // One rule per site, each under its own word in the attribute, and no rule
  // that applies without it.
  const gates = contentCss.match(/^html\[[^\]]*\]/gm);
  assert.deepStrictEqual(gates, ['html[data-postpeek-dots~="x"]', 'html[data-postpeek-dots~="bsky"]']);
  assert.ok(
    !/:not\(\[data-postpeek-nodots\]\)/.test(contentCss),
    'the dots-off polarity reintroduces the load flash',
  );
});

test('every host the click handler peeks is dotted, and no others', () => {
  const dotted = dottedHosts().sort();
  const peekable = [];
  for (const p of PREFIXES) {
    for (const d of DOMAINS) {
      if (POST_RE.test(`https://${p}${d}/jack/status/20`)) peekable.push(p + d);
    }
  }
  assert.deepStrictEqual(dotted, peekable.sort());
  // Each host is also dotted over http and in scheme-relative links, which the
  // click handler peeks just the same.
  for (const host of dotted) {
    for (const scheme of ['http:', '']) {
      assert.ok(contentCss.includes(`[href^="${scheme}//${host}/" i]`), `no ${scheme}// dot for ${host}`);
    }
  }
});

// A substring match would dot https://evil.com/?u=https://x.com/a/status/1,
// which the click handler does not peek.
test('hosts are matched only at the start of the href', () => {
  assert.ok(!/href\*="[^"]*\/\/[^"]*"/.test(contentCss), 'a host is matched as a substring');
});

// test.html is how the dot list is checked by hand in a real browser, so it has
// to keep up with the hosts. v1.1.3 shipped a dot list that had drifted; the
// page could not have caught it, because it never linked to m.x.com.
test('test.html links to every dotted host', () => {
  const page = read('test.html');
  for (const host of dottedHosts()) {
    assert.ok(
      page.includes(`href="https://${host}/jack/status/20"`),
      `test.html has no peekable link for ${host}`,
    );
  }
});

test('POST_RE matches post links and rejects everything else', () => {
  for (const url of [
    'https://x.com/jack/status/20',
    'https://m.x.com/jack/status/20',
    'https://twitter.com/NASA/statuses/123',
    'https://x.com/i/web/status/20',
    'https://x.com/jack/status/20?s=20',
  ]) assert.ok(POST_RE.test(url), `should peek ${url}`);

  for (const url of [
    'https://x.com/jack',
    'https://example.com/status/123',
    'https://notx.com/a/status/1',
    'https://x.com.evil.com/a/status/1',
    'javascript:alert(1)',
  ]) assert.ok(!POST_RE.test(url), `should not peek ${url}`);
});

test('parseLink reads Bluesky post links and rejects everything else', () => {
  const did = 'did:plc:z72i7hdynmk6r22z27h6tvur';
  const rkey = '3l6oveex3ii2l';
  assert.deepStrictEqual(parseLink(`https://bsky.app/profile/bsky.app/post/${rkey}`),
    { site: 'bsky', actor: 'bsky.app', rkey });
  assert.deepStrictEqual(parseLink(`https://bsky.app/profile/${did}/post/${rkey}?x=1`),
    { site: 'bsky', actor: did, rkey });
  assert.deepStrictEqual(parseLink(`https://bsky.app/profile/${encodeURIComponent(did)}/post/${rkey}`),
    { site: 'bsky', actor: did, rkey });
  assert.deepStrictEqual(parseLink('https://x.com/jack/status/20'), { site: 'x', id: '20' });

  for (const url of [
    'https://bsky.app/profile/bsky.app',
    'https://bsky.app/profile/bsky.app/feed/whats-hot',
    'https://bsky.app/profile/bsky.app/post/',
    `https://bsky.app.evil.com/profile/a.b/post/${rkey}`,
    `https://notbsky.app/profile/a.b/post/${rkey}`,
    `https://bsky.app/profile/a%2Fb/post/${rkey}`, // decodes to a slash
    `https://bsky.app/profile/a%ZZ/post/${rkey}`,  // malformed escape
  ]) assert.strictEqual(parseLink(url), null, `should not peek ${url}`);
});

test('Bluesky post links are dotted, and test.html has one', () => {
  assert.ok(contentCss.includes(
    'a:is([href^="https://bsky.app/profile/" i], [href^="http://bsky.app/profile/" i])[href*="/post/"]::after',
  ), 'content.css has no Bluesky dot rule matching BSKY_RE');
  assert.ok(read('test.html').includes('href="https://bsky.app/profile/bsky.app/post/3l6oveex3ii2l"'),
    'test.html has no peekable Bluesky link');
});

test('the service worker checks Bluesky links with the same patterns', () => {
  const actor = (src) => evalExpr(src, /const BSKY_ACTOR_RE\s*=\s*(.*);\n/, 'BSKY_ACTOR_RE');
  assert.strictEqual(actor(backgroundJs).source, actor(contentJs).source);
  // The record key in BSKY_RE uses exactly the background's character class.
  const rkey = evalExpr(backgroundJs, /const BSKY_RKEY_RE\s*=\s*(.*);\n/, 'BSKY_RKEY_RE');
  const bskyRe = evalExpr(contentJs, /const BSKY_RE\s*=\s*([\s\S]*?);\n/, 'BSKY_RE');
  assert.ok(bskyRe.source.includes(`\\/post\\/(${rkey.source.slice(1, -1)})`),
    'BSKY_RE and BSKY_RKEY_RE accept different record keys');
});

// ----------------------------------------------------------------- video

// A <video> in the page would hand the video host the page's address (Referer),
// its origin (the Origin header crossorigin adds) or the user's cookies. Every
// player must be the sandboxed, no-referrer, cookie-free frame player() builds.
test('videos play only inside the sandboxed no-referrer frame', () => {
  const player = sliceFn(contentJs, 'player');
  const bare = (src) => src.replace(/^\s*\/\/.*$/gm, '');
  assert.ok(player.includes('safeMediaUrl(src)'), 'player() must check the video host');

  // The document itself, run as-is.
  const { postPeekPlayerDoc } = require('../src/player-doc.js');
  const doc = postPeekPlayerDoc('https://video.bsky.app/a?x="><script>&y', 'data:image/png;base64,AA"', false);
  assert.ok(!/ <script|"><script/i.test(doc), 'an address can break out of its attribute');
  assert.ok(doc.includes('src="https://video.bsky.app/a?x=&quot;><script>&amp;y"') && doc.includes('poster="data:image/png;base64,AA&quot;"'));
  assert.ok(doc.includes('<meta name="referrer" content="no-referrer">'), 'the frame needs a no-referrer policy');
  assert.match(doc, /<video [^>]*crossorigin="anonymous"/, 'the video must be requested without cookies');
  assert.ok(doc.includes('preload="none"') && !doc.includes('autoplay'), 'video must not load before play is pressed');
  assert.match(postPeekPlayerDoc('https://video.bsky.app/a', null, true), /<video [^>]* autoplay loop muted/);
  assert.ok(!/<script/i.test(postPeekPlayerDoc('https://video.bsky.app/a', null, true)), 'the frame document must not carry a script');

  // Both places that hold it sandbox it. allow-scripts only for GIFs, whose
  // autoplay the sandbox would otherwise block. allow-same-origin would give the
  // frame its holder's origin back, and with it the Origin header this frame
  // exists to avoid.
  assert.match(player, /const plain = make\(\{ sandbox: gif \? 'allow-scripts' : '' \}\)/, 'the frame must be sandboxed');
  assert.ok(player.includes('plain.srcdoc = postPeekPlayerDoc(safe, image, gif)'));
  assert.ok(playerJs.includes("frame.setAttribute('sandbox', params.gif ? 'allow-scripts' : '');"), 'the frame must be sandboxed');
  assert.ok(playerJs.indexOf("setAttribute('sandbox'") < playerJs.indexOf('frame.srcdoc ='));
  for (const src of [contentJs, playerJs]) {
    assert.deepStrictEqual(bare(src).match(/allow-[a-z-]+/g), ['allow-scripts'], 'the player sandbox was loosened');
    assert.strictEqual((src.match(/\.srcdoc\s*=/g) || []).length, 1, 'srcdoc is set somewhere else');
    // No <video> may be built any other way.
    assert.ok(!/<video/.test(bare(src)), 'video markup is built outside player-doc.js');
    assert.ok(!/el\('video'/.test(src), 'a <video> is built outside player-doc.js');
    assert.ok(!/\.(?:innerHTML|outerHTML)\b|insertAdjacentHTML|document\.write/.test(src),
      'markup is parsed somewhere a <video> could hide');
  }
  // The one createElement('video') is the detached canPlayType probe, which
  // never gets a source.
  const made = contentJs.match(/createElement(?:NS)?\([^)]*video[^)]*\)[^;\n]*/g) || [];
  assert.strictEqual(made.length, 1, 'a <video> is created outside player-doc.js');
  assert.match(made[0], /^createElement\('video'\)\.canPlayType\(/);
  assert.ok(!/createElement\('video'\)/.test(playerJs));
});

// The site's CSP reaches a srcdoc frame the site's page holds, so the extension's
// own page holds it. Any site may load that page, so its URL is untrusted input.
test('the video page accepts only well-formed parameters', () => {
  const { readParams, VIDEO_HOSTS } = require('../src/player.js');
  const n = 'a'.repeat(32);
  const src = 'https://video.bsky.app/watch/did%3Aplc%3Aabc/cid/playlist.m3u8';
  const hash = (o) => `#${new URLSearchParams(o)}`;
  assert.deepStrictEqual(readParams(hash({ src, n })), { src, poster: null, gif: false, n });
  assert.deepStrictEqual(readParams(hash({ src, n, gif: '1', poster: 'https://video.cdn.bsky.app/t.jpg' })),
    { src, poster: 'https://video.cdn.bsky.app/t.jpg', gif: true, n });
  assert.strictEqual(readParams(hash({ src, n, poster: 'https://evil.example/t.jpg' })).poster, null);
  for (const bad of [
    { src: 'https://evil.example/a.m3u8', n }, { src: 'http://video.bsky.app/a', n }, { src: 'javascript:alert(1)', n },
    { src: 'https://video.bsky.app.evil.example/a', n }, { src, n: 'short' }, { src }, { n }, {},
  ]) assert.strictEqual(readParams(hash(bad)), null, JSON.stringify(bad));
  for (const host of VIDEO_HOSTS) assert.ok(MEDIA_HOSTS.includes(host), `${host} is not a declared host`);

  const html = read('src/player.html');
  assert.ok(html.includes('<meta name="referrer" content="no-referrer">'));
  assert.ok(html.indexOf('player-doc.js') < html.indexOf('"player.js"'), 'player.js needs player-doc.js first');
  assert.ok(!/postMessage/.test(playerJs), 'the frame talks to its parent');
});

// The real player(), with frames and timers a test can drive by hand.
function playerHarness() {
  const timers = [], sent = [], frames = [];
  const make = (_tag, attrs) => {
    const f = {
      attrs, isConnected: true, style: { setProperty() {} },
      addEventListener(type, fn) { this[`on${type}`] = fn; },
      replaceWith(other) { this.isConnected = false; this.replacement = other; },
    };
    frames.push(f);
    return f;
  };
  const api = new Function('el', 'chrome', 'setTimeout', 'embedNonce', 'send', 'safeMediaUrl', 'postPeekPlayerDoc', 'embedHandler', `
    ${contentJs.match(/const FRAME_READY_GRACE = \d+;/)[0]}
    ${contentJs.match(/const startedPlayers = new Set\(\);/)[0]}
    ${sliceFn(contentJs, 'player')}
    ${extractFn(contentJs, 'onRuntimeMessage')}
    return { player, onRuntimeMessage, startedPlayers };
  `)(make, { runtime: { getURL: (p) => p } }, (fn) => timers.push(fn), () => 'd'.repeat(32),
    (msg) => { sent.push(msg); return Promise.resolve('data:image/png;base64,AA'); }, guards.safeMediaUrl, (...args) => args, null);
  return { ...api, timers, sent, frames };
}

test('a video goes into the extension page, or straight into the popup where that is refused', async () => {
  const src = 'https://video.bsky.app/a.m3u8', poster = 'https://video.bsky.app/t.jpg';
  const started = playerHarness();
  const frame = started.player({ src, poster, gif: false, aspect: 1.5 });
  assert.strictEqual(frame.src, `src/player.html#${new URLSearchParams({ src, n: 'd'.repeat(32), poster })}`);
  assert.deepStrictEqual(started.sent, [], 'the thumbnail is fetched twice');
  started.onRuntimeMessage({ type: 'playerEvent', event: 'ready', n: 'd'.repeat(32) });
  frame.onload();
  started.timers.forEach((fn) => fn());
  assert.ok(!frame.replacement, 'a player that started was replaced');
  assert.strictEqual(started.startedPlayers.size, 0);

  const refused = playerHarness();
  const gone = refused.player({ src, poster, gif: true });
  gone.onload();
  refused.timers.forEach((fn) => fn());
  await Promise.resolve();
  assert.strictEqual(gone.replacement.attrs.sandbox, 'allow-scripts');
  assert.deepStrictEqual(gone.replacement.srcdoc, [src, 'data:image/png;base64,AA', true]);

  const closed = playerHarness();
  const left = closed.player({ src, gif: false });
  left.isConnected = false; // the popup was closed in the meantime
  left.onload();
  closed.timers.forEach((fn) => fn());
  assert.strictEqual(closed.frames.length, 1);

  assert.strictEqual(playerHarness().player({ src: 'https://evil.example/a.m3u8' }), null);
});

// Keys pressed inside a player's frame never reach the page, so Esc would not
// close the popup after a click on the video. Focus a click put in the frame
// goes back to the card; focus that Tab put there stays.
function focusHarness({ active = 'iframe', open = true } = {}) {
  const calls = { focused: 0, closed: 0 };
  const timers = [];
  const state = {
    overlay: open ? { firstElementChild: { focus: () => { calls.focused++; } } } : null,
    shadow: { activeElement: active && { localName: active } },
  };
  const api = new Function('state', 'closePopup', 'setTimeout', `
    let lastTab = -Infinity;
    with (state) {
      ${extractFn(contentJs, 'onKey')}
      ${extractFn(contentJs, 'onFrameFocus')}
      return { onKey, onFrameFocus };
    }
  `)(state, () => { calls.closed++; }, (fn) => timers.push(fn));
  const blur = (timeStamp) => { api.onFrameFocus({ timeStamp }); timers.splice(0).forEach((fn) => fn()); };
  const key = (k, timeStamp) => api.onKey({ key: k, timeStamp, preventDefault() {}, stopPropagation() {} });
  return { blur, key, calls, state, timers, onFrameFocus: api.onFrameFocus };
}

test('focus a click put inside a video frame returns to the popup', () => {
  const h = focusHarness();
  h.blur(5000);
  assert.strictEqual(h.calls.focused, 1, 'the card must take focus back from the frame');

  // Only after the blur has run its course, or the browser hands focus to the
  // frame anyway.
  h.onFrameFocus({ timeStamp: 6000 });
  assert.strictEqual(h.calls.focused, 1, 'focus was moved from inside the blur event');
  h.state.overlay = null; // closed in between
  h.timers.splice(0).forEach((fn) => fn());
  assert.strictEqual(h.calls.focused, 1);

  // The window also loses focus when the user switches to another window or
  // tab. Focus is in no frame then, and nothing must move.
  const away = focusHarness({ active: 'button' });
  away.blur(5000);
  assert.strictEqual(away.calls.focused, 0, 'focus moved though no frame had it');
  const none = focusHarness({ active: null });
  none.blur(5000);
  assert.strictEqual(none.calls.focused, 0);
  const closed = focusHarness({ open: false });
  closed.blur(5000);
  assert.strictEqual(closed.calls.focused, 0);
});

test('focus that Tab moved into a video frame stays there', () => {
  const h = focusHarness();
  h.key('Tab', 5000);
  h.blur(5001);
  assert.strictEqual(h.calls.focused, 0, 'the video controls must stay reachable by keyboard');
  // A later click on the player is not excused by that old Tab.
  h.blur(9000);
  assert.strictEqual(h.calls.focused, 1);
  // Other keys do not count as Tab, and Esc still closes.
  const other = focusHarness();
  other.key('a', 5000);
  other.blur(5001);
  assert.strictEqual(other.calls.focused, 1);
  other.key('Escape', 6000);
  assert.strictEqual(other.calls.closed, 1);
});

// Firefox gives an X embed the focus with no blur event when the click lands on
// its background, so where focus sits is checked on a timer too.
test('focus that entered a frame without a blur is found and returned', () => {
  const run = ({ lastTab = -Infinity } = {}) => {
    const state = { now: 10000, active: 'button', focused: 0 };
    const card = { focus: () => { state.focused++; state.active = 'div'; } };
    const check = new Function('shadow', 'overlay', 'performance', 'lastTab', `
      const FOCUS_CHECK = 250; let focusInFrame = false;
      ${extractFn(contentJs, 'checkFrameFocus')}
      return checkFrameFocus;
    `)({ get activeElement() { return { localName: state.active }; } }, { firstElementChild: card }, { now: () => state.now }, lastTab);
    return { state, check };
  };
  const clicked = run();
  clicked.check();
  assert.strictEqual(clicked.state.focused, 0, 'focus moved though no frame had it');
  clicked.state.active = 'iframe';
  clicked.check();
  assert.strictEqual(clicked.state.focused, 1);
  clicked.state.active = 'iframe'; // a second click
  clicked.check();
  assert.strictEqual(clicked.state.focused, 2);

  // Tab put it there: it stays, for as long as it is in the frame.
  const tabbed = run({ lastTab: 9900 });
  tabbed.state.active = 'iframe';
  tabbed.check();
  tabbed.state.now = 20000;
  tabbed.check();
  assert.strictEqual(tabbed.state.focused, 0, 'the frame must stay reachable by keyboard');
});

test('the frame-focus listener lives only while the popup is open', () => {
  assert.ok(sliceFn(contentJs, 'showPost').includes('focusTimer = setInterval(checkFrameFocus, FOCUS_CHECK)'));
  assert.ok(extractFn(contentJs, 'closePopup').includes('clearInterval(focusTimer)'));
  assert.strictEqual((contentJs.match(/setInterval\(/g) || []).length, 1);
  assert.ok(sliceFn(contentJs, 'showPost').includes("window.addEventListener('blur', onFrameFocus)"));
  assert.ok(extractFn(contentJs, 'closePopup').includes("window.removeEventListener('blur', onFrameFocus)"));
  assert.strictEqual((contentJs.match(/addEventListener\('blur'/g) || []).length, 1);
  // Nothing may be learned from the frame by messaging: a message event is
  // one the page can see, and forge.
  const code = contentJs.replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/postMessage|addEventListener\('message'|onmessage/.test(code), 'the popup talks to its frames');
});

// ----------------------------------------------------------------- images

// An <img> pointed at a media host from the page sends cookies, or with
// crossorigin="anonymous" the page's origin. Images are fetched by the service
// worker and shown from the data: URL it returns, and nothing else.
test('images load only through the service worker', () => {
  const img = sliceFn(contentJs, 'img');
  assert.strictEqual((contentJs.match(/el\('img'/g) || []).length, 1, 'an <img> is built outside img()');
  assert.ok(img.includes("el('img'"));
  assert.ok(img.includes("send({ type: 'fetchMedia', url: safe })"), 'img() must fetch through the service worker');
  assert.ok(!/src:|setAttribute/.test(img), 'img() gives the image a source of its own');
  // The only source any element is ever given is the proxied data: URL.
  // (The other sources are the extension's own pages: X's embed frame, checked
  // in the showXEmbed test, and the video page.)
  assert.deepStrictEqual(withoutXEmbed.match(/\.src\s*=[^=][^;]*/g), ['.src = data', ".src = `${chrome.runtime.getURL('src/player.html')}#${hash}`"]);
  assert.ok(!/createElement\('img'\)|new Image\(/.test(contentJs), 'an image is created outside img()');

  // Behavior: nothing is requested for a host off the allowlist, and the
  // element only ever gets what the service worker returned.
  const run = (answer) => {
    const sent = [];
    const node = {};
    const fn = new Function('el', 'send', 'safeMediaUrl', `${img}; return img;`)(
      (tag) => (tag === 'img' ? node : { tag }),
      (msg) => { sent.push(msg); return answer; },
      guards.safeMediaUrl,
    );
    return { fn, sent, node };
  };
  const ok = run(Promise.resolve('data:image/png;base64,AAAA'));
  assert.strictEqual(ok.fn('https://cdn.bsky.app/img/a.jpg'), ok.node);
  assert.deepStrictEqual(ok.sent, [{ type: 'fetchMedia', url: 'https://cdn.bsky.app/img/a.jpg' }]);
  assert.ok(!('src' in ok.node), 'the image has a source before the service worker answered');
  const bad = run(Promise.resolve('x'));
  assert.deepStrictEqual(bad.fn('https://evil.com/a.jpg'), { tag: 'span' });
  assert.deepStrictEqual(bad.sent, []);
  return ok.sent.length && Promise.resolve().then(() => {
    assert.strictEqual(ok.node.src, 'data:image/png;base64,AAAA');
  });
});

// Media behind a "Show" button must not be built, and so not fetched, until
// the button is pressed.
test('gated media is not built before the click', () => {
  let click = null;
  const button = { addEventListener: (_, fn) => { click = fn; }, replaceWith(...n) { this.shown = n; } };
  const gated = new Function('el', `${extractFn(contentJs, 'gated')}; return gated;`)(() => button);
  let built = 0;
  const make = () => { built++; return ['media', null]; };
  assert.deepStrictEqual(gated('Content warning', make), [button]);
  assert.strictEqual(built, 0, 'gated nodes were built before the click');
  click();
  assert.strictEqual(built, 1);
  assert.deepStrictEqual(button.shown, ['media']);
  assert.deepStrictEqual(gated(false, make), ['media', null]);
});

// ------------------------------------------------------------ click handler

function clickHarness({ orphaned = false, editable = false, enabled = true, peekX = true, peekBsky = true } = {}) {
  class Anchor { constructor(href) { this.href = href; this.isContentEditable = editable; } }
  const calls = { shown: [], removed: 0, closed: 0 };
  const document = {
    documentElement: { dataset: { postpeekDots: '' } },
    removeEventListener: () => { calls.removed++; },
  };
  const onClick = new Function(
    'settings', 'parseLink', 'showPost', 'orphaned', 'closePopup', 'document', 'HTMLAnchorElement',
    `${extractFn(contentJs, 'onClick')}; return onClick;`,
  )({ enabled, peekX, peekBsky }, parseLink, (ref) => calls.shown.push(ref), () => orphaned, () => { calls.closed++; }, document, Anchor);
  const click = (over = {}) => {
    const e = {
      isTrusted: true, button: 0, prevented: false, stopped: false,
      composedPath: () => [new Anchor('https://x.com/jack/status/20')],
      preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; },
      ...over,
    };
    onClick(e);
    return e;
  };
  return { click, calls, document };
}

test('a real click on a post link opens the popup', () => {
  const { click, calls } = clickHarness();
  const e = click();
  assert.ok(e.prevented && e.stopped);
  assert.deepStrictEqual(calls.shown, [{ site: 'x', id: '20' }]);
  assert.ok(!click({ ctrlKey: true }).prevented, 'a modified click must open the link normally');
});

// In a rich text editor a click on a link places the cursor.
test('a link being edited is left alone', () => {
  const { click, calls } = clickHarness({ editable: true });
  const e = click();
  assert.ok(!e.prevented && !e.stopped, 'a click in an editor was intercepted');
  assert.deepStrictEqual(calls.shown, []);
});

// Each site has its own switch. A link to a site that is off must open as any
// other link does, and must not be dotted.
test('a site switched off is neither peeked nor dotted', () => {
  const bskyLink = { composedPath: () => [{ href: 'https://bsky.app/profile/bsky.app/post/3l6oveex3ii2l' }] };
  const peeks = (opts, over) => {
    const h = clickHarness(opts);
    // The harness's anchor class is private to it, so borrow one of its own.
    const anchor = Object.getPrototypeOf(h.click({ ctrlKey: true }).composedPath()[0]).constructor;
    const path = over ? [new anchor(over.composedPath()[0].href)] : undefined;
    return h.click(path ? { composedPath: () => path } : {}).prevented;
  };
  assert.ok(peeks({}) && peeks({}, bskyLink));
  assert.ok(!peeks({ peekX: false }), 'an X link was peeked with X off');
  assert.ok(peeks({ peekX: false }, bskyLink), 'turning X off turned Bluesky off');
  assert.ok(!peeks({ peekBsky: false }, bskyLink), 'a Bluesky link was peeked with Bluesky off');
  assert.ok(peeks({ peekBsky: false }), 'turning Bluesky off turned X off');

  const dots = (settings) => {
    const document = { documentElement: { dataset: {} } };
    new Function('settings', 'document', 'applyTheme', `${extractFn(contentJs, 'applySettings')}; applySettings();`)(
      { enabled: true, showDots: true, peekX: true, peekBsky: true, ...settings }, document, () => {},
    );
    return document.documentElement.dataset.postpeekDots;
  };
  assert.strictEqual(dots({}), 'x bsky');
  assert.strictEqual(dots({ peekX: false }), 'bsky');
  assert.strictEqual(dots({ peekBsky: false }), 'x');
  // Nothing is written to the page when there is nothing to dot.
  for (const off of [{ peekX: false, peekBsky: false }, { showDots: false }, { enabled: false }]) {
    assert.strictEqual(dots(off), undefined);
  }

  // The options page offers both switches and stores them under these names.
  const html = read('options/options.html');
  const js = read('options/options.js');
  for (const id of ['peekX', 'peekBsky']) {
    assert.ok(html.includes(`id="${id}"`), `no ${id} switch in the options page`);
    assert.match(js, new RegExp(`${id}: true`), `${id} does not default to on`);
    assert.ok(contentJs.includes(`${id}: true`), `${id} does not default to on in the content script`);
  }
  // The indent of the two rows has to come after the row's own padding, or
  // the shorthand there resets it.
  assert.ok(html.indexOf('label.sub {') > html.indexOf('label.row {'), 'label.row padding overrides the label.sub indent');
});

// A page can dispatch a click itself. If the handler answered, any site could
// detect the extension (even with dots off) and make it fetch a post it chose.
test('clicks the page fakes are ignored', () => {
  const { click, calls } = clickHarness();
  const e = click({ isTrusted: false });
  assert.ok(!e.prevented && !e.stopped, 'a synthetic click was intercepted');
  assert.deepStrictEqual(calls.shown, []);
});

// After the extension is disabled, removed or updated, the old content script
// is still in every open tab. It must hand the links back.
test('an orphaned content script stops intercepting links', () => {
  const { click, calls, document } = clickHarness({ orphaned: true });
  const e = click();
  assert.ok(!e.prevented, 'a link was swallowed after the extension went away');
  assert.deepStrictEqual(calls.shown, []);
  assert.strictEqual(calls.removed, 1, 'the click listener must be removed');
  assert.ok(!('postpeekDots' in document.documentElement.dataset), 'the dots must go');
  assert.match(extractFn(contentJs, 'orphaned'), /chrome\.runtime\?\.id/);
});

// The popup host is appended to <body>. A page that replaces its <body> takes
// the host with it, and the next popup would render into a detached tree.
test('the popup host is re-attached if the page dropped it', () => {
  assert.match(extractFn(contentJs, 'ensureHost'), /if \(!host\.isConnected\)[^;]*appendChild\(host\)/);
});

// ------------------------------------------------------------------- text

test('Bluesky link text naming another site is detected', () => {
  const namedHost = new Function(`${extractFn(contentJs, 'namedHost')}; return namedHost;`)();
  assert.strictEqual(namedHost('example.com/a/long/pa...'), 'example.com');
  assert.strictEqual(namedHost('https://www.example.com/x'), 'example.com');
  assert.strictEqual(namedHost('read this'), null);
  assert.strictEqual(namedHost('here'), null);
  assert.ok(extractFn(contentJs, 'bskyText').includes('named !== real'));
});

// --------------------------------------------------------------- url guards

test('media is restricted to the declared hosts', () => {
  assert.deepStrictEqual([...guards.MEDIA_HOSTS].sort(), MEDIA_HOSTS.slice().sort());

  for (const url of [
    'https://cdn.bsky.app/img/avatar/plain/did:plc:a/b',
    'https://video.bsky.app/watch/did%3Aplc%3Aa/b/playlist.m3u8',
  ]) assert.ok(guards.safeMediaUrl(url), `should allow ${url}`);

  for (const url of [
    'http://cdn.bsky.app/img/a.jpg',         // must be https
    'https://pbs.twimg.com/media/a.jpg',     // X media: the embed loads its own
    'https://video.twimg.com/v/a.mp4',
    'https://evil.com/a.jpg',
    'https://cdn.bsky.app.evil.com/a.jpg',   // suffix trick
    'https://bsky.app/img/a.jpg',            // not a media host
    'https://evil.com/?x=cdn.bsky.app',
    'data:image/png;base64,AAAA',
    'javascript:alert(1)',
    undefined,
  ]) assert.strictEqual(guards.safeMediaUrl(url), null, `should block ${url}`);
});

test('links allow any http(s) target but no other scheme', () => {
  assert.ok(guards.safeHref('https://example.com/a'));
  assert.ok(guards.safeHref('http://example.com/a'));
  for (const url of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', undefined]) {
    assert.strictEqual(guards.safeHref(url), null, `should reject ${url}`);
  }
});

// ---------------------------------------------------------------- service worker

// The proxy only ever fetches images, and the manifest asks for exactly its
// hosts plus the one that serves Bluesky posts. X needs no host permission:
// its posts are X's own embed, framed in an extension page.
test('the proxy enforces the same allowlist as the popup', () => {
  const bg = evalExpr(
    backgroundJs,
    /const MEDIA_HOSTS = new Set\((\[[^\]]*\])\)/,
    'background MEDIA_HOSTS',
  );
  assert.deepStrictEqual(bg.slice().sort(), MEDIA_HOSTS.slice().sort());
  const apis = ['public.api.bsky.app'];
  assert.deepStrictEqual(
    manifest.host_permissions.map((p) => new URL(p.replace('/*', '/')).hostname).sort(),
    [...bg, ...apis].sort(),
  );
});

// A page's own modal dialog leaves everything outside it inert, and a transform
// on <body> moves position: fixed off the window. Only the top layer escapes both.
test('the popup is a modal dialog, and closes as one', () => {
  const show = sliceFn(contentJs, 'showPost');
  assert.ok(show.includes("overlay = el('dialog', { class: 'lb-overlay'"));
  assert.ok(show.indexOf('overlay.showModal()') > show.indexOf('shadow.append(dialog)'));
  assert.match(show, /if \(!overlay\.matches\(':modal'\)\) \{\s*overlay\.removeAttribute\('open'\);\s*overlay\.showModal\(\);/, 'a re-attached popup must become modal again');
  // The page stays inert until the dialog closes, so focus can go back only then.
  const log = [];
  new Function('log', `
    let overlay = { close: () => log.push('close'), remove: () => log.push('remove') }, focusTimer = 0, focusInFrame = false;
    let lastFocus = { focus: (o) => log.push(['focus', o]) };
    const stopEmbed = () => {}, onKey = 0, onFrameFocus = 0, clearInterval = () => {};
    const document = { removeEventListener() {} }, window = document;
    ${extractFn(contentJs, 'closePopup')}
    closePopup(); closePopup();
  `)(log);
  assert.deepStrictEqual(log, ['close', 'remove', ['focus', { preventScroll: true }]]);
  assert.match(read('src/popup-css.js'), /\.lb-overlay::backdrop \{ background: transparent; \}/);
});

// A custom element name would let the page define it and read the closed
// shadow root through ElementInternals; a div then has to shrug off the
// page's rules for divs.
test('the popup host is a plain div the page cannot define or restyle', () => {
  assert.ok(contentJs.includes("host = document.createElement('div');"));
  assert.ok(!/createElement\('[a-z]+-[a-z-]+'\)/.test(contentJs), 'a custom element is created');
  const css = read('src/popup-css.js');
  assert.match(css, /:host \{\s*all: initial !important;/);
  const colorSchemes = css.match(/^\s*color-scheme: [^;]*;/gm) || [];
  assert.ok(colorSchemes.length >= 3 && colorSchemes.every((d) => d.includes('!important')), 'a :host declaration would lose to all: initial !important');
});

test('withheld Bluesky posts never reach the page', () => {
  const { bskyWithheld, withholdQuote } = new Function(`
    ${extractFn(backgroundJs, 'bskyWithheld')}
    ${extractFn(backgroundJs, 'withholdQuote')}
    return { bskyWithheld, withholdQuote };
  `)();
  const did = 'did:plc:a';
  const post = (author = [], own = []) => ({ author: { did, labels: author }, labels: own });

  assert.strictEqual(bskyWithheld(post()), null);
  assert.strictEqual(bskyWithheld(post([{ val: '!no-unauthenticated', uri: `at://${did}/app.bsky.actor.profile/self` }])), 'LOGGED_IN_ONLY');
  assert.strictEqual(bskyWithheld(post([], [{ val: '!hide' }])), 'HIDDEN_BY_BLUESKY');
  assert.strictEqual(bskyWithheld(post([{ val: '!hide', uri: did }])), 'HIDDEN_BY_BLUESKY');
  // A label on the profile record alone covers the avatar, not the posts.
  assert.strictEqual(bskyWithheld(post([{ val: '!hide', uri: `at://${did}/app.bsky.actor.profile/self` }])), null);

  const hidden = { $type: 'app.bsky.embed.record#viewRecord', uri: 'at://x/y/z', ...post([], [{ val: '!hide' }]) };
  for (const embed of [
    { $type: 'app.bsky.embed.record#view', record: { ...hidden } },
    { $type: 'app.bsky.embed.recordWithMedia#view', record: { record: { ...hidden } } },
  ]) {
    const out = withholdQuote({ embed });
    const rec = out.embed.record.record || out.embed.record;
    assert.strictEqual(rec.$type, 'app.bsky.embed.record#viewNotFound');
    assert.ok(!('author' in rec), 'the withheld quote still carries its author');
  }

  // The API also includes the post a quoted post quotes, one level down.
  const shown = { $type: 'app.bsky.embed.record#viewRecord', uri: 'at://x/y/q', ...post() };
  const nested = withholdQuote({
    embed: { $type: 'app.bsky.embed.record#view', record: { ...shown, embeds: [{ $type: 'app.bsky.embed.record#view', record: { ...hidden } }] } },
  });
  assert.strictEqual(nested.embed.record.$type, 'app.bsky.embed.record#viewRecord');
  assert.strictEqual(nested.embed.record.embeds[0].record.$type, 'app.bsky.embed.record#viewNotFound');
});

// The helpers above are only worth something if fetchBsky uses them, so this
// runs the real function against the API responses that must be withheld.
test('fetchBsky withholds posts, parents and quotes the API returned', async () => {
  const did = 'did:plc:a';
  const hide = [{ val: '!hide' }];
  const post = (over = {}) => ({ uri: `at://${did}/app.bsky.feed.post/1`, author: { did, labels: [] }, labels: [], ...over });
  const fetchThread = (thread) => loadBackground(async () => jsonResponse({ thread })).fetchBsky(did, '1');

  await assert.rejects(fetchThread({ post: post({ labels: hide }) }), /HIDDEN_BY_BLUESKY/);
  await assert.rejects(
    fetchThread({ post: post({ author: { did, labels: [{ val: '!no-unauthenticated' }] } }) }),
    /LOGGED_IN_ONLY/,
  );

  const quoted = { $type: 'app.bsky.embed.record#viewRecord', ...post({ labels: hide }) };
  const out = await fetchThread({
    post: post({ embed: { $type: 'app.bsky.embed.record#view', record: quoted } }),
    parent: { post: post({ labels: hide }) },
  });
  assert.strictEqual(out.parent, null, 'a hidden parent reached the page');
  assert.strictEqual(out.post.embed.record.$type, 'app.bsky.embed.record#viewNotFound');
  assert.ok(!JSON.stringify(out).includes('!hide'), 'withheld content is still in the response');

  const shown = await fetchThread({ post: post(), parent: { post: post() } });
  assert.ok(shown.post && shown.parent, 'an ordinary post and parent must come through');
});

// PRIVACY.md promises posts are kept for at most five minutes. An expired
// entry has to be dropped, not just skipped on the next lookup.
test('cached posts are evicted when they expire', async () => {
  const did = 'did:plc:a';
  let requests = 0;
  const bg = loadBackground(async () => {
    requests++;
    return jsonResponse({ thread: { post: { uri: `at://${did}/app.bsky.feed.post/1`, author: { did } } } });
  });
  await bg.fetchBsky(did, '1');
  await bg.fetchBsky(did, '1');
  assert.strictEqual(requests, 1, 'a fresh entry should be served from the cache');
  assert.strictEqual(bg.cache.size, 1);
  assert.deepStrictEqual(bg.timers.map((t) => t.ms), [bg.CACHE_TTL]);
  assert.strictEqual(bg.CACHE_TTL, 5 * 60 * 1000);
  bg.timers[0].fn();
  assert.strictEqual(bg.cache.size, 0, 'the entry outlived its five minutes');
  // Nothing may enter the cache except through remember(), which sets the timer.
  assert.strictEqual((backgroundJs.match(/cache\.set\(/g) || []).length, 1);
});

test('the media proxy returns only images, from the allowlist, uncached', async () => {
  const image = (url, type = 'image/jpeg') => ({
    ok: true, status: 200, url, headers: { get: () => type }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  });
  const seen = [];
  const bg = loadBackground(async (url, init) => { seen.push({ url, init }); return image(url); });
  assert.strictEqual(await bg.fetchMedia('https://cdn.bsky.app/img/a.jpg'), 'data:image/jpeg;base64,AQID');
  const { signal, ...init } = seen[0].init;
  assert.deepStrictEqual(init, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
  assert.ok(signal instanceof AbortSignal, 'the request has no time limit');

  await assert.rejects(bg.fetchMedia('https://evil.com/a.jpg'), /BAD_HOST/);
  assert.strictEqual(seen.length, 1, 'a host off the allowlist was contacted');
  const redirected = loadBackground(async () => image('https://evil.com/a.jpg'));
  await assert.rejects(redirected.fetchMedia('https://cdn.bsky.app/img/a.jpg'), /BAD_HOST/);
  const video = loadBackground(async (url) => image(url, 'video/mp4'));
  await assert.rejects(video.fetchMedia('https://video.bsky.app/a.mp4'), /NOT_AN_IMAGE/);
  // X media is loaded by X's embed, never by the proxy.
  await assert.rejects(bg.fetchMedia('https://pbs.twimg.com/media/a.jpg'), /BAD_HOST/);
  const huge = loadBackground(async (url) => ({ ...image(url), headers: { get: (h) => (h === 'content-length' ? String(21 * 1024 * 1024) : 'image/jpeg') } }));
  await assert.rejects(huge.fetchMedia('https://cdn.bsky.app/img/a.jpg'), /TOO_LARGE/);

  // video.cdn.bsky.app serves JPEG thumbnails as application/octet-stream, so
  // a mislabeled image is recognized by its first bytes, and only by those.
  const mislabeled = loadBackground(async (url) => ({
    ...image(url, 'application/octet-stream'), arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer,
  }));
  assert.match(await mislabeled.fetchMedia('https://video.cdn.bsky.app/t.jpg'), /^data:image\/jpeg;base64,/);
  const junk = loadBackground(async (url) => image(url, 'application/octet-stream'));
  await assert.rejects(junk.fetchMedia('https://video.cdn.bsky.app/t.jpg'), /NOT_AN_IMAGE/);
});

// A stalled connection must end in a message with a link, not a spinner.
test('a stalled Bluesky request ends as a timeout, wherever it stalls', async () => {
  const timeout = () => Promise.reject(new DOMException('timed out', 'TimeoutError'));
  const ask = (fetchStub) => new Promise((resolve) => {
    loadBackground(fetchStub).listeners[0]({ type: 'fetchBsky', actor: 'a.test', rkey: '1' }, {}, resolve);
  });
  assert.deepStrictEqual(await ask(timeout), { ok: false, error: 'TIMEOUT' });
  assert.deepStrictEqual(await ask(async () => ({ ok: true, status: 200, json: timeout })), { ok: false, error: 'TIMEOUT' });
  // A body that is merely malformed is still an unavailable post.
  const malformed = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } });
  assert.deepStrictEqual(await ask(malformed), { ok: false, error: 'POST_UNAVAILABLE' });
  const count = (re) => (backgroundJs.match(re) || []).length;
  assert.strictEqual(count(/signal: AbortSignal\.timeout\(FETCH_TIMEOUT\)/g), count(/\bfetch\(/g), 'a fetch has no time limit');
  assert.ok(contentJs.includes("code === 'TIMEOUT'"), 'the popup has no message for a timeout');
});

test('settings live in local storage, sync only for the one-time migration', () => {
  assert.ok(!/storage\.sync/.test(contentJs), 'content.js must not touch storage.sync');
  assert.ok(!/storage\.sync/.test(read('options/options.js')), 'options must not touch storage.sync');
  // background.js may read sync exactly to migrate off it.
  assert.match(backgroundJs, /storage\.sync\.clear\(\)/);
});

test('every request is made without cookies, a Referer or the disk cache', () => {
  const count = (re) => (backgroundJs.match(re) || []).length;
  const fetches = count(/\bfetch\(/g);
  assert.ok(fetches >= 2, 'expected at least the Bluesky post and media fetches');
  // Every fetch in the service worker must carry both options, so a new one
  // cannot be added without them.
  assert.strictEqual(count(/credentials: 'omit'/g), fetches, 'a fetch is missing credentials: omit');
  assert.strictEqual(count(/referrerPolicy: 'no-referrer'/g), fetches, 'a fetch is missing no-referrer');
  // PRIVACY.md says the extension writes nothing to disk; that includes
  // Chrome's HTTP cache.
  assert.strictEqual(count(/cache: 'no-store'/g), fetches, 'a fetch may be written to the disk cache');
});

// -------------------------------------------------------------- store listing

// store/LISTING.md is pasted into the Developer Dashboard by hand. It went a
// whole feature (Bluesky, four host permissions) without being updated.
test('the store listing keeps up with the manifest', () => {
  const listing = read('store/LISTING.md');
  assert.ok(listing.includes(`\n${manifest.description}\n`), 'the summary is not the manifest description');
  const justification = listing.slice(listing.indexOf('### Host permission justification'), listing.indexOf('### Are you using remote code?'));
  for (const perm of manifest.host_permissions) {
    const host = new URL(perm.replace('/*', '/')).hostname;
    assert.ok(justification.includes(host), `the listing does not justify ${host}`);
  }
  for (const host of manifest.content_scripts[0].exclude_matches) {
    const name = new URL(host.replace('*.', '').replace('/*', '/')).hostname;
    assert.ok(listing.includes(name), `the listing does not mention ${name}`);
  }
});

// ------------------------------------------------------------------ changelog

test('the changelog has an entry for the shipping version', () => {
  const changelog = read('CHANGELOG.md');
  assert.ok(
    changelog.includes(`## [${manifest.version}]`),
    `CHANGELOG.md has no section for ${manifest.version}`,
  );
});

// ------------------------------------------------------------- X embed

const xEmbedJs = read('src/x-embed.js');
const xEmbed = require('../src/x-embed.js');

// The popup frames only the extension's own page; nothing about the post goes
// through the site's window, and the site can neither read nor forge it.
test('the popup frames X posts only through the extension page', () => {
  const fn = sliceFn(contentJs, 'showXEmbed');
  assert.deepStrictEqual(fn.match(/\.src\s*=[^=][^;]*/g), [".src = `${chrome.runtime.getURL('src/x-embed.html')}#${hash}`"]);
  assert.ok(fn.indexOf('frame.src =') > fn.indexOf('card.append(frame)'));
  assert.ok(!/platform\.twitter\.com/.test(contentJs.replace(/^\s*\/\/.*$/gm, '')), 'content.js loads X directly');
  // Events come by runtime messaging, and only for the embed now showing.
  assert.ok(extractFn(contentJs, 'onRuntimeMessage').includes('msg.n !== embedHandler.n'));
  assert.ok(extractFn(contentJs, 'closePopup').includes('stopEmbed()'), 'the embed outlives the popup');
  const nonce = new Function(`const crypto = globalThis.crypto; ${extractFn(contentJs, 'embedNonce')}; return embedNonce;`)();
  assert.match(nonce(), /^[0-9a-f]{32}$/);
});

test('the embed frame is credentialless, sends no Referer and cannot navigate the tab', () => {
  const code = xEmbedJs.replace(/^\s*\/\/.*$/gm, '');
  assert.ok(code.includes("frame.setAttribute('credentialless', '');"));
  assert.ok(code.includes('frame.credentialless = true;'));
  assert.ok(code.includes("frame.setAttribute('referrerpolicy', 'no-referrer');"));
  assert.ok(code.includes("frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');"));
  // Videos in the post can go fullscreen only if both frames around them allow it.
  assert.ok(code.includes("frame.setAttribute('allowfullscreen', '');"));
  assert.match(sliceFn(contentJs, 'showXEmbed'), /allowfullscreen: ''/);
  assert.ok(!/allow-top-navigation|allow-forms|allow-modals/.test(code), 'the embed may navigate or prompt');
  assert.ok(read('src/x-embed.html').includes('<meta name="referrer" content="no-referrer">'));
  // The source is set once, last, after credentialless is in place.
  assert.deepStrictEqual(code.match(/\.src\s*=[^=][^;]*/g), ['.src = url.href']);
  assert.ok(code.indexOf('frame.src = url.href') > code.indexOf("setAttribute('credentialless'"));
  assert.ok(code.includes("const X_EMBED = 'https://platform.twitter.com/embed/Tweet.html';"));
  // Only the embed's own frame, from X's origin, is listened to.
  assert.ok(code.includes('e.source !== frame.contentWindow || e.origin !== X_EMBED_ORIGIN'));
  assert.ok(!/postMessage/.test(code), 'the frame talks to its parent');
});

// Firefox's tracking protection blocks X's embed without a word to anyone, and
// a slow connection looks the same until a request is tried.
test('an embed that cannot be reached is told apart from a slow one', async () => {
  const src = xEmbedJs.slice(xEmbedJs.indexOf('  const REACH_CHECK'), xEmbedJs.indexOf('  function start()'));
  const run = async (heard, answers) => {
    const timers = [], requests = [];
    let unreachable = 0;
    new Function('setTimeout', 'fetch', 'X_EMBED', `${src}; return watchReach;`)(
      (fn, _ms, arg) => timers.push(() => fn(arg)),
      (url, init) => { requests.push({ url, init }); return answers.shift() ? Promise.resolve({}) : Promise.reject(new TypeError('NetworkError')); },
      'https://platform.twitter.com/embed/Tweet.html',
    )(heard, () => { unreachable++; });
    while (timers.length) await timers.shift()();
    return { unreachable, requests };
  };
  const never = () => false;
  const hit = await run(never, [false, false]);
  assert.strictEqual(hit.unreachable, 1);
  assert.strictEqual(hit.requests.length, 2);
  const { url, init: { signal, ...init } } = hit.requests[0];
  assert.strictEqual(url, 'https://platform.twitter.com/embed/Tweet.html', 'the request names the post');
  assert.deepStrictEqual(init, { mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });

  const showing = await run(() => true, []);
  assert.deepStrictEqual([showing.unreachable, showing.requests.length], [0, 0], 'an embed that answered needs no request');
  assert.strictEqual((await run(never, [true])).unreachable, 0, 'a slow embed was given up on');
  assert.strictEqual((await run(never, [false, true])).unreachable, 0, 'one failed request was enough');
  let asked = 0;
  assert.strictEqual((await run(() => ++asked > 2, [false, false])).unreachable, 0, 'X was heard from in the meantime');
});

// The description is pasted into AMO, which shows HTML tags as text.
test('the Firefox listing has no HTML in it', () => {
  const listing = read('store/LISTING-FIREFOX.md');
  assert.ok(!/<\/?(b|i|ul|ol|li|a|p|br)\b[^>]*>/i.test(listing));
});

// Any site may load a web-accessible page, so its URL is untrusted input.
test('the embed frame accepts only well-formed parameters', () => {
  const n = 'a'.repeat(32);
  assert.deepStrictEqual(xEmbed.readParams(`#id=20&n=${n}&theme=dark&lang=en`), { id: '20', n, theme: 'dark', lang: 'en' });
  for (const bad of [
    `#id=20x&n=${n}&theme=dark&lang=en`,
    `#id=20&n=short&theme=dark&lang=en`,
    `#id=20&n=${n}&theme=blue&lang=en`,
    `#id=20&n=${n}&theme=dark&lang=en-US`,
    `#n=${n}&theme=dark&lang=en`,
    '',
  ]) assert.strictEqual(xEmbed.readParams(bad), null, bad);
});

test('the embed messages are read, never trusted beyond their height', () => {
  const { embedMessage } = xEmbed;
  const msg = (method, params) => ({ 'twttr.embed': { jsonrpc: '2.0', method, params } });
  assert.deepStrictEqual(embedMessage(msg('twttr.private.resize', [{ height: 400 }])), { method: 'resize', params: { height: 400 } });
  assert.deepStrictEqual(embedMessage(JSON.stringify(msg('twttr.private.rendered', [{}]))), { method: 'rendered', params: {} });
  assert.strictEqual(embedMessage('not json'), null);
  assert.strictEqual(embedMessage({ other: 1 }), null);
  assert.strictEqual(embedMessage(msg(42)), null);
});

test('the service worker relays embed events only from the embed frame, to its tab', () => {
  const bg = loadBackground(async () => { throw new Error('no fetch'); });
  const n = 'b'.repeat(32);
  const frame = { id: 'ext', url: 'chrome-extension://dyn/src/x-embed.html#id=20', tab: { id: 7 }, frameId: 3 };
  assert.strictEqual(bg.relayEmbed({ event: 'resize', n, height: 224.5, extra: 'x' }, frame), true);
  assert.deepStrictEqual(bg.sent.pop(), [7, { type: 'xEmbedEvent', n, event: 'resize', height: 225 }, { frameId: 0 }]);
  assert.strictEqual(bg.relayEmbed({ event: 'no_results', n }, { ...frame, url: 'moz-extension://u/src/x-embed.html' }), true);
  assert.deepStrictEqual(bg.sent.pop()[1], { type: 'xEmbedEvent', n, event: 'no_results' });
  assert.strictEqual(bg.relayEmbed({ event: 'ready', n }, frame), true);
  assert.deepStrictEqual(bg.sent.pop()[1], { type: 'xEmbedEvent', n, event: 'ready' });
  assert.strictEqual(bg.relayEmbed({ event: 'unreachable', n }, frame), true);
  assert.deepStrictEqual(bg.sent.pop()[1], { type: 'xEmbedEvent', n, event: 'unreachable' });
  const video = { ...frame, url: 'chrome-extension://dyn/src/player.html#src=x' };
  assert.strictEqual(bg.relayEmbed({ event: 'ready', n }, video), true);
  assert.deepStrictEqual(bg.sent.pop(), [7, { type: 'playerEvent', n, event: 'ready' }, { frameId: 0 }]);
  for (const [msg, sender] of [
    [{ event: 'resize', n, height: 10 }, video],
    [{ event: 'resize', n, height: 10 }, { ...frame, url: 'https://evil.example/src/x-embed.html' }], // a content script
    [{ event: 'resize', n, height: 10 }, { ...frame, id: 'other' }],
    [{ event: 'resize', n, height: 10 }, { ...frame, url: 'chrome-extension://dyn/options/options.html' }],
    [{ event: 'resize', n, height: 10 }, { ...frame, tab: undefined }],
    [{ event: 'resize', n, height: -1 }, frame],
    [{ event: 'click', n }, frame],
    [{ event: 'rendered', n: 'nope' }, frame],
  ]) assert.strictEqual(bg.relayEmbed(msg, sender), false, JSON.stringify([msg, sender.url]));
  assert.strictEqual(bg.sent.length, 0);
});

// The real showXEmbed, with a frame and timers a test can drive by hand.
function embedHarness() {
  const timers = new Map();
  let nextTimer = 0;
  const failed = [];
  const frame = {
    style: {}, classList: { remove() {} }, removed: false,
    addEventListener(type, fn) { this[`on${type}`] = fn; },
    remove() { this.removed = true; },
  };
  const card = { classList: { add() {} }, append() {}, querySelector: () => null };
  const api = new Function('el', 'chrome', 'setTimeout', 'clearTimeout', 'navigator', 'darkTheme', 'embedNonce', `
    let embedCleanup = null, embedHandler = null;
    ${contentJs.match(/const X_EMBED_TIMEOUT = \d+;/)[0]}
    ${contentJs.match(/const FRAME_READY_GRACE = \d+;/)[0]}
    ${extractFn(contentJs, 'stopEmbed')}
    ${sliceFn(contentJs, 'showXEmbed')}
    return { showXEmbed, event: (msg) => embedHandler?.on(msg), X_EMBED_TIMEOUT, FRAME_READY_GRACE };
  `)(() => frame, { runtime: { getURL: (p) => p } }, (fn, ms) => { timers.set(++nextTimer, { fn, ms }); return nextTimer; },
    (id) => timers.delete(id), { language: 'en' }, () => false, () => 'c'.repeat(32));
  api.showXEmbed({ id: '20' }, card, (code) => failed.push(code));
  const fire = (ms) => { for (const [id, t] of [...timers]) if (t.ms === ms) { timers.delete(id); t.fn(); } };
  return { ...api, frame, failed, timers, fire };
}

// A page with Cross-Origin-Embedder-Policy: require-corp has Chrome put an
// error page in the frame. It fires load like any other, but reports nothing.
test('a frame the page refuses fails soon after it loads', () => {
  const refused = embedHarness();
  refused.fire(refused.FRAME_READY_GRACE);
  assert.deepStrictEqual(refused.failed, [], 'failed before the frame loaded');
  refused.frame.onload();
  refused.fire(refused.FRAME_READY_GRACE);
  assert.deepStrictEqual(refused.failed, ['EMBED_BLOCKED']);
  assert.ok(refused.frame.removed);
  assert.strictEqual(refused.timers.size, 0, 'a timer outlived the embed');
  assert.ok(contentJs.includes("code === 'EMBED_BLOCKED'"), 'the popup has no message for it');

  const tracker = embedHarness();
  tracker.event({ event: 'ready' });
  tracker.event({ event: 'unreachable' });
  assert.deepStrictEqual(tracker.failed, ['EMBED_UNREACHABLE']);
  assert.strictEqual(tracker.timers.size, 0);
  assert.ok(contentJs.includes("code === 'EMBED_UNREACHABLE'"), 'the popup has no message for it');

  // A page that did start gets the full time to show the post.
  const slow = embedHarness();
  slow.event({ event: 'ready' });
  slow.frame.onload();
  slow.fire(slow.FRAME_READY_GRACE);
  assert.deepStrictEqual(slow.failed, []);
  slow.fire(slow.X_EMBED_TIMEOUT);
  assert.deepStrictEqual(slow.failed, ['EMBED_TIMEOUT']);

  const shown = embedHarness();
  shown.frame.onload();
  shown.event({ event: 'resize', height: 200 });
  assert.strictEqual(shown.timers.size, 0, 'a post that is showing can still time out');
  assert.deepStrictEqual(shown.failed, []);
});
