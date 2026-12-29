import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInMemoryFirestoreClient } from '../src/firestore.ts';
import { listUploads, listContributorsByGallery } from '../src/gallery-attribution.ts';
import type { DriveClient } from '../src/drive.ts';
import { createAttributionDrive, moveGalleryAttribution, parseMode, type AttributionDrive, type GalleryFolder } from './move-gallery-attribution.ts';

const ROOT = 'galleries-root';
const LOG = '.uploads.json';
const MANIFEST = '.gallery.json';

interface FakeFile { id: string; name: string; folderId: string; trashed: boolean; revisions: string[] }

function makeDrive() {
  const files = new Map<string, FakeFile>();
  const folders = new Map<string, GalleryFolder>();
  const changes: string[] = [];
  let next = 0;
  const find = (id: string) => {
    const file = files.get(id);
    if (!file) throw new Error('Drive: GET HTTP 404');
    return file;
  };
  const drive: AttributionDrive = {
    listAttributionFiles: async () => [...files.values()].map(({ id, name, folderId, trashed }) => ({ id, name, folderId, trashed })),
    getFolder: async id => folders.get(id)!,
    readFile: async id => find(id).revisions.at(-1)!,
    countRevisions: async id => find(id).revisions.length,
    createManifest: async (folderId, content) => {
      const id = `new-${++next}`;
      files.set(id, { id, name: MANIFEST, folderId, trashed: false, revisions: [content] });
      changes.push(`create ${id}`);
      return id;
    },
    deletePermanently: async id => {
      find(id);
      files.delete(id);
      changes.push(`delete ${id}`);
    },
  };
  return {
    drive, files, changes,
    folder: (id: string, overrides: Partial<GalleryFolder> = {}) =>
      folders.set(id, { parentId: ROOT, name: id, modifiedTime: '2026-02-02T00:00:00.000Z', trashed: false, ...overrides }),
    file: (id: string, folderId: string, name: string, ...revisions: unknown[]) =>
      files.set(id, { id, name, folderId, trashed: false, revisions: revisions.map(r => (typeof r === 'string' ? r : JSON.stringify(r))) }),
    everything: () => JSON.stringify([...files.values()]),
  };
}

const bob = { fileId: 'p1', email: 'bob@example.test', name: 'Bob', uploadedAt: '2026-01-01T00:00:00.000Z' };
const eve = { fileId: 'p2', email: 'eve@example.test', uploadedAt: '2026-01-01T00:00:00.000Z' };

function makeOldGallery() {
  const fake = makeDrive();
  fake.folder('wolin');
  fake.file('log', 'wolin', LOG, [bob], [bob, eve]);
  fake.file('manifest', 'wolin', MANIFEST, { name: 'Wolin', date: '2026-01-01', contributors: [bob.email, eve.email] });
  return fake;
}

test('listing changes nothing and counts what is missing in Firestore', async () => {
  const fake = makeOldGallery();
  const firestore = createInMemoryFirestoreClient();
  const { galleries } = await moveGalleryAttribution(fake.drive, firestore, ROOT, 'list');
  assert.deepEqual(galleries, [{ gallery: 'wolin', uploads: 2, contributors: 2, missingUploads: 2, missingContributors: 2, oldFiles: 2 }]);
  assert.deepEqual(fake.changes, []);
  assert.equal((await firestore.listDocs('galleryUploads')).length + (await firestore.listDocs('galleryContributors')).length, 0);
});

test('--delete refuses a gallery whose data is not in Firestore yet', async () => {
  const fake = makeOldGallery();
  const { galleries } = await moveGalleryAttribution(fake.drive, createInMemoryFirestoreClient(), ROOT, 'delete');
  assert.match(galleries[0].problem!, /--copy/);
  assert.deepEqual(fake.changes, []);
});

test('--copy then --delete keeps uploaders, contributors, name and date, and leaves no personal data in the folder', async () => {
  const fake = makeOldGallery();
  const firestore = createInMemoryFirestoreClient();
  // Recorded by the service after the change: must not be replaced by the older copy.
  firestore.seed('galleryUploads', 'wolin', { p1: { ...bob, name: 'Robert' }, p3: { ...eve, fileId: 'p3' } });

  const copied = await moveGalleryAttribution(fake.drive, firestore, ROOT, 'copy');
  assert.deepEqual([copied.galleries[0].missingUploads, copied.galleries[0].missingContributors, copied.galleries[0].problem], [0, 0, undefined]);
  assert.deepEqual(fake.changes, [], 'copying does not touch Drive');

  const deleted = await moveGalleryAttribution(fake.drive, firestore, ROOT, 'delete');
  assert.deepEqual([deleted.galleries[0].oldFiles, deleted.galleries[0].problem], [0, undefined]);
  assert.deepEqual(fake.changes, ['create new-1', 'delete manifest', 'delete log']);
  assert.ok(!fake.everything().includes('@'));
  assert.deepEqual(JSON.parse(await fake.drive.readFile('new-1')), { name: 'Wolin', date: '2026-01-01' });

  const noLegacyFiles = { readTextFile: async () => null } as unknown as DriveClient;
  const uploads = await listUploads(firestore, noLegacyFiles, 'wolin');
  assert.deepEqual(uploads.map(u => [u.fileId, u.name]).sort(), [['p1', 'Robert'], ['p2', undefined], ['p3', undefined]]);
  assert.deepEqual((await listContributorsByGallery(firestore)).get('wolin'), [bob.email, eve.email]);

  const again = await moveGalleryAttribution(fake.drive, firestore, ROOT, 'delete');
  assert.equal(again.galleries[0].oldFiles, 0);
  assert.equal(fake.changes.length, 3, 'a second run has nothing to do');
});

