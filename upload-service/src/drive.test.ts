import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMultipartParts, escapeDriveQueryValue, resizeThumbnailUrl, sanitizeFolderName, writeManifest } from './drive.ts';

test('sanitizeFolderName strips characters Drive folder names can carry but that read oddly', () => {
  assert.equal(sanitizeFolderName('2026-08-09 Wolin/Kruki'), '2026-08-09 WolinKruki');
});

test('sanitizeFolderName trims surrounding whitespace', () => {
  assert.equal(sanitizeFolderName('  2026-08-09 Wolin  '), '2026-08-09 Wolin');
});

test('sanitizeFolderName falls back to a plain label when the name is empty after sanitizing', () => {
  assert.equal(sanitizeFolderName('///'), 'Album');
});

test('buildMultipartParts produces a prefix/suffix pair Drive accepts around arbitrary streamed content', () => {
  const { prefix, suffix, boundary } = buildMultipartParts({ name: 'foo.jpg', parents: ['abc'] }, 'image/jpeg');
  const prefixText = prefix.toString('latin1');
  assert.ok(prefixText.startsWith(`--${boundary}\r\n`));
  assert.ok(prefixText.includes('Content-Type: application/json'));
  assert.ok(prefixText.includes('"name":"foo.jpg"'));
  assert.ok(prefixText.includes('Content-Type: image/jpeg'));
  assert.equal(suffix.toString('latin1'), `\r\n--${boundary}--`);
});

test('resizeThumbnailUrl swaps the =s<size> suffix Drive thumbnail links carry', () => {
  assert.equal(
    resizeThumbnailUrl('https://lh3.googleusercontent.com/abc=s220', 800),
    'https://lh3.googleusercontent.com/abc=s800',
  );
});

// KRKG-0108: ids and names are interpolated into Drive `q` literals quoted with single quotes.
test('escapeDriveQueryValue escapes single quotes and backslashes (backslash first), leaving plain ids alone', () => {
  assert.equal(escapeDriveQueryValue('1AbC_d-EfG'), '1AbC_d-EfG');
  assert.equal(escapeDriveQueryValue("x' or name contains '"), "x\\' or name contains \\'");
  assert.equal(escapeDriveQueryValue('a\\b'), 'a\\\\b');
  assert.equal(escapeDriveQueryValue("\\'"), "\\\\\\'");
});

test('writeManifest writes only the gallery name and date, whatever else the object carries', async t => {
  const bodies: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit = {}) => {
    if (options.method === 'PATCH') bodies.push(String(options.body));
    if (url.includes('/token')) return Response.json({ access_token: 'token', expires_in: 3600 });
    return Response.json({ files: [{ id: 'manifest-1' }] });
  });
  const manifest = { name: 'Wolin', date: '2026-08-09', contributors: ['alice@gmail.com'] };
  await writeManifest({ clientId: 'id', clientSecret: 'secret', refreshToken: 'refresh' }, 'folder-1', manifest);
  assert.deepEqual(bodies.map(body => JSON.parse(body)), [{ name: 'Wolin', date: '2026-08-09' }]);
});
