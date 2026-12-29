import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const galleryUrl = new URL('../public/galerie/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, galleryUrl), 'utf8');

interface FakeImage { src: string; closest(selector: string): object | null }

function loadFallback() {
  const listeners: Array<{ type: string; listener: (event: { target: unknown }) => void; capture: unknown }> = [];
  const context = vm.createContext({
    document: {
      addEventListener: (type: string, listener: (event: { target: unknown }) => void, capture: unknown) =>
        listeners.push({ type, listener, capture }),
    },
  });
  vm.runInContext(read('cover-fallback.js'), context);
  return { listeners, placeholder: vm.runInContext('GALLERY_COVER_PLACEHOLDER', context) as string };
}

const image = (inCover: boolean): FakeImage => ({
  src: 'covers/missing.jpg',
  closest: selector => (inCover && selector === '.card-cover img' ? {} : null),
});

test('a cover that fails to load is replaced with the placeholder, once', () => {
  const { listeners, placeholder } = loadFallback();
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].type, 'error');
  assert.equal(listeners[0].capture, true, 'image error events do not bubble');

  const cover = image(true);
  listeners[0].listener({ target: cover });
  assert.equal(cover.src, placeholder);

  cover.src = 'unchanged';
  listeners[0].listener({ target: cover });
  assert.equal(cover.src, 'unchanged', 'a missing placeholder must not cause a request loop');
});

test('errors of other images and of non-elements are left alone', () => {
  const { listeners } = loadFallback();
  const other = image(false);
  listeners[0].listener({ target: other });
  listeners[0].listener({ target: {} });
  assert.equal(other.src, 'covers/missing.jpg');
});

test('the placeholder exists relative to the gallery page, which loads the fallback before the gallery', () => {
  const { placeholder } = loadFallback();
  assert.ok(existsSync(new URL(placeholder, galleryUrl)));
  const html = read('index.html');
  assert.ok(html.includes('<script src="cover-fallback.js"></script>'));
  assert.ok(html.indexOf('cover-fallback.js') < html.indexOf('<script src="app.js">'));
});

test('gallery cards use no inline event handler and tolerate a missing cover', () => {
  const app = read('app.js');
  assert.doesNotMatch(app, /\son[a-z]+="/);
  const source = app.slice(app.indexOf('function escapeHtml('), app.indexOf('const DIACRITICS'))
    + app.slice(app.indexOf('function renderCard('), app.indexOf('function renderYearGroup('));
  const context = vm.createContext({
    GALLERY_COVER_PLACEHOLDER: 'covers/placeholder.jpg',
    displayTitle: (title: string) => title, slugify: (title: string) => title, galleryResourceKey: () => 'gallery:x',
    ICON_PHOTO: '', ICON_LINK: '', ICON_HISTORY: '', ICON_GOOGLE_DRIVE: '', ICON_GOOGLE_PHOTOS: '', ICON_TRASH: '', ICON_ADD_PHOTO: '',
    location: { origin: 'https://example.test' }, addPhotosUrl: () => '', renderDeleteButton: () => '', encodeURIComponent,
  });
  vm.runInContext(source, context);
  const card = vm.runInContext("renderCard({ title: 'Nowa', date: null, photoCount: null, cover: null, url: 'u', source: 'drive', driveFolderId: 'x' })", context) as string;
  assert.match(card, /src="covers\/placeholder\.jpg"/);
});
