import {
  CONTRIBUTORS_COLLECTION,
  LEGACY_UPLOAD_LOG_FILE_NAME,
  UPLOADS_COLLECTION,
  addContributors,
  type ContributorsDoc,
  type UploadAttribution,
} from '../src/gallery-attribution.ts';
import { MANIFEST_FILE_NAME, buildMultipartParts, escapeDriveQueryValue, getAccessToken, type DriveDeps, type StoredGalleryManifest } from '../src/drive.ts';
import { createFirestoreClient, type FirestoreLikeClient } from '../src/firestore.ts';

/**
 * One-off move of the "who added what" data of older galleries from files in the gallery folders
 * to Firestore, where gallery-attribution.ts keeps it now.
 *
 * Three separate steps, each safe to repeat:
 *   npx tsx scripts/move-gallery-attribution.ts            lists what is there, changes nothing
 *   npx tsx scripts/move-gallery-attribution.ts --copy     copies the data to Firestore
 *   npx tsx scripts/move-gallery-attribution.ts --delete   replaces the manifests with ones that
 *                                                          hold only a name and a date, and PERMANENTLY
 *                                                          deletes the old files and their revisions
 *
 * --delete checks first that Firestore has every entry, reads the gallery again right before deleting,
 * and leaves it alone if anything is missing or has changed. Drive has no locks, so a change in the
 * moment between that check and the deletion cannot be detected: run it when nobody is adding photos
 * or editing the folders by hand. Photos are never touched.
 *
 * Needs DRIVE_CLIENT_ID, DRIVE_CLIENT_SECRET, DRIVE_REFRESH_TOKEN and DRIVE_PARENT_FOLDER_ID (the
 * service's own values), and Google credentials with access to its Firestore.
 */

export type Mode = 'list' | 'copy' | 'delete';

/** A message that is safe to print: it never quotes what a file contains. */
export class MoveProblem extends Error {}

export interface AttributionFile {
  id: string;
  name: string;
  folderId: string;
  trashed: boolean;
}

export interface GalleryFolder {
  parentId: string | null;
  name: string;
  modifiedTime: string;
  trashed: boolean;
}

export interface AttributionDrive {
  /** Every manifest and upload log the service has ever created, in the trash as well. */
  listAttributionFiles(): Promise<AttributionFile[]>;
  /** The same for one folder. */
  listAttributionFilesIn(folderId: string): Promise<AttributionFile[]>;
  getFolder(folderId: string): Promise<GalleryFolder>;
  /** False once the file is gone for good; a file in the trash still exists. */
  exists(fileId: string): Promise<boolean>;
  readFile(fileId: string): Promise<string>;
  countRevisions(fileId: string): Promise<number>;
  createManifest(folderId: string, content: string): Promise<string>;
  deletePermanently(fileId: string): Promise<void>;
}

export interface GalleryResult {
  gallery: string;
  /** Entries and contributors found in the files, and how many of them Firestore does not have. */
  uploads: number;
  contributors: number;
  missingUploads: number;
  missingContributors: number;
  /** Old files still in the folder when the run ended. */
  oldFiles: number;
  problem?: string;
}

export interface MoveReport {
  galleries: GalleryResult[];
  /** Galleries in the Drive trash: left alone, their files disappear with the trash. */
  trashedGalleries: string[];
  /** Files of the same name in folders that are not galleries: left alone. */
  filesOutsideGalleries: number;
}

/** A file as it was read, with what is needed to notice that it changed since. */
interface ReadFile extends AttributionFile {
  content: string;
  revisions: number;
}

// JSON.parse quotes the text it cannot read, so its own message must not be printed.
function parseJson(file: ReadFile): unknown {
  try {
    return JSON.parse(file.content);
  } catch {
    throw new MoveProblem(`nieczytelny plik ${file.name}`);
  }
}

function parseUploadLog(file: ReadFile): UploadAttribution[] {
  const parsed = parseJson(file);
  if (!Array.isArray(parsed) || !parsed.every(e => typeof e?.fileId === 'string' && e.fileId && typeof e.email === 'string')) {
    throw new MoveProblem(`nieoczekiwana treść pliku ${file.name}`);
  }
  return parsed;
}