test('--delete replaces a manifest whose current content is clean but whose earlier revision is not', async () => {
  const fake = makeDrive();
  fake.folder('g');
  fake.file('m', 'g', MANIFEST, { name: 'G', date: '2026-01-01', contributors: [bob.email] }, { name: 'G', date: '2026-01-01' });
  await moveGalleryAttribution(fake.drive, createInMemoryFirestoreClient(), ROOT, 'delete');
  assert.deepEqual(fake.changes, ['create new-1', 'delete m']);
  assert.ok(!fake.everything().includes('@'));
});

test('--delete finishes a run that stopped after the new manifest was created', async () => {
  const fake = makeOldGallery();
  const firestore = createInMemoryFirestoreClient();
  await moveGalleryAttribution(fake.drive, firestore, ROOT, 'copy');
  const failing = { ...fake.drive, deletePermanently: async () => { throw new Error('Drive: DELETE HTTP 500'); } };
  const stopped = await moveGalleryAttribution(failing, firestore, ROOT, 'delete');
  assert.match(stopped.galleries[0].problem!, /500/);
  assert.equal(stopped.galleries[0].oldFiles, 2);

  const finished = await moveGalleryAttribution(fake.drive, firestore, ROOT, 'delete');
  assert.equal(finished.galleries[0].problem, undefined);
  assert.deepEqual([...fake.files.keys()], ['new-1'], 'the manifest from the first run is reused');
});

test('--delete keeps the old files when the gallery changes during the run', async () => {
  const fake = makeOldGallery();
  const firestore = createInMemoryFirestoreClient();
  await moveGalleryAttribution(fake.drive, firestore, ROOT, 'copy');
  const changing: AttributionDrive = {
    ...fake.drive,
    createManifest: async (folderId, content) => {
      fake.files.get('manifest')!.revisions.push(JSON.stringify({ name: 'Wolin 2', date: '2026-01-01' }));
      return fake.drive.createManifest(folderId, content);
    },
  };
  const { galleries } = await moveGalleryAttribution(changing, firestore, ROOT, 'delete');
  assert.match(galleries[0].problem!, /uruchom ponownie/);
  assert.deepEqual([...fake.files.keys()], ['log', 'manifest']);
});

test('a gallery without a manifest keeps the date it shows today', async () => {
  const fake = makeDrive();
  fake.folder('g');
  fake.file('log', 'g', LOG, [bob]);
  const firestore = createInMemoryFirestoreClient();
  await moveGalleryAttribution(fake.drive, firestore, ROOT, 'copy');
  await moveGalleryAttribution(fake.drive, firestore, ROOT, 'delete');
  assert.deepEqual(JSON.parse(await fake.drive.readFile('new-1')), { date: '2026-02-02T00:00:00.000Z' });
});

test('unreadable or contradictory files stop only their own gallery; trashed galleries and other folders are left alone', async () => {
  const fake = makeOldGallery();
  fake.folder('broken');
  fake.file('broken-log', 'broken', LOG, '{not json');
  fake.folder('twice');
  fake.file('m1', 'twice', MANIFEST, { name: 'A', date: '2026-01-01', contributors: [] });
  fake.file('m2', 'twice', MANIFEST, { name: 'B', date: '2026-01-01', contributors: [] });
  fake.folder('binned', { trashed: true });
  fake.file('binned-log', 'binned', LOG, [bob]);
  fake.folder('elsewhere', { parentId: 'other-root' });
  fake.file('elsewhere-log', 'elsewhere', LOG, [bob]);
  const firestore = createInMemoryFirestoreClient();
  await moveGalleryAttribution(fake.drive, firestore, ROOT, 'copy');
  const report = await moveGalleryAttribution(fake.drive, firestore, ROOT, 'delete');
  assert.deepEqual(report.galleries.map(g => [g.gallery, Boolean(g.problem)]), [['wolin', false], ['broken', true], ['twice', true]]);
  assert.deepEqual(report.trashedGalleries, ['binned']);
  assert.equal(report.filesOutsideGalleries, 1);
  assert.deepEqual([...fake.files.keys()].sort(), ['binned-log', 'broken-log', 'elsewhere-log', 'm1', 'm2', 'new-1']);
});

test('parseMode accepts one known option only', () => {
  assert.deepEqual([parseMode([]), parseMode(['--copy']), parseMode(['--delete'])], ['list', 'copy', 'delete']);
  assert.throws(() => parseMode(['--apply']));
  assert.throws(() => parseMode(['--copy', '--delete']));
});

test('the Drive adapter reads every page, includes the trash, and deletes instead of trashing', async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'token', expires_in: 3600 });
    calls.push(`${init.method ?? 'GET'} ${url.pathname}`);
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    if (url.pathname.endsWith('/revisions')) return Response.json({ revisions: [{ id: '1' }, { id: '2' }] });
    assert.ok(!url.searchParams.get('q')!.includes('trashed'));
    return url.searchParams.get('pageToken')
      ? Response.json({ files: [{ id: 'b', name: MANIFEST, parents: ['g'], trashed: true }] })
      : Response.json({ files: [{ id: 'a', name: LOG, parents: ['g'], trashed: false }], nextPageToken: 'more' });
  });
  const drive = createAttributionDrive({ clientId: 'c', clientSecret: 's', refreshToken: 'adapter-test' });
  assert.deepEqual(await drive.listAttributionFiles(), [
    { id: 'a', name: LOG, folderId: 'g', trashed: false },
    { id: 'b', name: MANIFEST, folderId: 'g', trashed: true },
  ]);
  assert.equal(await drive.countRevisions('a'), 2);
  await drive.deletePermanently('a');
  assert.equal(calls.at(-1), 'DELETE /drive/v3/files/a');
});
