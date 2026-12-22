// Runs the built packages in real browsers, with real clicks, against live
// posts. No dependencies: Chrome is driven over a DevTools pipe and Firefox over
// WebDriver BiDi. Each run uses a throwaway profile.
//
// Usage: npm run build && npm run test:browser [-- chrome|firefox]
// CHROME and FIREFOX override where the browsers are looked for.
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { version } = require('../manifest.json');
const MAC = process.platform === 'darwin';
const CHROME = process.env.CHROME || (MAC ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const FIREFOX = process.env.FIREFOX || (MAC ? '/Applications/Firefox.app/Contents/MacOS/firefox' : 'firefox');

const LINKS = {
  x: 'https://x.com/jack/status/20',
  xmissing: 'https://x.com/a/status/1',
  bsky: 'https://bsky.app/profile/bsky.app/post/3l6oveex3ii2l',
  bskymissing: 'https://bsky.app/profile/bsky.app/post/3l6oveex3ii2x',
  plain: 'https://example.com/status/20',
  video: 'https://bsky.app/profile/bsky.app/post/3n4pwhcnzok2b',
};
const PAGE = `<!doctype html><meta charset="utf-8"><title>check</title>${
  Object.entries(LINKS).map(([id, href]) => `<p><a id="${id}" href="${href}">${id}</a></p>`).join('')}`;
// The same links where the popup has something to get past.
const PAGES = {
  '/dialog': `${PAGE.replace('<p>', '<dialog id="modal"><p>')}</dialog><script>document.getElementById('modal').showModal()</script>`,
  '/transform': PAGE.replace('<p>', '<style>body { transform: translateZ(0); }</style><div style="height: 3000px"></div><p>') + '<div style="height: 3000px"></div>',
  '/edit': `${PAGE.replace('<p>', '<div contenteditable><p>')}</div>`,
};
const HEADERS = {
  '/csp': { 'content-security-policy': "default-src 'none'; frame-src 'none'; img-src 'none'; media-src 'none'" },
  '/coep': { 'cross-origin-embedder-policy': 'require-corp' },
};

const running = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIMIT = 90 * 1000; // for one browser's whole run
const isX = (url) => /^https:\/\/([^/]+\.)?(x\.com|twitter\.com|twimg\.com)(\/|$)/.test(url);

async function until(what, fn, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}

function serve() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', ...HEADERS[req.url] });
    res.end(PAGES[req.url] || PAGE);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({
    url: `http://127.0.0.1:${server.address().port}`,
    close() { server.closeAllConnections(); server.close(); },
  })));
}

// Request and answer by id, over any transport.
function rpc(send) {
  let next = 0;
  const waiting = new Map();
  const listeners = [];
  return {
    on: (fn) => listeners.push(fn),
    // The browser is gone: nothing still waiting will be answered.
    lost() { for (const w of waiting.values()) { clearTimeout(w.timer); w.fail(new Error('the browser quit')); } waiting.clear(); },
    call: (method, params = {}, sessionId) => new Promise((ok, fail) => {
      const id = ++next;
      const timer = setTimeout(() => { waiting.delete(id); fail(new Error(`${method}: no answer`)); }, 20000);
      waiting.set(id, { ok, fail, timer, method });
      send(JSON.stringify({ id, method, params, sessionId }));
    }),
    receive(text) {
      const m = JSON.parse(text);
      const w = waiting.get(m.id);
      if (!w) return listeners.forEach((fn) => fn(m));
      waiting.delete(m.id);
      clearTimeout(w.timer);
      if (m.error) w.fail(new Error(`${w.method}: ${m.error.message || m.message || m.error}`)); else w.ok(m.result);
    },
  };
}

// What the popup shows, from either browser's view of the closed shadow root,
// normalized to { tag, attrs, children, text }.
function readPopup(tree) {
  const find = (n, test) => (test(n) ? n : n.children.reduce((hit, c) => hit || find(c, test), null));
  const overlay = find(tree, (n) => n.attrs.class === 'lb-overlay');
  if (!overlay) return null;
  const text = (n) => (n.tag === 'style' ? '' : (n.text || '') + n.children.map(text).join(' '));
  const embed = find(overlay, (n) => /\blb-xembed\b/.test(n.attrs.class || ''));
  return {
    text: text(overlay).replace(/\s+/g, ' ').trim(),
    embed: embed && !/lb-loading/.test(embed.attrs.class) ? parseInt(/height: (\d+)px/.exec(embed.attrs.style || '')?.[1] || '0', 10) : 0,
  };
}