function parseManifest(file: ReadFile): Partial<StoredGalleryManifest> {
  const parsed = parseJson(file) as Partial<StoredGalleryManifest> | null;
  const isText = (value: unknown) => value === undefined || typeof value === 'string';
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !isText(parsed.name) || !isText(parsed.date) || !Array.isArray(parsed.contributors ?? [])) {
    throw new MoveProblem(`nieoczekiwana treść pliku ${file.name}`);
  }
  return parsed;
}

function readAll(drive: AttributionDrive, files: AttributionFile[]): Promise<ReadFile[]> {
  return Promise.all(files.map(async file => ({
    ...file,
    content: await drive.readFile(file.id),
    revisions: await drive.countRevisions(file.id),
  })));
}

function sameFiles(a: ReadFile[], b: ReadFile[]): boolean {
  const key = (files: ReadFile[]) => JSON.stringify(files.map(f => [f.id, f.name, f.trashed, f.revisions, f.content]).sort());
  return key(a) === key(b);
}

function manifestContent(name: string | undefined, date: string): string {
  return JSON.stringify({ name, date }, null, 2);
}

async function findMissing(firestore: FirestoreLikeClient, folderId: string, uploads: UploadAttribution[], contributors: string[]) {
  const [storedUploads, storedContributors] = await Promise.all([
    firestore.getDoc<Record<string, UploadAttribution>>(UPLOADS_COLLECTION, folderId),
    firestore.getDoc<ContributorsDoc>(CONTRIBUTORS_COLLECTION, folderId),
  ]);
  return {
    uploads: uploads.filter(entry => !storedUploads?.[entry.fileId]),
    contributors: contributors.filter(email => !storedContributors?.contributors.includes(email)),
  };
}

async function copyToFirestore(firestore: FirestoreLikeClient, folderId: string, uploads: UploadAttribution[], contributors: string[]): Promise<void> {
  await firestore.runTransaction(async tx => {
    const stored = await tx.getDoc<Record<string, UploadAttribution>>(UPLOADS_COLLECTION, folderId);
    const missing = uploads.filter(entry => !stored?.[entry.fileId]);
    if (missing.length) await tx.setDoc(UPLOADS_COLLECTION, folderId, Object.fromEntries(missing.map(entry => [entry.fileId, entry])));
  });
  if (contributors.length) await addContributors(firestore, folderId, contributors);
}

/** The one value the given manifests agree on; a manifest that lacks it does not count. */
function agreedValue(values: (string | undefined)[]): string | undefined {
  const distinct = new Set(values.filter(value => value !== undefined));
  if (distinct.size > 1) throw new MoveProblem(`kilka różnych plików ${MANIFEST_FILE_NAME}`);
  return [...distinct][0];
}

