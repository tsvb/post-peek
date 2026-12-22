# Post Peek Privacy Policy

Last updated: December 22, 2026

Post Peek is a browser extension that opens links to x.com, twitter.com and bsky.app posts in a popup so you can read a single post without visiting the full site.

## What Post Peek collects

Nothing. Post Peek does not collect, store, transmit, or sell any personal information, browsing history, or usage data. There are no analytics, no telemetry, no accounts, and no servers run by the developer.

## What Post Peek does on your behalf

### X posts

When you click an X post link, the popup shows X's own embedded post: the same one websites use when they embed a post, loaded from `platform.twitter.com`. X's embed runs X's code and loads the post, its images and its video from X's servers, as it does on any website. Post Peek does not fetch X posts itself, and has no permission for any X address.

Post Peek holds X's embed in a frame of its own, inside an extension page, and sets that frame up so that X learns as little as possible:

- **No cookies.** In Chrome the frame is "credentialless": it starts with empty, throwaway storage, so none of your X cookies are sent, even if you are signed in to X in the same browser. Firefox does not support credentialless frames; there, Total Cookie Protection, part of Firefox's standard Enhanced Tracking Protection, keeps x.com's cookies out of frames on other sites. If you have turned that protection off, X may receive its cookies. X's servers can still set cookies of their own inside the frame, such as `__cf_bm`, which Cloudflare uses to tell people from bots. Chrome discards these with the frame's throwaway storage; Firefox keeps them separate for each site you read on. In private windows and in Strict mode, Firefox's tracking protection blocks X's embed altogether, and the popup only links to the post. To tell a blocked embed from a slow connection, Post Peek may request the embed's address itself, once or twice, with no cookies, no `Referer` and nothing about the post.
- **No Referer.** The frame sends no `Referer` header, so X is not told the address of the page you were reading.
- **In Chrome, the site's domain may still reach X.** Chrome lets any embedded frame read the origins of the pages it is embedded in (`location.ancestorOrigins`), and Post Peek cannot hide them. X's embed can therefore learn the domain of the site you were reading (for example `https://news.example.com`, not the page's full address), just as it can for any post embedded on that site. The same list holds the origin of Post Peek's own frame, `chrome-extension://` followed by Post Peek's ID, which is the same for everyone who installs it from the Chrome Web Store, so X can also tell that the post was opened through Post Peek. Firefox hides these origins from X's embed: in Firefox 162, where this was tested, each entry in the list reads `null`.
- **X's embed reports that it was shown.** Like every embedded post, it sends X its own usage events. Post Peek asks it not to track you (the embed's do-not-track option), but X decides what it records.
- **The frame cannot act on the page.** It is sandboxed: it cannot navigate the tab, and links in it open in a new tab.

X's embed tells Post Peek only how tall the post is and whether it loaded. That passes from the extension page to the popup through the extension itself, never through the website's window, so the website cannot read it.

### Bluesky posts

When you click a Bluesky post link, the extension requests that post's public content from Bluesky's public API (`public.api.bsky.app`), the same unauthenticated service Bluesky's own embedded posts use. Images are loaded from `cdn.bsky.app`. A video's thumbnail is loaded from `video.bsky.app` and `video.cdn.bsky.app` when the post opens, and the video itself only if you press play (a GIF is loaded when the post opens). Media that Bluesky labels as adult or graphic is not requested until you choose to show it. Posts whose authors have asked Bluesky not to show them to logged-out viewers, and posts Bluesky's moderators have hidden, are not displayed.

Every one of these requests is made anonymously:

- No cookies or other credentials are sent, so Bluesky cannot tie the request to an account, even if you are logged in to Bluesky in the same browser.
- Nothing in the request names the website you were reading when you clicked the link. No `Referer` header is sent. Images are fetched by the extension itself rather than by the page, and video plays in a sandboxed frame whose requests carry `Origin: null`, so the `Origin` header does not name the site either.

### What both sites still see

Each site still receives the post being requested and the standard connection information any web request carries, such as your IP address and browser version. That information is governed by [X's privacy policy](https://x.com/privacy) or [Bluesky's privacy policy](https://bsky.social/about/support/privacy-policy). If you do not want either site to see your IP address, use a VPN or do not click the link.

### What is kept

Bluesky posts are kept in the extension's memory for up to five minutes so that reopening the same post does not repeat the request, and are then discarded. Post Peek writes nothing to disk itself, and it asks the browser not to cache the posts and images it fetches. Two things are the browser's own: video is streamed by the browser's player, which may keep parts of a video you play in its cache, and X's embed is loaded by the browser like any embedded post, so the browser may cache X's scripts and images as it does on any site. Clearing your browsing data removes both.

## What Post Peek does on the pages you visit

The extension runs on web pages so it can react when you click a post link. It does not scan, read, store, or transmit page content. It only inspects the address of the link you clicked. The dot marker next to openable links is drawn with a stylesheet and does not modify the page's links. It responds only to clicks you make yourself, not to clicks a page generates. The extension does not run inside frames, on x.com, twitter.com or bsky.app, or on local files.

A website can still tell that Post Peek is installed if it looks for it: the stylesheet that draws the dot marker is present on every page, even when dots are turned off. While an X post or a Bluesky video is open, the website can also see that the popup holds a frame of the extension's own page, though not what is inside it. Those two pages (`src/x-embed.html` and `src/player.html`) are the only files Post Peek makes reachable from websites. Post Peek marks them so that websites cannot load them themselves (`use_dynamic_url`; tested in Chrome 159, where a website's request is refused), and in Firefox their address is also different in every browser, so a website cannot use them to check for Post Peek ahead of time.

## Where your settings live

Your five preferences (whether peeking is enabled, whether it is on for X and for Bluesky, whether links are marked with a dot, and the popup theme) are stored in the browser's local extension storage on your device. They are not synced to a Google or Firefox account or sent anywhere. Uninstalling the extension deletes them.

## Permissions explained

- **storage**: saves your preferences on this device.
- **No access to any X address**: X posts are shown in X's own embed, in a frame, which needs no permission, like an embedded post on any web page.
- **Access to `public.api.bsky.app`, `cdn.bsky.app`, `video.bsky.app`, and `video.cdn.bsky.app`**: fetches the Bluesky post you clicked, its images and its video thumbnails.
- **Access to pages you visit**: needed to intercept clicks on post links, mark them with a dot, and show the popup. See the section above for what the extension does and does not do on those pages. You can restrict this to specific sites from the extension's details page in Chrome, or revoke it per site from the extensions button in Firefox. If you do restrict it, keep the Bluesky hosts above allowed, or Bluesky posts and their images will not load.

The Firefox build declares to addons.mozilla.org that it collects no data (`data_collection_permissions: none`), which is the same claim this policy makes.

## Changes

If this policy changes, the updated version will be published in the project repository with a new date at the top.

## Contact

Questions can be filed as an issue on the project's GitHub repository.
