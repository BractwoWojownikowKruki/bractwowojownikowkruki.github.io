/**
 * Trip ("wyjazd") documents of Lista Wyjazdowa: CRUD helpers used by the /lista-wyjazdowa/events routes
 * in server.ts, which wrap them in audited transactions. Besides plain create/update this module
 * enforces KRKG-132's rule that two active events cannot share startDate + slugified name (the
 * friendly-URL slug), using per-slug lock documents in `eventSlugLocks`.
 */
import { randomUUID } from 'node:crypto';
import type { FirestoreLikeClient } from './firestore.ts';

type FirestoreWriteContext = Pick<FirestoreLikeClient, 'getDoc' | 'setDoc'>;
type FirestoreSlugContext = Pick<FirestoreLikeClient, 'getDoc' | 'setDoc' | 'deleteDoc'>;

/**
 * Persisted trip event shape shared by event CRUD, roster pages and notifications.
 * startTime is optional for legacy records and stores a local wall-clock time when supplied.
 */
export interface EventDoc {
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate?: string | null; // YYYY-MM-DD, last day of a multi-day trip (absent = one day); not part of the slug
  startTime?: string | null; // HH:mm local wall-clock time; legacy events may omit it
  status: 'active' | 'cancelled';
  createdBy: string;
  createdAt: string;
  description: string | null; // free-text trip info (location, links, what to bring) - KRKG-0102
  skladkaFee: string | null; // free-text fee description, accountant/admin-set — see server.ts's role check
  dueDate: string | null; // YYYY-MM-DD, accountant/admin-set payment deadline for skladkaFee (KRKG-0080)
  noCampEquipment?: boolean; // trip needs no camp equipment, so the roster page hides the equipment table (absent = false)
  mapUrl?: string | null; // Google Maps pin with directions; the detail page's "Wskazówki dojazdu" button (absent = none)
  discordUrl?: string | null; // Discord thread for the trip; the detail page's "Temat na Discordzie" button (absent = none)
}

export interface EventWithId extends EventDoc {
  id: string;
}

/** Fields accepted by audited event updates and fee-management operations. */
export interface EventWritableFields {
  name?: string;
  startDate?: string;
  endDate?: string | null;
  startTime?: string | null;
  status?: 'active' | 'cancelled';
  description?: string | null;
  skladkaFee?: string | null;
  dueDate?: string | null;
  noCampEquipment?: boolean;
  mapUrl?: string | null;
  discordUrl?: string | null;
}

const COLLECTION = 'events';

export async function listEvents(client: FirestoreLikeClient): Promise<EventWithId[]> {
  const docs = await client.listDocs<EventDoc>(COLLECTION);
  return docs.map((d) => ({ id: d.id, ...d.data }));
}

export async function getEvent(client: FirestoreLikeClient, eventId: string): Promise<EventWithId | null> {
  const doc = await client.getDoc<EventDoc>(COLLECTION, eventId);
  return doc ? { id: eventId, ...doc } : null;
}

export async function createEvent(
  client: FirestoreWriteContext,
  fields: { name: string; startDate: string; endDate?: string | null; startTime?: string | null; description?: string | null; noCampEquipment?: boolean; mapUrl?: string | null; discordUrl?: string | null },
  createdBy: string,
  id: string = randomUUID(),
): Promise<EventWithId> {
  const doc: EventDoc = {
    name: fields.name,
    startDate: fields.startDate,
    endDate: fields.endDate ?? null,
    startTime: fields.startTime ?? null,
    status: 'active',
    createdBy,
    createdAt: new Date().toISOString(),
    description: fields.description ?? null,
    skladkaFee: null,
    dueDate: null,
    noCampEquipment: fields.noCampEquipment ?? false,
    mapUrl: fields.mapUrl ?? null,
    discordUrl: fields.discordUrl ?? null,
  };
  await client.setDoc(COLLECTION, id, doc);
  return { id, ...doc };
}

export async function updateEvent(
  client: FirestoreWriteContext,
  eventId: string,
  fields: EventWritableFields,
): Promise<EventWithId | null> {
  const existing = await client.getDoc<EventDoc>(COLLECTION, eventId);
  if (!existing) return null;
  await client.setDoc(COLLECTION, eventId, fields);
  return { id: eventId, ...existing, ...fields };
}

// KRKG-132: two active events may not share the same startDate + slugified name. That pair is also
// the friendly URL (`?do=<slug>`, see public/shared/lw-friendly-url.js, whose slug logic this
// mirrors and a parity test keeps identical), so a duplicate would make one of the two unreachable.
// A cancelled event does not hold its slug, so a replacement can be created and the cancelled one
// can only be restored once the slug is free again.
export const EVENT_SLUG_CONFLICT_MESSAGE = 'Wyjazd o tej nazwie i dacie już istnieje.';

/** Thrown when an event would duplicate the date + name of another active event. */
export class EventSlugConflictError extends Error {
  constructor() {
    super(EVENT_SLUG_CONFLICT_MESSAGE);
    this.name = 'EventSlugConflictError';
  }
}