async function processGallery(
  drive: AttributionDrive,
  firestore: FirestoreLikeClient,
  mode: Mode,
  folderId: string,
  folder: GalleryFolder,
  listed: AttributionFile[],
  result: GalleryResult,
): Promise<void> {
  const files = await readAll(drive, listed);
  const logs = files.filter(file => file.name === LEGACY_UPLOAD_LOG_FILE_NAME);
  const uploads = [...new Map(logs.flatMap(parseUploadLog).map(entry => [entry.fileId, entry])).values()];

  const manifests = files.filter(file => file.name === MANIFEST_FILE_NAME).map(file => ({ file, data: parseManifest(file) }));
  const contributors = [...new Set(manifests.flatMap(m => m.data.contributors ?? []))];
  // A manifest rewritten in place keeps its earlier content as revisions, so only one that was
  // never rewritten, and holds nothing but a name and a date, is known to be clean.
  const clean = manifests.filter(({ file, data }) => !file.trashed && file.revisions === 1 && Object.keys(data).every(key => key === 'name' || key === 'date'));
  // Prefer one with a date: that is what a run which stopped halfway has already created.
  const kept = clean.find(m => m.data.date !== undefined) ?? clean[0];
  Object.assign(result, { uploads: uploads.length, contributors: contributors.length, oldFiles: files.length - (kept ? 1 : 0) });

  if (mode === 'copy') await copyToFirestore(firestore, folderId, uploads, contributors);
  const missing = await findMissing(firestore, folderId, uploads, contributors);
  result.missingUploads = missing.uploads.length;
  result.missingContributors = missing.contributors.length;
  const complete = missing.uploads.length + missing.contributors.length === 0;
  if (mode === 'copy' && !complete) throw new MoveProblem('kopia w Firestore jest niepełna');
  if (mode !== 'delete' || result.oldFiles === 0) return;
  if (!complete) throw new MoveProblem('najpierw uruchom z --copy');

  const live = manifests.filter(m => !m.file.trashed);
  const name = agreedValue(live.map(m => m.data.name));
  // Without a date the site shows the folder's modification time, which deleting a file in it may
  // change, so the date shown today is written down.
  const content = manifestContent(name, agreedValue(live.map(m => m.data.date)) ?? folder.modifiedTime);
  const reusable = kept && manifestContent(kept.data.name, kept.data.date ?? '') === content ? kept.file : undefined;
  const manifestId = reusable?.id ?? (await drive.createManifest(folderId, content));

  const others = files.filter(file => file.id !== manifestId);
  // A manifest created a moment ago may not be listed yet, so it is only read back.
  const now = await readAll(drive, (await drive.listAttributionFilesIn(folderId)).filter(file => reusable || file.id !== manifestId));
  if (!sameFiles(reusable ? files : others, now) || (await drive.readFile(manifestId)) !== (reusable?.content ?? content)) {
    if (!reusable) await drive.deletePermanently(manifestId);
    throw new MoveProblem('galeria zmieniła się w trakcie, uruchom ponownie');
  }
  result.oldFiles = others.length;
  for (const file of others) {
    await drive.deletePermanently(file.id);
    if (await drive.exists(file.id)) throw new MoveProblem('dawny plik nadal istnieje po usunięciu');
    result.oldFiles -= 1;
  }
  const deleted = new Set(others.map(file => file.id));
  const left = await readAll(drive, (await drive.listAttributionFilesIn(folderId)).filter(file => !deleted.has(file.id)));
  const expected: ReadFile = { id: manifestId, name: MANIFEST_FILE_NAME, folderId, trashed: false, content: reusable?.content ?? content, revisions: 1 };
  if (!sameFiles(left, [expected])) throw new MoveProblem(`po usunięciu nie widać dokładnie jednego, niezmienionego pliku ${MANIFEST_FILE_NAME}, uruchom ponownie listę`);
}

export async function moveGalleryAttribution(
  drive: AttributionDrive,
  firestore: FirestoreLikeClient,
  galleriesRootId: string,
  mode: Mode,
): Promise<MoveReport> {
  const filesByFolder = new Map<string, AttributionFile[]>();
  for (const file of await drive.listAttributionFiles()) {
    filesByFolder.set(file.folderId, [...(filesByFolder.get(file.folderId) ?? []), file]);
  }
  const report: MoveReport = { galleries: [], trashedGalleries: [], filesOutsideGalleries: 0 };
  for (const [folderId, files] of filesByFolder) {
    const folder = await drive.getFolder(folderId);
    if (folder.parentId !== galleriesRootId) {
      report.filesOutsideGalleries += files.length;
      continue;
    }
    if (folder.trashed) {
      report.trashedGalleries.push(folder.name);
      continue;
    }
    const result: GalleryResult = { gallery: folder.name, uploads: 0, contributors: 0, missingUploads: 0, missingContributors: 0, oldFiles: files.length };
    try {
      await processGallery(drive, firestore, mode, folderId, folder, files, result);
    } catch (err) {
      // One gallery's problem must not stop the others. Only messages written here are shown, as
      // any other could quote a file or a document.
      result.problem = err instanceof MoveProblem ? err.message : 'nieoczekiwany błąd';
    }
    report.galleries.push(result);
  }
  return report;
}

