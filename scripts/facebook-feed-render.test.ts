import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/facebook-feed.js', import.meta.url), 'utf8');

function renderPost(post: Record<string, unknown>): { html: string; likeIcon: string } {
  const window: Record<string, unknown> = {};
  const context: Record<string, unknown> = {
    Date,
    document: { addEventListener() {}, getElementById: () => null },
    window,
  };
  vm.runInNewContext(`${source}\n;globalThis.__Feed = FacebookFeed;`, context, { filename: 'facebook-feed.js' });
  const FacebookFeed = context.__Feed as new (containerId: string) => {
    escapeHtml(text: string): string;
    renderPost(value: Record<string, unknown>): string;
    likeIconSvg(): string;
  };
  const feed = new FacebookFeed('missing');
  feed.escapeHtml = (text) => text;
  return { html: feed.renderPost(post), likeIcon: feed.likeIconSvg() };
}

test('Facebook post engagement shows the like icon without stale counts or comment icon', () => {
  const { html, likeIcon } = renderPost({
    caption: 'A post',
    mediaUrl: '',
    permalink: 'https://facebook.com/post/1',
    timestamp: '2026-11-20T12:00:00Z',
    likeCount: 731,
    commentsCount: 84,
  });

  assert.match(html, /class="fb-post-engagement"/);
  assert.ok(html.includes(likeIcon));
  assert.doesNotMatch(html, /731|84/);
  assert.doesNotMatch(html, /M7\.9 20/);
  assert.equal((html.match(/class="fb-post-stat"/g) ?? []).length, 1);
});

const base = { caption: 'A post', permalink: 'https://facebook.com/post/1', timestamp: '2026-11-20T12:00:00Z' };

test('a video post offers playback and loads no player before the click', () => {
  const { html } = renderPost({ ...base, mediaUrl: 'frame.jpg', videoId: '999' });
  assert.match(html, /class="fb-post-play" data-video-id="999"/);
  assert.match(html, /<img src="frame.jpg"/);
  assert.doesNotMatch(html, /<iframe|plugins\/video/);
});

test('a video post without a still frame can still be played', () => {
  const { html } = renderPost({ ...base, mediaUrl: null, videoId: '999' });
  assert.match(html, /fb-post-play/);
  assert.doesNotMatch(html, /<img/);
});

test('a photo post has no play button', () => {
  const { html } = renderPost({ ...base, mediaUrl: 'photo.jpg' });
  assert.match(html, /<img src="photo.jpg"/);
  assert.doesNotMatch(html, /fb-post-play/);
});

test('the static archive is addressed from the site root, so /aktualnosci/ finds it too', async () => {
  const requested: string[] = [];
  const context: Record<string, unknown> = {
    document: { addEventListener() {}, getElementById: () => null },
    window: {},
    fetch: async (url: string) => {
      requested.push(url);
      return { ok: true, json: async () => [] };
    },
  };
  vm.runInNewContext(`${source}\n;globalThis.__feed = new FacebookFeed('missing');`, context);
  const feed = context.__feed as {
    fetchIndex(): Promise<unknown>;
    fetchStaticPost(id: string): Promise<unknown>;
    normalizeStaticPost(post: Record<string, unknown>): { mediaUrl: string | null };
  };
  await feed.fetchIndex();
  await feed.fetchStaticPost('1');
  assert.deepEqual(requested, ['/facebook/data/index.json', '/facebook/data/posts/1.json']);
  assert.equal(feed.normalizeStaticPost({ image: 'facebook/images/1.jpg' }).mediaUrl, '/facebook/images/1.jpg');
  assert.equal(feed.normalizeStaticPost({ image: null }).mediaUrl, null);
});
