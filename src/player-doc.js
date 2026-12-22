// Post Peek: the document a Bluesky video plays in.
// Shared by src/player.html, which normally holds the player, and content.js,
// which holds it itself on the few sites that refuse the extension's frame.
//
// It goes into the srcdoc of a sandboxed frame. The sandbox gives it an opaque
// origin, so every request it makes (HLS playlists and segments included)
// carries "Origin: null", its no-referrer policy drops the Referer, and
// crossorigin="anonymous" keeps cookies out. Whatever holds the frame cannot
// look inside it either. No script runs in it: the document is plain markup,
// and the poster (still) is a data: URL the service worker fetched, like any
// image. preload="none": nothing is fetched from the video host until you press
// play, except for GIFs, which loop on their own as they do on both sites.
//
// A sandbox also blocks autoplay, and only allow-scripts lifts that, so a GIF's
// frame gets it. There is still no script in the document to run, and the
// origin stays opaque without allow-same-origin.
var postPeekPlayerDoc = (src, still, gif) => {
  const attr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  // The width attribute stands in where a page's CSP, which the frame inherits
  // when content.js holds it, refuses the inline styles.
  return '<!doctype html><html style="height: 100%"><head><meta name="referrer" content="no-referrer"></head>'
    + '<body bgcolor="#000" marginwidth="0" marginheight="0" style="height: 100%; margin: 0; overflow: hidden">'
    + '<video controls playsinline crossorigin="anonymous" width="100%"'
    + (gif ? ' autoplay loop muted preload="auto"' : ' preload="none"')
    + (still ? ` poster="${attr(still)}"` : '')
    + ` style="display: block; width: 100%; height: 100%" src="${attr(src)}"></video></body></html>`;
};
if (typeof module !== 'undefined') module.exports = { postPeekPlayerDoc };
