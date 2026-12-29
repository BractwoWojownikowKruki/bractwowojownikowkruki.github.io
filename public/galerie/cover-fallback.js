// Shows a placeholder instead of a broken image when an album cover cannot be loaded. A listener
// rather than an onerror attribute, because the site's Content-Security-Policy blocks inline
// handlers. Loaded before app.js, which also uses the placeholder for an album without a cover.
const GALLERY_COVER_PLACEHOLDER = 'covers/placeholder.jpg';

const coversWithPlaceholder = new WeakSet();

// Image error events do not bubble, hence the capture phase. Cards are rendered as HTML strings
// over and over, so one listener on the document covers all of them.
document.addEventListener('error', e => {
  const img = e.target;
  if (!img?.closest?.('.card-cover img') || coversWithPlaceholder.has(img)) return;
  coversWithPlaceholder.add(img);
  img.src = GALLERY_COVER_PLACEHOLDER;
}, true);