const SLUG_LOCK_COLLECTION = 'eventSlugLocks';
const SLUG_DIACRITICS: Record<string, string> = { 'ą': 'a', 'ć': 'c', 'ę': 'e', 'ł': 'l', 'ń': 'n', 'ó': 'o', 'ś': 's', 'ź': 'z', 'ż': 'z' };

export function slugifyEventName(name: string): string {
  return String(name)
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (ch) => SLUG_DIACRITICS[ch] ?? ch)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function eventSlug(event: { startDate: string; name: string }): string {
  return `${event.startDate}-${slugifyEventName(event.name)}`;
}

/** The active event (other than `excludeId`) already using `slug`, from a full event listing. */
export function findActiveSlugConflict(events: EventWithId[], slug: string, excludeId?: string): EventWithId | undefined {
  return events.find((e) => e.id !== excludeId && e.status === 'active' && eventSlug(e) === slug);
}

interface SlugLockDoc { eventId: string }

// Firestore transactions require every read to come before the first write, so the helpers below
// are split into a read phase (these `...Reads` functions) and plain writes performed afterwards.

/** The lock doc of `slug`, or null. Read phase. */
export async function readSlugLock(tx: Pick<FirestoreLikeClient, 'getDoc'>, slug: string): Promise<SlugLockDoc | null> {
  return tx.getDoc<SlugLockDoc>(SLUG_LOCK_COLLECTION, slug);
}

/**
 * Read phase of taking the per-slug lock for `eventId`; throws EventSlugConflictError when another
 * active event holds it. Collections cannot be scanned inside a Firestore transaction, so this lock
 * is what makes two concurrent creates of the same date + name race safely: both read the same lock
 * and the transaction commit serializes them. A lock whose owner no longer holds that slug as an
 * active event is stale and is simply taken over, so a missed release can never block anyone.
 */
async function assertSlugClaimable(tx: Pick<FirestoreLikeClient, 'getDoc'>, slug: string, eventId: string): Promise<void> {
  const lock = await readSlugLock(tx, slug);
  if (lock && lock.eventId !== eventId) {
    const owner = await tx.getDoc<EventDoc>(COLLECTION, lock.eventId);
    if (owner && owner.status === 'active' && eventSlug(owner) === slug) throw new EventSlugConflictError();
  }
}

/** Write phase: points the lock of `slug` at `eventId`. */
async function writeSlugClaim(tx: FirestoreSlugContext, slug: string, eventId: string): Promise<void> {
  await tx.setDoc(SLUG_LOCK_COLLECTION, slug, { eventId } satisfies SlugLockDoc);
}

/** Write phase: drops `slug`'s lock when `lock` (read earlier) shows `eventId` owns it. */
export async function writeSlugRelease(tx: FirestoreSlugContext, slug: string, eventId: string, lock: SlugLockDoc | null): Promise<void> {
  if (lock?.eventId === eventId) await tx.deleteDoc(SLUG_LOCK_COLLECTION, slug);
}

/** createEvent plus the slug uniqueness guarantee; run inside a transaction. */
export async function createEventUniqueSlug(
  tx: FirestoreSlugContext,
  fields: Parameters<typeof createEvent>[1],
  createdBy: string,
  id: string = randomUUID(),
): Promise<EventWithId> {
  const slug = eventSlug(fields);
  await assertSlugClaimable(tx, slug, id);
  await writeSlugClaim(tx, slug, id);
  return createEvent(tx, fields, createdBy, id);
}

/**
 * updateEvent plus the slug uniqueness guarantee; run inside a transaction (reads first, then
 * writes). Only a change of name/date, or restoring a cancelled event, needs the slug claimed, so
 * editing unrelated fields of an event is never blocked. Cancelling or moving away releases the
 * old slug.
 */
export async function updateEventUniqueSlug(
  tx: FirestoreSlugContext,
  eventId: string,
  fields: EventWritableFields,
): Promise<EventWithId | null> {
  // Read phase.
  const existing = await tx.getDoc<EventDoc>(COLLECTION, eventId);
  if (!existing) return null;
  const next = { ...existing, ...fields };
  const oldSlug = eventSlug(existing);
  const newSlug = eventSlug(next);
  const claimNew = next.status === 'active' && (newSlug !== oldSlug || existing.status !== 'active');
  const releaseOld = next.status !== 'active' || newSlug !== oldSlug;
  if (claimNew) await assertSlugClaimable(tx, newSlug, eventId);
  const oldLock = releaseOld ? await readSlugLock(tx, oldSlug) : null;
  // Write phase.
  if (claimNew) await writeSlugClaim(tx, newSlug, eventId);
  await writeSlugRelease(tx, oldSlug, eventId, oldLock);
  await tx.setDoc(COLLECTION, eventId, fields);
  return { id: eventId, ...existing, ...fields };
}