async function openChrome(profile) {
  const ext = path.join(profile, 'ext');
  execFileSync('unzip', ['-q', path.join(root, 'dist', `post-peek-${version}.zip`), '-d', ext]);
  const proc = spawn(CHROME, ['--headless=new', '--no-first-run', '--use-mock-keychain', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
    `--user-data-dir=${path.join(profile, 'data')}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  running.add(proc);
  const c = rpc((m) => proc.stdio[3].write(`${m}\0`));
  proc.stdio[3].on('error', () => {});
  proc.on('exit', c.lost);
  proc.on('error', c.lost);
  let buf = '';
  proc.stdio[4].on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\0')) >= 0; buf = buf.slice(i + 1)) c.receive(buf.slice(0, i));
  });

  const urls = new Map();
  const frames = [];
  let requests = [];
  c.on((m) => {
    if (m.method === 'Target.attachedToTarget') {
      const s = m.params.sessionId;
      frames.push(m.params);
      const quiet = (p) => p.catch(() => {});
      quiet(c.call('Network.enable', {}, s));
      quiet(c.call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, s));
      quiet(c.call('Runtime.runIfWaitingForDebugger', {}, s));
    } else if (m.method === 'Network.requestWillBeSent') urls.set(m.params.requestId, m.params.request.url);
    else if (m.method === 'Network.requestWillBeSentExtraInfo') requests.push(m.params);
  });

  const { product } = await c.call('Browser.getVersion');
  const { id } = await c.call('Extensions.loadUnpacked', { path: ext });
  await c.call('Storage.setCookies', { cookies: ['.x.com', '.twitter.com'].map((domain) => ({ name: 'pp_probe', value: '1', domain, path: '/', secure: true, sameSite: 'None' })) });
  const { targetId } = await c.call('Target.createTarget', { url: 'about:blank' });
  const { sessionId: s } = await c.call('Target.attachToTarget', { targetId, flatten: true });
  await c.call('Network.enable', {}, s);
  await c.call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, s);

  const node = (n) => {
    const attrs = {};
    for (let i = 0; i < (n.attributes || []).length; i += 2) attrs[n.attributes[i]] = n.attributes[i + 1];
    return { tag: n.nodeName.toLowerCase(), attrs, text: n.nodeType === 3 ? n.nodeValue : '', children: [...(n.shadowRoots || []), ...(n.children || [])].map(node) };
  };
  const click = async (x, y) => {
    for (const type of ['mousePressed', 'mouseReleased']) await c.call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, s);
  };
  const evaluate = async (expression) => (await c.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, s)).result.value;
  return {
    name: product, extensionUrl: `chrome-extension://${id}/src/x-embed.html`, evaluate, click, clickFrame: click,
    goto: async (url) => {
      await c.call('Page.navigate', { url }, s);
      await until('the page', () => evaluate(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`));
    },
    escape: async () => {
      for (const type of ['keyDown', 'keyUp']) await c.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, s);
    },
    popup: async () => readPopup(node((await c.call('DOM.getDocument', { depth: -1, pierce: true }, s)).root)),
    clearRequests: () => { requests = []; frames.length = 0; },
    // Runs in the newest frame at an address, as if the user had just clicked there.
    inFrame: async (address, expression) => {
      const ask = async (f, what) => (await c.call('Runtime.evaluate', { expression: what, returnByValue: true, awaitPromise: true, userGesture: true }, f.sessionId)).result.value;
      // Each frame is asked, as one may be attached before it has an address.
      const frame = await until(`the frame ${address}`, async () => {
        for (const f of [...frames].reverse()) if ((await ask(f, 'location.href').catch(() => null))?.startsWith(address)) return f;
        return null;
      });
      return ask(frame, expression);
    },
    // Every header of each request to X, or to the hosts given.
    xRequests: (to = isX) => requests.filter((r) => to(urls.get(r.requestId) || ''))
      .map((r) => ({ url: urls.get(r.requestId), headers: Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k.toLowerCase(), v])) })),
    gone: () => proc.exitCode !== null || proc.signalCode !== null,
    close: () => stop(proc),
  };
}

async function openFirefox(profile, { blocked = false } = {}) {
  const data = path.join(profile, 'data');
  fs.mkdirSync(data);
  // Firefox downloads its tracker lists some time after a profile's first start.
  // Naming the host here blocks it the same way, without the wait.
  if (blocked) {
    const feature = 'urlclassifier.features.socialtracking';
    fs.writeFileSync(path.join(data, 'user.js'), [
      ['privacy.trackingprotection.enabled', true], ['privacy.trackingprotection.socialtracking.enabled', true],
      [`${feature}.blocklistHosts`, 'platform.twitter.com'], [`${feature}.blacklistHosts`, 'platform.twitter.com'],
      ['remote.prefs.recommended', false],
    ].map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});\n`).join(''));
  }
  const proc = spawn(FIREFOX, ['--headless', '--no-remote', '--profile', data, '--remote-debugging-port', '0', '--remote-allow-system-access'],
    { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } });
  running.add(proc);
  const url = await new Promise((ok, fail) => {
    let err = '';
    proc.stderr.on('data', (d) => { err += d; const m = /BiDi listening on (ws:\S+)/.exec(err); if (m) ok(m[1]); });
    proc.on('error', fail);
    proc.on('exit', () => fail(new Error(`Firefox exited early:\n${err}`)));
    setTimeout(() => fail(new Error(`Firefox did not start:\n${err}`)), 30000).unref();
  });
  const ws = new WebSocket(`${url}/session`);
  const c = rpc((m) => ws.send(m));
  ws.onmessage = (e) => c.receive(e.data);
  ws.onclose = c.lost;
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error('no WebSocket')); });

  const { capabilities } = await c.call('session.new', { capabilities: {} });
  await c.call('webExtension.install', { extensionData: { type: 'archivePath', path: path.join(root, 'dist', `post-peek-${version}-firefox.zip`) } });
  let requests = [];
  c.on((m) => { if (m.method === 'network.beforeRequestSent') requests.push(m.params.request); });
  await c.call('session.subscribe', { events: ['network.beforeRequestSent'] });
  for (const domain of ['.x.com', '.twitter.com']) {
    await c.call('storage.setCookie', { cookie: { name: 'pp_probe', value: { type: 'string', value: '1' }, domain, path: '/', secure: true, sameSite: 'none' } });
  }
  const context = (await c.call('browsingContext.getTree')).contexts[0].context;
  const run = async (expression, ctx = context, more = {}) => {
    const r = await c.call('script.evaluate', { expression, target: { context: ctx }, awaitPromise: true, ...more });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return r.result;
  };
  const node = (n) => {
    const v = n.value || {};
    return { tag: v.localName || '', attrs: v.attributes || {}, text: v.nodeType === 3 ? v.nodeValue : '', children: [...(v.shadowRoot ? [v.shadowRoot] : []), ...(v.children || [])].map(node) };
  };
  // A click sent to the page never reaches a frame of another process. One sent
  // through the browser's own window does, but needs its privileged context.
  const chrome = await c.call('browsingContext.getTree', { 'moz:scope': 'chrome' }).then((t) => t.contexts[0].context, () => null);
  const native = chrome && (await run('typeof window.synthesizeMouseEvent', chrome)).value === 'function';
  const clickFrame = native && (async (x, y) => {
    await run(`(() => {
      const b = gBrowser.selectedBrowser.getBoundingClientRect();
      for (const t of ['mousemove', 'mousedown', 'mouseup']) window.synthesizeMouseEvent(t, b.x + ${x}, b.y + ${y},
        { button: 0, buttons: t === 'mousedown' ? 1 : 0, clickCount: t === 'mousemove' ? 0 : 1 },
        { isDOMEventSynthesized: false, isWidgetEventSynthesized: false, isAsyncEnabled: true });
    })()`, chrome);
  });
  return {
    name: `Firefox/${capabilities.browserVersion}`, clickFrame, evaluate: async (e) => (await run(e)).value,
    goto: async (u) => {
      await c.call('browsingContext.navigate', { context, url: u, wait: 'complete' });
      // A headless window is not active on its own, and keys need one that is.
      if (native) await run('Services.focus.activeWindow = window; gBrowser.selectedBrowser.focus();', chrome);
    },
    click: (x, y) => c.call('input.performActions', { context, actions: [{ type: 'pointer', id: 'mouse', actions: [
      { type: 'pointerMove', x: Math.round(x), y: Math.round(y) }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] }),
    // Through the window as well where possible, so the key goes wherever focus is.
    escape: () => (native ? run(`(() => {
      const t = Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor);
      t.beginInputTransactionForTests(window);
      const e = new KeyboardEvent('', { key: 'Escape', code: 'Escape', keyCode: 27 });
      t.keydown(e); t.keyup(e);
    })()`, chrome) : c.call('input.performActions', { context, actions: [{ type: 'key', id: 'keys', actions: [{ type: 'keyDown', value: '\uE00C' }, { type: 'keyUp', value: '\uE00C' }] }] })),
    popup: async () => readPopup(node(await run('document.body', context, { serializationOptions: { maxDomDepth: 12, includeShadowTree: 'all' } }))),
    clearRequests: () => { requests = []; },
    xRequests: () => requests.filter((r) => isX(r.url)).map((r) => ({
      url: r.url,
      headers: { ...Object.fromEntries(r.headers.map((h) => [h.name.toLowerCase(), h.value.value])), ...(r.cookies.length ? { cookie: r.cookies.map((k) => k.name).join('; ') } : {}) },
    })),
    gone: () => proc.exitCode !== null || proc.signalCode !== null,
    close: () => stop(proc),
  };
}

async function stop(proc) {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const gone = new Promise((ok) => proc.once('exit', ok));
  proc.kill();
  await Promise.race([gone, sleep(5000).then(() => proc.kill('SIGKILL'))]);
}

const expect = (ok, what) => { if (!ok) throw new Error(what); };

// Clicks a link on a fresh page and waits for the popup to settle.
async function peek(b, site, id, page = '/') {
  await b.goto(site.url + page);
  await until('the dots', () => b.evaluate("document.documentElement.hasAttribute('data-postpeek-dots')"));
  b.clearRequests();
  const at = JSON.parse(await b.evaluate(`(() => { const a = document.getElementById('${id}'); a.scrollIntoView({ block: 'center' }); const r = a.getBoundingClientRect(); return JSON.stringify([r.x + 4, r.y + r.height / 2]); })()`));
  const start = Date.now();
  await b.click(...at);
  if (page === '/edit') return sleep(1000).then(b.popup);
  const popup = await until('the popup', async () => { const p = await b.popup(); return p && !p.text.includes('Peeking…') && p; });
  return { ...popup, ms: Date.now() - start };
}

const says = (p, text) => expect(p.text.includes(text), `the popup says: ${p.text.slice(0, 200)}`);

function suite(b, site, { firefox }) {
  const closes = async () => { await b.escape(); await until('Esc to close the popup', async () => !(await b.popup()), 3000); };

  return [
    ['dots mark post links only', async () => {
      await b.goto(`${site.url}/`);
      await until('the dots', () => b.evaluate("document.documentElement.hasAttribute('data-postpeek-dots')"));
      const dotted = await b.evaluate("[...document.querySelectorAll('a')].filter((a) => getComputedStyle(a, '::after').content !== 'none').map((a) => a.id).join()");
      expect(dotted === 'x,xmissing,bsky,bskymissing,video', `dotted: ${dotted}`);
    }],
    ['an X post opens, with no cookie or page address sent, and Esc closes it', async () => {
      const p = await peek(b, site, 'x');
      expect(p.embed > 50, `the popup says: ${p.text}`);
      await sleep(500);
      const sent = b.xRequests();
      expect(sent.length > 0, 'no request to X was seen');
      // Cookies X set inside its frame just now, not ones the browser already had.
      const own = new Set();
      for (const { url, headers } of sent) {
        const names = (headers.cookie || '').split(/;\s*/).filter(Boolean).map((k) => k.split('=')[0]);
        expect(!names.includes('pp_probe'), `the browser's own X cookie went to ${url.split('?')[0]}`);
        names.forEach((k) => own.add(k));
        expect(!(headers.referer || '').includes('127.0.0.1'), `the page's address went to ${url}`);
      }
      if (own.size) console.log(`note: X's frame set and sent back its own cookies: ${[...own].join(', ')}`);
      expect(!(await b.evaluate("performance.getEntriesByType('resource').map((e) => e.name).join()")).includes('twitter'), 'the page can see the embed');
      await closes();
    }],
    ['Esc closes the popup after a click inside the X post', b.clickFrame && (async () => {
      const p = await peek(b, site, 'x');
      expect(p.embed > 50, `the popup says: ${p.text}`);
      const [w, h] = JSON.parse(await b.evaluate('JSON.stringify([innerWidth, innerHeight])'));
      // The popup is 560px wide at most and starts 6vh down; its frame is inset
      // by 7px and 45px. This lands on the background at the embed's bottom left.
      await b.clickFrame((w - Math.min(560, w - 32)) / 2 + 10, h * 0.06 + 45 + p.embed - 4);
      await sleep(900);
      await closes();
    })],
    ['a missing X post says so', async () => says(await peek(b, site, 'xmissing'), 'unavailable to embed')],
    ['a Bluesky post opens', async () => says(await peek(b, site, 'bsky'), 'Open on Bluesky')],
    ['a missing Bluesky post says so', async () => says(await peek(b, site, 'bskymissing'), 'does not exist or was deleted')],
    ["an X post opens on a page whose CSP forbids frames", async () => {
      const p = await peek(b, site, 'x', '/csp');
      expect(p.embed > 50, `the popup says: ${p.text}`);
    }],
    ['a site that refuses embeds is explained', async () => says(await peek(b, site, 'x', '/coep'), firefox ? 'blocked or could not be reached' : 'does not allow')],
    ["the popup opens above a page's own modal dialog", async () => {
      says(await peek(b, site, 'bsky', '/dialog'), 'Open on Bluesky');
      // The popup's backdrop is there to be clicked, not the page's dialog.
      await b.click(5, 200);
      await until('a click beside the post to close the popup', async () => !(await b.popup()), 3000);
      expect(await b.evaluate("document.getElementById('modal').open"), "the page's own dialog closed too");
      says(await peek(b, site, 'bsky', '/dialog'), 'Open on Bluesky');
      await closes();
    }],
    ['the page stays where it is when its body has a transform', async () => {
      says(await peek(b, site, 'bsky', '/transform'), 'Open on Bluesky');
      expect(await b.evaluate('scrollY') > 1000, 'the page jumped to the top');
      await closes();
      expect(await b.evaluate('scrollY') > 1000, 'the page jumped when the popup closed');
    }],
    ['a click on a link in an editor opens nothing', async () => {
      expect(!(await peek(b, site, 'bsky', '/edit')), 'the popup opened');
    }],
    ...(firefox ? [] : [['a website cannot load the extension page', async () => {
      await b.goto(`${site.url}/`);
      const got = await b.evaluate(`fetch(${JSON.stringify(b.extensionUrl)}).then(() => 'loaded', () => 'refused')`);
      expect(got === 'refused', got);
    }]]),
  ];
}

// Only Chrome plays Bluesky's video (HLS) and can be asked from inside a frame.
function videoSuite(b, site) {
  return [
    ['a video in an X post may go fullscreen', async () => {
      const p = await peek(b, site, 'x');
      expect(p.embed > 50, `the popup says: ${p.text}`);
      const got = await b.inFrame('https://platform.twitter.com/', 'document.body.requestFullscreen().then(() => "allowed", (e) => e.message)');
      expect(got === 'allowed', got);
    }],
    ...[['on any page', '/'], ['on a page whose CSP forbids media', '/csp'], ['on a page that refuses embeds', '/coep']].map(([where, page]) => [
      `a Bluesky video plays ${where}, and does not name the page`, async () => {
        says(await peek(b, site, 'video', page), 'Open on Bluesky');
        const video = (e) => b.inFrame('about:srcdoc', `(() => { const v = document.querySelector('video'); return ${e}; })()`);
        await until('the player', () => video('!!v'));
        await video('(v.muted = true, v.play().catch(() => {}), 1)');
        await until('the video to play', () => video('v.currentTime > 0.5'), 12000);
        const sent = b.xRequests((url) => url.startsWith('https://video.') && url.includes('.m3u8'));
        expect(sent.length > 0, 'no request for the video was seen');
        for (const { url, headers } of sent) {
          expect(headers.origin === 'null' && !headers.referer && !headers.cookie, `${url} went with ${JSON.stringify(headers)}`);
        }
        const seen = await b.evaluate("performance.getEntriesByType('resource').map((e) => e.name).join()");
        expect(!seen.includes('bsky'), `the page can see the video: ${seen}`);
      }]),
  ];
}

function blockedSuite(b, site) {
  return [['an X embed blocked by tracking protection is explained quickly', async () => {
    const p = await peek(b, site, 'x');
    expect(p.text.includes('tracking protection'), `the popup says: ${p.text}`);
    expect(p.ms < 6000, `it took ${p.ms} ms`);
  }]];
}

async function check(open, cases, options) {
  const site = await serve();
  const profiles = [];
  // The runs share the terminal, so each line names its browser.
  let label = '', failed = 0, b;
  const say = (line) => console.log(`${label}  ${line}`);
  const end = Date.now() + LIMIT;
  const launch = async () => {
    const start = () => {
      profiles.push(fs.mkdtempSync(path.join(os.tmpdir(), 'post-peek-check-')));
      return open(profiles.at(-1), options);
    };
    // A busy machine can leave a browser stuck at startup; try one more.
    b = await start().catch((e) => { console.log(`note: a browser did not start (${e.message}); trying again`); return start(); });
    label = `[${b.name}${options.blocked ? ', tracking protection on' : ''}]`;
    return cases(b, site, options);
  };
  try {
    let list = await launch();
    for (let i = 0; i < list.length; i++) {
      if (Date.now() > end) throw new Error(`out of time before: ${list[i][0]}`);
      // An installed Chrome quits about 30 seconds after a throwaway profile
      // starts, with or without an extension, so a browser that quits is
      // replaced. That does not count as a try, unless the new one quits too.
      let error, tries = 0, quits = 0;
      do {
        if (b.gone()) list = await launch();
        else if (error) await sleep(2000);
        const [, fn] = list[i];
        if (!fn) break;
        error = await fn().then(() => null, (e) => e);
        // Live services: one failure may be theirs, so each case gets a second try.
        if (error && b.gone() && !quits) quits++; else tries++;
      } while (error && tries < 2);
      const [name, fn] = list[i];
      if (error) failed++;
      if (!fn) say(`skip  ${name} (this version cannot be driven that far)`);
      else say(`${error ? 'FAIL' : 'ok  '}  ${name}${error ? `\n        ${error.message}` : tries > 1 ? ' (second try)' : ''}`);
    }
  } catch (e) {
    failed++;
    say(`FAIL  ${e.stack}`);
  } finally {
    await b?.close();
    site.close();
    for (const dir of profiles) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return failed;
}

(async () => {
  const only = process.argv[2];
  if (only && !['chrome', 'firefox'].includes(only)) throw new Error(`unknown browser: ${only}`);
  const runs = [];
  if (only !== 'firefox') {
    runs.push(check(openChrome, suite, { firefox: false }));
    runs.push(check(openChrome, videoSuite, {}));
  }
  if (only !== 'chrome') {
    runs.push(check(openFirefox, suite, { firefox: true }));
    runs.push(check(openFirefox, blockedSuite, { firefox: true, blocked: true }));
  }
  const failed = (await Promise.all(runs)).reduce((a, n) => a + n, 0);
  console.log(failed ? `${failed} failed` : 'all passed');
  await Promise.all([...running].map(stop)); // any that never got as far as a test
  process.exit(failed ? 1 : 0);
})();
