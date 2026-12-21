# addons.mozilla.org listing

Copy each section into the matching field of the AMO Developer Hub
(https://addons.mozilla.org/developers/). Where a field matches the Chrome one,
the text is the same as `LISTING.md` with "Chrome" made browser-neutral.

## Before you start

- A Firefox account with the developer agreement accepted, at the Developer Hub.
- `npm run build`, which writes `dist/post-peek-<version>-firefox.zip`. Upload that
  zip, not the Chrome one: it carries the Firefox manifest with the add-on ID
  `post-peek@timvbs.com`, which is what ties every future update to this listing.
- A source archive, because AMO treats a build step that generates files (here, the
  manifest rewrite in `scripts/firefox-manifest.js`) as pre-processing and asks for
  the source the reviewer can rebuild from:

  ```bash
  git archive --format=zip -o dist/post-peek-<version>-source.zip v<version>
  ```

  The README's "Building for the stores" section is the build instruction; there are
  no dependencies, so there is no lockfile to include.

## Submission wizard

1. **Distribution**: On this site (listed).
2. **Upload**: `dist/post-peek-<version>-firefox.zip`. The validator should pass with
   no errors (the release workflow runs the same `web-ext lint`). It may warn that the
   data-collection key is unknown to Firefox for Android 140-141; that is expected.
3. **Source code**: choose Yes and upload the source zip from above. Notes to reviewer
   are in the section below.
4. **Listing details**: the fields that follow.

## Name

Post Peek

## Add-on URL slug

post-peek

## Summary (250 characters max)

Read one post and leave. Opens X and Bluesky post links in a popup on the page you are already reading, instead of sending you to the full site. No account needed, and no cookies or Referer are ever sent to either.

## Description

Post Peek lets you read a single X or Bluesky post without visiting x.com or bsky.app.

When someone links to a post, you usually want to see that one post, not land on the full site with its login prompts, sidebars, and endless feed. Post Peek opens the link in a small popup on the page you are already reading. Read it, close it, move on.

<b>What it does</b>

<ul>
<li>Marks every openable x.com, twitter.com, and bsky.app post link with a small blue dot, so you know before you click.</li>
<li>Opens the post in a popup: the text, photos, video, link previews, quoted posts, and reply context. X posts appear as X's own embedded post.</li>
<li>Shows likes, replies, and the date, with a button to open the post on X or Bluesky if you want the full thread.</li>
<li>Follows Bluesky's quoted posts and "Replying to" links inside the same popup.</li>
<li>Closes with Esc or a click outside the popup, returning focus to where you were.</li>
<li>Matches your system's light or dark theme, or set one in the settings.</li>
</ul>

<b>Privacy</b>

Post Peek never sends your cookies or login to X or Bluesky, and you do not need an account on either site.

X posts appear as X's own embedded post, the one websites use, held in a frame of the extension's own. The frame sends no cookies (in Chrome it is credentialless; in Firefox, Total Cookie Protection keeps x.com's cookies out) and no Referer, and it cannot act on the page. X's embed can still learn the domain of the site you are reading, as it can wherever a post is embedded, because the browser shows every frame the origins of the pages it sits in.

Bluesky posts are fetched anonymously from Bluesky's public API, the one behind its own embedded posts, with no credentials and no Referer. Images are fetched by the extension itself rather than by the page, and video plays in a sandboxed frame, so no request to Bluesky carries the address or origin of the page you are on. Video is not fetched until you press play (GIFs, which loop on their own, load with the post).

Bluesky's choices are respected: posts whose authors hide them from logged-out viewers and posts Bluesky's moderators have hidden are not shown, and media labeled adult or graphic stays behind a click and is not fetched until you ask.

The extension never scans the pages you visit or touches their links. The dot marker is pure CSS, only the link you click is inspected, and only clicks you make yourself count. Its one web-accessible file is the frame that holds X's embed, at an address unique to your browser (in Chrome, new every session), and with the dot marker turned off it writes nothing to the page until you open a post. A site that goes looking can still tell the extension is installed, because the dot stylesheet is present on every page.

The extension collects nothing. No analytics, no telemetry, no accounts, no servers of ours. Your only stored data is five settings (on/off, on/off for each of X and Bluesky, dot marker, theme) kept on your device in the browser's local extension storage, never synced.

<b>How to use</b>

Click any dotted link. Hold Ctrl, Cmd, Shift, or Alt while clicking, or middle-click, to open the link normally in a new tab instead. Click the toolbar icon to turn peeking off, turn it off for X or Bluesky alone, hide the dots, or change the theme.

<b>Limits</b>

Posts from protected accounts, age-restricted posts, deleted posts, and Bluesky posts limited to signed-in viewers cannot be shown, so the popup shows a short message with a link to open them on X or Bluesky instead. Bluesky video needs HLS playback, which Firefox does not have built in, so a Bluesky video shows its thumbnail with a link to watch it on Bluesky. The extension does not run on x.com, twitter.com, or bsky.app themselves. Firefox 140 or newer is required.

Post Peek is open source under the MIT license:
https://github.com/tsvb/post-peek

Post Peek is an independent project inspired by Litterbox, the Safari extension for iOS and macOS by Zhenyi Tan (And a Dinosaur). Litterbox is the original, it is free, and if you use Safari you should use it instead:
https://andadinosaur.com/launch-litterbox

The popup, the marker on links that can be opened, and the cookie-free fetching are all Litterbox's ideas. Post Peek is a separate Chrome and Firefox implementation of them, written from scratch. It is not affiliated with, endorsed by, or supported by Litterbox, And a Dinosaur, X Corp., or Bluesky.

## Categories

- Firefox: Social & Communication; Privacy & Security
- Firefox for Android: leave unset. The extension is not tested there.

## Support

- Support email: the address on the Chrome listing.
- Support website: https://github.com/tsvb/post-peek/issues
- Homepage: https://timvanbenschoten.com/code/post-peek

## License

MIT License

## Privacy policy

Tick "This add-on has a privacy policy" and paste PRIVACY.md, or link it:
https://github.com/tsvb/post-peek/blob/main/PRIVACY.md

## Data collection

The manifest declares `data_collection_permissions: { required: ["none"] }`, so the
listing shows "This add-on does not collect data" automatically. There is nothing to
fill in.

## Notes to reviewer

Post Peek fetches a clicked Bluesky post as JSON from public.api.bsky.app, the unauthenticated API behind Bluesky's own embedded posts, with credentials omitted and no Referer, and renders it with DOM APIs inside a closed shadow root. cdn.bsky.app, video.bsky.app, and video.cdn.bsky.app serve the post's avatar, photos, link-card images, and video thumbnails (video.bsky.app redirects a thumbnail to video.cdn.bsky.app). The background script fetches every image itself and displays it inline, because a request made by the page would tell the media host which site the user is reading; that is why they are host permissions.

X posts are no longer fetched: X's syndication API now refuses requests from anything but X's own embed page, so this version drops the cdn.syndication.twimg.com and pbs.twimg.com host permissions. Instead the popup frames src/x-embed.html, the extension's only web-accessible resource, and that page frames X's public embed (platform.twitter.com/embed/Tweet.html) in a sandboxed iframe (allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox, no top navigation) with referrerpolicy="no-referrer". X's code runs in X's own origin with no access to extension APIs; no remote code runs in an extension context. The embed's resize and loaded messages are relayed from that page to the content script through runtime messaging (background script, then tabs.sendMessage to the tab's top frame), so the host page never receives them. src/x-embed.js validates everything in its own URL, since any site may load a web-accessible page. The manifest marks it use_dynamic_url for Chrome; Firefox's per-browser UUID already keeps the address unguessable.

Bluesky video plays in a sandboxed srcdoc frame that contains markup only, no script. A GIF's frame carries sandbox="allow-scripts" only because that is what lifts the sandbox's block on autoplay; the frame's document still has no script, and without allow-same-origin its origin stays opaque. The content script runs on http and https pages because it has to intercept clicks on post links wherever the user is reading; it does not scan the DOM (the dot marker is a static stylesheet matched on href) and reads only the address of the clicked link.

Build: `node scripts/build-zip.js` with Node 24, no dependencies. It zips `manifest.json`, `icons/`, `src/`, `options/` unchanged, except that for the Firefox zip `manifest.json` is rewritten by `scripts/firefox-manifest.js` (background service worker becomes a background script, plus the gecko block). Everything else in the zip is byte-identical to the repository at the tagged commit.

Testing: serve the repository folder over HTTP (`python -m http.server 8000`) and open http://localhost:8000/test.html, which has post links for every accepted host and URL shape.

## Version notes

Paste into "Release notes" when uploading the version. Draft for the next version (not yet released):

X posts work again. X's embed service stopped answering anything but X's own embedded posts, so X posts now open as X's own embedded post inside the popup, in a frame that sends no cookies or Referer and cannot act on the page. Post Peek no longer needs any permission for X. X's embed can learn the domain of the site you are reading, as embedded posts can anywhere; see the privacy policy.

For 1.4.0:

A switch for each site. The settings now have "X posts" and "Bluesky posts" under "Enable post peeking". With one off, that site's links get no dot and open as any other link does. Both are on by default, and nothing else changes.

## Assets

- Icon: `icons/icon128.png` (AMO accepts 128x128 PNG and scales it)
- Screenshots (1280x800), in this order so they read as before and after:
  1. `store/screenshot-2.png`: A small blue dot marks every X and Bluesky post link Post Peek
     can open, so you know before you click.
  2. `store/screenshot-1.png`: Click a link to an X post and it opens in place: text, media,
     date, and an Open on X button. Press Esc to close and keep reading.
  3. `store/screenshot-3.png`: Bluesky posts open the same way, with an Open on Bluesky button.
     No account needed on either site.

## Releasing updates

Every release tag builds the Firefox zip in the GitHub release. Upload it as a new
version from the listing's "Manage Status & Versions" page, attach the matching source
archive, and repeat the version notes from CHANGELOG.md.

## Published listing

https://addons.mozilla.org/firefox/addon/post-peek/

Submitted 13 September 2026 as 1.2.0 (add-on ID `post-peek@timvbs.com`, support email
postpeek@timvbs.com). Approved by Mozilla; confirmed public on 16 September 2026.

Later versions:

- 1.3.0 (Bluesky support): submitted and approved on 4 October 2026.
- 1.4.0 (a switch for each site): submitted and approved on 4 October 2026.