export function createAttributionDrive(deps: DriveDeps): AttributionDrive {
  const FILES = 'https://www.googleapis.com/drive/v3/files';
  async function call(url: string, init: RequestInit = {}, allowMissing = false): Promise<Response> {
    const accessToken = await getAccessToken(deps.clientId, deps.clientSecret, deps.refreshToken);
    const res = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${accessToken}` } });
    if (!res.ok && !(allowMissing && res.status === 404)) throw new MoveProblem(`Drive: ${init.method ?? 'GET'} HTTP ${res.status}`);
    return res;
  }
  async function listAll<T>(url: string, key: string): Promise<T[]> {
    const items: T[] = [];
    let pageToken: string | undefined;
    do {
      const data = await (await call(pageToken ? `${url}&pageToken=${encodeURIComponent(pageToken)}` : url)).json();
      items.push(...data[key]);
      pageToken = data.nextPageToken;
    } while (pageToken);
    return items;
  }
  async function findFiles(condition: string): Promise<AttributionFile[]> {
    const q = encodeURIComponent(condition);
    const files = await listAll<{ id: string; name: string; parents?: string[]; trashed: boolean }>(
      `${FILES}?q=${q}&fields=nextPageToken,files(id,name,parents,trashed)&pageSize=1000`, 'files');
    return files.flatMap(({ id, name, parents, trashed }) => (parents?.[0] ? [{ id, name, folderId: parents[0], trashed }] : []));
  }
  const byName = `(name='${LEGACY_UPLOAD_LOG_FILE_NAME}' or name='${MANIFEST_FILE_NAME}')`;
  return {
    listAttributionFiles: () => findFiles(byName),
    listAttributionFilesIn: folderId => findFiles(`'${escapeDriveQueryValue(folderId)}' in parents and ${byName}`),
    async exists(fileId) {
      return (await call(`${FILES}/${fileId}?fields=id`, {}, true)).ok;
    },
    async getFolder(folderId) {
      const { parents, name, modifiedTime, trashed } = await (await call(`${FILES}/${folderId}?fields=parents,name,modifiedTime,trashed`)).json();
      return { parentId: parents?.[0] ?? null, name, modifiedTime, trashed };
    },
    async readFile(fileId) {
      return (await call(`${FILES}/${fileId}?alt=media`)).text();
    },
    async countRevisions(fileId) {
      return (await listAll(`${FILES}/${fileId}/revisions?fields=nextPageToken,revisions(id)&pageSize=1000`, 'revisions')).length;
    },
    async createManifest(folderId, content) {
      const { prefix, suffix, boundary } = buildMultipartParts({ name: MANIFEST_FILE_NAME, parents: [folderId] }, 'application/json');
      const res = await call('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: Buffer.concat([prefix, Buffer.from(content), suffix]),
      });
      return (await res.json()).id;
    },
    async deletePermanently(fileId) {
      await call(`${FILES}/${fileId}`, { method: 'DELETE' });
    },
  };
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Brak wymaganej zmiennej środowiskowej: ${name}`);
  return value;
}

export function parseMode(args: string[]): Mode {
  if (args.length === 0) return 'list';
  if (args.length === 1 && args[0] === '--copy') return 'copy';
  if (args.length === 1 && args[0] === '--delete') return 'delete';
  throw new Error('Użycie: move-gallery-attribution.ts [--copy | --delete]');
}

async function main(): Promise<void> {
  const mode = parseMode(process.argv.slice(2));
  const drive = createAttributionDrive({
    clientId: requireEnv('DRIVE_CLIENT_ID'),
    clientSecret: requireEnv('DRIVE_CLIENT_SECRET'),
    refreshToken: requireEnv('DRIVE_REFRESH_TOKEN'),
  });
  const report = await moveGalleryAttribution(drive, createFirestoreClient(), requireEnv('DRIVE_PARENT_FOLDER_ID'), mode);

  console.log({ list: 'Lista (nic nie zmieniono)', copy: 'Kopiowanie do Firestore', delete: 'Usuwanie dawnych plików' }[mode]);
  for (const g of report.galleries) {
    const missing = g.missingUploads + g.missingContributors;
    console.log(`  ${g.gallery}: wpisy ${g.uploads}, współautorzy ${g.contributors}, brakuje w Firestore ${missing}, dawne pliki ${g.oldFiles}${g.problem ? `  PROBLEM: ${g.problem}` : ''}`);
  }
  const problems = report.galleries.filter(g => g.problem).length;
  console.log(`Galerie: ${report.galleries.length}, z dawnymi plikami: ${report.galleries.filter(g => g.oldFiles > 0).length}, z problemem: ${problems}`);
  if (report.trashedGalleries.length) console.log(`W koszu Dysku (pominięte, opróżnij kosz): ${report.trashedGalleries.join(', ')}`);
  if (report.filesOutsideGalleries) console.log(`Pliki poza galeriami (pominięte): ${report.filesOutsideGalleries}`);
  if (problems) process.exitCode = 1;
}

if (process.argv[1] && process.argv[1].endsWith('move-gallery-attribution.ts')) {
  main().catch((err) => {
    console.error('Nie udało się:', err);
    process.exitCode = 1;
  });
}
