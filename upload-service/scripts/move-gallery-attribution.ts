import {
  CONTRIBUTORS_COLLECTION,
  LEGACY_UPLOAD_LOG_FILE_NAME,
  UPLOADS_COLLECTION,
  addContributors,
  type ContributorsDoc,
  type UploadAttribution,
} from '../src/gallery-attribution.ts';
import { MANIFEST_FILE_NAME, buildMultipartParts, getAccessToken, type DriveDeps, type StoredGalleryManifest } from '../src/drive.ts';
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
 * --delete checks first that Firestore has every entry, and leaves a gallery alone if it does not.
 * Photos are never touched. Run it when nobody is adding photos.
 *
 * Needs DRIVE_CLIENT_ID, DRIVE_CLIENT_SECRET, DRIVE_REFRESH_TOKEN and DRIVE_PARENT_FOLDER_ID (the
 * service's own values), and Google credentials with access to its Firestore.
 */

export type Mode = 'list' | 'copy' | 'delete';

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
  getFolder(folderId: string): Promise<GalleryFolder>;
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

interface Manifest {
  file: AttributionFile;
  content: string;
  data: StoredGalleryManifest;
  clean: boolean;
}

function parseUploadLog(content: string): UploadAttribution[] {
  const parsed: unknown = JSON.parse(content);
  if (!Array.isArray(parsed) || !parsed.every(e => typeof e?.fileId === 'string' && e.fileId && typeof e.email === 'string')) {
    throw new Error(`nieoczekiwana treść ${LEGACY_UPLOAD_LOG_FILE_NAME}`);
  }
  return parsed;
}

function parseManifest(content: string): StoredGalleryManifest {
  const parsed = JSON.parse(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.contributors ?? [])) {
    throw new Error(`nieoczekiwana treść ${MANIFEST_FILE_NAME}`);
  }
  return parsed;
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

async function processGallery(
  drive: AttributionDrive,
  firestore: FirestoreLikeClient,
  mode: Mode,
  folderId: string,
  folder: GalleryFolder,
  files: AttributionFile[],
  result: GalleryResult,
): Promise<void> {
  const logs = files.filter(file => file.name === LEGACY_UPLOAD_LOG_FILE_NAME);
  const entries = new Map<string, UploadAttribution>();
  for (const log of logs) {
    for (const entry of parseUploadLog(await drive.readFile(log.id))) entries.set(entry.fileId, entry);
  }
  const uploads = [...entries.values()];

  const manifests: Manifest[] = [];
  for (const file of files.filter(f => f.name === MANIFEST_FILE_NAME)) {
    const content = await drive.readFile(file.id);
    const data = parseManifest(content);
    // A manifest rewritten in place keeps its earlier content as revisions.
    const clean = !file.trashed && data.contributors === undefined && (await drive.countRevisions(file.id)) === 1;
    manifests.push({ file, content, data, clean });
  }
  const contributors = [...new Set(manifests.flatMap(m => m.data.contributors ?? []))];
  const oldManifests = manifests.filter(m => !m.clean);
  Object.assign(result, { uploads: uploads.length, contributors: contributors.length, oldFiles: logs.length + oldManifests.length });

  if (mode === 'copy') await copyToFirestore(firestore, folderId, uploads, contributors);
  const missing = await findMissing(firestore, folderId, uploads, contributors);
  result.missingUploads = missing.uploads.length;
  result.missingContributors = missing.contributors.length;
  if (mode === 'copy' && missing.uploads.length + missing.contributors.length > 0) throw new Error('kopia w Firestore jest niepełna');
  if (mode !== 'delete' || result.oldFiles === 0) return;

  if (missing.uploads.length + missing.contributors.length > 0) throw new Error('najpierw uruchom z --copy');
  const live = manifests.filter(m => !m.file.trashed);
  const contents = new Set(live.map(m => manifestContent(m.data.name, m.data.date)));
  if (contents.size > 1) throw new Error(`kilka różnych plików ${MANIFEST_FILE_NAME}`);

  if (!live.some(m => m.clean)) {
    // Without a manifest the site shows the folder's modification time, which deleting a file in it
    // may change, so the date shown today is written down.
    const content = manifestContent(live[0]?.data.name, live[0]?.data.date ?? folder.modifiedTime);
    const newId = await drive.createManifest(folderId, content);
    let safe = (await drive.readFile(newId)) === content;
    for (const old of live) safe &&= (await drive.readFile(old.file.id)) === old.content;
    if (!safe) {
      await drive.deletePermanently(newId);
      throw new Error('galeria zmieniła się w trakcie, uruchom ponownie');
    }
  }
  for (const file of [...oldManifests.map(m => m.file), ...logs]) {
    await drive.deletePermanently(file.id);
    result.oldFiles -= 1;
  }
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
      // One gallery's problem must not stop the others.
      result.problem = err instanceof Error ? err.message : String(err);
    }
    report.galleries.push(result);
  }
  return report;
}

export function createAttributionDrive(deps: DriveDeps): AttributionDrive {
  const FILES = 'https://www.googleapis.com/drive/v3/files';
  async function call(url: string, init: RequestInit = {}): Promise<Response> {
    const accessToken = await getAccessToken(deps.clientId, deps.clientSecret, deps.refreshToken);
    const res = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) throw new Error(`Drive: ${init.method ?? 'GET'} HTTP ${res.status}`);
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
  return {
    async listAttributionFiles() {
      const q = encodeURIComponent(`name='${LEGACY_UPLOAD_LOG_FILE_NAME}' or name='${MANIFEST_FILE_NAME}'`);
      const files = await listAll<{ id: string; name: string; parents?: string[]; trashed: boolean }>(
        `${FILES}?q=${q}&fields=nextPageToken,files(id,name,parents,trashed)&pageSize=1000`, 'files');
      return files.flatMap(({ id, name, parents, trashed }) => (parents?.[0] ? [{ id, name, folderId: parents[0], trashed }] : []));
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
