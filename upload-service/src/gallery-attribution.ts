import type { DriveClient } from './drive.ts';
import type { FirestoreLikeClient } from './firestore.ts';

// Who added photos to a gallery. Firestore is the only place this is written: a gallery folder
// holds photos and display data (name, date), never anything about the people behind them.
//
// Galleries created before these collections existed still have the same data in files inside the
// folder. Those files are only read here, and Firestore wins where both describe the same photo.

// Shown as "Dodane przez" in the gallery's detail/lightbox view (GET /gallery-photos/uploaders).
export interface UploadAttribution {
  fileId: string;
  email: string;
  name?: string;
  picture?: string;
  uploadedAt: string;
}

export interface ContributorsDoc {
  contributors: string[];
}

// One document per gallery in each collection. They are separate so that listing the galleries
// reads the short contributor lists without every photo's entry.
export const UPLOADS_COLLECTION = 'galleryUploads';
export const CONTRIBUTORS_COLLECTION = 'galleryContributors';

export const LEGACY_UPLOAD_LOG_FILE_NAME = '.uploads.json';

async function readLegacyUploadLog(drive: DriveClient, folderId: string): Promise<UploadAttribution[]> {
  const raw = await drive.readTextFile(folderId, LEGACY_UPLOAD_LOG_FILE_NAME);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Each photo is its own top-level field, keyed by its Drive file id. setDoc merges fields, so
// concurrent uploads to one gallery cannot overwrite each other's entries.
export async function recordUpload(firestore: FirestoreLikeClient, folderId: string, entry: UploadAttribution): Promise<void> {
  await firestore.setDoc(UPLOADS_COLLECTION, folderId, { [entry.fileId]: entry });
}

export async function listUploads(
  firestore: FirestoreLikeClient,
  drive: DriveClient,
  folderId: string,
): Promise<UploadAttribution[]> {
  const [legacy, stored] = await Promise.all([
    readLegacyUploadLog(drive, folderId),
    firestore.getDoc<Record<string, UploadAttribution>>(UPLOADS_COLLECTION, folderId),
  ]);
  const byFileId = new Map(legacy.map(entry => [entry.fileId, entry]));
  for (const entry of Object.values(stored ?? {})) byFileId.set(entry.fileId, entry);
  return [...byFileId.values()];
}

export function mergeContributors(...lists: (readonly string[] | undefined)[]): string[] {
  return [...new Set(lists.flatMap(list => list ?? []))];
}

export async function addContributors(firestore: FirestoreLikeClient, folderId: string, emails: readonly string[]): Promise<void> {
  await firestore.runTransaction(async tx => {
    const existing = await tx.getDoc<ContributorsDoc>(CONTRIBUTORS_COLLECTION, folderId);
    await tx.setDoc<ContributorsDoc>(CONTRIBUTORS_COLLECTION, folderId, {
      contributors: mergeContributors(existing?.contributors, emails),
    });
  });
}

export async function listContributorsByGallery(firestore: FirestoreLikeClient): Promise<Map<string, string[]>> {
  const docs = await firestore.listDocs<ContributorsDoc>(CONTRIBUTORS_COLLECTION);
  return new Map(docs.map(doc => [doc.id, doc.data.contributors]));
}

export async function deleteGalleryAttribution(firestore: FirestoreLikeClient, folderId: string): Promise<void> {
  await Promise.all([
    firestore.deleteDoc(UPLOADS_COLLECTION, folderId),
    firestore.deleteDoc(CONTRIBUTORS_COLLECTION, folderId),
  ]);
}
