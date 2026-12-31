import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIso8601Duration, toFacebookPost, toFacebookPosts } from './social-media.ts';

test('parseIso8601Duration formats minutes and seconds without a leading hour', () => {
  assert.equal(parseIso8601Duration('PT4M13S'), '4:13');
});

test('parseIso8601Duration pads seconds under 10', () => {
  assert.equal(parseIso8601Duration('PT45S'), '0:45');
});

test('parseIso8601Duration includes hours and pads minutes/seconds', () => {
  assert.equal(parseIso8601Duration('PT1H2M3S'), '1:02:03');
});

test('parseIso8601Duration handles a bare seconds-only duration under a minute', () => {
  assert.equal(parseIso8601Duration('PT9S'), '0:09');
});

test('parseIso8601Duration falls back to 0:00 for an unparseable string', () => {
  assert.equal(parseIso8601Duration('not-a-duration'), '0:00');
});

test('toFacebookPost marks a video attachment as VIDEO and passes on the video id', () => {
  const post = toFacebookPost({
    id: '1_2',
    message: 'Film',
    full_picture: 'https://fb.example/frame.jpg',
    attachments: { data: [{ media_type: 'video', target: { id: '999' } }] },
  });
  assert.equal(post.media_type, 'VIDEO');
  assert.equal(post.video_id, '999');
  assert.equal(post.media_url, 'https://fb.example/frame.jpg');
});

for (const [name, attachments] of [
  ['a photo attachment', { data: [{ media_type: 'photo', target: { id: '5' } }] }],
  ['no attachments', undefined],
  ['a video without a target id', { data: [{ media_type: 'video' }] }],
] as const) {
  test(`toFacebookPost keeps a post with ${name} as an image`, () => {
    const post = toFacebookPost({ id: '1_2', message: 'Post', attachments: attachments && { data: [...attachments.data] } });
    assert.equal(post.media_type, 'IMAGE');
    assert.equal('video_id' in post, false);
  });
}

test('toFacebookPosts keeps a video without text and drops other posts without text', () => {
  const posts = toFacebookPosts([
    { id: 'video', attachments: { data: [{ media_type: 'video', target: { id: '999' } }] } },
    { id: 'photo', attachments: { data: [{ media_type: 'photo' }] } },
    { id: 'empty' },
    { id: 'text', message: 'Post' },
  ]);
  assert.deepEqual(posts.map(post => post.id), ['video', 'text']);
  assert.equal(posts[0].caption, '');
});
