// Post Peek popup stylesheet.
// Embedded as a string (instead of a web-accessible resource) so that no
// website can probe chrome-extension:// URLs to detect the extension.
// Loaded before content.js as a content script; shares its isolated world.
var POST_PEEK_CSS = `
/* The host is a plain div in the page, so the page's own rules for divs reach
   it. Declarations marked important here win over anything in the page's
   stylesheets, important or not. */
:host {
  all: initial !important;
  --lb-bg: #ffffff;
  --lb-fg: #0f1419;
  --lb-muted: #536471;
  --lb-border: #cfd9de;
  --lb-accent: #1d9bf0;
  --lb-backdrop: rgba(0, 0, 0, 0.55);
  --lb-quote-bg: #f7f9f9;
  color-scheme: light !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important;
}
:host([data-theme="dark"]) {
  --lb-bg: #15202b;
  --lb-fg: #f7f9f9;
  --lb-muted: #8b98a5;
  --lb-border: #38444d;
  --lb-backdrop: rgba(0, 0, 0, 0.7);
  --lb-quote-bg: #1e2732;
  color-scheme: dark !important;
}
@media (prefers-color-scheme: dark) {
  :host(:not([data-theme="light"])) {
    --lb-bg: #15202b;
    --lb-fg: #f7f9f9;
    --lb-muted: #8b98a5;
    --lb-border: #38444d;
    --lb-backdrop: rgba(0, 0, 0, 0.7);
    --lb-quote-bg: #1e2732;
    color-scheme: dark !important;
  }
}
*, *::before, *::after { box-sizing: border-box; }

/* A modal <dialog>, so it needs no z-index. The size, margin, border and
   ::backdrop undo the browser's own dialog styles. */
.lb-overlay {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  margin: 0;
  border: 0;
  outline: none;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 6vh 16px;
  background: var(--lb-backdrop);
  overflow-y: auto;
  animation: lb-fade 120ms ease-out;
}
.lb-overlay::backdrop { background: transparent; }
@keyframes lb-fade { from { opacity: 0; } to { opacity: 1; } }

.lb-card {
  width: 100%;
  max-width: 560px;
  background: var(--lb-bg);
  color: var(--lb-fg);
  border: 1px solid var(--lb-border);
  border-radius: 16px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
  padding: 16px;
  font-size: 15px;
  line-height: 1.4;
  position: relative;
  outline: none;
}

/* An X post is X's own embed (inside src/x-embed.html), which draws its own
   card, so ours only frames it and leaves a strip at the top for the close
   button. color-scheme: normal matches the frame's document, so the frame
   stays transparent around the embed's rounded corners in dark mode. */
.lb-card.lb-embed { padding: 44px 6px 6px; }
.lb-xembed {
  display: block; width: 100%; height: 0; border: 0;
  color-scheme: normal !important; background: transparent;
}
/* Laid out at full width but out of sight until the embed reports its height.
   Transparent rather than visibility: hidden, which Chrome may treat as a cue
   to stop rendering a cross-origin frame, so the embed would never measure. */
.lb-xembed.lb-loading {
  position: absolute; left: 6px; top: 44px; width: calc(100% - 12px);
  height: 600px; opacity: 0; pointer-events: none;
}

.lb-head { display: flex; align-items: center; gap: 10px; }
.lb-avatar {
  width: 44px; height: 44px; border-radius: 50%;
  background: var(--lb-border); flex: 0 0 auto; object-fit: cover;
}
.lb-who { display: flex; flex-direction: column; min-width: 0; flex: 1 1 auto; }
.lb-name {
  font-weight: 700; display: flex; align-items: center; gap: 4px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.lb-name a, .lb-handle a { color: inherit; text-decoration: none; }
.lb-name a:hover { text-decoration: underline; }
.lb-badge { width: 16px; height: 16px; fill: var(--lb-accent); flex: 0 0 auto; }
.lb-handle { color: var(--lb-muted); font-size: 14px; }
.lb-logo {
  width: 22px; height: 22px; fill: var(--lb-fg); opacity: .85; flex: 0 0 auto;
}
.lb-close {
  position: absolute; top: 10px; right: 10px;
  width: 32px; height: 32px; border-radius: 50%;
  border: 0; background: transparent; color: var(--lb-fg);
  font-size: 20px; line-height: 32px; text-align: center; cursor: pointer;
}
.lb-close:hover { background: rgba(128, 128, 128, 0.2); }
.lb-head-actions { display: flex; align-items: center; gap: 6px; margin-right: 34px; }

.lb-reply { color: var(--lb-muted); font-size: 14px; margin-top: 10px; }
.lb-reply a { color: var(--lb-accent); text-decoration: none; }

.lb-text {
  margin-top: 12px; font-size: 18px; line-height: 1.35;
  white-space: pre-wrap; word-wrap: break-word; overflow-wrap: anywhere;
}
.lb-text a { color: var(--lb-accent); text-decoration: none; }
.lb-text a:hover { text-decoration: underline; }
.lb-goes { color: var(--lb-muted); font-size: 14px; }

.lb-media {
  margin-top: 12px; border-radius: 12px; overflow: hidden;
  border: 1px solid var(--lb-border); background: #000;
  display: grid; gap: 2px;
}
.lb-media.n1 { grid-template-columns: 1fr; }
.lb-media.n2 { grid-template-columns: 1fr 1fr; }
.lb-media.n3 { grid-template-columns: 1fr 1fr; }
.lb-media.n3 > :first-child { grid-row: span 2; }
.lb-media.n4 { grid-template-columns: 1fr 1fr; }
.lb-media img {
  display: block; width: 100%; height: 100%; object-fit: cover;
  max-height: 70vh; background: #000;
}
.lb-media.n1 img { object-fit: contain; height: auto; }
/* Video player frame; content.js sets the real aspect ratio when it is known. */
.lb-player {
  display: block; margin: 0 auto; border: 0; background: #000;
  aspect-ratio: var(--lb-ratio, 16 / 9);
  width: min(100%, calc(70vh * var(--lb-ratio, 16 / 9)));
}
.lb-media a { display: block; }
.lb-media-fail {
  color: #fff; padding: 24px; text-align: center; font-size: 14px;
}
.lb-media-fail a { color: var(--lb-accent); }

.lb-quote {
  margin-top: 12px; padding: 12px; border: 1px solid var(--lb-border);
  border-radius: 12px; background: var(--lb-quote-bg);
  cursor: pointer;
}
.lb-quote:hover { filter: brightness(0.97); }
.lb-quote .lb-head { gap: 6px; }
.lb-quote .lb-avatar { width: 22px; height: 22px; }
.lb-quote .lb-who { flex-direction: row; gap: 4px; align-items: baseline; }
.lb-quote .lb-text { font-size: 15px; margin-top: 6px; }
.lb-quote .lb-media { margin-top: 8px; }
.lb-quote-gone { cursor: default; color: var(--lb-muted); font-size: 14px; }
.lb-quote-gone:hover { filter: none; }

.lb-reveal {
  margin-top: 12px; width: 100%; padding: 28px 12px;
  border: 1px solid var(--lb-border); border-radius: 12px;
  background: var(--lb-quote-bg); color: var(--lb-muted);
  font: inherit; font-size: 14px; cursor: pointer;
}
.lb-reveal:hover { color: var(--lb-fg); }

.lb-card-link {
  margin-top: 12px; display: block; border: 1px solid var(--lb-border);
  border-radius: 12px; overflow: hidden; text-decoration: none; color: inherit;
}
.lb-card-link img { display: block; width: 100%; max-height: 260px; object-fit: cover; }
.lb-card-link .lb-card-body { padding: 10px 12px; }
.lb-card-link .lb-card-domain { color: var(--lb-muted); font-size: 13px; }
.lb-card-link .lb-card-title { font-weight: 600; margin-top: 2px; }
.lb-card-link .lb-card-desc { color: var(--lb-muted); font-size: 14px; margin-top: 2px; }

.lb-foot {
  margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--lb-border);
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; color: var(--lb-muted); font-size: 14px;
}
/* Date and counts wrap between items, and the button keeps its place. */
.lb-meta { display: flex; flex-wrap: wrap; gap: 2px 14px; flex: 1 1 0; min-width: 0; }
.lb-foot a { color: inherit; text-decoration: none; }
.lb-foot a:hover { text-decoration: underline; }
.lb-stats { display: contents; }
.lb-open {
  color: #fff !important; background: var(--lb-accent);
  padding: 6px 14px; border-radius: 999px; font-weight: 600;
  flex: none; white-space: nowrap;
}
.lb-open:hover { text-decoration: none !important; filter: brightness(1.08); }

.lb-status { padding: 28px 8px; text-align: center; color: var(--lb-muted); }
.lb-status .lb-open { display: inline-block; margin-top: 14px; }
.lb-spinner {
  width: 28px; height: 28px; margin: 0 auto 12px; border-radius: 50%;
  border: 3px solid var(--lb-border); border-top-color: var(--lb-accent);
  animation: lb-spin 0.8s linear infinite;
}
@keyframes lb-spin { to { transform: rotate(360deg); } }

`;
