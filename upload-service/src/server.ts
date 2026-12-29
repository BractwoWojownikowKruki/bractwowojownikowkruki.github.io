import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { AuthError, checkAllowlist, fetchGoogleJwks, verifyGoogleIdToken, type VerifiedIdentity } from './auth.ts';
import { createAppsScriptAllowlist, createSheetAllowlist } from './allowlist.ts';
import { checkSubmissionOwnership, issueSubmissionToken, verifySubmissionToken } from './submission.ts';
import { checkReauthFreshness, issueSessionToken, maybeRenewSessionToken, verifySessionToken, type SessionClaims, type SessionSigningKey } from './session.ts';
import type { SheetAllowlist } from './allowlist.ts';
import { createDriveClient, resizeThumbnailUrl, type DriveClient } from './drive.ts';
import {
  addContributors,
  deleteGalleryAttribution,
  listContributorsByGallery,
  listUploads,
  mergeContributors,
  recordUpload,
} from './gallery-attribution.ts';
import { createPeopleSyncTrigger, type PeopleSyncTrigger } from './people-sync.ts';
import { createGithubClient, REDIRECT_PATH_MAX_LENGTH, isValidRedirectPath, isValidRedirectTarget, type GithubClient } from './github.ts';
import { mimeTypesEquivalent, sniffImageMimeType, SNIFF_BYTES } from './imageSniff.ts';
import { fetchInstagramPosts, fetchFacebookPosts, fetchYouTubeVideos, clearSocialMediaCache } from './social-media.ts';
import { getFacebookSettings, setFacebookSettings } from './settings.ts';
import { getClientIp, isRateLimited } from './rate-limit.ts';
import { ensureNonPublicPhotosFolder, findNonPublicPhotosFolder, listNonPublicPhotos, type NonPublicPhoto } from './non-public-photos.ts';
import {
  bootstrapAboutUsStructure,
  buildPersonFolderName,
  planNewcomerOrder,
  planCategoryReorder,
  departmentFolderId,
  fetchCategoryPeople,
  IN_MEMORIAM_FILE_NAME,
  invalidateAboutUsCache,
  isAboutUsCategory,
  isAdminDepartment,
  mapDriveImagesToPhotos,
  parsePersonFolderName,
  type AboutUsCategory,
  type AdminDepartment,
  type Person,
  type PersonPhoto,
} from './about-us.ts';
import { createFirestoreClient, type FirestoreLikeClient, type FirestoreTransaction } from './firestore.ts';
import {
  createCanonicalAuditEvent,
  executeAuditedExternalMutation,
  executeAuditedFirestoreMutation,
  reconcileExternalOperation,
  listOpenOperationCorrelationIds,
  listAuditDiagnostics,
  queryAuditEvents,
  queryAccountAuditEvents,
  getAuditEventDetail,
  AuditQueryError,
  type AuditAction,
  type AuditCategory,
  type AuditEventRow,
  type AuditPrimarySelector,
  type AuditQueryOptions,
  type AuditViewer,
  type AuditOperationIntent,
  type ExternalOperationProbe,
  type CanonicalAuditEventInput,
  type CanonicalAuditEventInputAfterResult,
  type CanonicalAuditEventInputFactory,
} from './audit.ts';
import { verifyReconcilerOidcToken } from './auth.ts';
import { createCloudTasksEnqueuer, type EmailTaskPayload } from './email-tasks.ts';
import { getMember, listAllMembers, saveMember, setMemberDriveFolderId, setMemberStagingFolderId, setMemberCategoryId, setMemberHidden, recordLastLogin, type MemberDoc, type MemberWritableFields } from './members.ts';
import { applyForMembershipInTransaction, applyAdminTransitionInTransaction, listMembersByStatus, type AdminTransition } from './membership.ts';
import type { MembershipStatus } from './members.ts';
import { createFirestoreMemberAuthorizer, listActiveMemberEmails } from './membership-authorization.ts';
import { createDisabledSheetsClient, createSheetsClient, type SheetsClient } from './sheets.ts';
import { createDisabledMailer, createGmailMailer, type MailMessage, type Mailer } from './mailer.ts';
import { createDisabledPusher, createWebPusher, parsePushSubscription, MAX_PUSH_ENDPOINT_LENGTH, type PushMessage, type Pusher } from './pusher.ts';
import { ensureRejectedFolder, findRejectedFolder, forgetRejection, listRejectedPhotos, recordRejections, type RejectedPhoto } from './photo-rejections.ts';
import {
  addPushSubscriptionInTransaction,
  eventAddedMessage,
  eventAddedPush,
  enqueueEmailNotifications,
  getNotificationPreferences,
  getNotificationSettings,
  membershipDecisionMessage,
  normalizeRejectionReason,
  parseNotifiableRoles,
  photoDecisionMessage,
  photosSubmittedMessage,
  photosSubmittedPush,
  registrationSubmittedMessage,
  registrationSubmittedPush,
  removePushSubscriptionInTransaction,
  resolveRegistrationRecipients,
  sendNotifications,
  sendPushNotifications,
  setEmailEnabledInTransaction,
  setNotificationSettingsInTransaction,
  type NotificationSettings,
  NOTIFIABLE_ROLES,
  MAX_REJECTION_REASON_LENGTH,
} from './notifications.ts';
import { getProfile, listAllProfiles, saveProfile, setProfileWeaponIds, setWpisoweStatus, type ListaWyjazdowaProfileDoc, type ProfileWritableFields } from './lista-wyjazdowa-profile.ts';
// KRKG-0087: people without an account are real people on the roster, not entries inside a
// member's profile - the roster below unions the two sources.
import {
  applyPersonMerge,
  createPerson,
  detachPerson,
  findCompanionsFollowingSection,
  getPerson,
  listCompanionIds,
  listPersons,
  findDuplicateAccountlessPersons,
  moveCompanionsToSection,
  personDisplayName,
  planPersonMerge,
  resolvePersonId,
  softDeletePerson,
  updatePerson,
  applyWeaponCategoryRule,
  weaponAllowedForCategory,
  type PersonDoc,
  type PersonMergeApplyResult,
  type PersonWritableFields,
  validatePersonFields,
} from './persons.ts';
import {
  getAllLookupLists,
  getLookupList,
  getLookupListInTransaction,
  saveLookupListInTransaction,
  uniqueLookupId,
  type LookupItem,
} from './lookup-lists.ts';
import { listEvents, getEvent, readSlugLock, writeSlugRelease, createEventUniqueSlug, updateEventUniqueSlug, eventSlug, findActiveSlugConflict, EventSlugConflictError, EVENT_SLUG_CONFLICT_MESSAGE, type EventDoc, type EventWithId, type EventWritableFields } from './events.ts';
import {
  listAllSignups,
  listSignupsForEvent,
  getSignup,
  saveSignup,
  setSkladkaStatus,
  type SignupDoc,
  type SignupWritableFields,
} from './signups.ts';
import { getGrantedRoles, getEffectiveRoles, satisfiesRole, requireRole, setGrantedRoles, listAllGrantedRoles, createRoleAuthorizer } from './roles.ts';
import { listDuesForYear, saveDues, getCharge, saveCharge, listExtraCharges, listAnnualYears, listExtraStatuses, listExtraStatusesOfPerson, EXTRA_STATUS_COLLECTION, getExtraStatus, saveExtraStatus, deleteExtraCharge, newAnnualChargeDoc, newExtraChargeDoc, applyExtraChargeFields, getPaymentInfo, savePaymentInfo, annualChargeId, type DuesChargeDoc, type ExtraChargeWritableFields, getDuesYearFee, saveDuesYearFee, type DuesYearFeeDoc, type DuesYearFeeWritableFields, getDues, normalizeDuesStatus, effectiveDuesStatus, effectiveWpisoweStatus, isDuesStatus, normalizeSkladkaStatus, type DuesStatus } from './dues.ts';
import { buildSharedFileDoc, saveFileInTransaction, deleteFileInTransaction, getFileInTransaction, listFiles, InvalidFileUrlError, type SharedFileDoc } from './files.ts';
import {
  buildEquipmentDoc,
  InvalidEquipmentError,
  saveEquipmentInTransaction,
  updateEquipmentInTransaction,
  deleteEquipmentInTransaction,
  getEquipmentInTransaction,
  listEquipment,
  listEquipmentIdsOwnedBy,
  releaseEquipmentToTeamInTransaction,
  keepEquipmentIdsStillOwnedBy,
  equipmentPhotos,
  withPhotoAdded,
  withMainPhoto,
  saveEquipmentPhotosInTransaction,
  type EquipmentDoc,
  type EquipmentPhoto,
} from './equipment.ts';
import { createGcsPhotoStorage, type PhotoStorage } from './storage.ts';
import {
  getEventEquipment,
  listEventEquipmentForEvent,
  saveEventEquipment,
} from './event-equipment.ts';

// Long enough to cover a large gallery uploaded over a flaky connection across several
// sittings, short enough that a lost/abandoned submission token doesn't stay valid forever.
// Deliberately longer than a single Google ID token's lifetime - the frontend re-authenticates
// mid-upload as needed (see dodaj-galerie.js's ensureFreshIdToken) rather than the two lifetimes
// being assumed to match.
const SUBMISSION_TTL_MS = 6 * 60 * 60 * 1000;

export interface ServerDeps {
  drive: DriveClient;
  github: GithubClient;
  // Starts the debounced refresh of the static people data after a public person/photo change
  // (people-sync.ts). Optional so tests that don't care can omit it; production always sets it.
  peopleSync?: PeopleSyncTrigger;
  // Lista Wyjazdowa's own document store (Task 1) - Firestore rather than a Sheet/Drive file,
  // since these routes read/write structured per-member records (member profile, equipment,
  // lookup lists) keyed by email, not a flat list a human edits directly.
  firestore: FirestoreLikeClient;
  // Keep request-scoped outbound HTTP calls injectable so tests cannot race with another test's
  // temporary global fetch mock. Production passes the platform fetch implementation once at
  // startup; routes never read a mutable global while a request is in flight.
  fetchImpl: typeof fetch;
  // Cookie-based (verifySessionRequest under the hood, KRKG-0036 Phase 1 cutover): verifies the
  // session cookie, re-checks the live general-kruki allowlist, and renews the cookie on `res`
  // if the sliding window is due. Returns the full SessionClaims (a superset of the old
  // VerifiedIdentity - existing `.email`/`.sub` usages are unaffected) so a *WithStepUp variant
  // can read `.reauthAt` without a second cookie verification.
  authenticate: (req: IncomingMessage, res: ServerResponse) => Promise<SessionClaims>;
  // Same, but also requires a fresh (<= reauthFreshnessWindowMs) real Google sign-in and forces
  // a live allowlist re-check bypassing its cache - for the one member-level action that's
  // step-up-gated per design-v2.md Phase 1 point 9: adding photos to a gallery the caller didn't
  // create (KRKG-0028's gap - requireExistingGalleryFolder never checked ownership).
  authenticateWithStepUp: (req: IncomingMessage, res: ServerResponse) => Promise<SessionClaims>;
  // Same cookie verification as `authenticate`, checked against a separate, smaller allowlist
  // (Task 1) - kept as its own function rather than a second parameter to `authenticate` so
  // route handlers can't accidentally mix the two up.
  authenticateAdmin: (req: IncomingMessage, res: ServerResponse) => Promise<SessionClaims>;
  // authenticateAdmin plus the step-up freshness + forced allowlist refresh described above -
  // required on every *mutating* admin route (the read-only admin/whoami|redirects|settings GETs
  // use plain authenticateAdmin, since there's no destructive side effect to gate; GET
  // /admin/people moved to authenticateAdminOrHovding, see handleAdminListPeople's comment).
  authenticateAdminWithStepUp: (req: IncomingMessage, res: ServerResponse) => Promise<SessionClaims>;
  // Same shape again, checked against the kruki Google Group's live membership (via an Apps
  // Script Web App, see createAppsScriptAllowlist) instead of a Sheet - gates the self-service
  // "Wrzucam swoje zdjęcie" flow in the Wojownicy section. No step-up variant: every route
  // gated by this creates/uploads-to-its-own-just-created folder, never someone else's.
  authenticateWojownicyUpload: (req: IncomingMessage, res: ServerResponse) => Promise<SessionClaims>;
  // KRKG-0049: admin-allowlist OR Firestore 'hovding'/'admin' role (see roles.ts's
  // createRoleAuthorizer and this file's anyOf()) - gates the "Zarządzanie ludźmi" page's people-
  // management actions (member list/transition/drive-folder/profile/weapons, lookup-lists) to a
  // hovding without giving them the rest of the admin panel. The Sheets backup sync and Google
  // Group sync check on that same page stay admin-only (handleAdminMembersSynchronize/
  // handleAdminMembersGroupSync use authenticateAdmin directly) - a hovding manages member
  // records but must not trigger that external infrastructure sync. Replaces the old Google-Group-
  // backed authenticateHovding (KRKG-0027, gated gallery deletion, never actually configured in
  // production) - galleries are plain-admin-gated now, see handleDeleteDriveGallery/handleUnregister.
  authenticateAdminOrHovding: (req: IncomingMessage, res: ServerResponse) => Promise<SessionClaims>;
  // authenticateAdminOrHovding plus step-up, for the mutating routes in that same set.
  authenticateAdminOrHovdingWithStepUp: (req: IncomingMessage, res: ServerResponse) => Promise<SessionClaims>;
  // Verifies a raw Google ID token (from POST /session/login's body, not an Authorization
  // header - that's the whole exchange this endpoint performs) against the same general kruki
  // allowlist as `authenticate`. Kept as its own dep function, matching the authenticate*
  // pattern above, rather than exposing the raw allowlist/OAuth client id on ServerDeps.
  authenticateSessionLogin: (idToken: string) => Promise<VerifiedIdentity>;
  // KRKG-0046: verifies only that a signed-in session exists - no allowlist check. Used by the
  // two membership endpoints (/membership/whoami, /membership/apply) that must be reachable by
  // any Google identity, member or not, since establishing membership is exactly their purpose.
  authenticateSessionOnly: (req: IncomingMessage, res: ServerResponse) => Promise<SessionClaims>;
  sessionSigningKeys: SessionSigningKey[];
  sessionSlidingWindowMs: number;
  sessionMaxLifetimeMs: number;
  reauthFreshnessWindowMs: number;
  submissionTokenSecret: string;
  driveParentFolderId: string;
  // Maps a doc "key" (the ?key= query param on GET /wojownicy-docs) to its Google Doc file ID -
  // see config.ts's wojownicyDocs for which keys currently exist.
  wojownicyDocs: Record<string, string>;
  allowedOrigin: string;
  maxFileBytes: number;
  maxFilesPerSubmission: number;
  allowedMimeTypes: string[];
  maxJsonBodyBytes: number;
  // How long a /galleries response is served from the in-process cache before the next
  // request triggers a fresh Drive listing. Bounds Drive API call volume to roughly
  // (site traffic / this TTL) regardless of how many visitors load the gallery list, instead
  // of one live Drive call per page view.
  galleriesCacheTtlMs: number;
  // The live email list behind `authenticate`/`authenticateWojownicyUpload` (both share one
  // allowlist - see productionDeps below), for GET /members/directory to enumerate: everyone
  // with site access, not just those who happen to have a members/{email} Firestore doc yet.
  listMemberEmails: () => Promise<string[]>;
  // KRKG-0065: the kruki Google Group's raw, unfiltered current membership (via the same
  // createAppsScriptAllowlist mechanism KRKG-0046 stopped using for authorization), for Zarządzanie
  // ludźmi's on-demand drift check against Firestore's active members - never used to gate access.
  listGroupEmails: () => Promise<string[]>;
  // KRKG-0046: Google Sheets disaster-recovery backup of the members collection. Never a runtime
  // fallback for authorization - see sheets.ts's SheetsClient doc comment.
  sheetsClient: SheetsClient;
  // E-mail notifications (notifications.ts/mailer.ts). A disabled mailer when GMAIL_* is unset.
  mailer: Mailer;
  // Push notifications (notifications.ts/pusher.ts). A disabled pusher when VAPID_* is unset.
  pusher: Pusher;
  // The /admin allowlist sheet's emails - "admin" recipients of registration notifications
  // alongside Firestore 'admin' grants (see resolveRegistrationRecipients).
  listAdminAllowlistEmails: () => Promise<string[]>;
  // KRKG-0050: Cloud Scheduler's own OIDC-authenticated service account, and the audience its
  // token must be issued for - see config.ts's matching comment. Both undefined until the
  // Scheduler job is separately provisioned (reconciler-runbook.md); the reconcile route fails
  // closed (503) rather than either booting unauthenticated or refusing to boot.
  auditReconcilerServiceAccountEmail?: string;
  auditReconcileAudience?: string;
  /** Enqueues the immutable event email snapshot; production uses the configured Cloud Tasks queue. */
  enqueueEventEmail?: (payload: EmailTaskPayload) => Promise<{ status: 'created' | 'already_exists'; taskName?: string }>;
  emailTaskServiceAccountEmail?: string;
  /** Injectable verifier for queued-email OIDC; production uses the same Google ID-token verifier as Scheduler. */
  verifyEventEmailTaskToken?: (token: string, audience: string, serviceAccountEmail: string) => Promise<void>;
  // Cloud Storage bucket for equipment photos (storage.ts). Undefined until the bucket is
  // provisioned (EQUIPMENT_PHOTOS_BUCKET unset) - the photo routes then fail closed with 503.
  equipmentPhotoStorage?: PhotoStorage;
}

type MutationMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** A Firestore route's reviewed set of canonical actions. */
export interface AuditedMutationRouteDescriptor<Actions extends readonly AuditAction[] = readonly AuditAction[]> {
  method: MutationMethod;
  path: string;
  actions: Actions;
}

function auditedRoute<const Actions extends readonly AuditAction[]>(
  method: MutationMethod,
  path: string,
  actions: Actions,
): AuditedMutationRouteDescriptor<Actions> {
  return { method, path, actions };
}

/**
 * Batch 2's Firestore-owned mutation inventory. A handler must use its own descriptor through
 * executeDeclaredAuditedMutation, so a typo or an action borrowed from another route fails
 * before either the business document or immutable evidence can be committed.
 */
export const AUDITED_MEMBER_MUTATION_ROUTES = {
  membershipApply: auditedRoute('POST', '/membership/apply', ['membership.application.submitted']),
  memberTransition: auditedRoute('POST', '/admin/members/transition', [
    'membership.status.approved',
    'membership.status.rejected',
    'membership.status.suspended',
    'membership.status.reactivated',
    'membership.status.removed',
  ]),
  memberDriveFolder: auditedRoute('PUT', '/admin/members/drive-folder', ['profile.drive_folder.changed']),
  memberProfile: auditedRoute('PUT', '/admin/members/profile', ['profile.member.updated']),
  memberWeapons: auditedRoute('PUT', '/admin/members/weapons', ['profile.member.updated']),
  roles: auditedRoute('PUT', '/admin/roles', ['role.granted', 'role.revoked', 'role.replaced']),
  tripMember: auditedRoute('PUT', '/lista-wyjazdowa/member', ['profile.member.updated']),
  tripProfile: auditedRoute('PUT', '/lista-wyjazdowa/profile', ['profile.member.updated']),
  eventCreate: auditedRoute('POST', '/lista-wyjazdowa/events', ['event.created']),
  eventUpdate: auditedRoute('PUT', '/lista-wyjazdowa/events', ['event.updated', 'event.cancelled', 'dues.event_fee.changed']),
  eventDelete: auditedRoute('DELETE', '/lista-wyjazdowa/events', ['event.deleted']),
  signup: auditedRoute('PUT', '/lista-wyjazdowa/signups', ['signup.created', 'signup.updated']),
  eventEquipment: auditedRoute('PUT', '/lista-wyjazdowa/event-equipment', ['equipment.event_going.changed']),
  // KRKG-0087: the accountless-person record routes.
  personCreate: auditedRoute('POST', '/lista-wyjazdowa/persons', ['person.created']),
  personUpdate: auditedRoute('PUT', '/lista-wyjazdowa/persons', ['person.updated']),
  personDelete: auditedRoute('DELETE', '/lista-wyjazdowa/persons', ['person.deleted']),
  personPurge: auditedRoute('DELETE', '/lista-wyjazdowa/persons/permanent', ['person.purged']),
  personOwner: auditedRoute('PUT', '/lista-wyjazdowa/persons/owner', ['person.detached']),
  personAccount: auditedRoute('PUT', '/lista-wyjazdowa/persons/account', ['person.merged']),
  quickAdd: auditedRoute('POST', '/lista-wyjazdowa/signups/quick-add', ['person.created', 'signup.created', 'signup.updated']),
  signupFee: auditedRoute('PUT', '/lista-wyjazdowa/signups/skladka', ['dues.event_fee.changed']),
  entryFee: auditedRoute('PUT', '/lista-wyjazdowa/wpisowe', ['dues.entry_fee.changed']),
  annualDues: auditedRoute('PUT', '/lista-wyjazdowa/dues', ['dues.annual.changed']),
  yearFee: auditedRoute('PUT', '/lista-wyjazdowa/dues/year-fee', ['dues.year_fee.changed']),
  chargeCreate: auditedRoute('POST', '/lista-wyjazdowa/dues/charges', ['dues.charge.created']),
  chargeUpdate: auditedRoute('PUT', '/lista-wyjazdowa/dues/charges', ['dues.charge.updated']),
  chargeDelete: auditedRoute('DELETE', '/lista-wyjazdowa/dues/charges', ['dues.charge.deleted']),
  extraStatus: auditedRoute('PUT', '/lista-wyjazdowa/dues/extra', ['dues.extra.changed']),
  paymentInfo: auditedRoute('PUT', '/lista-wyjazdowa/dues/payment-info', ['dues.payment_info.changed']),
  filesAdd: auditedRoute('POST', '/files', ['file.added']),
  filesDelete: auditedRoute('DELETE', '/files', ['file.deleted']),
  equipmentAdd: auditedRoute('POST', '/equipment', ['equipment.added']),
  equipmentUpdate: auditedRoute('PUT', '/equipment', ['equipment.updated']),
  equipmentDelete: auditedRoute('DELETE', '/equipment', ['equipment.deleted']),
  equipmentPhotoAdd: auditedRoute('POST', '/equipment/photos', ['equipment.updated']),
  equipmentPhotoDelete: auditedRoute('DELETE', '/equipment/photos', ['equipment.updated']),
  equipmentPhotoMain: auditedRoute('PUT', '/equipment/photos/main', ['equipment.updated']),
  equipmentGroupAdd: auditedRoute('POST', '/equipment/groups', ['equipment.group.added']),
  equipmentGroupUpdate: auditedRoute('PUT', '/equipment/groups', ['equipment.group.updated']),
  equipmentGroupDelete: auditedRoute('DELETE', '/equipment/groups', ['equipment.group.deleted']),
  equipmentCategoryAdd: auditedRoute('POST', '/equipment/categories', ['equipment.category.added']),
  equipmentCategoryUpdate: auditedRoute('PUT', '/equipment/categories', ['equipment.category.updated']),
  equipmentCategoryDelete: auditedRoute('DELETE', '/equipment/categories', ['equipment.category.deleted']),
  notificationSettings: auditedRoute('PUT', '/admin/settings/notifications', ['site.settings.updated']),
  notificationPreferences: auditedRoute('PUT', '/profile/notifications', ['profile.notifications.updated']),
  pushSubscriptionAdd: auditedRoute('POST', '/profile/notifications/push', ['profile.notifications.updated']),
  pushSubscriptionRemove: auditedRoute('DELETE', '/profile/notifications/push', ['profile.notifications.updated']),
} as const;

export const AUDITED_MEMBER_MUTATION_ROUTE_DESCRIPTORS = Object.values(AUDITED_MEMBER_MUTATION_ROUTES);

/** Returns the descriptor only for a Batch-2 Firestore mutation route. */
export function findAuditedMemberMutationRoute(method: string, path: string): AuditedMutationRouteDescriptor | undefined {
  return AUDITED_MEMBER_MUTATION_ROUTE_DESCRIPTORS.find(route => route.method === method && route.path === path);
}

/** The audit input forms a declared route accepts; `afterResult` covers a diff known only after the write. */
type DeclaredAuditInput<T> =
  | Omit<CanonicalAuditEventInput, 'action'>
  | readonly Omit<CanonicalAuditEventInput, 'action'>[]
  | ((tx: FirestoreTransaction) => Promise<Omit<CanonicalAuditEventInput, 'action'> | readonly Omit<CanonicalAuditEventInput, 'action'>[]>)
  | {
      afterResult: (
        tx: FirestoreTransaction,
        result: T,
      ) => Promise<Omit<CanonicalAuditEventInput, 'action'> | readonly Omit<CanonicalAuditEventInput, 'action'>[]>;
    };

function isDeclaredAuditInputAfterResult<T>(
  input: DeclaredAuditInput<T>,
): input is Extract<DeclaredAuditInput<T>, { afterResult: unknown }> {
  return typeof input === 'object' && input !== null && !Array.isArray(input) && 'afterResult' in input;
}

async function executeDeclaredAuditedMutation<T, Actions extends readonly AuditAction[]>(
  deps: ServerDeps,
  descriptor: AuditedMutationRouteDescriptor<Actions>,
  action: Actions[number] | readonly Actions[number][],
  input: DeclaredAuditInput<T>,
  mutation: (tx: FirestoreTransaction) => Promise<T>,
): ReturnType<typeof executeAuditedFirestoreMutation<T>> {
  const actions = Array.isArray(action) ? action : [action];
  if (actions.some(candidate => !(descriptor.actions as readonly AuditAction[]).includes(candidate))) {
    throw new Error(`Undeclared audit action for ${descriptor.method} ${descriptor.path}.`);
  }
  const addActions = (
    resolved: Omit<CanonicalAuditEventInput, 'action'> | readonly Omit<CanonicalAuditEventInput, 'action'>[],
  ) => {
    const inputs = Array.isArray(resolved) ? resolved : [resolved];
    if (inputs.length !== actions.length) throw new Error(`Audit input count does not match actions for ${descriptor.method} ${descriptor.path}.`);
    return inputs.map((auditInput, index) => ({ action: actions[index], ...auditInput }));
  };
  let withAction: CanonicalAuditEventInput | readonly CanonicalAuditEventInput[] | CanonicalAuditEventInputFactory | CanonicalAuditEventInputAfterResult<T>;
  if (typeof input === 'function') {
    withAction = async (tx: FirestoreTransaction) => addActions(await input(tx));
  } else if (isDeclaredAuditInputAfterResult(input)) {
    withAction = { afterResult: async (tx, result) => addActions(await input.afterResult(tx, result)) };
  } else {
    withAction = addActions(input);
  }
  return executeAuditedFirestoreMutation(deps.firestore, withAction, mutation);
}

// Per-folder exact file-count reservation, in-process. This is what actually enforces
// maxFilesPerSubmission under concurrency - it is only correct because Cloud Run runs a
// single instance (Task 9's --max-instances=1), which makes this module-level state
// authoritative for the whole service, not just one of several replicas. A per-folder async
// lock serializes the check-and-increment (not the slow upload itself) so concurrent requests
// to the SAME folder can't both read a stale count before either has incremented it - the
// earlier version of this check subtracted a fixed margin instead and trusted the frontend's
// own upload concurrency as if that were an enforceable boundary, which it wasn't: nothing
// stops a valid caller from issuing far more concurrent requests directly.
const activeSubmissionCounts = new Map<string, number>();
// The files (fileKeyFor keys) that were part of the listing a folder's counter started from - see
// releaseSlotOfMissingFile.
const countedListingKeys = new Map<string, Set<string>>();
// Keyed by plain folderId for reserveUploadSlot's own lock, and by a more specific
// `dup:<folderId>:<name>:<size>:<mtime>` key for the per-file dedupe lock further below - an
// unbounded key space (one entry per photo ever uploaded, for the lifetime of a long-lived Cloud
// Run instance) unless each entry is removed once it's no longer needed, which is exactly what
// the cleanup at the end of withFolderLock does.
const folderLocks = new Map<string, Promise<unknown>>();

function withFolderLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = folderLocks.get(key) ?? Promise.resolve();
  const next = previous.then(fn, fn);
  const queued = next.then(
    () => undefined,
    () => undefined,
  );
  folderLocks.set(key, queued);
  // Only removed if this is still the most recently queued entry for `key` - a call made while
  // this one was in flight would have already replaced it with its own, still-pending entry,
  // which must be left alone.
  queued.then(() => {
    if (folderLocks.get(key) === queued) {
      folderLocks.delete(key);
    }
  });
  return next;
}

export function getFolderLockKeyCountForTests(): number {
  return folderLocks.size;
}

// Reserves one slot for folderId if the folder is under the cap, seeding the counter from a
// real Drive listing the first time this instance sees the folder (so a submission resumed
// after an instance restart doesn't under-count files already uploaded before the restart).
async function reserveUploadSlot(
  drive: DriveClient,
  folderId: string,
  maxFilesPerSubmission: number,
): Promise<boolean> {
  return withFolderLock(folderId, async () => {
    let current = activeSubmissionCounts.get(folderId);
    if (current === undefined) {
      const existingKeys = await listFolderFileKeys(drive, folderId);
      current = existingKeys.length;
      countedListingKeys.set(folderId, new Set(existingKeys));
    }
    if (current >= maxFilesPerSubmission) {
      activeSubmissionCounts.set(folderId, current);
      return false;
    }
    activeSubmissionCounts.set(folderId, current + 1);
    return true;
  });
}

// Releases a slot reserved by reserveUploadSlot when the upload it was reserved for ultimately
// fails, so a legitimate retry for the same folder isn't blocked by someone else's failure.
function releaseUploadSlot(folderId: string): void {
  const current = activeSubmissionCounts.get(folderId);
  if (current !== undefined && current > 0) {
    activeSubmissionCounts.set(folderId, current - 1);
  }
}

// Releases the slot of a file that has since been deleted or moved out of the folder, so it can be
// added again even when the folder was full. A file uploaded by this instance always holds a slot;
// one only seen in a listing holds a slot only if the counter started from a listing that had it.
// Uses reserveUploadSlot's lock, so a counter that is just being started is complete by then.
async function releaseSlotOfMissingFile(folderId: string, key: string, uploadedId: string | null): Promise<void> {
  await withFolderLock(folderId, async () => {
    if (uploadedId !== null || countedListingKeys.get(folderId)?.delete(key)) {
      releaseUploadSlot(folderId);
    }
  });
}

// Same in-process, single-instance approach as activeSubmissionCounts above, this time tracking
// exact (name, size, original-mtime) triples already in the folder - so an upload of a file
// that's already there can be skipped outright, without ever reading its body. /status already
// does an equivalent check client-side, but only within one submission the browser still
// remembers via localStorage; this closes the same gap server-side for every other case too (a
// second submission with no local upload-state - a different device, cleared storage, or someone
// re-selecting the same files) - Drive itself happily keeps two files with an identical name, so
// without this a repeat submission would just double every photo it repeats.
//
// EXPLICIT SCOPE DECISION: identity here is metadata (name, size, and the source file's own
// last-modified time - see uploadFileStream's originalModifiedMs), never the file's actual
// bytes. Two genuinely different files could in theory share all three and get de-duplicated
// wrongly; reading/hashing every uploaded file's content to rule that out was considered and
// rejected as too costly for what this guards against (accidental re-submission of the same
// batch), not a security boundary. If that trade-off ever stops being acceptable, a content hash
// is the fix - not a fourth metadata field.
//
// KRKG-0108 (batch 4 review): the name compared here is the one sanitizeUploadFileName produces,
// which can map two different original names to the same stored name (stripping a leading "!",
// or correcting a mismatched extension) - widening the above-accepted collision window slightly
// further, on top of an already-accepted risk. Real camera filenames are essentially never
// changed by sanitization (they don't start with "."/"!" and their extension already matches
// their format), so this only matters for the same deliberately-crafted or mislabeled inputs
// sanitization exists to normalize in the first place - not treated as worth a fifth field on
// top of the trade-off already made above.
//
// Maps each key to the Drive id of the file this instance uploaded, or to null for a file it has
// only seen in a folder listing. Photos are deleted directly in Drive, so an entry is a hint that
// isKnownFileStillInDrive confirms before an upload is skipped.
const folderKnownFileKeys = new Map<string, Map<string, string | null>>();

// modifiedMs is the source file's own last-modified time in epoch ms (undefined when the client
// or a pre-existing Drive file doesn't have one) - rounded to whole seconds since Drive doesn't
// guarantee to echo back the exact millisecond it was given.
function fileKeyFor(name: string, size: number, modifiedMs: number | undefined): string {
  const modifiedPart = modifiedMs !== undefined ? `:${Math.floor(modifiedMs / 1000)}` : '';
  return `${name}:${size}${modifiedPart}`;
}

async function listFolderFileKeys(drive: DriveClient, folderId: string): Promise<string[]> {
  const files = await drive.listFiles(folderId);
  return files.map(f => fileKeyFor(f.name, f.size, f.modifiedTime ? Date.parse(f.modifiedTime) : undefined));
}

// A file uploaded by this instance is looked up by id (folderExists works for any Drive item),
// because a listing made right after an upload may not include it yet - a quick retry of the same
// upload would then add a second copy. A file renamed in Drive still counts as present.
async function isKnownFileStillInDrive(drive: DriveClient, folderId: string, key: string, uploadedId: string | null): Promise<boolean> {
  if (uploadedId !== null) {
    return (await drive.folderExists(uploadedId)) && (await drive.getFolderParentId(uploadedId)) === folderId;
  }
  return (await listFolderFileKeys(drive, folderId)).includes(key);
}

function setCors(res: ServerResponse, allowedOrigin: string): void {
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Submission-Token');
  // Required for the browser to send/receive the session cookie on a credentials: "include"
  // fetch from www.kruki.org to api.kruki.org (cross-origin, though same-site) - safe alongside
  // an exact single origin above, never a wildcard (the spec forbids combining the two anyway).
  res.setHeader('Access-Control-Allow-Credentials', 'true');
}

// __Host- is a browser-enforced guarantee that this cookie can only have been set by this exact
// host over HTTPS with Path=/ and no Domain attribute - see design-v2.md Phase 1 point 5 for why
// that's preferable to a broader Domain=kruki.org cookie. SameSite=Lax rather than Strict: same-
// site fetches (www.kruki.org -> api.kruki.org) get the cookie either way since only genuinely
// cross-site requests are restricted, and Lax also covers a top-level navigation landing here.
const SESSION_COOKIE_NAME = '__Host-session';

function setSessionCookie(res: ServerResponse, token: string, maxAgeMs: number): void {
  const maxAgeSeconds = Math.max(0, Math.floor(maxAgeMs / 1000));
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`);
}

function clearSessionCookie(res: ServerResponse): void {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
}

// CSRF defense for cookie-authenticated endpoints (design-v2.md "CSRF - one mandatory rule").
// Applied here first, since /session/login and /session/logout are the only endpoints that
// set/clear the session cookie so far - a request authenticated by a bearer header an
// attacker's page can neither read nor attach isn't CSRF-exploitable the way an auto-sent
// cookie is, so the rest of the state-changing routes only need this once they move off
// bearer-token auth onto the cookie (batch 4/5). A cross-origin POST with a CORS-safelisted
// Content-Type (e.g. text/plain) never triggers a preflight, so CORS alone does not block it -
// this is a separate, mandatory check, not redundant with setCors above.
function requireAllowedOrigin(req: IncomingMessage, allowedOrigin: string): void {
  const origin = req.headers.origin;
  // Neither endpoint this guards is ever meant to be reached by a top-level navigation or
  // classic form submit (both are fetch() calls from the frontend's own JS, which always sends
  // Origin on a state-changing request) - fail closed on a missing header rather than treat it
  // as same-origin.
  if (!origin || origin !== allowedOrigin) {
    throw new AuthError('Żądanie z niedozwolonego źródła.', 403);
  }
}

export function readSessionCookie(req: IncomingMessage): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === SESSION_COOKIE_NAME) {
      return part.slice(eq + 1).trim();
    }
  }
  return null;
}

export interface SessionVerifyConfig {
  sessionSigningKeys: SessionSigningKey[];
  sessionSlidingWindowMs: number;
  sessionMaxLifetimeMs: number;
}

// The cookie-based counterpart to auth.ts's verifyUploader: verify identity from the session
// cookie, apply the same live allowlist check every bearer-token route already does today, and
// only then renew the cookie on the response if the sliding window is due (design-v2.md Phase 1
// point 7-8) - in that order deliberately, so a revoked member's 403 never carries an extended
// Set-Cookie alongside it. Not yet wired into ServerDeps or the route dispatch - this is the
// composition a route handler will call once the Phase 1 cutover replaces authenticate*
// (KRKG-0036), built and tested standalone first like every earlier Phase 1 piece.
//
// Generalizes the list-shaped SheetAllowlist for callers that only need an authorization
// decision for one identity, not the full list - specifically so a single-document Firestore
// read (createFirestoreMemberAuthorizer, KRKG-0046) doesn't have to pretend to be a "fetch
// everyone" source just to fit the old shape. verifySessionRequest/withStepUp take this instead
// of SheetAllowlist directly.
export interface Authorizer {
  authorize(identity: { sub: string; email: string }, options?: { forceRefresh?: boolean }): Promise<void>;
}

// Adapts an existing list-shaped SheetAllowlist (the Sheet CSV / Apps Script Group sources) into
// an Authorizer - unchanged behavior for authenticateAdmin, which only has a "fetch the whole
// list" source to work with (a Sheet export).
export function fromAllowlist(allowlist: SheetAllowlist): Authorizer {
  return {
    async authorize(identity, options) {
      const allowedEmails = await allowlist.getEmails(options);
      checkAllowlist(identity, allowedEmails);
    },
  };
}

// KRKG-0049: succeeds if ANY of the given Authorizers succeeds (e.g. admin-allowlist OR Firestore
// 'hovding' role for authenticateAdminOrHovding), trying each in order and rejecting only
// once every one has - the error surfaced is the last one's, an arbitrary but harmless choice
// since none of today's callers inspect the message beyond its 4xx status.
export function anyOf(...authorizers: Authorizer[]): Authorizer {
  return {
    async authorize(identity, options) {
      let lastError: unknown;
      for (const authorizer of authorizers) {
        try {
          await authorizer.authorize(identity, options);
          return;
        } catch (err) {
          lastError = err;
        }
      }
      throw lastError;
    },
  };
}

// Returns the full SessionClaims (a superset of VerifiedIdentity) rather than narrowing to
// {sub, email), so a caller that also needs the step-up guard (checkReauthFreshness, from
// session.ts) has reauthAt available without a second cookie read/verify.
export async function verifySessionRequest(
  req: IncomingMessage,
  res: ServerResponse,
  config: SessionVerifyConfig,
  authorizer: Authorizer,
  options: { forceRefresh?: boolean } = {},
): Promise<SessionClaims> {
  const token = readSessionCookie(req);
  if (!token) {
    throw new AuthError('Brak sesji. Zaloguj się ponownie.', 401);
  }
  const now = Date.now();
  const claims = verifySessionToken(token, config.sessionSigningKeys, now, config.sessionMaxLifetimeMs);
  // Authorization before renewal, deliberately: a revoked member must not receive an extended
  // Set-Cookie on the very same 403 that rejects them.
  await authorizer.authorize({ sub: claims.sub, email: claims.email }, options);
  const renewed = maybeRenewSessionToken(claims, config.sessionSigningKeys[0], now, config.sessionSlidingWindowMs, config.sessionMaxLifetimeMs);
  if (renewed) {
    setSessionCookie(res, renewed.token, renewed.exp - now);
  }
  return claims;
}

// Verifies only that a signed, unexpired session cookie exists - no allowlist check at all.
// Deliberately NOT built by delegating into verifySessionRequest with an always-true allowlist:
// verifySessionRequest's ordering (authorize-then-renew) exists specifically so a revoked
// member's 403 never carries an extended Set-Cookie - that invariant doesn't apply here since
// there's nothing to authorize, so this renews unconditionally. Used only by the two KRKG-0046
// membership endpoints reachable by a not-yet-approved applicant.
export async function verifySessionOnly(
  req: IncomingMessage,
  res: ServerResponse,
  config: SessionVerifyConfig,
): Promise<SessionClaims> {
  const token = readSessionCookie(req);
  if (!token) {
    throw new AuthError('Brak sesji. Zaloguj się ponownie.', 401);
  }
  const now = Date.now();
  const claims = verifySessionToken(token, config.sessionSigningKeys, now, config.sessionMaxLifetimeMs);
  const renewed = maybeRenewSessionToken(claims, config.sessionSigningKeys[0], now, config.sessionSlidingWindowMs, config.sessionMaxLifetimeMs);
  if (renewed) {
    setSessionCookie(res, renewed.token, renewed.exp - now);
  }
  return claims;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

// Every /*whoami endpoint's response shape - name/picture included whenever the identity has
// them so the frontend's nav avatar (previously read straight off the locally-decoded Google
// JWT) has something to render from a page-load session check too, now that there's no
// client-readable token to decode any of this from directly.
function identityResponseBody(identity: { email: string; name?: string; picture?: string }): Record<string, string> {
  return {
    email: identity.email,
    ...(identity.name ? { name: identity.name } : {}),
    ...(identity.picture ? { picture: identity.picture } : {}),
  };
}

async function readJsonBody<T>(req: IncomingMessage, maxBytes: number): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += (chunk as Buffer).length;
    if (total > maxBytes) {
      throw new AuthError(`Treść żądania przekracza maksymalny dozwolony rozmiar (${maxBytes} B).`, 413);
    }
    chunks.push(chunk as Buffer);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AuthError('Nieprawidłowa treść żądania.', 400);
  }
  // Every endpoint reads named fields from its body, so anything but an object is a caller error.
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AuthError('Nieprawidłowa treść żądania.', 400);
  }
  return body as T;
}

function requireSubmissionToken(req: IncomingMessage): string {
  const header = req.headers['x-submission-token'];
  const token = Array.isArray(header) ? header[0] : header;
  if (!token) throw new AuthError('Brak nagłówka X-Submission-Token.', 401);
  return token;
}

function requireAllowedMimeType(mimeType: string, allowedMimeTypes: string[]): void {
  if (!allowedMimeTypes.includes(mimeType)) {
    throw new AuthError(`Niedozwolony typ pliku: ${mimeType}.`, 400);
  }
}

const UPLOAD_MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

function extensionForMimeType(mimeType: string): string {
  return UPLOAD_MIME_EXTENSIONS[mimeType] ?? 'jpg';
}

// KRKG-0108: a decoded upload filename is used verbatim as the Drive file's name, in the same
// folder that also holds this service's own metadata files (MANIFEST_FILE_NAME, .uploads.json,
// .owner-email, .in-memoriam, Opis.txt - every one of them either starts with "." or, for
// Opis.txt, has no image extension) and this project's own "!"-prefix main-photo convention -
// findFileIdByName's exact-name lookup and the main-photo sort both take the first match, so a
// photo named like one of those, or given a leading "!", could shadow a metadata lookup or fake
// being the main photo. Sanitizes rather than rejects, so no legitimate phone camera filename
// starts failing: strips path separators/control characters and any leading "."/"!" (removing
// the exact-name collision), caps the length, and forces an extension that matches the mime type
// this upload was already validated against (deps.allowedMimeTypes is image-only) - appending one
// if missing, replacing it if it names something else. Since the result always ends in a real
// image extension, it can never equal any reserved name (.json/.txt/no extension at all) even
// without checking the exact strings. A name that becomes empty after stripping falls back to
// "foto".
const UPLOAD_FILE_NAME_MAX_LENGTH = 150;

function sanitizeUploadFileName(rawName: string, mimeType: string): string {
  const cleaned = rawName
    .replace(/[/\\]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/^[.!]+/, '');
  const ext = extensionForMimeType(mimeType);
  const dotIndex = cleaned.lastIndexOf('.');
  const stem = (dotIndex > 0 ? cleaned.slice(0, dotIndex) : cleaned).slice(0, UPLOAD_FILE_NAME_MAX_LENGTH) || 'foto';
  // Case preserved (not forced to lowercase) when it already matches - "IMG_1234.HEIC" stays
  // exactly that, only a name that actually needs correcting is touched.
  const currentExt = dotIndex > 0 ? cleaned.slice(dotIndex + 1) : '';
  const currentExtLower = currentExt.toLowerCase();
  const currentExtAsMime = `image/${currentExtLower === 'jpg' ? 'jpeg' : currentExtLower}`;
  const matchesMimeExt = currentExt !== '' && (currentExtLower === ext || mimeTypesEquivalent(currentExtAsMime, mimeType));
  return `${stem}.${matchesMimeExt ? currentExt : ext}`;
}

// Discards a request body nothing is going to read (the duplicate-upload skip path below never
// calls validatedUploadStream) - without this, the still-incoming bytes sit unread on the
// connection, which can retain buffered data and stall reuse of a keep-alive socket under
// repeated duplicate uploads.
function drainRequestBody(req: IncomingMessage): Promise<void> {
  return new Promise((resolve, reject) => {
    req.on('data', () => {});
    req.on('end', resolve);
    req.on('error', reject);
    req.resume();
  });
}

// Reads the request stream, sniffs the first bytes against the declared MIME type before
// forwarding anything, and aborts as soon as more than maxBytes have been read - so an
// oversized or mislabeled file is rejected mid-stream, never fully buffered or written to Drive.
async function* validatedUploadStream(
  req: IncomingMessage,
  maxBytes: number,
  declaredMimeType: string,
): AsyncGenerator<Buffer> {
  const iterator = req[Symbol.asyncIterator]();
  let peek = Buffer.alloc(0);
  let total = 0;
  let done = false;

  while (peek.length < SNIFF_BYTES && !done) {
    const next = await iterator.next();
    done = Boolean(next.done);
    if (next.value) {
      const chunk = next.value as Buffer;
      total += chunk.length;
      if (total > maxBytes) {
        throw new AuthError(`Plik przekracza maksymalny dozwolony rozmiar (${Math.floor(maxBytes / 1024 / 1024)} MB).`, 413);
      }
      peek = Buffer.concat([peek, chunk]);
    }
  }

  const sniffed = sniffImageMimeType(peek);
  if (!sniffed || !mimeTypesEquivalent(sniffed, declaredMimeType)) {
    throw new AuthError('Zawartość pliku nie pasuje do zadeklarowanego typu obrazu.', 400);
  }

  yield peek;

  while (!done) {
    const next = await iterator.next();
    done = Boolean(next.done);
    if (next.value) {
      const chunk = next.value as Buffer;
      total += chunk.length;
      if (total > maxBytes) {
        throw new AuthError(`Plik przekracza maksymalny dozwolony rozmiar (${Math.floor(maxBytes / 1024 / 1024)} MB).`, 413);
      }
      yield chunk;
    }
  }
}

async function handleListFiles(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const [files, grantedRoles] = await Promise.all([
    listFiles(deps.firestore),
    getEffectiveRoles(deps.firestore, identity.email),
  ]);
  const canDeleteAny = satisfiesRole(grantedRoles, 'hovding');
  const email = identity.email.toLowerCase();
  sendJson(res, 200, {
    files: files.map(file => ({ ...file, canDelete: canDeleteAny || file.addedByEmail === email })),
  });
}

async function handleAddFile(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const body = await readJsonBody<{ url?: unknown; description?: unknown }>(req, deps.maxJsonBodyBytes);
  if (typeof body.url !== 'string' || !body.url.trim()) throw new AuthError('Podaj adres URL.', 400);
  const description = optionalTrimmedString(body.description, 2000, 'Opis może mieć najwyżej 2000 znaków.') ?? '';
  let doc: SharedFileDoc;
  try {
    doc = await buildSharedFileDoc({ url: body.url.trim(), description }, identity.email, deps.fetchImpl);
  } catch (err) {
    if (err instanceof InvalidFileUrlError) throw new AuthError(err.message, 400);
    throw err;
  }
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.filesAdd,
    'file.added',
    {
      actor: { email: identity.email },
      resource: { kind: 'file', key: `file:${doc.id}`, display: doc.name },
      changes: [
        { field: 'name', after: doc.name },
        { field: 'url', after: doc.url },
        { field: 'description', after: doc.description },
        { field: 'docType', after: doc.docType },
      ],
    },
    async tx => {
      await saveFileInTransaction(tx, doc);
      return doc;
    },
  );
  sendJson(res, 200, { file: result });
}

// KRKG-0076 P2 fix (external delegated review, Codex gpt-5.6-terra): the file read and the
// owner-vs-hovding decision run INSIDE the same transaction that writes the audit event (via
// executeDeclaredAuditedMutation's CanonicalAuditEventInputFactory form), not before it. Two
// concurrent deletes of the same file could otherwise both pass a pre-transaction read/auth check
// and both commit a full file.deleted audit event, even though the race loser's actual deleteDoc
// was a no-op against an already-gone document - a false audit record. Reading tx.getDoc inside
// the transaction means the loser's read returns null and the whole transaction aborts with 404
// before any write happens. Role eligibility (getEffectiveRoles/satisfiesRole) stays a
// pre-transaction read on purpose - roles aren't part of this race, see design.md's "Odwrócone po
// recenzji Batchy 1-2" section for the full reasoning behind this reversal.
async function handleDeleteFile(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const id = url.searchParams.get('id');
  if (!id) throw new AuthError('Brak id.', 400);
  const grantedRoles = await getEffectiveRoles(deps.firestore, identity.email);
  const canDeleteAny = satisfiesRole(grantedRoles, 'hovding');
  const email = identity.email.toLowerCase();
  await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.filesDelete,
    'file.deleted',
    async tx => {
      const file = await getFileInTransaction(tx, id);
      if (!file) throw new AuthError('Plik nie istnieje.', 404);
      if (file.addedByEmail !== email && !canDeleteAny) {
        throw new AuthError('Brak uprawnień do tej operacji.', 403);
      }
      return {
        actor: { email: identity.email },
        resource: { kind: 'file', key: `file:${id}`, display: file.name },
        changes: [
          { field: 'name', before: file.name },
          { field: 'url', before: file.url },
          { field: 'description', before: file.description },
          { field: 'docType', before: file.docType },
        ],
      };
    },
    async tx => deleteFileInTransaction(tx, id),
  );
  sendJson(res, 200, { ok: true });
}

// KRKG-0096: camp-equipment inventory (namiot/wiata). Every member may add, edit, or delete any
// item (a shared club inventory, not a personal one) - canEdit/canDelete are always true on the
// list response, kept as fields rather than a flat array so a later batch can tighten this per-role
// without a response-shape change.
async function handleListEquipment(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  await deps.authenticate(req, res);
  const equipment = await listEquipment(deps.firestore);
  const canViewAccountAudit = await isPersonManager(req, res, deps);
  sendJson(res, 200, {
    canViewAccountAudit,
    equipment: equipment.map((item) => ({ ...item, canEdit: true, canDelete: true, canViewAccountAudit })),
  });
}

// Drużynowy equipment carries its own section; prywatny equipment always stores null and follows
// its owner's current section (sprzet-obozowy.js/wyjazd.js resolve it from the roster). A
// sectionId sent for a prywatny item (e.g. by a page cached from before this change) is ignored
// rather than rejected, so such a client keeps working.
function readEquipmentSectionId(body: Record<string, unknown>, belongsToPersonId: string | null): string | null {
  if (belongsToPersonId !== null) return null;
  return requireTrimmedString(body.sectionId, LW_MAX_NAME_LENGTH, 'Sekcja jest wymagana.');
}

// Referential validation shared by handleAddEquipment/handleUpdateEquipment - design.md §5's
// "categoryId i sectionId wymagane i muszą istnieć w odpowiednich lookup listach" requirement,
// checked the same way parseMemberWritableFields/handleListaWyjazdowaPutProfile validate
// sectionId/weaponIds: requireKnownLookupId accepts a retired item already in use, so editing an
// old item whose category/section has since been retired does not break. belongsToPersonId, when
// given, must resolve to a live member (checked against the same allowlist
// handleListaWyjazdowaPutSignup uses) or a non-deleted person - resolvePersonWriteTarget already
// implements exactly that resolution for the signup route, so it is reused here rather than
// duplicating person/member resolution logic.
async function validateEquipmentReferences(
  deps: ServerDeps,
  categoryId: string,
  sectionId: string | null,
  belongsToPersonId: string | null,
): Promise<void> {
  const lookupLists = await getAllLookupLists(deps.firestore);
  requireKnownLookupId(lookupLists.equipmentCategories, categoryId, 'Wybrana kategoria nie istnieje.');
  if (sectionId !== null) requireKnownLookupId(lookupLists.sections, sectionId, 'Wybrana sekcja nie istnieje.');
  if (belongsToPersonId !== null) {
    const target = await resolvePersonWriteTarget(deps, belongsToPersonId);
    if (!target.accountless) {
      const allowedEmails = await deps.listMemberEmails();
      if (!allowedEmails.includes(target.personId)) throw new AuthError('Nie znaleziono takiego członka.', 404);
    }
  }
}

async function handleAddEquipment(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const categoryId = requireTrimmedString(body.categoryId, LW_MAX_NAME_LENGTH, 'Kategoria jest wymagana.');
  const description = optionalTrimmedString(body.description, LW_MAX_DESCRIPTION_LENGTH, 'Opis może mieć najwyżej 500 znaków.') ?? '';
  const belongsToPersonId = body.belongsToPersonId == null ? null : requireTrimmedString(body.belongsToPersonId, LW_MAX_NAME_LENGTH, 'Nieprawidłowy właściciel.');
  const sectionId = readEquipmentSectionId(body, belongsToPersonId);
  await validateEquipmentReferences(deps, categoryId, sectionId, belongsToPersonId);
  let doc: EquipmentDoc;
  try {
    doc = buildEquipmentDoc({ categoryId, sectionId, description, belongsToPersonId }, identity.email);
  } catch (err) {
    if (err instanceof InvalidEquipmentError) throw new AuthError(err.message, 400);
    throw err;
  }
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.equipmentAdd,
    'equipment.added',
    {
      actor: { email: identity.email },
      resource: { kind: 'equipment', key: `equipment:${doc.id}`, display: doc.description || doc.categoryId },
      changes: [
        { field: 'categoryId', after: doc.categoryId },
        { field: 'sectionId', after: doc.sectionId },
        { field: 'belongsToPersonId', after: doc.belongsToPersonId },
        { field: 'description', after: doc.description },
      ],
    },
    async (tx) => {
      await saveEquipmentInTransaction(tx, doc);
      return doc;
    },
  );
  sendJson(res, 200, { equipment: result });
}

async function handleUpdateEquipment(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const id = url.searchParams.get('id');
  if (!id) throw new AuthError('Brak id.', 400);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const categoryId = requireTrimmedString(body.categoryId, LW_MAX_NAME_LENGTH, 'Kategoria jest wymagana.');
  const description = optionalTrimmedString(body.description, LW_MAX_DESCRIPTION_LENGTH, 'Opis może mieć najwyżej 500 znaków.') ?? '';
  const belongsToPersonId = body.belongsToPersonId == null ? null : requireTrimmedString(body.belongsToPersonId, LW_MAX_NAME_LENGTH, 'Nieprawidłowy właściciel.');
  const sectionId = readEquipmentSectionId(body, belongsToPersonId);
  await validateEquipmentReferences(deps, categoryId, sectionId, belongsToPersonId);
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.equipmentUpdate,
    'equipment.updated',
    {
      // Which fields actually changed is only known after the write runs (same reasoning as
      // handlePersonAccount's person.merged call, server.ts:3334-3363) - the mutation below returns
      // both existing and updated so this factory can diff them without a second Firestore read.
      afterResult: async (_tx, { existing, updated }: { existing: EquipmentDoc; updated: EquipmentDoc }) => ({
        actor: { email: identity.email },
        resource: { kind: 'equipment' as const, key: `equipment:${id}`, display: updated.description || updated.categoryId },
        changes: [
          { field: 'categoryId', before: existing.categoryId, after: updated.categoryId },
          { field: 'sectionId', before: existing.sectionId, after: updated.sectionId },
          { field: 'belongsToPersonId', before: existing.belongsToPersonId, after: updated.belongsToPersonId },
          { field: 'description', before: existing.description, after: updated.description },
        ],
      }),
    },
    async (tx) => {
      const existing = await getEquipmentInTransaction(tx, id);
      if (!existing) throw new AuthError('Sprzęt nie istnieje.', 404);
      const updated = await updateEquipmentInTransaction(tx, existing, { categoryId, sectionId, description, belongsToPersonId }, identity.email);
      return { existing, updated };
    },
  );
  sendJson(res, 200, { equipment: result.updated });
}

async function handleDeleteEquipment(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const id = url.searchParams.get('id');
  if (!id) throw new AuthError('Brak id.', 400);
  const { result: removedPhotos } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.equipmentDelete,
    'equipment.deleted',
    async (tx) => {
      const existing = await getEquipmentInTransaction(tx, id);
      if (!existing) throw new AuthError('Sprzęt nie istnieje.', 404);
      return {
        actor: { email: identity.email },
        resource: { kind: 'equipment', key: `equipment:${id}`, display: existing.description || existing.categoryId },
        changes: [
          { field: 'categoryId', before: existing.categoryId },
          { field: 'sectionId', before: existing.sectionId },
          { field: 'belongsToPersonId', before: existing.belongsToPersonId },
          { field: 'description', before: existing.description },
        ],
      };
    },
    async (tx) => {
      const existing = await getEquipmentInTransaction(tx, id);
      await deleteEquipmentInTransaction(tx, id);
      return existing ? equipmentPhotos(existing) : [];
    },
  );
  // After the record is gone, nothing references these objects any more. Best-effort: a failed
  // delete only leaves an orphaned file in the bucket, never a broken item on the page.
  await deleteEquipmentPhotoObjects(deps, removedPhotos);
  if (removedPhotos.length > 0) await deps.peopleSync?.request();
  sendJson(res, 200, { ok: true });
}

async function deleteEquipmentPhotoObjects(deps: ServerDeps, photos: EquipmentPhoto[]): Promise<void> {
  if (!deps.equipmentPhotoStorage || photos.length === 0) return;
  const storage = deps.equipmentPhotoStorage;
  const results = await Promise.allSettled(photos.map((photo) => storage.delete(photo.path)));
  for (const result of results) {
    if (result.status === 'rejected') console.error('Nie udało się usunąć zdjęcia sprzętu z Cloud Storage:', result.reason);
  }
}

const EQUIPMENT_PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function requireEquipmentPhotoStorage(deps: ServerDeps): PhotoStorage {
  if (!deps.equipmentPhotoStorage) throw new AuthError('Przechowywanie zdjęć sprzętu nie jest jeszcze skonfigurowane.', 503);
  return deps.equipmentPhotoStorage;
}

// Equipment photos (Cloud Storage, see storage.ts): any member who may edit an item may add,
// remove and reorder its photos - same permission as handleUpdateEquipment. Photos are published
// immediately (no admin approval, unlike person photos). The browser already scales/crops the
// image (sprzet-obozowy.js), so the server only validates and stores it.
async function handleAddEquipmentPhoto(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const storage = requireEquipmentPhotoStorage(deps);
  const id = url.searchParams.get('id');
  if (!id) throw new AuthError('Brak id.', 400);
  const mimeType = url.searchParams.get('mimeType') || 'application/octet-stream';
  const isMain = url.searchParams.get('isMain') === 'true';
  requireAllowedMimeType(mimeType, EQUIPMENT_PHOTO_MIME_TYPES);
  const existingBefore = await deps.firestore.runTransaction((tx) => getEquipmentInTransaction(tx, id));
  if (!existingBefore) throw new AuthError('Sprzęt nie istnieje.', 404);
  const photoId = randomUUID();
  const path = `equipment/${id}/${photoId}.${extensionForMimeType(mimeType)}`;
  const photoUrl = await storage.upload(path, mimeType, validatedUploadStream(req, deps.maxFileBytes, mimeType));
  const photo: EquipmentPhoto = { id: photoId, url: photoUrl, path };
  let result: EquipmentDoc;
  try {
    ({ result } = await executeDeclaredAuditedMutation(
      deps,
      AUDITED_MEMBER_MUTATION_ROUTES.equipmentPhotoAdd,
      'equipment.updated',
      async (tx) => {
        const existing = await getEquipmentInTransaction(tx, id);
        if (!existing) throw new AuthError('Sprzęt nie istnieje.', 404);
        return {
          actor: { email: identity.email },
          resource: { kind: 'equipment', key: `equipment:${id}`, display: existing.description || existing.categoryId },
          changes: [{ field: 'photoId', after: photoId }],
        };
      },
      async (tx) => {
        const existing = await getEquipmentInTransaction(tx, id);
        if (!existing) throw new AuthError('Sprzęt nie istnieje.', 404);
        let photos: EquipmentPhoto[];
        try {
          photos = withPhotoAdded(existing, photo, isMain);
        } catch (err) {
          if (err instanceof InvalidEquipmentError) throw new AuthError(err.message, 400);
          throw err;
        }
        return saveEquipmentPhotosInTransaction(tx, existing, photos, identity.email);
      },
    ));
  } catch (err) {
    // The record was never updated, so the just-uploaded object is unreferenced.
    await deleteEquipmentPhotoObjects(deps, [photo]);
    throw err;
  }
  await deps.peopleSync?.request();
  sendJson(res, 200, { equipment: result });
}

async function handleDeleteEquipmentPhoto(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const id = url.searchParams.get('id');
  const photoId = url.searchParams.get('photoId');
  if (!id || !photoId) throw new AuthError('Brak id lub photoId.', 400);
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.equipmentPhotoDelete,
    'equipment.updated',
    async (tx) => {
      const existing = await getEquipmentInTransaction(tx, id);
      if (!existing) throw new AuthError('Sprzęt nie istnieje.', 404);
      return {
        actor: { email: identity.email },
        resource: { kind: 'equipment', key: `equipment:${id}`, display: existing.description || existing.categoryId },
        changes: [{ field: 'photoId', before: photoId }],
      };
    },
    async (tx) => {
      const existing = await getEquipmentInTransaction(tx, id);
      if (!existing) throw new AuthError('Sprzęt nie istnieje.', 404);
      const photos = equipmentPhotos(existing);
      const removed = photos.find((p) => p.id === photoId);
      if (!removed) throw new AuthError('Zdjęcie nie istnieje.', 404);
      const updated = await saveEquipmentPhotosInTransaction(tx, existing, photos.filter((p) => p.id !== photoId), identity.email);
      return { updated, removed };
    },
  );
  await deleteEquipmentPhotoObjects(deps, [result.removed]);
  await deps.peopleSync?.request();
  sendJson(res, 200, { equipment: result.updated });
}

async function handleSetEquipmentMainPhoto(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const id = url.searchParams.get('id');
  const photoId = url.searchParams.get('photoId');
  if (!id || !photoId) throw new AuthError('Brak id lub photoId.', 400);
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.equipmentPhotoMain,
    'equipment.updated',
    async (tx) => {
      const existing = await getEquipmentInTransaction(tx, id);
      if (!existing) throw new AuthError('Sprzęt nie istnieje.', 404);
      return {
        actor: { email: identity.email },
        resource: { kind: 'equipment', key: `equipment:${id}`, display: existing.description || existing.categoryId },
        changes: [{ field: 'photoId', before: equipmentPhotos(existing)[0]?.id ?? null, after: photoId }],
      };
    },
    async (tx) => {
      const existing = await getEquipmentInTransaction(tx, id);
      if (!existing) throw new AuthError('Sprzęt nie istnieje.', 404);
      const photos = withMainPhoto(existing, photoId);
      if (!photos) throw new AuthError('Zdjęcie nie istnieje.', 404);
      return saveEquipmentPhotosInTransaction(tx, existing, photos, identity.email);
    },
  );
  await deps.peopleSync?.request();
  sendJson(res, 200, { equipment: result });
}

// Camp-equipment taxonomy editor (Sprzęt obozowy -> "Edytuj grupy i kategorie"): lets any member
// add/rename/delete equipmentGroups and equipmentCategories (both Firestore lookupLists docs)
// without touching the database by hand. Referential integrity is enforced server-side: a category
// still used by any equipment, or a group still used by any category, cannot be deleted (409 with
// an explanatory message the page shows verbatim). The usage count for a category is read from the
// equipment collection outside the transaction (a transaction has no list), so an item added in the
// same instant could in theory slip through - accepted for a small club inventory.
const EQUIPMENT_TAXONOMY_LABEL_MAX = 60;

function parseTaxonomyLabel(body: Record<string, unknown>): string {
  return requireTrimmedString(body.label, EQUIPMENT_TAXONOMY_LABEL_MAX, `Nazwa jest wymagana (najwyżej ${EQUIPMENT_TAXONOMY_LABEL_MAX} znaków).`);
}

function requireUniqueTaxonomyLabel(items: readonly LookupItem[], label: string, exceptId: string | null): void {
  const needle = label.toLocaleLowerCase('pl');
  if (items.some((item) => item.id !== exceptId && item.label.toLocaleLowerCase('pl') === needle)) {
    throw new AuthError(`„${label}” już istnieje.`, 409);
  }
}

function requireTaxonomyId(url: URL): string {
  const id = url.searchParams.get('id');
  if (!id) throw new AuthError('Brak id.', 400);
  return id;
}

function parseCategoryGroupId(body: Record<string, unknown>): string | null {
  return body.groupId == null || body.groupId === ''
    ? null
    : requireTrimmedString(body.groupId, LW_MAX_NAME_LENGTH, 'Nieprawidłowa grupa.');
}

function pluralizeEquipment(count: number): string {
  return count === 1 ? '1 sprzęt' : `${count} sprzętów`;
}

async function handleAddEquipmentGroup(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const label = parseTaxonomyLabel(body);
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.equipmentGroupAdd,
    'equipment.group.added',
    {
      afterResult: async (_tx, group: LookupItem) => ({
        actor: { email: identity.email },
        resource: { kind: 'equipmentGroup' as const, key: `equipmentGroup:${group.id}`, display: group.label },
        changes: [{ field: 'label', after: group.label }],
      }),
    },
    async (tx) => {
      const groups = await getLookupListInTransaction(tx, 'equipmentGroups');
      requireUniqueTaxonomyLabel(groups, label, null);
      const group: LookupItem = { id: uniqueLookupId(groups, label), label, retired: false };
      await saveLookupListInTransaction(tx, 'equipmentGroups', [...groups, group]);
      return group;
    },
  );
  sendJson(res, 200, { group: result });
}

async function handleUpdateEquipmentGroup(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const id = requireTaxonomyId(url);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const label = parseTaxonomyLabel(body);
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.equipmentGroupUpdate,
    'equipment.group.updated',
    {
      afterResult: async (_tx, { before, after }: { before: LookupItem; after: LookupItem }) => ({
        actor: { email: identity.email },
        resource: { kind: 'equipmentGroup' as const, key: `equipmentGroup:${id}`, display: after.label },
        changes: [{ field: 'label', before: before.label, after: after.label }],
      }),
    },
    async (tx) => {
      const groups = await getLookupListInTransaction(tx, 'equipmentGroups');
      const before = groups.find((g) => g.id === id);
      if (!before) throw new AuthError('Grupa nie istnieje.', 404);
      requireUniqueTaxonomyLabel(groups, label, id);
      const after = { ...before, label };
      await saveLookupListInTransaction(tx, 'equipmentGroups', groups.map((g) => (g.id === id ? after : g)));
      return { before, after };
    },
  );
  sendJson(res, 200, { group: result.after });
}

async function handleDeleteEquipmentGroup(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const id = requireTaxonomyId(url);
  await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.equipmentGroupDelete,
    'equipment.group.deleted',
    {
      afterResult: async (_tx, removed: LookupItem) => ({
        actor: { email: identity.email },
        resource: { kind: 'equipmentGroup' as const, key: `equipmentGroup:${id}`, display: removed.label },
        changes: [{ field: 'label', before: removed.label }],
      }),
    },
    async (tx) => {
      const groups = await getLookupListInTransaction(tx, 'equipmentGroups');
      const existing = groups.find((g) => g.id === id);
      if (!existing) throw new AuthError('Grupa nie istnieje.', 404);
      const categories = await getLookupListInTransaction(tx, 'equipmentCategories');
      const using = categories.filter((c) => c.groupId === id);
      if (using.length > 0) {
        throw new AuthError(
          `Nie możesz usunąć grupy „${existing.label}”, ponieważ jest jeszcze używana przez ${using.length} kategorii (${using.map((c) => c.label).join(', ')}). Najpierw przypisz tym kategoriom inną grupę, a potem usuń tę.`,
          409,
        );
      }
      await saveLookupListInTransaction(tx, 'equipmentGroups', groups.filter((g) => g.id !== id));
      return existing;
    },
  );
  sendJson(res, 200, { ok: true });
}

async function requireKnownEquipmentGroup(tx: FirestoreTransaction, groupId: string | null): Promise<void> {
  if (groupId === null) return;
  const groups = await getLookupListInTransaction(tx, 'equipmentGroups');
  requireKnownLookupId(groups, groupId, 'Wybrana grupa nie istnieje.');
}

async function handleAddEquipmentCategory(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const label = parseTaxonomyLabel(body);
  const groupId = parseCategoryGroupId(body);
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.equipmentCategoryAdd,
    'equipment.category.added',
    {
      afterResult: async (_tx, category: LookupItem) => ({
        actor: { email: identity.email },
        resource: { kind: 'equipmentCategory' as const, key: `equipmentCategory:${category.id}`, display: category.label },
        changes: [
          { field: 'label', after: category.label },
          { field: 'groupId', after: category.groupId ?? null },
        ],
      }),
    },
    async (tx) => {
      await requireKnownEquipmentGroup(tx, groupId);
      const categories = await getLookupListInTransaction(tx, 'equipmentCategories');
      requireUniqueTaxonomyLabel(categories, label, null);
      const category: LookupItem = { id: uniqueLookupId(categories, label), label, groupId, retired: false };
      await saveLookupListInTransaction(tx, 'equipmentCategories', [...categories, category]);
      return category;
    },
  );
  sendJson(res, 200, { category: result });
}

async function handleUpdateEquipmentCategory(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const id = requireTaxonomyId(url);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const label = parseTaxonomyLabel(body);
  const groupId = parseCategoryGroupId(body);
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.equipmentCategoryUpdate,
    'equipment.category.updated',
    {
      afterResult: async (_tx, { before, after }: { before: LookupItem; after: LookupItem }) => ({
        actor: { email: identity.email },
        resource: { kind: 'equipmentCategory' as const, key: `equipmentCategory:${id}`, display: after.label },
        changes: [
          { field: 'label', before: before.label, after: after.label },
          { field: 'groupId', before: before.groupId ?? null, after: after.groupId ?? null },
        ],
      }),
    },
    async (tx) => {
      const categories = await getLookupListInTransaction(tx, 'equipmentCategories');
      const before = categories.find((c) => c.id === id);
      if (!before) throw new AuthError('Kategoria nie istnieje.', 404);
      await requireKnownEquipmentGroup(tx, groupId);
      requireUniqueTaxonomyLabel(categories, label, id);
      const after: LookupItem = { ...before, label, groupId };
      await saveLookupListInTransaction(tx, 'equipmentCategories', categories.map((c) => (c.id === id ? after : c)));
      return { before, after };
    },
  );
  sendJson(res, 200, { category: result.after });
}

async function handleDeleteEquipmentCategory(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const id = requireTaxonomyId(url);
  await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.equipmentCategoryDelete,
    'equipment.category.deleted',
    {
      afterResult: async (_tx, removed: LookupItem) => ({
        actor: { email: identity.email },
        resource: { kind: 'equipmentCategory' as const, key: `equipmentCategory:${id}`, display: removed.label },
        changes: [
          { field: 'label', before: removed.label },
          { field: 'groupId', before: removed.groupId ?? null },
        ],
      }),
    },
    async (tx) => {
      const categories = await getLookupListInTransaction(tx, 'equipmentCategories');
      const existing = categories.find((c) => c.id === id);
      if (!existing) throw new AuthError('Kategoria nie istnieje.', 404);
      const usedBy = (await listEquipment(deps.firestore)).filter((item) => item.categoryId === id).length;
      if (usedBy > 0) {
        throw new AuthError(
          `Nie możesz usunąć kategorii „${existing.label}”, ponieważ jest jeszcze używana przez ${pluralizeEquipment(usedBy)}. Najpierw zmień tym sprzętom kategorię na inną, a potem usuń tę.`,
          409,
        );
      }
      await saveLookupListInTransaction(tx, 'equipmentCategories', categories.filter((c) => c.id !== id));
      return existing;
    },
  );
  sendJson(res, 200, { ok: true });
}

async function handleWhoami(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  sendJson(res, 200, identityResponseBody(identity));
}

// KRKG-0046: the only two routes reachable by a signed-in visitor who is not (yet) an active
// member - authenticateSessionOnly checks nothing but the session cookie itself.
async function handleMembershipWhoami(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateSessionOnly(req, res);
  const member = await getMember(deps.firestore, identity.email);
  sendJson(res, 200, { email: identity.email, status: member?.status ?? null });
}

// Deliberately narrower than GET /lista-wyjazdowa/lookup-lists (which requires active
// membership) - the "Zgłoś się" form needs the Sekcja dropdown *before* the visitor is a member,
// so this exposes only the one list that form needs, not weapons/categories too.
async function handleMembershipSections(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  await deps.authenticateSessionOnly(req, res);
  const sections = await getLookupList(deps.firestore, 'sections');
  sendJson(res, 200, { sections });
}

async function handleMembershipApply(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateSessionOnly(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const lastName = requireTrimmedString(body.lastName, LW_MAX_NAME_LENGTH, 'Nazwisko jest wymagane.');
  const firstName = requireTrimmedString(body.firstName, LW_MAX_NAME_LENGTH, 'Imię jest wymagane.');
  const nicknameInput = optionalTrimmedString(
    body.nickname,
    LW_MAX_NAME_LENGTH,
    `Ksywa może mieć najwyżej ${LW_MAX_NAME_LENGTH} znaków.`,
  );
  const sectionId = requireTrimmedString(body.sectionId, LW_MAX_NAME_LENGTH, 'Sekcja jest wymagana.');
  const description = requireTrimmedString(
    body.description,
    APPLICATION_MAX_DESCRIPTION_LENGTH,
    `Opis jest wymagany (najwyżej ${APPLICATION_MAX_DESCRIPTION_LENGTH} znaków).`,
  );
  const lookupLists = await getAllLookupLists(deps.firestore);
  requireKnownLookupId(lookupLists.sections, sectionId, 'Wybrana sekcja nie istnieje.');
  // Captured inside the transaction (the last attempt's read wins on a retry) - decides below
  // whether this is a new application or just an edit of one that is still pending.
  let previousStatus: MembershipStatus | null = null;
  const { result: member } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.membershipApply,
    'membership.application.submitted',
    async tx => {
      const existing = await tx.getDoc<MemberDoc>('members', identity.email.toLowerCase());
      previousStatus = existing?.status ?? null;
      return {
        actor: { email: identity.email },
        resource: { kind: 'member', key: `member:${identity.email.toLowerCase()}`, display: 'member' },
        changes: [{ field: 'status', ...(existing ? { before: existing.status } : {}), after: 'pending' }],
      };
    },
    tx => applyForMembershipInTransaction(tx, identity.email, { lastName, firstName, nickname: nicknameInput, sectionId, description }),
  );
  // Re-saving an application that is still pending is an edit, not a new registration - only the
  // first submission (or a re-application after a rejection/removal) notifies.
  if (previousStatus !== 'pending') {
    await notifyRegistrationSubmitted(deps, { email: identity.email.toLowerCase(), firstName, lastName, nickname: nicknameInput });
  }
  sendJson(res, 200, { member });
}

// Same recipients as a new registration (the roles configured under Powiadomienia).
async function notifyPhotosSubmitted(
  deps: ServerDeps,
  uploader: { email: string; firstName: string; lastName: string; nickname?: string | null },
  photoCount: number,
): Promise<void> {
  await notifyAdminRecipients(
    deps,
    to => photosSubmittedMessage(to, uploader, photoCount, deps.allowedOrigin),
    photosSubmittedPush(uploader, photoCount),
    'Nie udało się wysłać powiadomień o nowych zdjęciach:',
  );
}

async function notifyRegistrationSubmitted(
  deps: ServerDeps,
  applicant: { email: string; firstName: string; lastName: string; nickname?: string | null },
): Promise<void> {
  await notifyAdminRecipients(
    deps,
    to => registrationSubmittedMessage(to, applicant, deps.allowedOrigin),
    registrationSubmittedPush(applicant),
    'Nie udało się wysłać powiadomień o nowym zgłoszeniu członkowskim:',
  );
}

/** Sends the new-event alert to every active member using their saved e-mail and push settings. */
async function notifyActiveMembersOfNewEvent(deps: ServerDeps, event: EventWithId): Promise<void> {
  const recipients = [...new Set((await listActiveMemberEmails(deps.firestore)).map(email => email.toLowerCase()))];
  if (recipients.length === 0) return;

  const messages = recipients.map(email => eventAddedMessage(email, event, deps.allowedOrigin));
  const push = eventAddedPush(event);
  await Promise.all([
    (deps.enqueueEventEmail
      ? enqueueEmailNotifications(deps.firestore, messages, event.id, deps.enqueueEventEmail)
      : Promise.reject(new Error('Cloud Tasks email queue is not configured'))).catch(err => {
      console.error('Nie udało się dodać powiadomień e-mail o nowym wyjeździe do kolejki:', err);
    }),
    sendPushNotifications(deps.pusher, deps.firestore, recipients, push).catch(err => {
      console.error('Nie udało się wysłać powiadomień push o nowym wyjeździe:', err);
    }),
  ]);
}

// E-mail to the configured e-mail roles, push to the configured push roles - two independent,
// best-effort channels, so a push outage never costs the e-mail and vice versa.
async function notifyAdminRecipients(
  deps: ServerDeps,
  mailFor: (to: string) => MailMessage,
  push: PushMessage,
  failureLog: string,
): Promise<void> {
  const sources = { firestore: deps.firestore, listAdminAllowlistEmails: deps.listAdminAllowlistEmails };
  let settings: NotificationSettings;
  try {
    settings = await getNotificationSettings(deps.firestore);
  } catch (err) {
    console.error(failureLog, err);
    return;
  }
  await Promise.all([
    (async () => {
      const recipients = await resolveRegistrationRecipients(sources, settings.registrationRecipientRoles);
      await sendNotifications(deps.mailer, deps.firestore, recipients.map(mailFor));
    })().catch(err => console.error(failureLog, err)),
    (async () => {
      if (!deps.pusher.publicKey) return;
      const recipients = await resolveRegistrationRecipients(sources, settings.pushRecipientRoles);
      await sendPushNotifications(deps.pusher, deps.firestore, recipients, push);
    })().catch(err => console.error(failureLog, err)),
  ]);
}

// Exchanges a raw Google ID token (verified once, here) for a first-party session cookie -
// see design-v2.md Phase 1 points 1-6. Not yet used by any route's authentication (that's the
// Phase 1 cutover batch): existing routes still check the Authorization header exactly as
// before this endpoint existed.
async function handleSessionLogin(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const { idToken } = await readJsonBody<{ idToken?: string }>(req, deps.maxJsonBodyBytes);
  if (!idToken) throw new AuthError('Brak tokenu Google ID.', 400);
  const identity = await deps.authenticateSessionLogin(idToken);
  await executeAuditedFirestoreMutation(
    deps.firestore,
    {
      action: 'session.login.succeeded',
      actor: { email: identity.email },
      resource: { kind: 'session', key: `session:${identity.email.toLowerCase()}`, display: identity.email.toLowerCase() },
      changes: [{ field: 'status', after: 'succeeded' }],
    },
    async tx => recordLastLogin(tx, identity.email),
  );
  const now = Date.now();
  const token = issueSessionToken(identity, deps.sessionSigningKeys[0], now, deps.sessionSlidingWindowMs);
  setSessionCookie(res, token, deps.sessionSlidingWindowMs);
  sendJson(res, 200, identityResponseBody(identity));
}

/** Records the browser-confirmed PWA installation once per signed-in member and fixed app id. */
async function handlePwaInstallation(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const email = identity.email.toLowerCase();
  const markerId = `pwa:${email}`;
  const recorded = await deps.firestore.runTransaction(async tx => {
    const existing = await tx.getDoc('applicationInstallations', markerId);
    if (existing) return false;
    const auditEvent = createCanonicalAuditEvent({
      action: 'application.pwa.installation_reported',
      actor: { email },
      resource: { kind: 'application', key: `application:${email}:/`, display: email },
      changes: [{ field: 'appId', after: '/' }],
    });
    await tx.createDoc('applicationInstallations', markerId, { actorEmail: email, appId: '/' });
    await tx.createDoc('auditEvents', auditEvent.id, auditEvent);
    return true;
  });
  sendJson(res, 200, { recorded });
}

// Stateless design (see design-v2.md Phase 1 point 10) - this clears the cookie on this device
// only, it does not revoke the token server-side. Idempotent and unauthenticated on purpose:
// calling it with no session, or an already-invalid one, is still a successful logout.
async function handleSessionLogout(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  clearSessionCookie(res);
  sendJson(res, 200, { ok: true });
}

export interface GalleryListItem {
  id: string;
  name: string;
  date: string;
  contributors: string[];
  coverThumbnailLink: string | null;
}

// Single in-process cache shared by every request, same reasoning as activeSubmissionCounts
// above: Cloud Run runs a single instance for this service, so this is authoritative rather
// than an approximation that would go stale across replicas.
let galleriesCache: { expiresAt: number; data: GalleryListItem[] } | null = null;

async function buildGalleryList(deps: ServerDeps): Promise<GalleryListItem[]> {
  const [folders, contributorsByGallery] = await Promise.all([
    deps.drive.listGalleryFolders(deps.driveParentFolderId),
    listContributorsByGallery(deps.firestore),
  ]);
  return Promise.all(
    folders.map(async folder => {
      const [manifest, coverThumbnailLink] = await Promise.all([
        deps.drive.readManifest(folder.id),
        deps.drive.getCoverThumbnail(folder.id),
      ]);
      return {
        id: folder.id,
        name: manifest?.name ?? folder.name,
        date: manifest?.date ?? folder.modifiedTime,
        contributors: mergeContributors(manifest?.contributors, contributorsByGallery.get(folder.id)),
        coverThumbnailLink,
      };
    }),
  );
}

// Requires the same kruki-group sign-in as upload/register (KRKG-0031) - previously
// unauthenticated, like the static albums.generated.json it's replacing for Drive galleries,
// but each gallery's `contributors` is a list of real email addresses, so a fully public,
// unauthenticated endpoint was handing that out to anyone on the internet. Gating it narrows
// that to signed-in kruki-group members, who already know each other. The cache above is what
// keeps this from becoming a live-Drive-call-per-request once a caller is past that gate.
async function handleGalleries(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  await deps.authenticate(req, res);
  const now = Date.now();
  if (!galleriesCache || galleriesCache.expiresAt <= now) {
    const data = await buildGalleryList(deps);
    galleriesCache = { expiresAt: now + deps.galleriesCacheTtlMs, data };
  }
  sendJson(res, 200, { galleries: galleriesCache.data });
}

function parseAboutUsCategory(value: string | null): AboutUsCategory {
  if (!value || !isAboutUsCategory(value)) {
    throw new AuthError('Nieprawidłowa kategoria.', 400);
  }
  return value;
}

// Admin-only counterpart to parseAboutUsCategory - also accepts "upload" (see AdminDepartment),
// so the admin panel can list/manage the self-service submission queue the same way it does
// any real category. Never used by the public /about-us endpoint.
function parseAdminDepartment(value: string | null): AdminDepartment {
  if (!value || !isAdminDepartment(value)) {
    throw new AuthError('Nieprawidłowy dział.', 400);
  }
  return value;
}

// KRKG-0108: every Drive file/folder id a request supplies is checked against Drive's id alphabet
// before it reaches drive.ts, where it is interpolated into both `q` query strings and URL paths
// (`/files/${id}`) - the character set is what rules out query-language or path injection. The
// length floor is deliberately 1, not a "realistic" minimum: real ids are 25+ characters, but a
// longer floor adds no safety and would only reject legitimate short test/fixture ids.
const DRIVE_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;

function requireDriveId(value: unknown, missingMessage: string): string {
  if (value === undefined || value === null || value === '') throw new AuthError(missingMessage, 400);
  if (typeof value !== 'string' || !DRIVE_ID_PATTERN.test(value)) {
    throw new AuthError('Nieprawidłowy identyfikator pliku lub folderu Dysku Google.', 400);
  }
  return value;
}

// KRKG-0108: the admin people routes take a folderId from the client, and the Drive credential can
// act on any app-created folder - including the about-us root, a category folder itself, or a
// gallery. This confines them to what they are for: a person's own folder, i.e. a direct child of
// one of the public categories, or (scope 'any') also of the "upload" staging / "deleted" archive
// roots. A category folder itself fails because its parent is the about-us root, not a category.
async function requirePersonFolder(deps: ServerDeps, folderId: string, scope: 'any' | 'public' = 'any'): Promise<void> {
  const folders = await bootstrapAboutUsStructure(deps.drive);
  const allowedParents = new Set<string>(Object.values(folders.categories));
  if (scope === 'any') {
    allowedParents.add(folders.uploadRoot);
    allowedParents.add(folders.deletedRoot);
  }
  const parentId = await deps.drive.getFolderParentId(folderId);
  if (!parentId || !allowedParents.has(parentId)) {
    throw new AuthError(scope === 'public' ? 'To nie jest folder osoby w publicznej kategorii.' : 'To nie jest folder osoby.', 404);
  }
}

// KRKG-0108: a photo-level admin action names both the person's folder and the file; the file must
// actually be one of that folder's images, so a stale or mistyped fileId can't trash or rename some
// unrelated file.
async function requireImageInFolder(deps: ServerDeps, folderId: string, fileId: string): Promise<void> {
  const images = await deps.drive.listImageFiles(folderId);
  if (!images.some(image => image.id === fileId)) {
    throw new AuthError('Ten plik nie należy do tego folderu.', 404);
  }
}

async function handleAboutUs(res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const category = parseAboutUsCategory(url.searchParams.get('category'));
  const folders = await bootstrapAboutUsStructure(deps.drive);
  const people = await fetchCategoryPeople(deps.drive, folders.categories[category]);
  sendJson(res, 200, { people });
}

// Public like /about-us (the nightly sync-people-photos job calls it without credentials): the
// main photo of every equipment item that has one, so the job can cache a 64px avatar per item.
// Exposes only the item id and the photo's Cloud Storage URL (already a public, unguessable
// link) - never the description, owner or any other field. Rate limited rather than cached: the
// job runs right after a photo change and must not be served the list from before it.
async function handleEquipmentAvatars(res: ServerResponse, deps: ServerDeps): Promise<void> {
  const items = (await listEquipment(deps.firestore)).flatMap((doc) => {
    const photo = equipmentPhotos(doc)[0];
    return photo ? [{ id: doc.id, photoId: photo.id, url: photo.url }] : [];
  });
  sendJson(res, 200, { items });
}

async function handleAdminWhoami(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdmin(req, res);
  sendJson(res, 200, identityResponseBody(identity));
}

/** Resolves administrator, hovding, and accountant access for people-management endpoints. */
async function resolvePeopleAccessAuth(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<{
  identity: SessionClaims;
  isAdmin: boolean;
  isHovding: boolean;
  isAccountant: boolean;
}> {
  let identity: SessionClaims;
  try {
    identity = await deps.authenticateAdminOrHovding(req, res);
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    identity = await deps.authenticate(req, res);
    const roles = await getEffectiveRoles(deps.firestore, identity.email);
    if (!roles.includes('accountant')) throw new AuthError('Brak uprawnień.', 403);
    return { identity, isAdmin: false, isHovding: false, isAccountant: true };
  }
  let isAdmin = true;
  try {
    await deps.authenticateAdmin(req, res);
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    isAdmin = false;
  }
  const roles = await getEffectiveRoles(deps.firestore, identity.email);
  return {
    identity,
    isAdmin,
    isHovding: !isAdmin,
    isAccountant: roles.includes('accountant'),
  };
}

// Identifies page access separately from /admin/whoami: admins and hovdings retain the full page,
// while an accountant-only caller receives accountless-person listing and creation access.
async function handleAdminMembersWhoami(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const auth = await resolvePeopleAccessAuth(req, res, deps);
  sendJson(res, 200, {
    ...identityResponseBody(auth.identity),
    isAdmin: auth.isAdmin,
    ...(auth.isAccountant ? { isHovding: auth.isHovding, isAccountant: true } : {}),
  });
}

/** Returns the minimum account-holder data needed to attach a newly created accountless person. */
async function handleAdminPersonOwners(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const auth = await resolvePeopleAccessAuth(req, res, deps);
  const [emails, members] = await Promise.all([
    deps.listMemberEmails(),
    listAllMembers(deps.firestore),
  ]);
  const byEmail = new Map(members.map((member) => [member.email.toLowerCase(), member]));
  const owners = [...new Set(emails.map((email) => email.toLowerCase()))]
    .filter((email) => !auth.isAccountant || auth.isAdmin || auth.isHovding
      || email === auth.identity.email.toLowerCase()
      || (byEmail.has(email) && byEmail.get(email)?.hidden !== true))
    .map((email) => {
      const member = byEmail.get(email);
      const name = member?.nickname || [member?.firstName, member?.lastName].filter(Boolean).join(' ') || email;
      return { email, name };
    })
    .sort((left, right) => left.name.localeCompare(right.name, 'pl') || left.email.localeCompare(right.email));
  sendJson(res, 200, { owners });
}

// Not scoped to About Us specifically - clears the Instagram/Facebook posts cache so the
// homepage's Aktualności feed picks up new posts immediately, instead of waiting out the 6h TTL.
async function handleAdminRefreshSocialCache(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'site.social_cache.refreshed',
      actor: { email: identity.email },
      resource: { kind: 'settings', key: 'settings:social-media-cache', display: 'social-media-cache' },
      changes: [{ field: 'status', after: 'refreshed' }],
    },
    async () => { clearSocialMediaCache(); },
  );
  sendJson(res, 200, { ok: true });
}

async function handleAdminGetSettings(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  await deps.authenticateAdmin(req, res);
  const settings = await getFacebookSettings(deps.drive);
  sendJson(res, 200, settings);
}

async function handleAdminUpdateSettings(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { liveFetchPostCount } = await readJsonBody<{ liveFetchPostCount?: number }>(req, deps.maxJsonBodyBytes);
  const count = Number(liveFetchPostCount);
  await executeAuditedExternalMutation(deps.firestore, { action: 'site.settings.updated', actor: { email: identity.email }, resource: { kind: 'settings', key: 'settings:facebook', display: 'facebook' }, changes: [{ field: 'liveFetchPostCount', after: count }] }, async () => setFacebookSettings(deps.drive, { liveFetchPostCount: count }));
  sendJson(res, 200, { ok: true });
}

// Which roles receive the "new member application" e-mail (notifications.ts). Admin-only, same
// gate as the Facebook setting above.
async function handleAdminGetNotificationSettings(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  await deps.authenticateAdmin(req, res);
  const settings = await getNotificationSettings(deps.firestore);
  sendJson(res, 200, { ...settings, availableRoles: NOTIFIABLE_ROLES });
}

async function handleAdminUpdateNotificationSettings(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const body = await readJsonBody<{ registrationRecipientRoles?: unknown; pushRecipientRoles?: unknown }>(req, deps.maxJsonBodyBytes);
  const roles = parseNotifiableRoles(body.registrationRecipientRoles);
  if (!roles) throw new AuthError('Nieprawidłowa lista ról.', 400);
  // Optional so a client that predates push keeps working; absent keeps the stored push roles.
  const pushRoles = body.pushRecipientRoles === undefined ? undefined : parseNotifiableRoles(body.pushRecipientRoles);
  if (pushRoles === null) throw new AuthError('Nieprawidłowa lista ról.', 400);
  const { result: settings } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.notificationSettings,
    'site.settings.updated',
    async tx => {
      const current = await getNotificationSettings(tx);
      const pushBefore = current.pushRecipientRoles.join(',');
      const pushAfter = (pushRoles ?? current.pushRecipientRoles).join(',');
      return {
        actor: { email: identity.email },
        resource: { kind: 'settings', key: 'settings:notifications', display: 'notifications' },
        changes: [
          { field: 'recipientRoles', before: current.registrationRecipientRoles.join(','), after: roles.join(',') },
          ...(pushBefore !== pushAfter ? [{ field: 'pushRecipientRoles', before: pushBefore, after: pushAfter }] : []),
        ],
      };
    },
    async tx => {
      const current = await getNotificationSettings(tx);
      return setNotificationSettingsInTransaction(tx, { registrationRecipientRoles: roles, pushRecipientRoles: pushRoles ?? current.pushRecipientRoles });
    },
  );
  sendJson(res, 200, settings);
}

// A person's own notification choices (/profil/): e-mail on/off for every notification e-mail,
// and the push-enabled devices. Every active member can register devices to receive member alerts;
// existing configured push recipients keep access to their admin-facing alerts as well.
async function handleGetProfileNotifications(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const email = identity.email.toLowerCase();
  const [preferences, member] = await Promise.all([
    getNotificationPreferences(deps.firestore, email),
    deps.pusher.publicKey
      ? getMember(deps.firestore, email).catch(err => {
          console.error('Nie udało się sprawdzić aktywnego członkostwa dla zapisu powiadomień push:', err);
          return null;
        })
      : Promise.resolve(null),
  ]);
  const configuredPushEligible = deps.pusher.publicKey && member?.status !== 'active'
    ? (await resolveRegistrationRecipients(
        { firestore: deps.firestore, listAdminAllowlistEmails: deps.listAdminAllowlistEmails },
        (await getNotificationSettings(deps.firestore)).pushRecipientRoles,
      )).includes(email)
    : false;
  sendJson(res, 200, {
    emailEnabled: preferences.emailEnabled,
    push: {
      publicKey: deps.pusher.publicKey,
      eligible: member?.status === 'active' || configuredPushEligible === true,
      // Lets the page tell whether THIS browser's subscription is the one already registered.
      endpoints: preferences.pushSubscriptions.map(subscription => subscription.endpoint),
    },
  });
}

async function handlePutProfileNotifications(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const email = identity.email.toLowerCase();
  const body = await readJsonBody<{ emailEnabled?: unknown }>(req, deps.maxJsonBodyBytes);
  if (typeof body.emailEnabled !== 'boolean') throw new AuthError('Nieprawidłowe ustawienie powiadomień.', 400);
  const emailEnabled = body.emailEnabled;
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.notificationPreferences,
    'profile.notifications.updated',
    async tx => {
      const current = await getNotificationPreferences(tx, email);
      return {
        actor: { email: identity.email },
        resource: { kind: 'member', key: `member:${email}`, display: 'member' },
        changes: [{ field: 'emailNotifications', before: current.emailEnabled, after: emailEnabled }],
      };
    },
    tx => setEmailEnabledInTransaction(tx, email, emailEnabled),
  );
  sendJson(res, 200, { emailEnabled: result.emailEnabled });
}

async function handlePostProfilePushSubscription(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const email = identity.email.toLowerCase();
  if (!deps.pusher.publicKey) throw new AuthError('Powiadomienia push nie są skonfigurowane.', 503);
  const body = await readJsonBody<{ subscription?: unknown }>(req, deps.maxJsonBodyBytes);
  const subscription = parsePushSubscription(body.subscription);
  if (!subscription) throw new AuthError('Nieprawidłowa subskrypcja push.', 400);
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.pushSubscriptionAdd,
    'profile.notifications.updated',
    {
      actor: { email: identity.email },
      resource: { kind: 'member', key: `member:${email}`, display: 'member' },
      changes: [{ field: 'pushDevice', after: 'added' }],
    },
    tx => addPushSubscriptionInTransaction(tx, email, subscription, new Date()),
  );
  sendJson(res, 200, { endpoints: result.pushSubscriptions.map(existing => existing.endpoint) });
}

async function handleDeleteProfilePushSubscription(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const email = identity.email.toLowerCase();
  const body = await readJsonBody<{ endpoint?: unknown }>(req, deps.maxJsonBodyBytes);
  if (typeof body.endpoint !== 'string' || !body.endpoint || body.endpoint.length > MAX_PUSH_ENDPOINT_LENGTH) {
    throw new AuthError('Nieprawidłowa subskrypcja push.', 400);
  }
  const endpoint = body.endpoint;
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.pushSubscriptionRemove,
    'profile.notifications.updated',
    {
      actor: { email: identity.email },
      resource: { kind: 'member', key: `member:${email}`, display: 'member' },
      changes: [{ field: 'pushDevice', after: 'removed' }],
    },
    tx => removePushSubscriptionInTransaction(tx, email, endpoint),
  );
  sendJson(res, 200, { endpoints: result.pushSubscriptions.map(existing => existing.endpoint) });
}

const MEMBERSHIP_STATUSES = ['pending', 'active', 'suspended', 'removed', 'rejected'] as const;

async function handleAdminListMembers(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  await deps.authenticateAdminOrHovding(req, res);
  const status = url.searchParams.get('status');
  if (!status || !(MEMBERSHIP_STATUSES as readonly string[]).includes(status)) {
    throw new AuthError('Nieprawidłowy status.', 400);
  }
  const [members, profiles] = await Promise.all([
    listMembersByStatus(deps.firestore, status as MembershipStatus),
    listAllProfiles(deps.firestore),
  ]);
  // weaponIds for the Zarządzanie ludźmi page's own weapon checkboxes (KRKG bugfix) - joined in
  // here (not fetched separately, unlike wpisowePaid via GET /lista-wyjazdowa/roster) since that
  // roster route requires live kruki Google Group membership (authenticateWojownicyUpload), which
  // an admin-allowlist or Firestore-hovding-role account isn't guaranteed to have - the same gap
  // that made GET /admin/people 403 for a hovding.
  const weaponIdsByEmail = new Map(profiles.map((p) => [p.email, p.weaponIds]));
  const enriched = members.map((m) => ({ ...m, weaponIds: weaponIdsByEmail.get(m.email) ?? [] }));
  sendJson(res, 200, { members: enriched });
}

const ADMIN_TRANSITIONS = ['approve', 'reject', 'suspend', 'reactivate', 'remove'] as const;

// KRKG-0046: every transition re-syncs the *complete* current member list to the backup sheet,
// never just the one changed member - a partial sync would blank out everyone else's row (see
// design.md's Sheets failure/consistency contract and the plan review that caught this).
async function handleAdminMemberTransition(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminOrHovdingWithStepUp(req, res);
  const body = await readJsonBody<{ email?: string; transition?: string; reason?: unknown }>(req, deps.maxJsonBodyBytes);
  if (!body.email) throw new AuthError('Brak email.', 400);
  if (!body.transition || !(ADMIN_TRANSITIONS as readonly string[]).includes(body.transition)) {
    throw new AuthError('Nieprawidłowe przejście statusu.', 400);
  }
  const transition = body.transition as AdminTransition;
  // Optional admin comment, only ever mailed to the applicant on a rejection - not stored.
  const reason = normalizeRejectionReason(body.reason);
  if (reason === undefined) throw new AuthError(`Komentarz może mieć najwyżej ${MAX_REJECTION_REASON_LENGTH} znaków.`, 400);
  const actionByTransition = {
    approve: 'membership.status.approved',
    reject: 'membership.status.rejected',
    suspend: 'membership.status.suspended',
    reactivate: 'membership.status.reactivated',
    remove: 'membership.status.removed',
  } as const;
  const { result: member } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.memberTransition,
    actionByTransition[transition],
    async tx => {
      const existing = await tx.getDoc<MemberDoc>('members', body.email!.toLowerCase());
      const statusByTransition = { approve: 'active', reject: 'rejected', suspend: 'suspended', reactivate: 'active', remove: 'removed' } as const;
      return {
        actor: { email: identity.email },
        resource: { kind: 'member', key: `member:${body.email!.toLowerCase()}`, display: 'member' },
        changes: [{ field: 'status', before: existing?.status ?? null, after: statusByTransition[transition] }],
      };
    },
    tx => applyAdminTransitionInTransaction(tx, body.email!, transition, identity.email),
  );
  // Independent audited sub-operation, correlated to the transition above only by both sharing
  // this request - not by any shared transaction. The Firestore transition already committed
  // via executeDeclaredAuditedMutation, so a Sheets failure here must not roll back or discard
  // it. Unlike handleAdminMembersSynchronize's own identical Sheets call - which is genuinely
  // global/whole-list in scope and keeps the shared `member:sheet-backup` key - this sub-operation
  // is triggered by, and scoped to, one specific member's transition, so it is member-attributed
  // with that same member's own `member:{email}` resource key (plan-addendum.md), matching the
  // primary transition event's resource key above so it also surfaces in that member's own
  // Historia filter.
  const allMembers = await listAllMembers(deps.firestore);
  const { result: sheetSyncStatus } = await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'membership.sheet_backup.synchronized',
      actor: { email: identity.email },
      resource: { kind: 'member', key: `member:${body.email.toLowerCase()}`, display: body.email.toLowerCase() },
      changes: [{ field: 'sheetBackup', after: 'requested' }],
    },
    async () => deps.sheetsClient.syncAllMembers(allMembers),
    {
      eventInput: status => ({
        action: 'membership.sheet_backup.synchronized',
        actor: { email: identity.email },
        resource: { kind: 'member', key: `member:${body.email!.toLowerCase()}`, display: body.email!.toLowerCase() },
        changes: [{ field: 'sheetBackup', after: status }],
      }),
    },
  );
  if (transition === 'approve' || transition === 'reject') {
    await sendNotifications(deps.mailer, deps.firestore, [
      membershipDecisionMessage(body.email.toLowerCase(), transition === 'approve' ? 'approved' : 'rejected', reason, deps.allowedOrigin),
    ]);
  }
  sendJson(res, 200, { member, sheetSyncStatus });
}

// Admin panel counterpart to KRKG-0037's deferred driveFolderId gap (design.md §2/§6): lets an
// admin link a member's account to a Drive folder that already exists under one of the public
// About-Us categories (Założyciele/Blachowi/Niewiasty/Emeryci/Kandydaci), instead of a manual Firestore
// console edit. folderId: null clears the link. Unlike the member-writable fields in
// MemberWritableFields, driveFolderId is deliberately not member-settable - this is the one
// admin-only write path for it (see setMemberDriveFolderId's comment).
async function handleAdminSetMemberDriveFolder(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminOrHovdingWithStepUp(req, res);
  const { email, folderId: rawFolderId } = await readJsonBody<{ email?: string; folderId?: string | null }>(req, deps.maxJsonBodyBytes);
  if (!email) throw new AuthError('Brak email.', 400);
  const member = await getMember(deps.firestore, email);
  if (!member) throw new AuthError('Nie znaleziono takiego członka.', 404);
  // KRKG-0108: driveFolderId is what the member's own self-service photo delete/"set main" act on
  // (handleListaWyjazdowaDeleteProfilePhoto/SetMainPhoto trust it), so it may only ever point at a
  // person's folder in a public category - never an arbitrary folder - and never at a folder that
  // is already some other member's, or one wrong pick would let that member trash another
  // person's photos. null (unlink) stays allowed.
  let folderId: string | null = null;
  if (rawFolderId !== null && rawFolderId !== undefined) {
    folderId = requireDriveId(rawFolderId, 'Brak folderId.');
    await requirePersonFolder(deps, folderId, 'public');
    const ownerEmail = email.toLowerCase();
    const otherOwner = (await listAllMembers(deps.firestore)).find(m => m.driveFolderId === folderId && m.email.toLowerCase() !== ownerEmail);
    if (otherOwner) throw new AuthError('Ten folder jest już przypisany do innego członka.', 409);
  }
  await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.memberDriveFolder,
    'profile.drive_folder.changed',
    async tx => {
      const current = await tx.getDoc<MemberDoc>('members', email.toLowerCase());
      return {
        actor: { email: identity.email },
        resource: { kind: 'member', key: `member:${email.toLowerCase()}`, display: 'member' },
        changes: [{ field: 'folderId', before: current?.driveFolderId ?? null, after: folderId ?? null }],
      };
    },
    tx => setMemberDriveFolderId(tx, email, folderId ?? null),
  );
  sendJson(res, 200, { ok: true });
}

// Admin-only: the Sheets backup and the Google Group it feeds are administrator-level
// infrastructure, unlike the rest of the Zarządzanie ludźmi page - a hovding can manage member
// profiles/status/Drive folders but must not trigger a full external re-sync.
async function handleAdminMembersSynchronize(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const allMembers = await listAllMembers(deps.firestore);
  const { result: sheetSyncStatus } = await executeAuditedExternalMutation(deps.firestore, { action: 'membership.sheet_backup.synchronized', actor: { email: identity.email }, resource: { kind: 'member', key: 'member:sheet-backup', display: 'sheet-backup' }, changes: [{ field: 'sheetBackup', after: 'requested' }] }, async () => deps.sheetsClient.syncAllMembers(allMembers), { eventInput: status => ({ action: 'membership.sheet_backup.synchronized', actor: { email: identity.email }, resource: { kind: 'member', key: 'member:sheet-backup', display: 'sheet-backup' }, changes: [{ field: 'sheetBackup', after: status }] }) });
  sendJson(res, 200, { sheetSyncStatus });
}

// KRKG-0065: read-only, on-demand comparison of the kruki Google Group's raw membership against
// Firestore's active members - the Group is now updated by hand as a secondary record (KRKG-0046
// moved actual authorization to Firestore), so this is purely a drift check for the admin to spot
// where the two have diverged, not an authorization path. No step-up: it reads two lists and
// returns a diff, nothing is mutated. Admin-only, same as handleAdminMembersSynchronize above -
// this diagnostic is about the same admin-level Sheets/Group infrastructure, not ordinary member
// management, so it's excluded from the hovding's authenticateAdminOrHovding scope.
async function handleAdminMembersGroupSync(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  await deps.authenticateAdmin(req, res);
  const [groupEmails, firestoreEmails] = await Promise.all([deps.listGroupEmails(), deps.listMemberEmails()]);
  const groupSet = new Set(groupEmails);
  const firestoreSet = new Set(firestoreEmails);
  const onlyInFirestore = [...firestoreSet].filter(e => !groupSet.has(e)).sort();
  const onlyInGroup = [...groupSet].filter(e => !firestoreSet.has(e)).sort();
  sendJson(res, 200, { onlyInFirestore, onlyInGroup });
}

// KRKG-0049: lets the admin panel (Zarządzanie ludźmi page's Sekcja dropdown) read lookupLists
// without requiring kruki-group membership - GET /lista-wyjazdowa/lookup-lists needs
// authenticateWojownicyUpload, which an admin-allowlist/hovding account is not guaranteed to
// satisfy (the gates are deliberately independent, same reasoning as handleAdminUpdateMemberProfile
// existing instead of reusing the accountant-role-gated PUT /lista-wyjazdowa/member).
async function handleAdminGetLookupLists(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  await deps.authenticateAdminOrHovding(req, res);
  const lists = await getAllLookupLists(deps.firestore);
  sendJson(res, 200, lists);
}

// KRKG-0049: admin-only role assignment UI (Zarządzanie ludźmi page) - the first way to grant
// userRoles other than a direct Firestore-console edit. GET is a plain read (handleAdminListMembers
// pattern); PUT uses the step-up gate like the other admin mutations here, since granting 'admin'
// is the most privilege-sensitive write in this file.
async function handleAdminListRoles(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  await deps.authenticateAdmin(req, res);
  const roles = await listAllGrantedRoles(deps.firestore);
  sendJson(res, 200, { roles });
}

const ASSIGNABLE_ROLES = ['accountant', 'hovding', 'admin'] as const;

// A member can hold more than one of these at once (KRKG-0049) - mirrors
// zarzadzanie-ludzmi.js's ROLE_LABELS, for the audit entry's human-readable summary.
const ROLE_LABELS: Record<string, string> = { accountant: 'Księgowy', hovding: 'Hovding', admin: 'Admin' };

function rolesLabel(roles: string[]): string {
  if (!roles.length) return 'Brak';
  return roles.map((r) => ROLE_LABELS[r] ?? r).join(', ');
}

async function handleAdminSetRoles(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { email, roles } = await readJsonBody<{ email?: unknown; roles?: unknown }>(req, deps.maxJsonBodyBytes);
  if (typeof email !== 'string' || !email.trim()) throw new AuthError('Brak email.', 400);
  if (!Array.isArray(roles) || roles.some((r) => !(ASSIGNABLE_ROLES as readonly string[]).includes(r))) {
    throw new AuthError('Nieprawidłowa rola.', 400);
  }
  const newRoles = roles as string[];
  // Raw stored grant on purpose (not getEffectiveRoles, KRKG-0108): this edits the grant itself, so
  // the audit before/after must describe what was stored, not what currently confers power.
  const previousRoles = await getGrantedRoles(deps.firestore, email);
  const action = previousRoles.length === 0 && newRoles.length > 0
    ? 'role.granted'
    : previousRoles.length > 0 && newRoles.length === 0
      ? 'role.revoked'
      : 'role.replaced';
  await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.roles,
    action,
    async tx => {
      const current = await tx.getDoc<{ roles: string[] }>('userRoles', email.toLowerCase());
      return {
        actor: { email: identity.email },
        resource: { kind: 'member', key: `member:${email.toLowerCase()}`, display: 'target' },
        changes: [{ field: 'roles', before: rolesLabel(current?.roles ?? []), after: rolesLabel(newRoles) }],
      };
    },
    tx => setGrantedRoles(tx, email, newRoles),
  );
  sendJson(res, 200, { ok: true });
}

// Admin-only (KRKG-0049) - who has admin/accountant is itself sensitive. The legacy
// /admin/roles/audit-log endpoint was removed in KRKG-0086; role changes are read through the
// canonical audit (permissions category) instead.
async function handleAdminListRedirects(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  await deps.authenticateAdmin(req, res);
  const redirects = await deps.github.listRedirects();
  sendJson(res, 200, { redirects });
}

async function handleAdminCreateRedirect(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { path, target } = await readJsonBody<{ path?: string; target?: string }>(req, deps.maxJsonBodyBytes);
  const trimmedPath = (path ?? '').trim().toLowerCase();
  const trimmedTarget = (target ?? '').trim();
  if (!isValidRedirectPath(trimmedPath)) {
    throw new AuthError(
      `Alias musi się składać z małych liter, cyfr i myślników (np. "discord"), mieć najwyżej ${REDIRECT_PATH_MAX_LENGTH} znaków i nie może być nazwą zarezerwowaną przez istniejącą stronę.`,
      400,
    );
  }
  if (!isValidRedirectTarget(trimmedTarget)) {
    throw new AuthError('Docelowy adres musi być pełnym adresem URL zaczynającym się od http:// lub https://.', 400);
  }
  const legacyRedirects = await deps.github.listLegacyRedirects();
  if (legacyRedirects.some(entry => entry.path === trimmedPath)) {
    throw new AuthError(`Alias "${trimmedPath}" jest już zajęty przez stary adres strony. Wybierz inny.`, 400);
  }
  await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'site.redirect.created',
      actor: { email: identity.email },
      resource: { kind: 'redirect', key: `redirect:${trimmedPath}`, display: trimmedPath },
      changes: [{ field: 'path', after: trimmedPath }, { field: 'target', after: trimmedTarget }],
    },
    async () => deps.github.appendRedirectToMain({ path: trimmedPath, target: trimmedTarget }),
  );
  sendJson(res, 200, { ok: true });
}

async function handleAdminDeleteRedirect(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const path = url.searchParams.get('path');
  if (!path) throw new AuthError('Brak aliasu.', 400);
  await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'site.redirect.deleted',
      actor: { email: identity.email },
      resource: { kind: 'redirect', key: `redirect:${path}`, display: path },
      changes: [{ field: 'path', after: path }],
    },
    async () => deps.github.removeRedirectFromMain(path),
  );
  sendJson(res, 200, { ok: true });
}

// Shared guard for the public, unauthenticated social-media and equipment GET endpoints - see
// rate-limit.ts for why they need one. Returns true (and has already written the 429 response) when the
// caller should stop, so route handlers below can `if (rejectIfRateLimited(...)) return;`... but
// since these live in a single if/else dispatch chain rather than their own functions, callers
// instead write `if (!rejectIfRateLimited(req, res)) await handleX(...)`.
function rejectIfRateLimited(req: IncomingMessage, res: ServerResponse): boolean {
  if (!isRateLimited(getClientIp(req))) return false;
  sendJson(res, 429, { error: 'Zbyt wiele żądań, spróbuj ponownie za chwilę.' });
  return true;
}

async function handleAdminUpdateDescription(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const folderId = requireDriveId(url.searchParams.get('folderId'), 'Brak folderId.');
  await requirePersonFolder(deps, folderId);
  const { description } = await readJsonBody<{ description?: string }>(req, deps.maxJsonBodyBytes);
  const value = description ?? '';
  await executeAuditedExternalMutation(deps.firestore, { action: 'profile.person.description.updated', actor: { email: identity.email }, resource: { kind: 'person', key: `person:${folderId}`, display: folderId }, changes: [{ field: 'descriptionHash', after: createHash('sha256').update(value).digest('hex') }, { field: 'descriptionLength', after: value.length }] }, async () => deps.drive.writeTextFile(folderId, 'Opis.txt', value));
  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  sendJson(res, 200, { ok: true });
}

async function handleAdminDeletePerson(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const folderId = requireDriveId(url.searchParams.get('folderId'), 'Brak folderId.');
  await requirePersonFolder(deps, folderId);
  await executeAuditedExternalMutation(deps.firestore, { action: 'profile.person.deleted', actor: { email: identity.email }, resource: { kind: 'person', key: `person:${folderId}`, display: folderId }, changes: [{ field: 'folderId', after: folderId }] }, async () => deps.drive.deleteFolder(folderId));
  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  sendJson(res, 200, { ok: true });
}

// KRKG-0070 (addendum): each entry in the "upload" department gets its already-published
// public-profile status attached, so the admin panel's per-person Upload view can tell a
// first-time submission (no public folder yet - name/description must be entered) from a repeat
// upload from an already-published member (name/description already fixed, shown read-only).
// Only meaningful for "upload" (every submission there IS a stagingFolderId); every other
// department gets null for all three fields, unused by the frontend outside "upload".
interface UploadOwner {
  email: string;
  firstName: string | null;
  lastName: string | null;
  nickname: string | null;
  categoryId: string | null;
  categoryLabel: string | null;
  status: MembershipStatus | null;
  driveFolderId: string | null;
}

async function enrichUploadEntryWithPublicStatus(
  deps: ServerDeps,
  person: Person,
  categoryLabels: ReadonlyMap<string, string>,
): Promise<Person & { rejectedPhotos: RejectedPhoto[]; nonPublicPhotos: NonPublicPhoto[]; owner: UploadOwner | null; publicFolderId: string | null; publicName: string | null; publicDescription: string | null; applicationDescription: string | null }> {
  // Shown greyed-out with a stamp in the admin Upload view; never counted as pending work (they
  // are not in person.mainPhoto/photos, which is all the pending counts look at).
  const rejectedPhotos = await listRejectedPhotos(deps.drive, person.folderId);
  const nonPublicPhotos = await listNonPublicPhotos(deps.drive, person.folderId);
  const ownerEmailRaw = await deps.drive.readTextFile(person.folderId, '.owner-email');
  const ownerEmail = ownerEmailRaw?.trim().toLowerCase();
  const member = ownerEmail ? await getMember(deps.firestore, ownerEmail) : null;
  // Who uploaded this, for the admin card's person pill (opens their profile drawer) - so the
  // submission can be matched to the member's account, category and status at a glance.
  const owner: UploadOwner | null = ownerEmail
    ? {
        email: ownerEmail,
        firstName: member?.firstName ?? null,
        lastName: member?.lastName ?? null,
        nickname: member?.nickname ?? null,
        categoryId: member?.categoryId ?? null,
        categoryLabel: member?.categoryId ? (categoryLabels.get(member.categoryId) ?? member.categoryId) : null,
        status: member?.status ?? null,
        driveFolderId: member?.driveFolderId ?? null,
      }
    : null;
  // The registration form's free-text description - prefills the admin's "Opis" for a first
  // publication.
  const applicationDescription = member?.description ?? null;
  const nullResult = { ...person, rejectedPhotos, nonPublicPhotos, owner, publicFolderId: null, publicName: null, publicDescription: null, applicationDescription };
  if (!member?.driveFolderId) return nullResult;
  const [folderName, description] = await Promise.all([
    deps.drive.getFolderName(member.driveFolderId),
    deps.drive.readTextFile(member.driveFolderId, 'Opis.txt'),
  ]);
  if (folderName == null) return nullResult;
  return {
    ...person,
    rejectedPhotos,
    nonPublicPhotos,
    owner,
    publicFolderId: member.driveFolderId,
    publicName: parsePersonFolderName(folderName).name,
    publicDescription: description,
    applicationDescription,
  };
}

// KRKG bugfix: this GET backs Zarządzanie ludźmi's Drive-folder-link picker
// (loadDriveFolderOptions in zarzadzanie-ludzmi.js), fetched inside the same Promise.all as the
// member list - it was left on authenticateAdmin when KRKG-0049 moved every other route on that
// page (list/transition/drive-folder/profile/lookup-lists) to authenticateAdminOrHovding, so a
// Firestore-role-only hovding's whole table load 403'd on this one call. The mutating people
// routes (order/category/photo/delete, Publiczne wizytówki's own scope) stay authenticateAdmin.
async function handleAdminListPeople(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  await deps.authenticateAdminOrHovding(req, res);
  const department = parseAdminDepartment(url.searchParams.get('category'));
  const folders = await bootstrapAboutUsStructure(deps.drive);
  const people = await fetchCategoryPeople(deps.drive, departmentFolderId(folders, department));
  if (department !== 'upload') {
    sendJson(res, 200, { people });
    return;
  }
  const categoryLabels = new Map((await getLookupList(deps.firestore, 'categories')).map(c => [c.id, c.label]));
  const enriched = await Promise.all(people.map(person => enrichUploadEntryWithPublicStatus(deps, person, categoryLabels)));
  sendJson(res, 200, { people: enriched });
}

// Renames the folder to reflect a new display order and/or name - the two always travel
// together (see buildPersonFolderName) so the admin panel sends both, even when only one
// actually changed, rather than this handler needing to fetch the current folder name first.
async function handleAdminUpdatePersonOrder(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { folderId: rawFolderId, name, order } = await readJsonBody<{ folderId?: string; name?: string; order?: number | null }>(
    req,
    deps.maxJsonBodyBytes,
  );
  const folderId = requireDriveId(rawFolderId, 'Brak folderId.');
  if (!name || !name.trim()) throw new AuthError('Brak imienia.', 400);
  await requirePersonFolder(deps, folderId);
  await executeAuditedExternalMutation(deps.firestore, { action: 'profile.person.order.updated', actor: { email: identity.email }, resource: { kind: 'person', key: `person:${folderId}`, display: name.trim() }, changes: [{ field: 'name', after: name.trim() }, { field: 'order', after: order ?? null }] }, async () => deps.drive.renameFolder(folderId, buildPersonFolderName(name, order ?? null)));
  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  sendJson(res, 200, { ok: true });
}

// Saves a manually dragged order of one public category ("Zarządzanie kolejnością"): `folderIds`
// is the whole category, first to last. Every person ends up numbered 1..N without gaps or
// duplicates, so the next newcomer gets N+1 (or lowest - 1 for Emeryci) and lands correctly. One
// audited order change per person whose number actually changes, same shape as the single-person
// handler above; a list that no longer matches Drive (someone added/moved meanwhile) is a 409.
async function handleAdminReorderPeople(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { category, folderIds } = await readJsonBody<{ category?: string; folderIds?: unknown }>(req, deps.maxJsonBodyBytes);
  const validCategory = parseAboutUsCategory(category ?? null);
  if (!Array.isArray(folderIds) || folderIds.length === 0) throw new AuthError('Brak folderIds.', 400);
  const ids = folderIds.map(id => requireDriveId(typeof id === 'string' ? id : undefined, 'Brak folderIds.'));
  const folders = await bootstrapAboutUsStructure(deps.drive);
  const current = await deps.drive.listGalleryFolders(folders.categories[validCategory]);
  let renames;
  try {
    renames = planCategoryReorder(current.map(f => ({ id: f.id, name: f.name })), ids);
  } catch (error) {
    throw new AuthError(`${(error as Error).message} Odśwież stronę i spróbuj ponownie.`, 409);
  }
  for (const { folderId, newName } of renames) {
    const { name, order } = parsePersonFolderName(newName);
    await executeAuditedExternalMutation(deps.firestore, { action: 'profile.person.order.updated', actor: { email: identity.email }, resource: { kind: 'person', key: `person:${folderId}`, display: name }, changes: [{ field: 'name', after: name }, { field: 'order', after: order }] }, async () => deps.drive.renameFolder(folderId, newName));
  }
  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  sendJson(res, 200, { ok: true, changed: renames.length });
}

// Moves a person's folder into a different department (any of the public categories, "upload", or
// "deleted" - the admin panel's "remove from site" action, see AboutUsFolders.deletedRoot) -
// e.g. reviewing a self-service submission and moving it out of the staging folder into
// Niewiasty/Kandydaci/etc. Drive's own move semantics (addParents/removeParents) are handled in
// moveFolder; this just resolves the target department name to its folder id.
//
// Moving into one of the *public* categories also reassigns the person's display order (see
// computeOrderForDepartmentMove): every department appends them at the end, except Emeryci,
// which prepends instead - by design, not something the admin panel asks for
// explicitly. "upload"/"deleted" skip this entirely since order is meaningless there.
async function handleAdminMovePerson(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { folderId: rawFolderId, category } = await readJsonBody<{ folderId?: string; category?: string }>(req, deps.maxJsonBodyBytes);
  const folderId = requireDriveId(rawFolderId, 'Brak folderId.');
  const department = parseAdminDepartment(category ?? null);
  await requirePersonFolder(deps, folderId);
  await executeAuditedExternalMutation(deps.firestore, { action: 'profile.person.category.changed', actor: { email: identity.email }, resource: { kind: 'person', key: `person:${folderId}`, display: folderId }, changes: [{ field: 'category', after: department }] }, async () => {
    const folders = await bootstrapAboutUsStructure(deps.drive); const targetFolderId = departmentFolderId(folders, department); const { name: currentFolderName } = await deps.drive.moveFolder(folderId, targetFolderId);
    if (isAboutUsCategory(department)) {
      const siblings = (await deps.drive.listGalleryFolders(targetFolderId)).filter(f => f.id !== folderId);
      const { newcomerOrder, renames } = planNewcomerOrder(department, siblings.map(f => ({ id: f.id, name: f.name })));
      for (const rename of renames) await deps.drive.renameFolder(rename.folderId, rename.newName);
      const { name: personName } = parsePersonFolderName(currentFolderName);
      await deps.drive.renameFolder(folderId, buildPersonFolderName(personName, newcomerOrder));
    }
  });

  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  sendJson(res, 200, { ok: true });
}

async function handleAdminUploadPhoto(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const folderId = url.searchParams.get('folderId');
  const fileName = url.searchParams.get('fileName');
  const mimeType = url.searchParams.get('mimeType') || 'application/octet-stream';
  if (!folderId || !fileName) throw new AuthError('Brak folderId lub fileName.', 400);
  requireDriveId(folderId, 'Brak folderId lub fileName.');
  requireAllowedMimeType(mimeType, deps.allowedMimeTypes);
  await requirePersonFolder(deps, folderId);
  const safeFileName = sanitizeUploadFileName(fileName, mimeType);
  const { result: uploaded } = await executeAuditedExternalMutation(deps.firestore, { action: 'profile.person.photo.added', actor: { email: identity.email }, resource: { kind: 'person', key: `person:${folderId}`, display: folderId }, changes: [{ field: 'fileId', after: 'pending' }] }, async () => deps.drive.uploadFileStream(folderId, safeFileName, mimeType, validatedUploadStream(req, deps.maxFileBytes, mimeType)), { eventInput: file => ({ action: 'profile.person.photo.added', actor: { email: identity.email }, resource: { kind: 'person', key: `person:${folderId}`, display: folderId }, changes: [{ field: 'fileId', after: file.id }] }) });
  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  // Drive may acknowledge the write before it has generated thumbnailLink. The response still
  // proves the file was saved, while null tells the client to use only a temporary local preview.
  let uploadedImage: Awaited<ReturnType<DriveClient['listImageFiles']>>[number] | undefined;
  try {
    uploadedImage = (await deps.drive.listImageFiles(folderId)).find(image => image.id === uploaded.id);
  } catch (error) {
    // The file has already been committed and audited. Drive's metadata index can lag or be
    // temporarily unavailable, so the client receives the durable file id and a null URL rather
    // than a false failure that would invite a duplicate upload.
    console.warn('Unable to load uploaded photo metadata:', error);
  }
  sendJson(res, 200, {
    photo: {
      id: uploaded.id,
      name: uploadedImage?.name ?? safeFileName,
      url: uploadedImage?.thumbnailLink ? resizeThumbnailUrl(uploadedImage.thumbnailLink, 300) : null,
    },
  });
}

async function handleAdminDeletePhoto(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const fileId = url.searchParams.get('fileId');
  // I4: this resource key must be `person:{folderId}`, matching photo.added/photo.main.changed/
  // in_memoriam.changed (the rest of this same person-photo action family) and the contract's
  // canonical `person:{personId}` notation - not the ad hoc `person:photo:{fileId}` it used
  // before, which isn't a notation the contract defines at all. folderId comes from the same
  // request-body/query source those sibling handlers use, supplied by the client the same way
  // (publiczne-wizytowki.js's delete-photo button now carries data-folder-id alongside
  // data-file-id).
  const folderId = url.searchParams.get('folderId');
  if (!fileId || !folderId) throw new AuthError('Brak fileId lub folderId.', 400);
  requireDriveId(fileId, 'Brak fileId lub folderId.');
  requireDriveId(folderId, 'Brak fileId lub folderId.');
  await requirePersonFolder(deps, folderId);
  await requireImageInFolder(deps, folderId, fileId);
  await executeAuditedExternalMutation(deps.firestore, { action: 'profile.person.photo.deleted', actor: { email: identity.email }, resource: { kind: 'person', key: `person:${folderId}`, display: folderId }, changes: [{ field: 'fileId', after: fileId }] }, async () => deps.drive.deleteFolder(fileId));
  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  sendJson(res, 200, { ok: true });
}

// Designates one photo in a folder as the "main" one, by giving it (and only it) the leading
// "!" that fetchCategoryPeople's alphabetical sort relies on (see the comment on isMain in
// handleWojownicyUploadPhoto below for why "!" specifically) - strips the prefix from whatever
// other file currently has it first, so exactly one photo is ever marked main at a time.
async function handleAdminSetMainPhoto(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { folderId, fileId } = await readJsonBody<{ folderId?: string; fileId?: string }>(req, deps.maxJsonBodyBytes);
  if (!folderId || !fileId) throw new AuthError('Brak folderId lub fileId.', 400);
  requireDriveId(folderId, 'Brak folderId lub fileId.');
  requireDriveId(fileId, 'Brak folderId lub fileId.');
  await requirePersonFolder(deps, folderId);
  // Checked before auditedSetMainPhoto: its rename loop would otherwise strip the "!" from the
  // real main photo before its postcondition notices the target was never in this folder.
  await requireImageInFolder(deps, folderId, fileId);
  await auditedSetMainPhoto(deps, identity.email, folderId, fileId);
  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  sendJson(res, 200, { ok: true });
}

// Extracted from handleAdminSetMainPhoto (KRKG-0070) so handleAdminApprovePhoto's post-transfer
// !main normalization is itself audited exactly the same way "Ustaw główne" already is - not a
// bare, untracked drive.renameFolder call. Designates fileId as the one "!"-prefixed (main) photo
// in folderId, stripping the prefix from whichever other file currently has it, so exactly one
// photo is ever marked main at a time.
async function auditedSetMainPhoto(deps: ServerDeps, actorEmail: string, folderId: string, fileId: string): Promise<void> {
  await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'profile.person.photo.main.changed',
      actor: { email: actorEmail },
      resource: { kind: 'person', key: `person:${folderId}`, display: folderId },
      changes: [{ field: 'mainPhoto', after: fileId }],
    },
    async () => {
      const images = await deps.drive.listImageFiles(folderId);
      for (const image of images) {
        const isTarget = image.id === fileId;
        const hasMainPrefix = image.name.startsWith('!');
        if (isTarget && !hasMainPrefix) await deps.drive.renameFolder(image.id, `!${image.name}`);
        else if (!isTarget && hasMainPrefix) await deps.drive.renameFolder(image.id, image.name.slice(1));
      }
      // KRKG-0083 design review: Drive has no multi-file atomic rename, so the loop above is a
      // list-then-N-PATCHes sequence that a partial failure (or a second concurrent call) can
      // leave in a state with zero or two "!"-prefixed files. The postcondition check has to live
      // INSIDE this effect, not after executeAuditedExternalMutation returns - only a throw from
      // in here is recorded as a failed audited operation (completeExternalOperation's `failed`
      // branch); once this call has already resolved, the audit trail has permanently committed a
      // `succeeded` event and there is no way to retract it.
      const after = await deps.drive.listImageFiles(folderId);
      const mainFiles = after.filter(image => image.name.startsWith('!'));
      if (mainFiles.length !== 1 || mainFiles[0].id !== fileId) {
        throw new Error(`Nie udało się jednoznacznie ustawić głównego zdjęcia (folder ${folderId}).`);
      }
    },
  );
}

// Moves a single photo into a different person's folder - see moveFile in drive.ts for why
// (reviewing an upload-staging submission for someone who already has an existing profile).
//
// I4 (final review): a transfer must show up in BOTH people's own Historia, not only the
// destination's - the source person's photo genuinely left their folder, which is exactly the
// kind of change their own history should record. The source folder id isn't known until the
// Drive move itself reads the file's current parent (moveFile now returns it - see its comment
// in drive.ts), so the intent declared before the effect still only names the destination (the
// one resource identifier this handler already had up front); the second, source-keyed event is
// added only in the final `eventInput`, atomically alongside the destination event, via
// executeAuditedExternalMutation's array support (implementation-contract.md: "a single
// backwards-compatible request that changes more than one independent effect may atomically emit
// one event per effect"). If Drive reports no previous parent at all (shouldn't happen for a real
// photo, but not assumed), only the destination event is emitted - never a fabricated source key.
async function handleAdminTransferPhoto(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { fileId, targetFolderId } = await readJsonBody<{ fileId?: string; targetFolderId?: string }>(
    req,
    deps.maxJsonBodyBytes,
  );
  if (!fileId || !targetFolderId) throw new AuthError('Brak fileId lub targetFolderId.', 400);
  requireDriveId(fileId, 'Brak fileId lub targetFolderId.');
  requireDriveId(targetFolderId, 'Brak fileId lub targetFolderId.');
  // Both ends must be a person's folder: the photo has to come out of one, and go into another.
  const sourceFolderId = await deps.drive.getFolderParentId(fileId);
  if (!sourceFolderId) throw new AuthError('Nie znaleziono pliku.', 404);
  await requirePersonFolder(deps, sourceFolderId);
  await requireImageInFolder(deps, sourceFolderId, fileId);
  await requirePersonFolder(deps, targetFolderId);
  await transferOnePhoto(deps, identity.email, fileId, targetFolderId);
  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  sendJson(res, 200, { ok: true });
}

// Shared by handleAdminTransferPhoto and handleAdminApprovePhoto (KRKG-0070) - identical
// action/event shape (source + destination Historia events), extracted rather than duplicated.
async function transferOnePhoto(deps: ServerDeps, actorEmail: string, fileId: string, targetFolderId: string): Promise<void> {
  await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'profile.person.photo.transferred',
      actor: { email: actorEmail },
      resource: { kind: 'person', key: `person:${targetFolderId}`, display: targetFolderId },
      changes: [{ field: 'fileId', after: fileId }, { field: 'folderId', after: targetFolderId }],
    },
    async () => deps.drive.moveFile(fileId, targetFolderId),
    {
      eventInput: ({ previousFolderId }) => {
        const destinationEvent: CanonicalAuditEventInput = {
          action: 'profile.person.photo.transferred',
          actor: { email: actorEmail },
          resource: { kind: 'person', key: `person:${targetFolderId}`, display: targetFolderId },
          changes: [{ field: 'fileId', after: fileId }, { field: 'folderId', after: targetFolderId }],
        };
        if (!previousFolderId || previousFolderId === targetFolderId) return destinationEvent;
        const sourceEvent: CanonicalAuditEventInput = {
          action: 'profile.person.photo.transferred',
          actor: { email: actorEmail },
          resource: { kind: 'person', key: `person:${previousFolderId}`, display: previousFolderId },
          changes: [{ field: 'fileId', before: fileId }, { field: 'folderId', after: targetFolderId }],
        };
        return [destinationEvent, sourceEvent];
      },
    },
  );
}

// KRKG-0070 (addendum): replaces "Przenieś" (handleAdminMovePerson) as the way to approve one or
// more pending uploads at once - moves every file in `fileIds` from the member's stable
// stagingFolderId into their stable public driveFolderId, creating the public folder (named ONLY
// from the admin-supplied `name`, never from MemberDoc.lastName/firstName/nickname/the staging folder's own
// name - see design.md) the first time only. `targetCategory`/`name`/`description` are only
// required (and only meaningful) when the member has no public folder yet - the admin panel's
// Upload view doesn't even send them for an already-published member, and this handler must not
// require them in that case either. Every effect below is its own separately audited operation
// (never combined - see the module comment on executeAuditedExternalMutation requiring every
// emitted event to share the intent's declared action): folder creation uses the same
// profile.person.created shape as every other new-person creation, the driveFolderId link reuses
// handleAdminSetMemberDriveFolder's exact profile.drive_folder.changed shape (this is an
// admin-owned Firestore field with its own established audited write path, not something to
// bypass with a bare setDoc), each file move reuses handleAdminTransferPhoto's exact
// profile.person.photo.transferred shape, and the !main cleanup reuses handleAdminSetMainPhoto's
// exact profile.person.photo.main.changed shape via auditedSetMainPhoto - if that last step fails,
// it is a failed, traceable Historia entry rather than a silent gap, and the manual recovery path
// is the pre-existing "Ustaw główne" button on the now-public folder: a retry of "Zatwierdź"
// itself is not possible at that point since the file has already left staging.
async function handleAdminApprovePhoto(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { fileIds, stagingFolderId, targetCategory, name, description } = await readJsonBody<{
    fileIds?: string[];
    stagingFolderId?: string;
    targetCategory?: string;
    name?: string;
    description?: string;
  }>(req, deps.maxJsonBodyBytes);
  if (!stagingFolderId || !Array.isArray(fileIds) || fileIds.length === 0) {
    throw new AuthError('Brak fileIds lub stagingFolderId.', 400);
  }
  // Tree membership is already enforced below (stagingFolderId must equal the owner's own
  // stagingFolderId, every fileId must be one of its images) - this only rejects malformed ids.
  requireDriveId(stagingFolderId, 'Brak fileIds lub stagingFolderId.');
  for (const fileId of fileIds) requireDriveId(fileId, 'Brak fileIds lub stagingFolderId.');
  // Validated eagerly (before touching Drive) whenever supplied, but only *required* inside the
  // "create the public folder" branch below - an already-published member's approval never sends
  // this at all (no category to pick, the folder is already fixed).
  const validCategory: AboutUsCategory | null = targetCategory ? parseAboutUsCategory(targetCategory) : null;

  const { ownerEmail, member, stagingImageById } = await loadStagingSubmission(deps, stagingFolderId, fileIds);

  let targetFolderId: string;
  if (member.driveFolderId) {
    // KRKG-0108: a link stored before PUT /admin/members/drive-folder validated its target may
    // point anywhere; approval must not move a member's photos into a folder that isn't a person
    // folder in a public category.
    await requirePersonFolder(deps, member.driveFolderId, 'public');
    targetFolderId = member.driveFolderId;
  } else {
    if (!name || !name.trim()) throw new AuthError('Brak imienia.', 400);
    if (!validCategory) throw new AuthError('Brak kategorii.', 400);
    // Pre-effect resource protocol (implementation-contract.md): no final Drive folder id exists
    // before the effect runs, so the correlation id is generated first and used as the intent's
    // immutable provisional resource key - not the browser-supplied identity.sub, which isn't a
    // correlation id and isn't unique per attempt.
    const correlationId = randomUUID();
    const provisionalResourceKey = `person:pending:${correlationId}`;
    const { result: newFolderId } = await executeAuditedExternalMutation(
      deps.firestore,
      {
        action: 'profile.person.created',
        actor: { email: identity.email },
        resource: { kind: 'person', key: provisionalResourceKey, display: name.trim() },
        changes: [{ field: 'name', after: name.trim() }, { field: 'category', after: validCategory }],
      },
      async () => {
        const folders = await bootstrapAboutUsStructure(deps.drive);
        // Numbered like a person moved in (see handleAdminMovePerson): joining a category is what
        // decides where they land, so a brand-new folder must not stay unnumbered (which would
        // sort it alphabetically after everyone else, even in Emeryci where newcomers go first).
        const siblings = await deps.drive.listGalleryFolders(folders.categories[validCategory]);
        const { newcomerOrder, renames } = planNewcomerOrder(validCategory, siblings.map(f => ({ id: f.id, name: f.name })));
        for (const rename of renames) await deps.drive.renameFolder(rename.folderId, rename.newName);
        const id = await deps.drive.createAlbumFolder(folders.categories[validCategory], buildPersonFolderName(name, newcomerOrder));
        if (description) await deps.drive.writeTextFile(id, 'Opis.txt', description);
        return id;
      },
      {
        correlationId,
        provisionalResourceKey,
        eventInput: id => ({
          action: 'profile.person.created',
          actor: { email: identity.email },
          resource: { kind: 'person', key: `person:${id}`, display: name.trim() },
          changes: [{ field: 'name', after: name.trim() }, { field: 'category', after: validCategory }],
        }),
      },
    );
    targetFolderId = newFolderId;
    // Admin-owned field - audited exactly like the existing "Folder na stronie" admin action
    // (handleAdminSetMemberDriveFolder), reusing the same declared route/action rather than a
    // bare Firestore write, so this link change is traceable in Historia.
    await executeDeclaredAuditedMutation(
      deps,
      AUDITED_MEMBER_MUTATION_ROUTES.memberDriveFolder,
      'profile.drive_folder.changed',
      async tx => {
        const current = await tx.getDoc<MemberDoc>('members', ownerEmail);
        return {
          actor: { email: identity.email },
          resource: { kind: 'member', key: `member:${ownerEmail}`, display: 'member' },
          changes: [{ field: 'folderId', before: current?.driveFolderId ?? null, after: targetFolderId }],
        };
      },
      tx => setMemberDriveFolderId(tx, ownerEmail, targetFolderId),
    );
  }

  for (const fileId of fileIds) {
    const wasMain = stagingImageById.get(fileId)!.name.startsWith('!');
    await transferOnePhoto(deps, identity.email, fileId, targetFolderId);
    // Inwariant jednego "!" (design.md §3 krok 8): re-list the target folder AFTER each move; if
    // some OTHER file there already carries "!", re-assert IT as main via the same audited
    // operation "Ustaw główne" uses (auditedSetMainPhoto). Applied per file, in fileIds order, so
    // a batch where more than one moved file happened to carry "!" still ends with exactly one.
    if (wasMain) {
      const targetImages = await deps.drive.listImageFiles(targetFolderId);
      const existingMain = targetImages.find(image => image.id !== fileId && image.name.startsWith('!'));
      if (existingMain) {
        await auditedSetMainPhoto(deps, identity.email, targetFolderId, existingMain.id);
      }
    }
  }

  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  await sendNotifications(deps.mailer, deps.firestore, [photoDecisionMessage(ownerEmail, 'approved', fileIds.length, null, deps.allowedOrigin)]);
  sendJson(res, 200, { folderId: targetFolderId });
}

// Shared by the approve and reject handlers: resolves a staging folder's owner and checks that
// every named file is one of that folder's pending (direct-child) images. Validates the WHOLE
// batch before anything moves - fail-closed: a request naming even one file outside this folder
// (including an already-rejected one, which lives in the Odrzucone subfolder) acts on none of them.
async function loadStagingSubmission(deps: ServerDeps, stagingFolderId: string, fileIds: readonly string[]) {
  const ownerEmailRaw = await deps.drive.readTextFile(stagingFolderId, '.owner-email');
  const ownerEmail = ownerEmailRaw?.trim().toLowerCase();
  if (!ownerEmail) throw new AuthError('Nie znaleziono właściciela tego zgłoszenia.', 404);
  const member = await getMember(deps.firestore, ownerEmail);
  if (!member) throw new AuthError('Nie znaleziono właściciela tego zgłoszenia.', 404);
  if (member.stagingFolderId !== stagingFolderId) throw new AuthError('To nie jest aktualny folder zgłoszeniowy tej osoby.', 404);
  const stagingImages = await deps.drive.listImageFiles(stagingFolderId);
  const stagingImageById = new Map(stagingImages.map(image => [image.id, image]));
  for (const fileId of fileIds) {
    if (!stagingImageById.has(fileId)) throw new AuthError('Ten plik nie należy do tego folderu.', 404);
  }
  return { ownerEmail, member, stagingImageById };
}

async function loadNonPublicSubmission(deps: ServerDeps, stagingFolderId: string, fileIds: readonly string[]) {
  const ownerEmailRaw = await deps.drive.readTextFile(stagingFolderId, '.owner-email');
  const ownerEmail = ownerEmailRaw?.trim().toLowerCase();
  if (!ownerEmail) throw new AuthError('Nie znaleziono właściciela tego zgłoszenia.', 404);
  const member = await getMember(deps.firestore, ownerEmail);
  if (!member) throw new AuthError('Nie znaleziono właściciela tego zgłoszenia.', 404);
  if (member.stagingFolderId !== stagingFolderId) throw new AuthError('To nie jest aktualny folder zgłoszeniowy tej osoby.', 404);
  const nonPublicFolderId = await findNonPublicPhotosFolder(deps.drive, stagingFolderId);
  if (!nonPublicFolderId) throw new AuthError('Nie znaleziono folderu zdjęć niepublicznych.', 404);
  const nonPublicImageById = new Map((await deps.drive.listImageFiles(nonPublicFolderId)).map(image => [image.id, image]));
  for (const fileId of fileIds) {
    if (!nonPublicImageById.has(fileId)) throw new AuthError('To zdjęcie nie ma statusu „Nie na publiczną stronę”.', 404);
  }
  return { ownerEmail, member, nonPublicFolderId, nonPublicImageById };
}

async function handleAdminMarkPhotoNotPublic(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { fileIds, stagingFolderId } = await readJsonBody<{ fileIds?: string[]; stagingFolderId?: string }>(req, deps.maxJsonBodyBytes);
  if (!stagingFolderId || !Array.isArray(fileIds) || fileIds.length === 0) throw new AuthError('Brak fileIds lub stagingFolderId.', 400);
  requireDriveId(stagingFolderId, 'Brak fileIds lub stagingFolderId.');
  for (const fileId of fileIds) requireDriveId(fileId, 'Brak fileIds lub stagingFolderId.');

  const { ownerEmail } = await loadStagingSubmission(deps, stagingFolderId, fileIds);
  const nonPublicFolderId = await ensureNonPublicPhotosFolder(deps.drive, stagingFolderId);
  const resourceKey = `member:${ownerEmail}:submission:${stagingFolderId}`;
  for (const fileId of fileIds) {
    await executeAuditedExternalMutation(
      deps.firestore,
      {
        action: 'profile.photo_submission.photo_marked_non_public',
        actor: { email: identity.email },
        resource: { kind: 'memberSubmission', key: resourceKey, display: stagingFolderId },
        changes: [{ field: 'fileId', after: fileId }, { field: 'publicationStatus', before: 'pending', after: 'not_public' }],
      },
      async () => deps.drive.moveFile(fileId, nonPublicFolderId),
    );
  }
  sendJson(res, 200, { ok: true });
}

async function handleAdminRestorePhotoToPending(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { fileIds, stagingFolderId } = await readJsonBody<{ fileIds?: string[]; stagingFolderId?: string }>(req, deps.maxJsonBodyBytes);
  if (!stagingFolderId || !Array.isArray(fileIds) || fileIds.length === 0) throw new AuthError('Brak fileIds lub stagingFolderId.', 400);
  requireDriveId(stagingFolderId, 'Brak fileIds lub stagingFolderId.');
  for (const fileId of fileIds) requireDriveId(fileId, 'Brak fileIds lub stagingFolderId.');

  const { ownerEmail, nonPublicFolderId } = await loadNonPublicSubmission(deps, stagingFolderId, fileIds);
  const resourceKey = `member:${ownerEmail}:submission:${stagingFolderId}`;
  for (const fileId of fileIds) {
    await executeAuditedExternalMutation(
      deps.firestore,
      {
        action: 'profile.photo_submission.photo_restored_to_pending',
        actor: { email: identity.email },
        resource: { kind: 'memberSubmission', key: resourceKey, display: stagingFolderId },
        changes: [{ field: 'fileId', after: fileId }, { field: 'publicationStatus', before: 'not_public', after: 'pending' }],
      },
      async () => deps.drive.moveFile(fileId, stagingFolderId),
    );
  }
  sendJson(res, 200, { ok: true });
}

// Moves the selected pending photos into the staging folder's "Odrzucone" subfolder (see
// photo-rejections.ts), records the admin's optional comment next to them and e-mails the member.
// The member then sees them on /profil/ stamped "Odrzucone" and can only remove them.
async function handleAdminRejectPhoto(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const body = await readJsonBody<{ fileIds?: string[]; stagingFolderId?: string; reason?: unknown }>(req, deps.maxJsonBodyBytes);
  const { fileIds, stagingFolderId } = body;
  if (!stagingFolderId || !Array.isArray(fileIds) || fileIds.length === 0) {
    throw new AuthError('Brak fileIds lub stagingFolderId.', 400);
  }
  requireDriveId(stagingFolderId, 'Brak fileIds lub stagingFolderId.');
  for (const fileId of fileIds) requireDriveId(fileId, 'Brak fileIds lub stagingFolderId.');
  const reason = normalizeRejectionReason(body.reason);
  if (reason === undefined) throw new AuthError(`Komentarz może mieć najwyżej ${MAX_REJECTION_REASON_LENGTH} znaków.`, 400);

  const { ownerEmail } = await loadStagingSubmission(deps, stagingFolderId, fileIds);
  const rejectedFolderId = await ensureRejectedFolder(deps.drive, stagingFolderId);
  // Comment first, then the moves: a photo that reaches Odrzucone always has its comment, while
  // a failure part-way leaves at most a harmless comment entry for a photo that is still pending.
  await recordRejections(deps.drive, rejectedFolderId, fileIds, {
    comment: reason,
    rejectedAt: new Date().toISOString(),
    rejectedBy: identity.email.toLowerCase(),
  });
  const resourceKey = `member:${ownerEmail}:submission:${stagingFolderId}`;
  for (const fileId of fileIds) {
    await executeAuditedExternalMutation(
      deps.firestore,
      {
        action: 'profile.photo_submission.photo_rejected',
        actor: { email: identity.email },
        resource: { kind: 'memberSubmission', key: resourceKey, display: stagingFolderId },
        changes: [{ field: 'fileId', after: fileId }, { field: 'reasonLength', after: reason?.length ?? 0 }],
      },
      async () => deps.drive.moveFile(fileId, rejectedFolderId),
    );
  }

  invalidateAboutUsCache();
  await sendNotifications(deps.mailer, deps.firestore, [photoDecisionMessage(ownerEmail, 'rejected', fileIds.length, reason, deps.allowedOrigin)]);
  sendJson(res, 200, { ok: true });
}

// Toggles the "Oznacz jako in memoriam" marker (see IN_MEMORIAM_FILE_NAME in about-us.ts) - the
// public site renders this person's photos grayscale with a black diagonal ribbon once set.
async function handleAdminSetInMemoriam(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { folderId, inMemoriam } = await readJsonBody<{ folderId?: string; inMemoriam?: boolean }>(req, deps.maxJsonBodyBytes);
  if (!folderId || typeof inMemoriam !== 'boolean') throw new AuthError('Brak folderId lub inMemoriam.', 400);
  requireDriveId(folderId, 'Brak folderId lub inMemoriam.');
  await requirePersonFolder(deps, folderId);
  await executeAuditedExternalMutation(deps.firestore, { action: 'profile.person.in_memoriam.changed', actor: { email: identity.email }, resource: { kind: 'person', key: `person:${folderId}`, display: folderId }, changes: [{ field: 'inMemoriam', after: inMemoriam }] }, async () => deps.drive.writeTextFile(folderId, IN_MEMORIAM_FILE_NAME, inMemoriam ? 'true' : 'false'));
  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  sendJson(res, 200, { ok: true });
}

async function handleWojownicyUploadWhoami(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  sendJson(res, 200, identityResponseBody(identity));
}

// Serves the live HTML export of one of the two Wojownicy-only Google Docs (Zasady Bractwa,
// Poradnik Walki) - same membership gate as the rest of /wojownicy-upload/*. Fetched fresh from
// Drive on every request (no on-disk/repo caching, deliberately - see config.ts's wojownicyDocs
// comment on why that matters here), so editing the Doc in Google is all it takes to update
// the page.
async function handleWojownicyDoc(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  await deps.authenticateWojownicyUpload(req, res);
  const key = url.searchParams.get('key');
  const fileId = key ? deps.wojownicyDocs[key] : undefined;
  if (!fileId) throw new AuthError('Nieznany dokument.', 404);
  const html = await deps.drive.exportDocHtml(fileId);
  sendJson(res, 200, { html });
}

// A member's stagingFolderId (members.ts, KRKG-0070) is a permanent, per-member private folder -
// once created it is reused for every future submission forever, regardless of whether the
// member has since been published. This replaces the old driveFolderId-based reuse check, which
// stopped reusing the folder the moment an admin approved it (moved it out of "upload"), causing
// a member's next upload to silently create a brand-new folder and overwrite driveFolderId,
// orphaning their existing public photos/description - the reported KRKG-0070 bug.
async function findReusableSubmissionFolder(deps: ServerDeps, member: MemberDoc | null): Promise<string | null> {
  if (!member?.stagingFolderId) return null;
  const exists = await deps.drive.folderExists(member.stagingFolderId);
  return exists ? member.stagingFolderId : null;
}

// Creates the per-submission staging folder (Strona/O Nas/upload/{Imię} - {email} - {data}) and
// issues a submission token exactly like handleStart does for gallery uploads - the two photo
// endpoints below require it, so one group member can't upload into another's (or an admin
// category's) folder just by guessing/reusing a folderId.
//
// Idempotent per member (KRKG photo-duplication fix): a member who submits more than once while
// their previous submission is still pending reuses that same folder (see
// findReusableSubmissionFolder) instead of minting a new one every time - previously this always
// created a brand-new Drive folder/"person" on every call, so a member re-saving their profile
// (or retrying after a failed photo upload) accumulated multiple near-duplicate, mostly-empty
// entries in the admin's Upload (zgłoszenia) queue, exactly as reported.
async function handleWojownicyUploadSubmit(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const { name } = await readJsonBody<{ name?: string }>(req, deps.maxJsonBodyBytes);
  if (!name || !name.trim()) throw new AuthError('Brak imienia.', 400);

  const member = await getMember(deps.firestore, identity.email);
  const folderId = await getOrCreateStagingFolder(deps, identity, member, name);
  const submissionToken = issueSubmissionToken(
    { folderId, sub: identity.sub, exp: Date.now() + SUBMISSION_TTL_MS },
    deps.submissionTokenSecret,
  );
  sendJson(res, 200, { folderId, submissionToken });
}

// Shared by the member (/wojownicy-upload/submit) and applicant (/membership/photos/start) flows:
// reuses the member's permanent staging folder, or creates it on first use.
async function getOrCreateStagingFolder(
  deps: ServerDeps,
  identity: SessionClaims,
  member: MemberDoc | null,
  name: string,
): Promise<string> {
  const reusableFolderId = await findReusableSubmissionFolder(deps, member);

  let folderId: string;
  if (reusableFolderId) {
    folderId = reusableFolderId;
  } else {
    const folders = await bootstrapAboutUsStructure(deps.drive);
    const date = new Date().toISOString().slice(0, 10);
    const folderName = `${name.trim()} - ${identity.email} - ${date}`;
    // Pre-effect resource protocol - see the matching comment in handleAdminApprovePhoto. Final
    // resource key format (member:{actorEmail}:submission:{folderId}) is
    // implementation-contract.md's "Pre-effect resource protocol" list, not the generic
    // person:{personId}/gallery:{folderId} notation.
    const correlationId = randomUUID();
    const provisionalResourceKey = `memberSubmission:pending:${correlationId}`;
    const { result: createdFolderId } = await executeAuditedExternalMutation(
      deps.firestore,
      {
        action: 'profile.photo_submission.created',
        actor: { email: identity.email },
        resource: { kind: 'memberSubmission', key: provisionalResourceKey, display: name.trim() },
        changes: [{ field: 'name', after: name.trim() }],
      },
      () => deps.drive.createAlbumFolder(folders.uploadRoot, folderName),
      {
        correlationId,
        provisionalResourceKey,
        eventInput: newFolderId => ({
          action: 'profile.photo_submission.created',
          actor: { email: identity.email },
          resource: { kind: 'memberSubmission', key: `member:${identity.email.toLowerCase()}:submission:${newFolderId}`, display: name.trim() },
          changes: [{ field: 'name', after: name.trim() }],
        }),
      },
    );
    folderId = createdFolderId;
    // Self-service linkage: the member's own submission sets THEIR OWN stagingFolderId - never
    // driveFolderId (public, admin-owned, see setMemberDriveFolderId's own comment).
    if (member) {
      await setMemberStagingFolderId(deps.firestore, identity.email, folderId);
      await deps.drive.writeTextFile(folderId, '.owner-email', identity.email);
    }
    // The admin panel's Upload (zgłoszenia) list (fetchCategoryPeople) caches per category for up
    // to 6h - without this, a brand-new submission folder could stay invisible to an admin who
    // already had that page open/cached earlier in the day.
    invalidateAboutUsCache();
  }
  return folderId;
}

// isMain=true renames whatever the browser called the file to "!main.<ext>" - every other photo
// keeps its own original name. The leading "!" is load-bearing, not decorative: about-us.ts's
// fetchCategoryPeople picks the *alphabetically first* file (Drive's orderBy=name) as the
// person's main photo, and a plain "main.<ext>" is not guaranteed to sort before an extra
// photo's original camera/phone filename (e.g. "IMG_1234.jpg" sorts before "main.jpg" - 'I' <
// 'm'), which was silently showing the wrong photo as the cover once moved into a public
// category. "!" sorts before every digit and letter, so this file always wins regardless of
// what the other photos happen to be named.
async function handleWojownicyUploadPhoto(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const folderId = url.searchParams.get('folderId');
  const fileName = url.searchParams.get('fileName');
  const mimeType = url.searchParams.get('mimeType') || 'application/octet-stream';
  const isMain = url.searchParams.get('isMain') === 'true';
  if (!folderId || !fileName) throw new AuthError('Brak folderId lub fileName.', 400);
  requireDriveId(folderId, 'Brak folderId lub fileName.');
  requireAllowedMimeType(mimeType, deps.allowedMimeTypes);
  const claims = verifySubmissionToken(requireSubmissionToken(req), deps.submissionTokenSecret);
  checkSubmissionOwnership(claims, folderId, identity.sub);

  const targetName = isMain ? `!main.${extensionForMimeType(mimeType)}` : sanitizeUploadFileName(fileName, mimeType);
  await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'profile.photo_submission.photo_added',
      actor: { email: identity.email },
      // I4: matches profile.photo_submission.created's own final resource key
      // (`member:{actorEmail}:submission:{folderId}`, implementation-contract.md's canonical
      // notation) - not the ad hoc `memberSubmission:{folderId}` this used before, which meant
      // the two halves of the same submission were unreachable via the same Historia/resourceKey
      // filter.
      resource: { kind: 'memberSubmission', key: `member:${identity.email.toLowerCase()}:submission:${folderId}`, display: folderId },
      changes: [{ field: 'fileId', after: 'pending' }],
    },
    async () => {
      const reserved = await reserveUploadSlot(deps.drive, folderId, deps.maxFilesPerSubmission);
      if (!reserved) {
        throw new AuthError(`Zgłoszenie osiągnęło maksymalną liczbę zdjęć (${deps.maxFilesPerSubmission}).`, 400);
      }
      try {
        return await deps.drive.uploadFileStream(
          folderId,
          targetName,
          mimeType,
          validatedUploadStream(req, deps.maxFileBytes, mimeType),
        );
      } catch (err) {
        releaseUploadSlot(folderId);
        throw err;
      }
    },
    {
      eventInput: uploaded => ({
        action: 'profile.photo_submission.photo_added',
        actor: { email: identity.email },
        // I4: matches profile.photo_submission.created's own final resource key
        // (`member:{actorEmail}:submission:{folderId}`, implementation-contract.md's canonical
        // notation) - not the ad hoc `memberSubmission:{folderId}` this used before, which meant
        // the two halves of the same submission were unreachable via the same Historia/resourceKey
        // filter.
        resource: { kind: 'memberSubmission', key: `member:${identity.email.toLowerCase()}:submission:${folderId}`, display: folderId },
        changes: [{ field: 'fileId', after: uploaded.id }],
      }),
    },
  );
  // Same reasoning as handleWojownicyUploadSubmit's cache invalidation: without it, a photo just
  // uploaded into an already-cached category (most commonly "upload" itself) can stay invisible
  // to an admin browsing that page for up to 6h.
  invalidateAboutUsCache();
  sendJson(res, 200, { ok: true });
}

// Registration photos (Zarejestruj się). A pending applicant can't reach /wojownicy-upload/*
// (active members only), so these two routes mirror it for applicants - into the same permanent
// staging folder, so the photos land in the admin's Upload (zgłoszenia) queue - but with much
// tighter limits, since the registration form is open to any Google account: at most
// APPLICANT_MAX_PHOTOS photos per application, each at most APPLICANT_MAX_PHOTO_BYTES.
export const APPLICANT_MAX_PHOTOS = 3;
export const APPLICANT_MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const STAGED_IMAGE_NAME = /\.(jpe?g|png|webp|heic|heif)$/i;

// The staging folder also holds .owner-email and the Odrzucone subfolder - only photos count.
async function countStagedImages(drive: DriveClient, folderId: string): Promise<number> {
  const files = await drive.listFiles(folderId);
  return files.filter(f => STAGED_IMAGE_NAME.test(f.name)).length;
}

// Unlike reserveUploadSlot, re-reads Drive on every call (cheap at 3 files) and only tracks
// uploads still in flight in memory, so a photo the applicant deleted frees its slot again.
const applicantUploadsInFlight = new Map<string, number>();

async function reserveApplicantPhotoSlot(drive: DriveClient, folderId: string): Promise<boolean> {
  return withFolderLock(`applicant:${folderId}`, async () => {
    const inFlight = applicantUploadsInFlight.get(folderId) ?? 0;
    const stored = await countStagedImages(drive, folderId);
    if (stored + inFlight >= APPLICANT_MAX_PHOTOS) return false;
    applicantUploadsInFlight.set(folderId, inFlight + 1);
    return true;
  });
}

function releaseApplicantPhotoSlot(folderId: string): void {
  const inFlight = (applicantUploadsInFlight.get(folderId) ?? 0) - 1;
  if (inFlight > 0) applicantUploadsInFlight.set(folderId, inFlight);
  else applicantUploadsInFlight.delete(folderId);
}

async function requirePendingApplicant(deps: ServerDeps, email: string): Promise<MemberDoc> {
  const member = await getMember(deps.firestore, email);
  if (!member || member.status !== 'pending') {
    throw new AuthError('Zdjęcia można dodać tylko do zgłoszenia oczekującego na akceptację.', 403);
  }
  return member;
}

async function handleMembershipPhotosStart(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateSessionOnly(req, res);
  const member = await requirePendingApplicant(deps, identity.email);
  const folderId = await getOrCreateStagingFolder(deps, identity, member, `${member.lastName} ${member.firstName}`.trim());
  const stored = await countStagedImages(deps.drive, folderId);
  const submissionToken = issueSubmissionToken(
    { folderId, sub: identity.sub, exp: Date.now() + SUBMISSION_TTL_MS },
    deps.submissionTokenSecret,
  );
  sendJson(res, 200, {
    folderId,
    submissionToken,
    remainingPhotos: Math.max(0, APPLICANT_MAX_PHOTOS - stored),
    maxPhotoBytes: APPLICANT_MAX_PHOTO_BYTES,
  });
}

async function handleMembershipPhoto(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateSessionOnly(req, res);
  const folderId = url.searchParams.get('folderId');
  const fileName = url.searchParams.get('fileName');
  const mimeType = url.searchParams.get('mimeType') || 'application/octet-stream';
  const isMain = url.searchParams.get('isMain') === 'true';
  if (!folderId || !fileName) throw new AuthError('Brak folderId lub fileName.', 400);
  requireDriveId(folderId, 'Brak folderId lub fileName.');
  requireAllowedMimeType(mimeType, deps.allowedMimeTypes);
  // Fails fast on an honest oversized upload; validatedUploadStream below still enforces the cap
  // on the actual bytes, whatever the header claims.
  const declaredLength = Number(req.headers['content-length']);
  if (Number.isFinite(declaredLength) && declaredLength > APPLICANT_MAX_PHOTO_BYTES) {
    throw new AuthError(`Plik przekracza maksymalny dozwolony rozmiar (${APPLICANT_MAX_PHOTO_BYTES / 1024 / 1024} MB).`, 413);
  }
  const claims = verifySubmissionToken(requireSubmissionToken(req), deps.submissionTokenSecret);
  checkSubmissionOwnership(claims, folderId, identity.sub);
  const member = await requirePendingApplicant(deps, identity.email);
  if (member.stagingFolderId !== folderId) throw new AuthError('Nieprawidłowy folder zgłoszenia.', 403);

  const targetName = isMain ? `!main.${extensionForMimeType(mimeType)}` : sanitizeUploadFileName(fileName, mimeType);
  const resource = { kind: 'memberSubmission' as const, key: `member:${identity.email.toLowerCase()}:submission:${folderId}`, display: folderId };
  await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'profile.photo_submission.photo_added',
      actor: { email: identity.email },
      resource,
      changes: [{ field: 'fileId', after: 'pending' }],
    },
    async () => {
      if (!(await reserveApplicantPhotoSlot(deps.drive, folderId))) {
        throw new AuthError(`Zgłoszenie może mieć najwyżej ${APPLICANT_MAX_PHOTOS} zdjęcia.`, 400);
      }
      try {
        return await deps.drive.uploadFileStream(
          folderId,
          targetName,
          mimeType,
          validatedUploadStream(req, APPLICANT_MAX_PHOTO_BYTES, mimeType),
        );
      } finally {
        releaseApplicantPhotoSlot(folderId);
      }
    },
    {
      eventInput: uploaded => ({
        action: 'profile.photo_submission.photo_added',
        actor: { email: identity.email },
        resource,
        changes: [{ field: 'fileId', after: uploaded.id }],
      }),
    },
  );
  invalidateAboutUsCache();
  sendJson(res, 200, { ok: true });
}

// Marks the end of one upload session (the browser calls it once, after its last
// POST /wojownicy-upload/photo) so admins get ONE "new photos waiting" e-mail per session instead
// of one per file. Same submission-token ownership check as the photo route. No business write:
// the photos themselves were already audited one by one, this only notifies.
async function handleWojownicyUploadFinish(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const { folderId, photoCount } = await readJsonBody<{ folderId?: string; photoCount?: unknown }>(req, deps.maxJsonBodyBytes);
  requireDriveId(folderId, 'Brak folderId.');
  const claims = verifySubmissionToken(requireSubmissionToken(req), deps.submissionTokenSecret);
  checkSubmissionOwnership(claims, folderId!, identity.sub);
  if (typeof photoCount !== 'number' || !Number.isInteger(photoCount) || photoCount < 1 || photoCount > deps.maxFilesPerSubmission) {
    throw new AuthError('Nieprawidłowa liczba zdjęć.', 400);
  }
  const member = await getMember(deps.firestore, identity.email);
  await notifyPhotosSubmitted(deps, {
    email: identity.email.toLowerCase(),
    firstName: member?.firstName ?? '',
    lastName: member?.lastName ?? '',
    nickname: member?.nickname ?? null,
  }, photoCount);
  sendJson(res, 200, { ok: true });
}

// Lista Wyjazdowa (KRKG's trip-roster feature, Plan A) - same authenticateWojownicyUpload gate
// as the rest of this cluster (live kruki Google Group membership), since every route here
// reads or writes only the caller's own member/profile record, keyed by their session email.

// Free-text length caps. maxJsonBodyBytes already bounds a request as a whole; these keep a
// single field from being the thing that fills it, and keep the roster/summary views (Plan B)
// renderable.
const LW_MAX_NAME_LENGTH = 120;
const LW_MAX_DESCRIPTION_LENGTH = 500;
// Event descriptions hold logistics prose (meeting point, links, what to bring) rather than the
// one-line captions LW_MAX_DESCRIPTION_LENGTH bounds elsewhere, so they get their own, larger cap.
const LW_MAX_EVENT_DESCRIPTION_LENGTH = 2000;
const LW_MAX_EVENT_URL_LENGTH = 500;
// The registration form's "Napisz, kim jesteś, skąd się wziąłeś." - a few paragraphs, still well
// inside maxJsonBodyBytes even in multi-byte Polish.
const APPLICATION_MAX_DESCRIPTION_LENGTH = 2000;

// The PUT bodies are untrusted JSON, not the typed shapes TypeScript's `Partial<...>` annotation
// pretends they are: without these guards a `{"weaponIds": "x"}` reaches saveProfile's `.map()`
// and surfaces as an uncaught 500 rather than a clean, Polish-language 400.
function requireTrimmedString(value: unknown, maxLength: number, message: string): string {
  if (typeof value !== 'string') throw new AuthError(message, 400);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) throw new AuthError(message, 400);
  return trimmed;
}

function optionalTrimmedString(value: unknown, maxLength: number, message: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  return requireTrimmedString(value, maxLength, message);
}

// Absent means "nothing of this kind", which is a legitimate profile (no weapons yet); anything
// present but non-array is a malformed request.
function requireArray(value: unknown, message: string): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new AuthError(message, 400);
  return value;
}

// Referential integrity against lookupLists, which Firestore itself cannot enforce (no foreign
// keys - design.md §5). Without this a member can persist a sectionId that resolves to nothing,
// which would silently break Plan B's roster grouping by Sekcja. Retired items are accepted on
// purpose: "retired" withdraws a value from *new* selection in the UI, it does not invalidate
// the profiles already referencing it, so someone whose section was retired can still re-save.
function requireKnownLookupId(items: { id: string }[], id: string, message: string): void {
  if (!items.some((item) => item.id === id)) throw new AuthError(message, 400);
}

async function handleListaWyjazdowaGetMember(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const member = await getMember(deps.firestore, identity.email);
  sendJson(res, 200, { member });
}

// Shared by handleListaWyjazdowaPutMember (self-service + accountant/admin from Lista Członków)
// and handleAdminUpdateMemberProfile (admin panel's Spis Ludności page, KRKG-0049) - same field
// validation either way, only the auth gate and target-resolution differ.
async function parseMemberWritableFields(deps: ServerDeps, body: Record<string, unknown>): Promise<MemberWritableFields> {
  // KRKG-0103: Nazwisko and Imię are both required now - no more "at least one of
  // fullName/nickname" fallback. Ksywa stays genuinely optional.
  const lastName = requireTrimmedString(body.lastName, LW_MAX_NAME_LENGTH, 'Nazwisko jest wymagane.');
  const firstName = requireTrimmedString(body.firstName, LW_MAX_NAME_LENGTH, 'Imię jest wymagane.');
  const nicknameInput = optionalTrimmedString(
    body.nickname,
    LW_MAX_NAME_LENGTH,
    `Ksywa może mieć najwyżej ${LW_MAX_NAME_LENGTH} znaków.`,
  );
  const fields: MemberWritableFields = {
    lastName,
    firstName,
    nickname: nicknameInput,
    sectionId: requireTrimmedString(body.sectionId, LW_MAX_NAME_LENGTH, 'Sekcja jest wymagana.'),
  };
  const lookupLists = await getAllLookupLists(deps.firestore);
  requireKnownLookupId(lookupLists.sections, fields.sectionId, 'Wybrana sekcja nie istnieje.');
  return fields;
}

// Self-service by default (targets the caller); an accountant/admin editing someone else's
// record from the Lista Członków page (KRKG-0047) passes ?memberEmail=, gated by requireRole -
// the same ?memberEmail= convention as the wpisowe/dues endpoints below, rather than a separate
// admin-only route, since the validation (name/nickname length, known sectionId) is identical
// either way.
async function handleListaWyjazdowaPutMember(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const targetEmailParam = url.searchParams.get('memberEmail');
  if (targetEmailParam) {
    await requireRole(deps.firestore, identity.email, 'accountant');
  }
  const targetEmail = targetEmailParam ?? identity.email;
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const fields = await parseMemberWritableFields(deps, body);
  const companionIds = await listCompanionIds(deps.firestore, targetEmail);
  // Filled by the audit factory, which runs first in the same transaction attempt - every read
  // (member, companions) happens there, before the writes below.
  let existing: MemberDoc | null = null;
  let followingCompanions: PersonDoc[] = [];
  const { result: member } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.tripMember,
    'profile.member.updated',
    async tx => {
      existing = await tx.getDoc<MemberDoc>('members', targetEmail.toLowerCase());
      if (!existing) throw new AuthError('Nie znaleziono takiego członka.', 404);
      followingCompanions = await findCompanionsFollowingSection(tx, targetEmail, companionIds, existing.sectionId, fields.sectionId);
      return {
        actor: { email: identity.email },
        resource: { kind: 'member', key: `member:${targetEmail.toLowerCase()}`, display: 'member' },
        changes: [
          { field: 'lastName', before: existing.lastName, after: fields.lastName },
          { field: 'firstName', before: existing.firstName, after: fields.firstName },
          { field: 'nickname', before: existing.nickname, after: fields.nickname },
          { field: 'sectionId', before: existing.sectionId, after: fields.sectionId },
          ...(followingCompanions.length ? [{ field: 'movedCompanions', after: followingCompanions.length }] : []),
        ],
      };
    },
    async tx => {
      const saved = await saveMember(tx, targetEmail, fields, identity.email, existing);
      await moveCompanionsToSection(tx, followingCompanions, fields.sectionId, identity.email);
      return saved;
    },
  );
  sendJson(res, 200, { member });
}

// Admin-panel counterpart (KRKG-0049's Zarządzanie ludźmi page) to the accountant/admin-role-gated
// endpoint above - gated by the admin-or-hovding authorizer instead of requireRole('accountant'),
// matching every other member-editing action on that page (transition, drive-folder link).
// Like the endpoint above, requires the member to already exist - an edit must never create one
// from a mistyped email.
//
// categoryId ("typ członka", KRKG-0050) is handled separately from parseMemberWritableFields on
// purpose: that helper is shared with the self-service PUT above, and categoryId is admin-owned
// only (design.md §7, same as driveFolderId) - self-service must never be able to set it. Omitting
// it from the body leaves it untouched (so older callers/tests that only ever sent
// lastName/firstName/nickname/sectionId keep working); the Zarządzanie ludźmi page always sends the row's
// current value alongside those on every save (see zarzadzanie-ludzmi.js's saveMemberProfileField),
// with null meaning "no type assigned" - same as sending an explicit null, not "leave unchanged".
async function handleAdminUpdateMemberProfile(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminOrHovdingWithStepUp(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const email = body.email;
  if (typeof email !== 'string' || !email.trim()) throw new AuthError('Brak email.', 400);
  const existing = await getMember(deps.firestore, email);
  if (!existing) throw new AuthError('Nie znaleziono takiego członka.', 404);
  // lastName/firstName/nickname/sectionId are only validated-and-saved as a bundle when at least
  // one of them is actually present - same "send it or leave it untouched" shape as
  // categoryId/hidden below, so e.g. zarzadzanie-ludzmi.js's hidden checkbox can PUT
  // { email, hidden } alone without also having to resend (and re-pass validation for) the
  // name/section fields already showing.
  const hasMemberFields = body.lastName !== undefined || body.firstName !== undefined || body.nickname !== undefined || body.sectionId !== undefined;
  const fields = hasMemberFields ? await parseMemberWritableFields(deps, body) : undefined;
  const companionIds = fields ? await listCompanionIds(deps.firestore, email) : [];
  let categoryId: string | null | undefined;
  if (body.categoryId !== undefined) {
    const categoryIdRaw = body.categoryId;
    if (categoryIdRaw !== null && typeof categoryIdRaw !== 'string') {
      throw new AuthError('Nieprawidłowy status członka.', 400);
    }
    categoryId = categoryIdRaw === null || categoryIdRaw === '' ? null : categoryIdRaw;
    if (categoryId !== null) {
      const lookupLists = await getAllLookupLists(deps.firestore);
      requireKnownLookupId(lookupLists.categories, categoryId, 'Wybrany status członka nie istnieje.');
    }
  }
  let hidden: boolean | undefined;
  if (body.hidden !== undefined) {
    if (typeof body.hidden !== 'boolean') throw new AuthError('Nieprawidłowa wartość hidden.', 400);
    hidden = body.hidden;
  }
  if (!fields && categoryId === undefined && hidden === undefined) {
    sendJson(res, 200, { member: existing });
    return;
  }
  // Filled by the audit factory below, which runs first in the same transaction attempt.
  let followingCompanions: PersonDoc[] = [];
  let profileToClearWeapons: ListaWyjazdowaProfileDoc | null = null;
  const { result: member } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.memberProfile,
    'profile.member.updated',
    async tx => {
      profileToClearWeapons = null;
      const current = await tx.getDoc<MemberDoc>('members', email.toLowerCase());
      if (!current) throw new AuthError('Nie znaleziono takiego członka.', 404);
      followingCompanions = fields
        ? await findCompanionsFollowingSection(tx, email, companionIds, current.sectionId, fields.sectionId)
        : [];
      const effectiveCategoryId = categoryId !== undefined ? categoryId : current.categoryId ?? null;
      if (!weaponAllowedForCategory(effectiveCategoryId ?? '')) {
        const currentProfile = await tx.getDoc<ListaWyjazdowaProfileDoc>('listaWyjazdowaProfile', email.toLowerCase());
        if (currentProfile?.weaponIds.length) profileToClearWeapons = currentProfile;
      }
      return {
        actor: { email: identity.email },
        resource: { kind: 'member', key: `member:${email.toLowerCase()}`, display: 'member' },
        changes: [
          ...(fields ? [
            { field: 'lastName', before: current.lastName ?? null, after: fields.lastName },
            { field: 'firstName', before: current.firstName ?? null, after: fields.firstName },
            { field: 'nickname', before: current.nickname ?? null, after: fields.nickname },
            { field: 'sectionId', before: current.sectionId ?? null, after: fields.sectionId },
            ...(followingCompanions.length ? [{ field: 'movedCompanions', after: followingCompanions.length }] : []),
          ] : []),
          ...(categoryId !== undefined ? [{ field: 'category', before: current.categoryId ?? null, after: categoryId }] : []),
          ...(profileToClearWeapons ? [{ field: 'weaponCount', before: profileToClearWeapons.weaponIds.length, after: 0 }] : []),
          ...(hidden !== undefined ? [{ field: 'hidden', before: current.hidden ?? false, after: hidden }] : []),
        ],
      };
    },
    async tx => {
      // Firestore transactions require every read to happen before any write - fetch the
      // current doc once up front and hand it to each helper below (via their `preloaded`
      // param) instead of letting saveMember/setMemberCategoryId/setMemberHidden each do their
      // own getDoc, which would interleave a read after an earlier helper's write and fail.
      const currentDoc = await tx.getDoc<MemberDoc>('members', email.toLowerCase());
      const saved = fields ? await saveMember(tx, email, fields, identity.email, currentDoc) : { ...existing };
      if (categoryId !== undefined) {
        await setMemberCategoryId(tx, email, categoryId, currentDoc);
        saved.categoryId = categoryId;
      }
      if (profileToClearWeapons) {
        await setProfileWeaponIds(tx, email, [], identity.email, profileToClearWeapons);
      }
      if (hidden !== undefined) {
        await setMemberHidden(tx, email, hidden, currentDoc);
        saved.hidden = hidden;
      }
      if (fields) await moveCompanionsToSection(tx, followingCompanions, fields.sectionId, identity.email);
      return saved;
    },
  );
  sendJson(res, 200, { member });
}

// Admin/hovding counterpart to handleListaWyjazdowaPutProfile's self-service weaponIds write -
// the Zarządzanie ludźmi page's own weapon checkboxes (KRKG bugfix). Unlike categoryId/hidden
// above, weaponIds lives on listaWyjazdowaProfile (not MemberDoc), so this writes that other
// collection directly rather than going through executeDeclaredAuditedMutation's MemberDoc-shaped
// helpers - same split as handleListaWyjazdowaPutWpisowe, which also lets an admin/hovding-
// adjacent role edit another member's listaWyjazdowaProfile fields from an admin page. Requires
// the member to already exist, same as handleAdminUpdateMemberProfile - editing from an existing
// row should never accidentally create a bare member doc from a mistyped email.
async function handleAdminSetMemberWeapons(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminOrHovdingWithStepUp(req, res);
  const body = await readJsonBody<{ email?: string; weaponIds?: unknown }>(req, deps.maxJsonBodyBytes);
  const email = body.email;
  if (typeof email !== 'string' || !email.trim()) throw new AuthError('Brak email.', 400);
  const existing = await getMember(deps.firestore, email);
  if (!existing) throw new AuthError('Nie znaleziono takiego członka.', 404);
  const requestedWeaponIds = requireArray(body.weaponIds, 'Lista broni ma nieprawidłowy format.').map((id) =>
    requireTrimmedString(id, LW_MAX_NAME_LENGTH, 'Lista broni ma nieprawidłowy format.'),
  );
  const lookupLists = await getAllLookupLists(deps.firestore);
  for (const weaponId of requestedWeaponIds) {
    requireKnownLookupId(lookupLists.weapons, weaponId, 'Wybrana broń nie istnieje.');
  }
  let weaponIds = requestedWeaponIds;
  let profileBefore: ListaWyjazdowaProfileDoc | null = null;
  const normalizedEmail = email.toLowerCase();
  const { result: profile } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.memberWeapons,
    'profile.member.updated',
    async tx => {
      profileBefore = null;
      const currentMember = await tx.getDoc<MemberDoc>('members', normalizedEmail);
      weaponIds = weaponAllowedForCategory(currentMember?.categoryId ?? existing.categoryId ?? '') ? requestedWeaponIds : [];
      const currentProfile = await tx.getDoc<ListaWyjazdowaProfileDoc>('listaWyjazdowaProfile', normalizedEmail);
      profileBefore = currentProfile;
      return {
        actor: { email: identity.email },
        resource: { kind: 'member', key: `member:${normalizedEmail}`, display: 'member' },
        changes: [
          { field: 'weaponCount', ...(currentProfile ? { before: currentProfile.weaponIds.length } : {}), after: weaponIds.length },
        ],
      };
    },
    tx => setProfileWeaponIds(tx, normalizedEmail, weaponIds, identity.email, profileBefore),
  );
  sendJson(res, 200, { profile });
}

async function handleListaWyjazdowaGetProfile(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const profile = await getProfile(deps.firestore, identity.email);
  sendJson(res, 200, { profile });
}

// Closes KRKG-0037's deferred driveFolderId/photo-display gap, extended by KRKG-0070: /profil/
// now shows the member's public folder (if any) and their pending staging folder (if any)
// independently and simultaneously - a member can have both at once (published, then uploaded a
// new photo since).
async function handleListaWyjazdowaGetProfilePhoto(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const member = await getMember(deps.firestore, identity.email);

  let publicSection: { mainPhoto: PersonPhoto | null; photos: PersonPhoto[]; description: string | null } | null = null;
  if (member?.driveFolderId) {
    const exists = await deps.drive.folderExists(member.driveFolderId);
    if (exists) {
      const [images, description] = await Promise.all([
        deps.drive.listImageFiles(member.driveFolderId),
        deps.drive.readTextFile(member.driveFolderId, 'Opis.txt'),
      ]);
      const { mainPhoto, photos } = mapDriveImagesToPhotos(images);
      publicSection = { mainPhoto, photos, description };
    }
  }

  let pendingSection: { photos: PersonPhoto[] } | null = null;
  let rejectedSection: { photos: RejectedPhoto[] } | null = null;
  let nonPublicSection: { photos: NonPublicPhoto[] } | null = null;
  if (member?.stagingFolderId) {
    const exists = await deps.drive.folderExists(member.stagingFolderId);
    if (exists) {
      const [images, rejectedPhotos] = await Promise.all([
        deps.drive.listImageFiles(member.stagingFolderId),
        listRejectedPhotos(deps.drive, member.stagingFolderId),
      ]);
      const { mainPhoto, photos } = mapDriveImagesToPhotos(images);
      pendingSection = { photos: mainPhoto ? [mainPhoto, ...photos] : photos };
      if (rejectedPhotos.length > 0) rejectedSection = { photos: rejectedPhotos };
      const nonPublicPhotos = await listNonPublicPhotos(deps.drive, member.stagingFolderId);
      if (nonPublicPhotos.length > 0) nonPublicSection = { photos: nonPublicPhotos };
    }
  }

  sendJson(res, 200, { public: publicSection, pending: pendingSection, rejected: rejectedSection, nonPublic: nonPublicSection });
}

// KRKG-0070: lets a member delete a photo from their own pending staging folder before an admin
// approves it - self-service, scoped strictly to the caller's own stagingFolderId.
//
// KRKG-0083: extended to also let a member delete from their own already-approved driveFolderId
// (previously admin-only via handleAdminDeletePhoto) via `?source=public`. `source` defaults to
// `staging` so every existing caller is unaffected. Either way the folder is resolved from the
// member doc, never a client-supplied id - that resolution plus the listImageFiles membership
// check below is the entire authorization boundary for this endpoint.
async function handleListaWyjazdowaDeleteProfilePhoto(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const fileId = requireDriveId(url.searchParams.get('fileId'), 'Brak fileId.');
  const rawSource = url.searchParams.get('source') ?? 'staging';
  if (rawSource !== 'staging' && rawSource !== 'public' && rawSource !== 'rejected' && rawSource !== 'not-public') throw new AuthError('Nieprawidłowa wartość source.', 400);
  const source = rawSource as 'staging' | 'public' | 'rejected' | 'not-public';

  const member = await getMember(deps.firestore, identity.email);
  const stagingFolderId = member?.stagingFolderId ?? null;
  // Both non-public sources are resolved beneath the caller's own staging folder, never from a
  // client-supplied id.
  const folderId = source === 'public'
    ? member?.driveFolderId ?? null
    : source === 'rejected'
      ? stagingFolderId && await findRejectedFolder(deps.drive, stagingFolderId)
      : source === 'not-public'
        ? stagingFolderId && await findNonPublicPhotosFolder(deps.drive, stagingFolderId)
        : stagingFolderId;
  if (!folderId) {
    sendJson(res, 404, { error: source === 'public' ? 'Nie znaleziono publicznego folderu.' : 'Nie znaleziono folderu zgłoszeniowego.' });
    return;
  }
  const images = await deps.drive.listImageFiles(folderId);
  const image = images.find(img => img.id === fileId);
  if (!image) {
    sendJson(res, 404, { error: source === 'public' ? 'Ten plik nie należy do Twojego publicznego folderu.' : 'Ten plik nie należy do Twojego folderu zgłoszeniowego.' });
    return;
  }

  if (source === 'public') {
    await executeAuditedExternalMutation(
      deps.firestore,
      {
        action: 'profile.person.photo.deleted',
        actor: { email: identity.email },
        // Same resource-key notation as handleAdminDeletePhoto's own `profile.person.photo.deleted`
        // event (`person:{folderId}`) - this is the same effect on the same person, just
        // self-initiated instead of admin-initiated.
        resource: { kind: 'person', key: `person:${folderId}`, display: folderId },
        changes: [{ field: 'fileId', after: fileId }],
      },
      async () => deps.drive.deleteFolder(fileId),
    );
  } else {
    await executeAuditedExternalMutation(
      deps.firestore,
      {
        action: 'profile.photo_submission.photo_deleted',
        actor: { email: identity.email },
        // matches profile.photo_submission.{created,photo_added}'s own resource key
        // (`member:{actorEmail}:submission:{folderId}`, implementation-contract.md's canonical
        // notation) so this submission's full Historia stays reachable under one resourceKey filter.
        resource: { kind: 'memberSubmission', key: `member:${identity.email.toLowerCase()}:submission:${stagingFolderId}`, display: stagingFolderId! },
        changes: [{ field: 'fileId', after: fileId }],
      },
      async () => deps.drive.deleteFolder(fileId),
    );
    if (source === 'rejected') await forgetRejection(deps.drive, folderId, fileId);
  }
  invalidateAboutUsCache();
  sendJson(res, 200, { ok: true });
}

// KRKG-0083: lets a member designate one of their own already-approved (public driveFolderId)
// photos as the "main" one - same auditedSetMainPhoto helper and "!"-prefix invariant as the
// admin "Ustaw główne" action (handleAdminSetMainPhoto), just gated by self-service auth and
// scoped to the caller's own folder. Never accepts a client-supplied folderId - resolved from the
// member doc, exactly like the delete handler above.
async function handleListaWyjazdowaSetMainPhoto(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const body = await readJsonBody<{ fileId?: string }>(req, deps.maxJsonBodyBytes);
  const fileId = requireDriveId(body.fileId, 'Brak fileId.');

  const member = await getMember(deps.firestore, identity.email);
  const folderId = member?.driveFolderId ?? null;
  if (!folderId) { sendJson(res, 404, { error: 'Nie znaleziono publicznego folderu.' }); return; }
  const images = await deps.drive.listImageFiles(folderId);
  if (!images.some(img => img.id === fileId)) {
    sendJson(res, 404, { error: 'Ten plik nie należy do Twojego publicznego folderu.' });
    return;
  }

  await auditedSetMainPhoto(deps, identity.email, folderId, fileId);
  invalidateAboutUsCache();
  await deps.peopleSync?.request();
  sendJson(res, 200, { ok: true });
}

// KRKG-0067: backs the clickable-username profile drawer shown on Lista Wyjazdowa, Spis Ludności,
// and Zarządzanie ludźmi. Two-tier auth, tried in this order (same "try the broader gate, fall
// back to the narrower one" idiom as resolveAdminAuditAuth above): an admin/hovding - the same
// gate that already lets Zarządzanie ludźmi manage members in every status
// (handleAdminListMembers) - may view ANY existing MemberDoc regardless of status or `hidden`,
// and does NOT need to be an active club member themselves. Everyone else must be an active
// member (authenticateWojownicyUpload) and the target must be active and not hidden.
async function handleMemberProfile(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  let isAdminOrHovding = true;
  let identity: SessionClaims | undefined;
  try {
    identity = await deps.authenticateAdminOrHovding(req, res);
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    isAdminOrHovding = false;
  }
  if (!isAdminOrHovding) {
    identity = await deps.authenticateWojownicyUpload(req, res);
  }
  if (!identity) throw new Error('Profile request completed without an authenticated identity.');

  const rawEmail = url.searchParams.get('email');
  if (!rawEmail) {
    sendJson(res, 400, { error: 'Brak parametru email.' });
    return;
  }
  const email = rawEmail.trim().toLowerCase();

  if (!isAdminOrHovding) {
    const activeEmails = await deps.listMemberEmails();
    if (!activeEmails.some(e => e.toLowerCase() === email)) {
      sendJson(res, 404, { error: 'Nie znaleziono członka.' });
      return;
    }
  }

  const duesYear = new Date().getFullYear();
  const [member, profile, lookupLists, dues] = await Promise.all([
    getMember(deps.firestore, email),
    getProfile(deps.firestore, email),
    getAllLookupLists(deps.firestore),
    getDues(deps.firestore, email, duesYear),
  ]);

  // A hidden member is treated as entirely absent for a plain active caller, matching
  // handleListaWyjazdowaGetRoster/handleMembersDirectory's KRKG-0060 behavior. An admin/hovding
  // (isAdminOrHovding, resolved above) is exempt - already established.
  if (!isAdminOrHovding && member?.hidden === true) {
    sendJson(res, 404, { error: 'Nie znaleziono członka.' });
    return;
  }

  // An admin/hovding may view any status/hidden, but only for a MemberDoc that actually
  // exists - Zarządzanie ludźmi's own rows all come from listMembersByStatus, which never has
  // phantom entries, so an admin/hovding querying an arbitrary nonexistent email must not get
  // a fabricated profile back (the minimal-profile fallback below is only for a plain member
  // targeting a real allowlisted-but-undocumented member, already established via listMemberEmails
  // above).
  if (isAdminOrHovding && !member) {
    sendJson(res, 404, { error: 'Nie znaleziono członka.' });
    return;
  }

  const sectionLabelById = new Map(lookupLists.sections.map(s => [s.id, s.label]));
  const categoryLabelById = new Map(lookupLists.categories.map(c => [c.id, c.label]));
  const weaponLabelById = new Map(lookupLists.weapons.map(w => [w.id, w.label]));
  const canEditDues = await canManageSkladki(req, res, deps, identity.email);
  const canEditIdentity = isAdminOrHovding;
  const canEditWeapons = isAdminOrHovding;
  const editorCapabilities = canEditIdentity || canEditWeapons || canEditDues
    ? { editor: { canEditIdentity, canEditWeapons, canEditDues, lookupLists } }
    : {};

  let mainPhoto: PersonPhoto | null = null;
  let photos: PersonPhoto[] = [];
  let pendingPhotos: PersonPhoto[] = [];
  let nonPublicPhotos: NonPublicPhoto[] = [];
  let description: string | null = null;
  let published = false;

  // skipPublic=1: the caller already shows this member's published photos and description from the
  // static people snapshot (public/people-data, keyed by this same driveFolderId), so the three
  // Drive reads for the public folder are skipped - only the pending staging folder below, which is
  // never in the snapshot, still hits Drive. The caller merges the snapshot back in (see
  // profile-panel.js); `publicSkipped` tells it that the empty photo fields mean "not read".
  const publicSkipped = url.searchParams.get('skipPublic') === '1' && Boolean(member?.driveFolderId);
  if (member?.driveFolderId && !publicSkipped) {
    const exists = await deps.drive.folderExists(member.driveFolderId);
    if (exists) {
      const [images, desc] = await Promise.all([
        deps.drive.listImageFiles(member.driveFolderId),
        deps.drive.readTextFile(member.driveFolderId, 'Opis.txt'),
      ]);
      ({ mainPhoto, photos } = mapDriveImagesToPhotos(images));
      description = desc;
      published = true;
    }
  }

  if (member?.stagingFolderId) {
    const exists = await deps.drive.folderExists(member.stagingFolderId);
    if (exists) {
      const images = await deps.drive.listImageFiles(member.stagingFolderId);
      const pendingMapped = mapDriveImagesToPhotos(images);
      pendingPhotos = pendingMapped.mainPhoto ? [pendingMapped.mainPhoto, ...pendingMapped.photos] : pendingMapped.photos;
      nonPublicPhotos = await listNonPublicPhotos(deps.drive, member.stagingFolderId);
    }
  }

  sendJson(res, 200, {
    // A member on the allowlist with no `members/{email}` document yet (never opened "Mój
    // profil") still gets a usable name, same fallback as wyjazd.js's displayName() - here it's
    // covered by sending `email` below and letting displayName()'s own email-local-part fallback
    // handle it, rather than precomputing it server-side.
    lastName: member?.lastName ?? null,
    firstName: member?.firstName ?? null,
    email,
    nickname: member?.nickname ?? null,
    // sectionId/categoryId/weaponIds alongside their *Label/*s (KRKG-0074) - the profile drawer
    // renders Sekcja/Status as the same colored pills as every dense table ([data-section]/
    // [data-category] in member-area.css) and Broń with the hand-drawn PNG icons, and both of
    // those need the raw ids, not just the resolved labels.
    sectionId: member?.sectionId ?? null,
    sectionLabel: member?.sectionId ? (sectionLabelById.get(member.sectionId) ?? member.sectionId) : null,
    categoryId: member?.categoryId ?? null,
    categoryLabel: member?.categoryId ? (categoryLabelById.get(member.categoryId) ?? member.categoryId) : null,
    weaponIds: profile?.weaponIds ?? [],
    weapons: (profile?.weaponIds ?? []).map(id => weaponLabelById.get(id) ?? id),
    mainPhoto,
    photos,
    pendingPhotos,
    nonPublicPhotos,
    description,
    published,
    ...(publicSkipped ? { publicSkipped: true } : {}),
    // Same visibility as the Lista Wyjazdowa Składki page itself (read-only for every signed-in
    // member, design.md §8/§9) - showing it again here in the shared profile drawer is not a new
    // exposure, just the same fact in a second place.
    wpisoweStatus: effectiveWpisoweStatus(profile, member?.categoryId ?? null),
    duesYear,
    duesStatus: effectiveDuesStatus(dues, member?.categoryId ?? null),
    ...editorCapabilities,
  });
}

async function handleListaWyjazdowaPutProfile(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  // wpisowePaid/wpisoweStatus are accountant/admin-only (design.md §7a) and are simply never read out of the
  // body here - saveProfile carries the stored value forward, so sending it has no effect.
  const fields: ProfileWritableFields = {
    weaponIds: requireArray(body.weaponIds, 'Lista broni ma nieprawidłowy format.').map((id) =>
      requireTrimmedString(id, LW_MAX_NAME_LENGTH, 'Lista broni ma nieprawidłowy format.'),
    ),
  };
  const requestedWeaponIds = fields.weaponIds;
  const lookupLists = await getAllLookupLists(deps.firestore);
  for (const weaponId of fields.weaponIds) {
    requireKnownLookupId(lookupLists.weapons, weaponId, 'Wybrana broń nie istnieje.');
  }
  const { result: profile } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.tripProfile,
    'profile.member.updated',
    async tx => {
      const member = await tx.getDoc<MemberDoc>('members', identity.email.toLowerCase());
      fields.weaponIds = weaponAllowedForCategory(member?.categoryId ?? '') ? requestedWeaponIds : [];
      const existing = await tx.getDoc<ListaWyjazdowaProfileDoc>('listaWyjazdowaProfile', identity.email.toLowerCase());
      return {
        actor: { email: identity.email },
        resource: { kind: 'member', key: `member:${identity.email.toLowerCase()}`, display: 'member' },
        changes: [
          { field: 'weaponCount', ...(existing ? { before: existing.weaponIds.length } : {}), after: fields.weaponIds.length },
        ],
      };
    },
    tx => saveProfile(tx, identity.email, fields),
  );
  sendJson(res, 200, { profile });
}

async function handleListaWyjazdowaLookupLists(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  await deps.authenticateWojownicyUpload(req, res);
  const lists = await getAllLookupLists(deps.firestore);
  sendJson(res, 200, lists);
}

// Lista Wyjazdowa Plan B: events & sign-up. Same authenticateWojownicyUpload gate as Plan A above
// - every route here is still limited to the live kruki-group membership, not open to the public.
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EVENT_TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const EVENT_TIME_MESSAGE = 'Godzina rozpoczęcia musi mieć format GG:MM.';

function optionalEventStartTime(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !EVENT_TIME_PATTERN.test(value.trim())) throw new AuthError(EVENT_TIME_MESSAGE, 400);
  return value.trim();
}

function optionalBoolean(value: unknown, message: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new AuthError(message, 400);
  return value;
}

// Only a sanity check that the field holds a web link (the client form does the same), so a stray
// word or a javascript: URL never reaches the detail page's buttons. null/'' clears the field.
function optionalHttpUrl(value: unknown, message: string): string | null {
  const trimmed = optionalTrimmedString(value, LW_MAX_EVENT_URL_LENGTH, message);
  if (trimmed === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AuthError(message, 400);
  }
  if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname.includes('.')) throw new AuthError(message, 400);
  return trimmed;
}

const LW_MAP_URL_MESSAGE = 'Link do Google Maps musi być adresem URL (https://…).';
const LW_DISCORD_URL_MESSAGE = 'Link do wątku na Discordzie musi być adresem URL (https://…).';

function requireDateString(value: unknown, message: string): string {
  const trimmed = requireTrimmedString(value, 10, message);
  if (!DATE_PATTERN.test(trimmed)) throw new AuthError(message, 400);
  // The shape alone lets "2027-02-31" through: Date rolls such a day over, so it does not round-trip.
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) throw new AuthError(message, 400);
  return trimmed;
}

function optionalEventEndDate(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  return requireDateString(value, 'Data zakończenia jest nieprawidłowa (RRRR-MM-DD).');
}

/** Both dates are YYYY-MM-DD, so plain string comparison orders them. */
function assertEventDateOrder(startDate: string, endDate: string | null | undefined): void {
  if (endDate && endDate < startDate) throw new AuthError('Data zakończenia nie może być wcześniejsza niż data rozpoczęcia.', 400);
}

async function handleListaWyjazdowaGetEvents(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const [events, allSignups, persons] = await Promise.all([
    listEvents(deps.firestore),
    listAllSignups(deps.firestore),
    listPersons(deps.firestore),
  ]);
  const attendingCountByEvent = new Map<string, number>();
  const viewerAttendingByEvent = new Set<string>();
  const viewerSkladkaStatusByEvent = new Map<string, DuesStatus>();
  const viewerCompanionsByEvent = new Map<string, Array<{ firstName: string; nickname: string }>>();
  const personById = new Map(persons.map(({ data }) => [data.personId.toLowerCase(), data]));
  const viewerEmail = identity.email.toLowerCase();
  for (const { data } of allSignups) {
    if (!data.attending) continue;
    attendingCountByEvent.set(data.eventId, (attendingCountByEvent.get(data.eventId) ?? 0) + 1);
    if (data.memberEmail === viewerEmail) {
      viewerAttendingByEvent.add(data.eventId);
      viewerSkladkaStatusByEvent.set(data.eventId, normalizeSkladkaStatus(data));
    }
    const person = personById.get(data.memberEmail.toLowerCase());
    if (person?.ownerPersonId?.toLowerCase() === viewerEmail && !person.email && !person.mergedInto) {
      const companions = viewerCompanionsByEvent.get(data.eventId) ?? [];
      companions.push({ firstName: person.firstName ?? '', nickname: person.ksywka ?? '' });
      viewerCompanionsByEvent.set(data.eventId, companions);
    }
  }
  const withSummary = events.map((e) => ({
    ...e,
    attendingCount: attendingCountByEvent.get(e.id) ?? 0,
    viewerAttending: viewerAttendingByEvent.has(e.id),
    viewerSkladkaStatus: viewerSkladkaStatusByEvent.get(e.id) ?? 'unpaid',
    viewerCompanions: viewerCompanionsByEvent.get(e.id) ?? [],
  }));
  sendJson(res, 200, { events: withSummary });
}

function rethrowSlugConflict(error: unknown): never {
  if (error instanceof EventSlugConflictError) throw new AuthError(EVENT_SLUG_CONFLICT_MESSAGE, 409);
  throw error;
}

async function handleListaWyjazdowaPostEvent(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const name = requireTrimmedString(body.name, LW_MAX_NAME_LENGTH, 'Nazwa wyjazdu jest wymagana.');
  const startDate = requireDateString(body.startDate, 'Data rozpoczęcia jest wymagana (RRRR-MM-DD).');
  const endDate = optionalEventEndDate(body.endDate);
  assertEventDateOrder(startDate, endDate);
  const startTime = optionalEventStartTime(body.startTime);
  const description = optionalTrimmedString(body.description, LW_MAX_EVENT_DESCRIPTION_LENGTH, 'Opis może mieć najwyżej 2000 znaków.');
  const noCampEquipment = optionalBoolean(body.noCampEquipment, 'Pole „bez sprzętu obozowego” musi być wartością logiczną.') ?? false;
  const mapUrl = optionalHttpUrl(body.mapUrl, LW_MAP_URL_MESSAGE);
  const discordUrl = optionalHttpUrl(body.discordUrl, LW_DISCORD_URL_MESSAGE);
  const eventId = randomUUID();
  // KRKG-132: two active events may not share date + name. This listing check also covers events
  // that predate the slug locks; createEventUniqueSlug's lock closes the concurrent-create race.
  if (findActiveSlugConflict(await listEvents(deps.firestore), eventSlug({ name, startDate }))) {
    throw new AuthError(EVENT_SLUG_CONFLICT_MESSAGE, 409);
  }
  const { result: event } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.eventCreate,
    'event.created',
    {
      actor: { email: identity.email },
      resource: { kind: 'event', key: `event:${eventId}`, display: name },
      changes: [
        { field: 'name', after: name },
        { field: 'startDate', after: startDate },
        ...(endDate !== null ? [{ field: 'endDate', after: endDate }] : []),
        ...(startTime !== null ? [{ field: 'startTime', after: startTime }] : []),
        { field: 'status', after: 'active' },
        ...(description !== null ? [{ field: 'description', after: description }] : []),
        ...(noCampEquipment ? [{ field: 'noCampEquipment', after: true }] : []),
        ...(mapUrl !== null ? [{ field: 'mapUrl', after: mapUrl }] : []),
        ...(discordUrl !== null ? [{ field: 'discordUrl', after: discordUrl }] : []),
      ],
    },
    tx => createEventUniqueSlug(tx, { name, startDate, endDate, startTime, description, noCampEquipment, mapUrl, discordUrl }, identity.email, eventId)
      .catch(rethrowSlugConflict),
  );
  await notifyActiveMembersOfNewEvent(deps, event);
  sendJson(res, 200, { event });
}

async function handleListaWyjazdowaPutEvent(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const eventId = url.searchParams.get('eventId');
  if (!eventId) throw new AuthError('Brak identyfikatora wyjazdu.', 400);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const fields: EventWritableFields = {};
  if (body.name !== undefined) fields.name = requireTrimmedString(body.name, LW_MAX_NAME_LENGTH, 'Nazwa wyjazdu nie może być pusta.');
  if (body.startDate !== undefined) fields.startDate = requireDateString(body.startDate, 'Data rozpoczęcia jest nieprawidłowa (RRRR-MM-DD).');
  if (body.endDate !== undefined) fields.endDate = optionalEventEndDate(body.endDate);
  if (body.startTime !== undefined) fields.startTime = optionalEventStartTime(body.startTime);
  if (body.description !== undefined) {
    fields.description = body.description === null ? null : optionalTrimmedString(body.description, LW_MAX_EVENT_DESCRIPTION_LENGTH, 'Opis może mieć najwyżej 2000 znaków.');
  }
  if (body.noCampEquipment !== undefined) {
    fields.noCampEquipment = optionalBoolean(body.noCampEquipment, 'Pole „bez sprzętu obozowego” musi być wartością logiczną.') ?? false;
  }
  if (body.mapUrl !== undefined) fields.mapUrl = optionalHttpUrl(body.mapUrl, LW_MAP_URL_MESSAGE);
  if (body.discordUrl !== undefined) fields.discordUrl = optionalHttpUrl(body.discordUrl, LW_DISCORD_URL_MESSAGE);
  if (body.status !== undefined) {
    if (body.status !== 'active' && body.status !== 'cancelled') throw new AuthError('Nieprawidłowy status wyjazdu.', 400);
    fields.status = body.status;
  }
  if (body.skladkaFee !== undefined) {
    await requireSkladkiAccess(req, res, deps, identity.email);
    fields.skladkaFee = body.skladkaFee === null ? null : requireTrimmedString(body.skladkaFee, LW_MAX_NAME_LENGTH, 'Opis składki jest nieprawidłowy.');
  }
  if (body.dueDate !== undefined) {
    await requireSkladkiAccess(req, res, deps, identity.email);
    fields.dueDate = body.dueDate === null ? null : requireDateString(body.dueDate, 'Nieprawidłowy termin płatności (RRRR-MM-DD).');
  }
  const eventFieldCount = Number(fields.name !== undefined) + Number(fields.startDate !== undefined) + Number(fields.endDate !== undefined) + Number(fields.startTime !== undefined) + Number(fields.status !== undefined) + Number(fields.description !== undefined) + Number(fields.noCampEquipment !== undefined) + Number(fields.mapUrl !== undefined) + Number(fields.discordUrl !== undefined);
  const feeFieldCount = Number(fields.skladkaFee !== undefined) + Number(fields.dueDate !== undefined);
  if (eventFieldCount === 0 && feeFieldCount === 0) {
    throw new AuthError('Podaj co najmniej jedno pole wyjazdu do zmiany.', 400);
  }
  // KRKG-132: renaming/redating an active event, or restoring a cancelled one, must not duplicate
  // another active event's date + name (the listing check covers pre-lock events; the lock in
  // updateEventUniqueSlug covers races). Unrelated edits are never blocked by a legacy duplicate.
  if (fields.name !== undefined || fields.startDate !== undefined || fields.status === 'active') {
    const all = await listEvents(deps.firestore);
    const current = all.find(e => e.id === eventId);
    if (current) {
      const next = { ...current, ...fields };
      const slugChanged = eventSlug(next) !== eventSlug(current);
      if (next.status === 'active' && (slugChanged || current.status !== 'active') && findActiveSlugConflict(all, eventSlug(next), eventId)) {
        throw new AuthError(EVENT_SLUG_CONFLICT_MESSAGE, 409);
      }
    }
  }
  const metadataAction = fields.status === 'cancelled' ? 'event.cancelled' : 'event.updated';
  const actions = feeFieldCount > 0
    ? eventFieldCount > 0
      ? [metadataAction, 'dues.event_fee.changed'] as const
      : ['dues.event_fee.changed'] as const
    : [metadataAction] as const;
  const { result: event } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.eventUpdate,
    actions,
    async tx => {
      const existing = await tx.getDoc<EventDoc>('events', eventId);
      if (!existing) throw new AuthError('Nie znaleziono wyjazdu.', 404);
      // Checked against the stored event too: moving only the start date must not overtake the end.
      if (fields.startDate !== undefined || fields.endDate !== undefined) {
        assertEventDateOrder(fields.startDate ?? existing.startDate, fields.endDate !== undefined ? fields.endDate : existing.endDate);
      }
      const metadataInput = {
        actor: { email: identity.email },
        resource: { kind: 'event' as const, key: `event:${eventId}`, display: fields.name ?? existing.name },
        changes: [
          ...(fields.name !== undefined ? [{ field: 'name', before: existing.name, after: fields.name }] : []),
          ...(fields.startDate !== undefined ? [{ field: 'startDate', before: existing.startDate, after: fields.startDate }] : []),
          ...(fields.endDate !== undefined ? [{ field: 'endDate', before: existing.endDate ?? null, after: fields.endDate }] : []),
          ...(fields.startTime !== undefined ? [{ field: 'startTime', before: existing.startTime ?? null, after: fields.startTime }] : []),
          ...(fields.status !== undefined ? [{ field: 'status', before: existing.status, after: fields.status }] : []),
          ...(fields.description !== undefined ? [{ field: 'description', before: existing.description ?? null, after: fields.description }] : []),
          ...(fields.noCampEquipment !== undefined ? [{ field: 'noCampEquipment', before: existing.noCampEquipment ?? false, after: fields.noCampEquipment }] : []),
          ...(fields.mapUrl !== undefined ? [{ field: 'mapUrl', before: existing.mapUrl ?? null, after: fields.mapUrl }] : []),
          ...(fields.discordUrl !== undefined ? [{ field: 'discordUrl', before: existing.discordUrl ?? null, after: fields.discordUrl }] : []),
        ],
      };
      if (feeFieldCount === 0) return metadataInput;
      const feeDigest = (fee: string | null): string | null => fee === null ? null : createHash('sha256').update(fee).digest('hex');
      const feeInput = {
        actor: { email: identity.email },
        resource: { kind: 'eventFee' as const, key: `eventFee:${eventId}`, display: fields.name ?? existing.name },
        changes: [
          ...(fields.skladkaFee !== undefined ? [
            { field: 'feeDigest', before: feeDigest(existing.skladkaFee), after: feeDigest(fields.skladkaFee) },
            { field: 'feeLength', before: existing.skladkaFee?.length ?? null, after: fields.skladkaFee?.length ?? 0 },
          ] : []),
          ...(fields.dueDate !== undefined ? [{ field: 'dueDate', before: existing.dueDate ?? null, after: fields.dueDate }] : []),
        ],
      };
      return eventFieldCount > 0 ? [metadataInput, feeInput] : [feeInput];
    },
    tx => updateEventUniqueSlug(tx, eventId, fields).catch(rethrowSlugConflict).then(event => {
      if (!event) throw new AuthError('Nie znaleziono wyjazdu.', 404);
      return event;
    }),
  );
  sendJson(res, 200, { event });
}

// KRKG-132: permanent removal of an event together with every signup and per-event equipment
// record that belongs to it (the event fee lives on the event document itself, so it goes with it).
// Cancelling stays open to any member; deleting is the staff-only escape hatch for a mistaken or
// duplicate event. Collections cannot be scanned inside a transaction, so the ids to drop are
// resolved first and only the deletes (plus the audit event) run transactionally. Immutable audit
// events are never removed, so the delete stays traceable via event.deleted.
async function handleListaWyjazdowaDeleteEvent(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  if (!(await isPersonManager(req, res, deps))) throw new AuthError('Brak uprawnień do usunięcia wyjazdu.', 403);
  const eventId = url.searchParams.get('eventId');
  if (!eventId) throw new AuthError('Brak identyfikatora wyjazdu.', 400);
  const existing = await getEvent(deps.firestore, eventId);
  if (!existing) throw new AuthError('Nie znaleziono wyjazdu.', 404);
  const [signups, equipment] = await Promise.all([
    deps.firestore.listDocs<{ eventId?: string }>('signups'),
    deps.firestore.listDocs<{ eventId?: string }>('eventEquipment'),
  ]);
  const signupIds = signups.filter(({ data }) => data.eventId === eventId).map(({ id }) => id);
  const equipmentIds = equipment.filter(({ data }) => data.eventId === eventId).map(({ id }) => id);
  await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.eventDelete,
    'event.deleted',
    {
      actor: { email: identity.email },
      resource: { kind: 'event', key: `event:${eventId}`, display: existing.name },
      changes: [
        { field: 'deleted', after: true },
        { field: 'droppedSignups', after: signupIds.length },
        { field: 'droppedEventEquipment', after: equipmentIds.length },
      ],
    },
    async tx => {
      // The event is re-read inside the transaction: a concurrent rename/redate may have moved its
      // slug lock since the snapshot above, and it is the current slug that must be released.
      // Firestore requires every read before the first write, hence both reads come first.
      const current = await tx.getDoc<EventDoc>('events', eventId);
      if (!current) throw new AuthError('Nie znaleziono wyjazdu.', 404);
      const slug = eventSlug(current);
      const slugLock = await readSlugLock(tx, slug);
      for (const id of signupIds) await tx.deleteDoc('signups', id);
      for (const id of equipmentIds) await tx.deleteDoc('eventEquipment', id);
      await writeSlugRelease(tx, slug, eventId, slugLock);
      await tx.deleteDoc('events', eventId);
      return { eventId };
    },
  );
  // Collections cannot be scanned inside a transaction, so a signup or equipment write that landed
  // between the snapshot above and the commit is swept here, now that the event is gone and no
  // further write for it can be validated against it.
  const [lateSignups, lateEquipment] = await Promise.all([
    deps.firestore.listDocs<{ eventId?: string }>('signups'),
    deps.firestore.listDocs<{ eventId?: string }>('eventEquipment'),
  ]);
  for (const { id, data } of lateSignups) if (data.eventId === eventId) await deps.firestore.deleteDoc('signups', id);
  for (const { id, data } of lateEquipment) if (data.eventId === eventId) await deps.firestore.deleteDoc('eventEquipment', id);
  sendJson(res, 200, { eventId, deletedSignups: signupIds.length, deletedEventEquipment: equipmentIds.length });
}

async function handleListaWyjazdowaGetSignups(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  await deps.authenticateWojownicyUpload(req, res);
  const eventId = url.searchParams.get('eventId');
  if (!eventId) throw new AuthError('Brak identyfikatora wyjazdu.', 400);
  const signups = await listSignupsForEvent(deps.firestore, eventId);
  sendJson(res, 200, { signups });
}

async function handleListaWyjazdowaGetMySignup(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const eventId = url.searchParams.get('eventId');
  if (!eventId) throw new AuthError('Brak identyfikatora wyjazdu.', 400);
  const signup = await getSignup(deps.firestore, eventId, identity.email);
  sendJson(res, 200, { signup });
}

// KRKG-0087: resolves a write target from either a member e-mail or an accountless person's UUID
// (the roster's personId). For a member the personId is the lowercased e-mail, so nothing changes;
// an accountless person must exist and not be tombstoned. No allowlist check here: the open-edit
// signup route adds one for member targets itself, while the staff-only money routes operate on
// targets the Składki page already lists.
async function resolvePersonWriteTarget(
  deps: ServerDeps,
  raw: string,
): Promise<{ personId: string; display: string; accountless: boolean }> {
  // A tombstoned person (deleted or merged) is not a writable target. This must be checked on the
  // source document before resolvePersonId: for a merged person that resolver deliberately maps the
  // retired UUID to its live account e-mail (for history and audit), which would otherwise make the
  // old UUID a valid mutation alias for the account.
  const source = await getPerson(deps.firestore, raw);
  if (source?.deletedAt) throw new AuthError('Nie znaleziono takiej osoby.', 404);
  const resolved = await resolvePersonId(deps.firestore, raw);
  if (resolved.kind === 'person') {
    if (resolved.person.deletedAt) throw new AuthError('Nie znaleziono takiej osoby.', 404);
    return { personId: resolved.personId, display: personDisplayName(resolved.person) ?? resolved.personId, accountless: true };
  }
  return { personId: resolved.personId, display: resolved.personId, accountless: false };
}

async function handleListaWyjazdowaPutSignup(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const eventId = url.searchParams.get('eventId');
  const personIdParam = url.searchParams.get('personId');
  if (!eventId) throw new AuthError('Brak identyfikatora wyjazdu.', 400);
  if (!personIdParam) throw new AuthError('Brak identyfikatora osoby.', 400);

  const event = await getEvent(deps.firestore, eventId);
  if (!event) throw new AuthError('Nie znaleziono wyjazdu.', 404);

  // This route is open-edit (any member may sign anyone up), but the target still has to name a
  // real club member or an existing accountless person - checked by resolvePersonWriteTarget before
  // it can create an orphan signup doc that inflates attendingCount (the events list's "N os.")
  // while never showing up on the roster or the event page's breakdown. A member target is checked
  // against the live Google Group allowlist; a person is a real record and is not in that group.
  const target = await resolvePersonWriteTarget(deps, personIdParam);
  if (!target.accountless) {
    const allowedEmails = await deps.listMemberEmails();
    if (!allowedEmails.includes(target.personId)) throw new AuthError('Nie znaleziono takiego członka.', 404);
  }

  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  if (typeof body.attending !== 'boolean') throw new AuthError('Pole attending jest wymagane (true/false).', 400);

  const fields: SignupWritableFields = { attending: body.attending };
  const existingSignup = await getSignup(deps.firestore, eventId, target.personId);
  const action = existingSignup ? 'signup.updated' : 'signup.created';
  const { result: signup } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.signup,
    action,
    async tx => {
      const existing = await tx.getDoc<SignupDoc>('signups', `${eventId}_${target.personId}`);
      return {
        actor: { email: identity.email },
        resource: { kind: 'signup', key: `signup:${eventId}:${target.personId}`, display: target.display },
        changes: [
          { field: 'attending', ...(existing ? { before: existing.attending } : {}), after: fields.attending },
        ],
      };
    },
    tx => saveSignup(tx, eventId, target.personId, fields, identity.email),
  );
  sendJson(res, 200, { signup });
}

async function handleListaWyjazdowaGetEventEquipment(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  await deps.authenticateWojownicyUpload(req, res);
  const eventId = url.searchParams.get('eventId');
  if (!eventId) throw new AuthError('Brak identyfikatora wyjazdu.', 400);

  const [equipment, eventEquipment] = await Promise.all([
    listEquipment(deps.firestore),
    listEventEquipmentForEvent(deps.firestore, eventId),
  ]);
  const goingByEquipmentId = new Map(eventEquipment.map(item => [item.equipmentId, item.going]));
  const canViewAccountAudit = await isPersonManager(req, res, deps);
  sendJson(res, 200, { items: equipment.map(item => ({ ...item, going: goingByEquipmentId.get(item.id) ?? false, canViewAccountAudit })) });
}

async function handleListaWyjazdowaPutEventEquipment(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const eventId = url.searchParams.get('eventId');
  const equipmentId = url.searchParams.get('equipmentId');
  if (!eventId) throw new AuthError('Brak identyfikatora wyjazdu.', 400);
  if (!equipmentId) throw new AuthError('Brak identyfikatora sprzętu.', 400);
  if (!await getEvent(deps.firestore, eventId)) throw new AuthError('Nie znaleziono wyjazdu.', 404);

  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  if (typeof body.going !== 'boolean') throw new AuthError('Pole going jest wymagane (true/false).', 400);
  const going = body.going;

  const { result: item } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.eventEquipment,
    'equipment.event_going.changed',
    async tx => {
      const existing = await getEventEquipment(tx, eventId, equipmentId);
      return {
        actor: { email: identity.email },
        resource: { kind: 'eventEquipment', key: `eventEquipment:${eventId}:${equipmentId}`, display: equipmentId },
        changes: [{ field: 'going', ...(existing ? { before: existing.going } : {}), after: going }],
      };
    },
    tx => saveEventEquipment(tx, eventId, equipmentId, going, identity.email),
  );
  sendJson(res, 200, { item });
}

// Enumerates the live kruki Google Group allowlist (same as GET /members/directory, KRKG-0045),
// not just members/{email} docs: a club member who never opened "Mój profil" still has to be
// settable as attending/not-attending a trip, which is only possible if their row exists at all.
// lastName/firstName/nickname/sectionId/categoryId are null for such a member; the event page's "Wszyscy"
// filter is what surfaces them (see wyjazd.js's renderRoster), hidden by default behind "tylko
// zgłoszeni" so a long allowlist doesn't bury the people who already signed up.
/** Keeps hidden or unresolved account owners anonymous unless the viewer owns that relationship. */
function shouldRedactAccountlessOwner(owner: MemberDoc | null, isSelfOwner: boolean): boolean {
  return !isSelfOwner && (!owner || owner.hidden === true);
}

async function handleListaWyjazdowaGetRoster(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  // KRKG-0087: the event-scoped read is the historical one. For one specific trip the roster must
  // still resolve people who have since been removed (tombstoned), as long as they were signed up
  // for that trip - otherwise a past trip's counts and summary would change when someone leaves the
  // club, and the audit entries about them would lose their subject. The current read (no eventId)
  // leaves every tombstoned person out.
  const eventId = url.searchParams.get('eventId');
  const duesYear = new Date().getFullYear();
  const [emails, members, profiles, dues, persons, eventSignups] = await Promise.all([
    deps.listMemberEmails(),
    listAllMembers(deps.firestore),
    listAllProfiles(deps.firestore),
    // KRKG-0074: the event page's roster shows a tiny red "składka roczna" badge next to a
    // member's name while their current-year due is unpaid, so every roster entry now carries its
    // effective dues status - same effectiveDuesStatus defaulting as handleMemberProfile (an
    // Emeryt with no stored record reads as not_applicable, anything else unpaid).
    listDuesForYear(deps.firestore, duesYear),
    // KRKG-0087: people without an account are a second source of roster rows, keyed by their own
    // personId. On the current read tombstoned people are excluded by listPersons' default; on the
    // historical read they are fetched too and filtered below to those signed up for this trip.
    listPersons(deps.firestore, { includeDeleted: Boolean(eventId) }),
    eventId ? listSignupsForEvent(deps.firestore, eventId) : Promise.resolve([]),
  ]);
  const signupPersonIds = new Set(eventSignups.map((s) => s.memberEmail.toLowerCase()));

  const memberByEmail = new Map(members.map((m) => [m.email.toLowerCase(), m]));
  const profileByEmail = new Map(profiles.map((p) => [p.email, p]));
  const duesByEmail = new Map(dues.map((d) => [d.email, d]));
  // KRKG-0060: a member marked hidden (only settable from Zarządzanie ludźmi) is excluded from
  // this roster entirely, not just their name - they read as absent, not as an anonymous row.
  const roster = emails.filter((email) => memberByEmail.get(email.toLowerCase())?.hidden !== true).map((email) => {
    const member = memberByEmail.get(email.toLowerCase());
    const profile = profileByEmail.get(email);
    return {
      // KRKG-0087: the canonical person key. For a member it equals the e-mail, which is why
      // nothing below changes for them; `accountless` tells the client which kind of row this is.
      personId: email,
      accountless: false,
      ownerPersonId: null,
      email,
      // The member's public About-Us folder id (null if unpublished) - lets the client show the
      // cached public photo in the profile drawer instantly (no e-mail ever reaches the snapshot).
      driveFolderId: member?.driveFolderId ?? null,
      lastName: member?.lastName ?? null,
      firstName: member?.firstName ?? null,
      nickname: member?.nickname ?? null,
      sectionId: member?.sectionId ?? null,
      categoryId: member?.categoryId ?? null,
      weaponIds: profile?.weaponIds ?? [],
      // wpisoweStatus is independent of whether the member has ever filled in "Mój profil" -
      // setWpisoweStatus (lista-wyjazdowa-profile.ts) creates a profile document with empty
      // weaponIds on first use if none exists yet, so there is no "no
      // profile to record this on" case left to distinguish here.
      wpisoweStatus: effectiveWpisoweStatus(profile, member?.categoryId ?? null),
      // Current-year składka roczna status (KRKG-0074, see the listDuesForYear fetch above) -
      // the event page's roster badge reads only this, never the raw dues docs.
      duesStatus: effectiveDuesStatus(duesByEmail.get(email) ?? null, member?.categoryId ?? null),
      // Set once, when a pending application is approved (membership.ts's applyMembershipTransition)
      // - the closest thing this codebase has to a "join date", used by skladki.js to sort the
      // unpaid-wpisowe list (whoever has owed it longest first). null for a member with no
      // members/{email} document yet.
      approvedAt: member?.approvedAt ?? null,
    };
  });
  // KRKG-0087: people without an account, as rows of their own. Their profile and dues live under
  // their own personId, exactly like a member's live under their e-mail, so the same lookups work.
  // On the historical read a tombstoned person is kept only when they were signed up for this trip;
  // on the current read every tombstoned person was already filtered out by listPersons.
  const personRoster = persons
    .filter(({ data: person }) => !person.deletedAt || signupPersonIds.has(person.personId.toLowerCase()))
    .map(({ data: person }) => {
    const profile = profileByEmail.get(person.personId);
    const ownerMember = person.ownerPersonId ? memberByEmail.get(person.ownerPersonId.toLowerCase()) ?? null : null;
    // Hidden or unresolved owners remain absent to other viewers even when their attached
    // companion appears in the trip roster. The owner can still identify their own relationship.
    const ownerPersonId = shouldRedactAccountlessOwner(
      ownerMember,
      person.ownerPersonId?.toLowerCase() === identity.email.toLowerCase(),
    )
      ? null
      : person.ownerPersonId;
    return {
      personId: person.personId,
      accountless: true,
      ownerPersonId,
      email: null,
      // KRKG-0091: a tombstoned person still resolves in a historical read (they were signed up for
      // that trip); the client renders their row read-only instead of offering a toggle that 404s.
      deleted: Boolean(person.deletedAt),
      // KRKG-0103: no `fullName` here - firstName/lastName are the source of truth, same as a
      // member row; the frontend's displayName()/personSubline() read those directly.
      firstName: person.firstName,
      lastName: person.lastName,
      nickname: person.ksywka || null,
      sectionId: person.sectionId,
      categoryId: person.categoryId,
      weaponIds: person.weaponIds,
      wpisoweStatus: effectiveWpisoweStatus(profile, person.categoryId),
      duesStatus: effectiveDuesStatus(duesByEmail.get(person.personId) ?? null, person.categoryId),
      approvedAt: null,
    };
  });
  sendJson(res, 200, { roster: [...roster, ...personRoster] });
}

// KRKG-0087: the read-only profile drawer for a person without an account. GET /member-profile is
// keyed by e-mail, which an accountless person does not have, so this is the person-keyed
// counterpart: the same public fields the drawer shows for a member (minus photos/description,
// which a person never has) plus their dues status, so any signed-in member can open their pill.
async function handleListaWyjazdowaGetPersonProfile(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const personId = url.searchParams.get('personId');
  if (!personId) throw new AuthError('Brak identyfikatora osoby.', 400);
  const person = await getPerson(deps.firestore, personId);
  if (!person) throw new AuthError('Nie znaleziono takiej osoby.', 404);
  const year = new Date().getFullYear();
  const [lookupLists, profile, dues, ownerMember] = await Promise.all([
    getAllLookupLists(deps.firestore),
    getProfile(deps.firestore, person.personId),
    getDues(deps.firestore, person.personId, year),
    // KRKG-0089: show who this person is a companion of. The owner is always an account, so their
    // members/{email} doc is the source; fall back to the raw id when they have no member doc.
    person.ownerPersonId ? getMember(deps.firestore, person.ownerPersonId) : Promise.resolve(null),
  ]);
  const weaponLabelById = new Map(lookupLists.weapons.map((w) => [w.id, w.label]));
  const staff = await isPersonManager(req, res, deps);
  const isSelfOwner = person.ownerPersonId?.toLowerCase() === identity.email.toLowerCase();
  const hideOwner = !staff && shouldRedactAccountlessOwner(ownerMember, isSelfOwner);
  const ownerPersonId = hideOwner ? null : person.ownerPersonId ?? null;
  const ownerName = hideOwner ? null : person.ownerPersonId
    ? (ownerMember ? (ownerMember.nickname || [ownerMember.firstName, ownerMember.lastName].filter(Boolean).join(' ') || person.ownerPersonId) : person.ownerPersonId)
    : null;
  const isOwner = isSelfOwner;
  // Deactivated people can remain in historical event rosters, but their profile is strictly
  // read-only for every viewer so opening it cannot enable a mutation against a tombstone.
  const canEditIdentity = !person.deletedAt && (staff || isOwner);
  const canEditWeapons = !person.deletedAt && (staff || isOwner);
  const canEditDues = !person.deletedAt && await canManageSkladki(req, res, deps, identity.email);
  const editorCapabilities = canEditIdentity || canEditWeapons || canEditDues
    ? { editor: { canEditIdentity, canEditWeapons, canEditDues, lookupLists } }
    : {};
  sendJson(res, 200, {
    profile: {
      personId: person.personId,
      accountless: true,
      deleted: Boolean(person.deletedAt),
      canViewAccountAudit: staff,
      ownerPersonId,
      ownerName,
      // KRKG-0103: no `fullName` here - lastName/firstName are the source of truth, matching
      // every other person/member response shape.
      lastName: person.lastName,
      firstName: person.firstName,
      nickname: person.ksywka || null,
      sectionId: person.sectionId,
      sectionLabel: lookupLists.sections.find((s) => s.id === person.sectionId)?.label ?? person.sectionId,
      categoryId: person.categoryId,
      categoryLabel: lookupLists.categories.find((c) => c.id === person.categoryId)?.label ?? person.categoryId,
      weaponIds: person.weaponIds,
      weapons: person.weaponIds.map((id) => weaponLabelById.get(id) ?? id),
      mainPhoto: null,
      photos: [],
      pendingPhotos: [],
      published: false,
      description: null,
      wpisoweStatus: effectiveWpisoweStatus(profile, person.categoryId),
      duesStatus: effectiveDuesStatus(dues, person.categoryId),
      duesYear: year,
      ...editorCapabilities,
    },
  });
}

// GET /members/directory (KRKG-0045): the club-wide "Lista Członków" page. Same allowlist
// enumeration as the Lista Wyjazdowa roster above (the same live kruki Google Group membership
// that already gates authenticateWojownicyUpload/authenticate), so someone who has site access but
// never saved a profile still shows up, just with blank lastName/firstName/nickname/sectionId
// rather than being missing entirely.
async function handleMembersDirectory(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  await deps.authenticateWojownicyUpload(req, res);
  const [emails, members, lookupLists] = await Promise.all([
    deps.listMemberEmails(),
    listAllMembers(deps.firestore),
    getAllLookupLists(deps.firestore),
  ]);
  const memberByEmail = new Map(members.map((m) => [m.email, m]));
  const sectionLabelById = new Map(lookupLists.sections.map((s) => [s.id, s.label]));
  const categoryLabelById = new Map(lookupLists.categories.map((c) => [c.id, c.label]));
  // KRKG-0060: a member marked hidden (only settable from Zarządzanie ludźmi) is excluded from
  // this directory entirely, not just their name - they read as absent, not as an anonymous row.
  const directory = emails.filter((email) => memberByEmail.get(email)?.hidden !== true).map((email) => {
    const member = memberByEmail.get(email);
    return {
      email,
      driveFolderId: member?.driveFolderId ?? null,
      lastName: member?.lastName ?? null,
      firstName: member?.firstName ?? null,
      nickname: member?.nickname ?? null,
      sectionId: member?.sectionId ?? null,
      sectionLabel: member?.sectionId ? (sectionLabelById.get(member.sectionId) ?? member.sectionId) : null,
      categoryId: member?.categoryId ?? null,
      categoryLabel: member?.categoryId ? (categoryLabelById.get(member.categoryId) ?? member.categoryId) : null,
    };
  });
  directory.sort((a, b) => a.email.localeCompare(b.email));
  sendJson(res, 200, { members: directory });
}

// Plan C (składki/dues): every route below that touches skladkaFee/skladkaPaid/wpisowePaid/
// duesAnnual gates on "accountant" via requireSkladkiAccess before any read/write of that data.
// GET /lista-wyjazdowa/my-role lets the client know upfront whether to show the accountant-only
// UI at all.
//
// A Firestore-granted 'accountant'/'admin' role (roles.ts's satisfiesRole) is one way in; the
// other is deps.authenticateAdmin's own env allowlist (the same allowlist every other
// authenticateAdmin route in this file trusts) - a site administrator configured only that way,
// with no separate userRoles grant, must still be able to manage money. Same admin-allowlist-or-
// Firestore-role fallback as resolveAdminAuditAuth uses for /admin/audyt/.
async function requireSkladkiAccess(req: IncomingMessage, res: ServerResponse, deps: ServerDeps, email: string): Promise<void> {
  const granted = await getEffectiveRoles(deps.firestore, email);
  if (satisfiesRole(granted, 'accountant')) return;
  await deps.authenticateAdmin(req, res);
}

async function canManageSkladki(req: IncomingMessage, res: ServerResponse, deps: ServerDeps, email: string): Promise<boolean> {
  try {
    await requireSkladkiAccess(req, res, deps, email);
    return true;
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    return false;
  }
}

async function handleListaWyjazdowaGetMyRole(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  // The roster uses these separate capabilities to show event quick-add on the viewer's own row,
  // on staff-managed rows, and to gate role-specific event controls. Mutations re-check on server.
  const { isManager, isStaff } = await resolvePersonRoleFlags(req, res, deps, identity.email);
  sendJson(res, 200, {
    canManageSkladki: isManager ? await canManageSkladki(req, res, deps, identity.email) : isStaff,
    canManagePeople: isStaff,
    // KRKG-132: permanent event delete is narrower than "staff" - admins and hovding only.
    canDeleteEvents: isManager,
  });
}

// Wpisowe and a trip's składka take the same three-state body as PUT /dues ({ status }). The old
// boolean { paid } body is still accepted (true -> paid, false -> unpaid) for a client that has
// not reloaded since the change.
function requireDuesStatusBody(body: Record<string, unknown>): DuesStatus {
  if (isDuesStatus(body.status)) return body.status;
  if (body.status === undefined && typeof body.paid === 'boolean') return body.paid ? 'paid' : 'unpaid';
  throw new AuthError('Pole status musi być jednym z: unpaid, paid, not_applicable.', 400);
}

async function handleListaWyjazdowaPutSkladkaPaid(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  await requireSkladkiAccess(req, res, deps, identity.email);
  const eventId = url.searchParams.get('eventId');
  const personIdParam = url.searchParams.get('personId');
  if (!eventId) throw new AuthError('Brak identyfikatora wyjazdu.', 400);
  if (!personIdParam) throw new AuthError('Brak identyfikatora osoby.', 400);
  const target = await resolvePersonWriteTarget(deps, personIdParam);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const status = requireDuesStatusBody(body);
  const { result: signup } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.signupFee,
    'dues.event_fee.changed',
    async tx => {
      const existing = await tx.getDoc<SignupDoc>('signups', `${eventId}_${target.personId}`);
      if (!existing) throw new AuthError('Ta osoba nie jest zapisana na ten wyjazd.', 404);
      return {
        actor: { email: identity.email },
        resource: { kind: 'signup', key: `signup:${eventId}:${target.personId}`, display: target.display },
        changes: [
          { field: 'memberEmail', after: target.personId },
          { field: 'status', before: normalizeSkladkaStatus(existing), after: status },
        ],
      };
    },
    async tx => {
      const updated = await setSkladkaStatus(tx, eventId, target.personId, status, identity.email);
      if (!updated) throw new AuthError('Ta osoba nie jest zapisana na ten wyjazd.', 404);
      return updated;
    },
  );
  sendJson(res, 200, { signup });
}

async function handleListaWyjazdowaPutWpisowe(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  await requireSkladkiAccess(req, res, deps, identity.email);
  const personIdParam = url.searchParams.get('personId');
  if (!personIdParam) throw new AuthError('Brak identyfikatora osoby.', 400);
  const target = await resolvePersonWriteTarget(deps, personIdParam);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const status = requireDuesStatusBody(body);
  // Wpisowe is a club due, not a Lista Wyjazdowa feature - whether this person has ever filled in
  // "Mój profil" must not gate whether they can be marked as having paid it (setWpisoweStatus
  // upserts a profile with empty weaponIds if none exists yet).
  const { result: profile } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.entryFee,
    'dues.entry_fee.changed',
    async tx => {
      const existing = await tx.getDoc<ListaWyjazdowaProfileDoc>('listaWyjazdowaProfile', target.personId);
      const categoryId = target.accountless
        ? ((await tx.getDoc<{ categoryId?: string | null }>('persons', target.personId))?.categoryId ?? null)
        : ((await tx.getDoc<{ categoryId?: string | null }>('members', target.personId))?.categoryId ?? null);
      return {
        actor: { email: identity.email },
        // Same resource key as składka roczna below (due:{personId}, no :entry_fee/:{year} suffix) -
        // one person's wpisowe and every year's roczna share one Historia timeline, per the Składki
        // page's single combined history button. The action field (dues.entry_fee.changed vs
        // dues.annual.changed) already tells the two apart in that timeline.
        resource: { kind: 'due', key: `due:${target.personId}`, display: target.display },
        changes: [{ field: 'status', before: effectiveWpisoweStatus(existing, categoryId), after: status }],
      };
    },
    tx => setWpisoweStatus(tx, target.personId, status, identity.email),
  );
  sendJson(res, 200, { profile });
}

function requireYear(value: string | null, message: string): number {
  const year = Number(value);
  if (!value || !Number.isInteger(year) || year < 2000 || year > 2100) throw new AuthError(message, 400);
  return year;
}

async function handleListaWyjazdowaGetDues(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  await deps.authenticateWojownicyUpload(req, res);
  const year = requireYear(url.searchParams.get('year'), 'Nieprawidłowy rok.');
  const [dues, yearFee] = await Promise.all([
    listDuesForYear(deps.firestore, year),
    getDuesYearFee(deps.firestore, year),
  ]);
  // KRKG-0087: the canonical key is personId (a member's e-mail, an accountless person's UUID).
  // DuesDoc's legacy-named `email` field already stores that key, so expose it under its real name
  // too - clients key their lookups by personId and never have to treat the field as an e-mail.
  sendJson(res, 200, { dues: dues.map((due) => ({ ...due, personId: due.email })), yearFee });
}

// Self-scoped read (mirrors GET /lista-wyjazdowa/signups/mine) - Mój profil shows the caller's own
// wpisowe/składka roczna status right under their photo, and has no business reading the whole
// roster's dues (handleListaWyjazdowaGetDues above) just to find its own row in it.
// duesStatus is resolved here with the same effectiveDuesStatus as GET /member-profile and the
// roster, so every page shows one and the same status - clients use it as-is and never re-derive
// it from the raw record (Mój profil once read a legacy `paid` field the record no longer has).
async function handleListaWyjazdowaGetMyDues(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const year = requireYear(url.searchParams.get('year'), 'Nieprawidłowy rok.');
  const [dues, member, profile] = await Promise.all([
    getDues(deps.firestore, identity.email, year),
    getMember(deps.firestore, identity.email),
    getProfile(deps.firestore, identity.email),
  ]);
  sendJson(res, 200, {
    dues,
    duesStatus: effectiveDuesStatus(dues, member?.categoryId ?? null),
    // Same resolved wpisowe status as the roster and the profile drawer (Bobo default included) -
    // Mój profil and the dashboard read it from here rather than from the raw profile document.
    wpisoweStatus: effectiveWpisoweStatus(profile, member?.categoryId ?? null),
  });
}

async function handleListaWyjazdowaPutDues(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  await requireSkladkiAccess(req, res, deps, identity.email);
  const personIdParam = url.searchParams.get('personId');
  const year = requireYear(url.searchParams.get('year'), 'Nieprawidłowy rok.');
  if (!personIdParam) throw new AuthError('Brak identyfikatora osoby.', 400);
  const target = await resolvePersonWriteTarget(deps, personIdParam);
  // A member target still needs a members/{email} document, as before; an accountless person is
  // validated by resolvePersonWriteTarget itself.
  if (!target.accountless && !(await getMember(deps.firestore, target.personId))) {
    throw new AuthError('Nie znaleziono takiego członka.', 404);
  }
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  if (body.status !== 'unpaid' && body.status !== 'paid' && body.status !== 'not_applicable') {
    throw new AuthError('Pole status musi być jednym z: unpaid, paid, not_applicable.', 400);
  }
  const status = body.status;
  const { result: dues } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.annualDues,
    'dues.annual.changed',
    async tx => {
      const existing = await tx.getDoc<{ status?: unknown; paid?: unknown }>('duesAnnual', `${target.personId}_${year}`);
      return {
        actor: { email: identity.email },
        // Same resource key as wpisowe above (due:{personId}) - the year no longer lives in the key,
        // so it must be carried as its own change field instead for the combined history to still
        // say which year a given roczna entry was about.
        resource: { kind: 'due', key: `due:${target.personId}`, display: target.display },
        changes: [
          { field: 'status', ...(existing ? { before: normalizeDuesStatus(existing) } : {}), after: status },
          { field: 'year', after: year },
        ],
      };
    },
    tx => saveDues(tx, target.personId, year, { status }, identity.email),
  );
  sendJson(res, 200, { dues });
}

// The shared per-year rate note (e.g. "100 zł mężczyźni, 50 zł kobiety", KRKG-0047 follow-up) -
// set once by an accountant/admin instead of once per member row.
async function handleListaWyjazdowaPutDuesYearFee(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  await requireSkladkiAccess(req, res, deps, identity.email);
  const year = requireYear(url.searchParams.get('year'), 'Nieprawidłowy rok.');
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const fields: DuesYearFeeWritableFields = {};
  if (body.note !== undefined) fields.note = optionalTrimmedString(body.note, LW_MAX_NAME_LENGTH, 'Opis składki jest nieprawidłowy.');
  if (body.dueDate !== undefined) fields.dueDate = body.dueDate === null ? null : requireDateString(body.dueDate, 'Nieprawidłowy termin płatności (RRRR-MM-DD).');
  if (fields.note === undefined && fields.dueDate === undefined) {
    throw new AuthError('Podaj co najmniej jedno pole składki do zmiany.', 400);
  }
  const { result: yearFee } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.yearFee,
    'dues.year_fee.changed',
    async tx => {
      const existing = await tx.getDoc<DuesYearFeeDoc>('duesYearFee', String(year));
      return {
        actor: { email: identity.email },
        resource: { kind: 'due', key: `due:year:${year}`, display: String(year) },
        changes: [
          ...(fields.note !== undefined ? [{ field: 'note', ...(existing ? { before: existing.note } : {}), after: fields.note }] : []),
          ...(fields.dueDate !== undefined ? [{ field: 'dueDate', ...(existing ? { before: existing.dueDate ?? null } : {}), after: fields.dueDate }] : []),
        ],
      };
    },
    tx => saveDuesYearFee(tx, year, fields, identity.email),
  );
  sendJson(res, 200, { yearFee });
}

// ---------------------------------------------------------------------------------------------
// Składki as a list of charges (see dues.ts). Everyone signed in reads; a składka roczna and the
// "Jak płacić" text are staff-only (accountant/admin); a składka dodatkowa can be created by any
// member, and then changed, deleted and have its statuses set by its creator or staff.
// ---------------------------------------------------------------------------------------------

const DUES_PAYMENT_INFO_MAX_LENGTH = 2000;
const DUES_EXTRA_NAME_MAX_LENGTH = 80;
const DUES_EXTRA_AMOUNT_MAX_LENGTH = 200;
const DUES_EXTRA_DESCRIPTION_MAX_LENGTH = 1000;

function chargeView(charge: DuesChargeDoc, viewerEmail: string, staff: boolean) {
  return {
    ...charge,
    canEdit: charge.kind === 'extra' && (staff || charge.createdBy.toLowerCase() === viewerEmail.toLowerCase()),
  };
}

function requireChargeId(url: URL): string {
  const id = url.searchParams.get('id') ?? url.searchParams.get('chargeId');
  if (!id) throw new AuthError('Brak identyfikatora składki.', 400);
  return id;
}

// Staff, or the member who created this składka dodatkowa.
async function requireExtraChargeEditor(
  req: IncomingMessage, res: ServerResponse, deps: ServerDeps, email: string, charge: DuesChargeDoc | null,
): Promise<DuesChargeDoc> {
  if (!charge || charge.kind !== 'extra') throw new AuthError('Nie znaleziono takiej składki.', 404);
  if (charge.createdBy.toLowerCase() === email.toLowerCase()) return charge;
  if (await canManageSkladki(req, res, deps, email)) return charge;
  throw new AuthError('Tę składkę może zmieniać tylko jej twórca, księgowa lub administrator.', 403);
}

async function handleListaWyjazdowaGetCharges(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const staff = await canManageSkladki(req, res, deps, identity.email);
  const [years, extras, paymentInfo] = await Promise.all([
    listAnnualYears(deps.firestore),
    listExtraCharges(deps.firestore),
    getPaymentInfo(deps.firestore),
  ]);
  const annual = years.map((year) => chargeView(newAnnualChargeDoc(year, ''), identity.email, staff));
  sendJson(res, 200, {
    charges: [...annual, ...extras.map((charge) => chargeView(charge, identity.email, staff))],
    paymentInfo: paymentInfo ? { text: paymentInfo.text, updatedAt: paymentInfo.updatedAt } : null,
  });
}

function readExtraChargeFields(body: Record<string, unknown>, requireName: boolean): ExtraChargeWritableFields {
  const fields: ExtraChargeWritableFields = {};
  if (requireName || body.name !== undefined) fields.name = requireTrimmedString(body.name, DUES_EXTRA_NAME_MAX_LENGTH, 'Nazwa składki jest wymagana (do 80 znaków).');
  if (body.amount !== undefined) fields.amount = optionalTrimmedString(body.amount, DUES_EXTRA_AMOUNT_MAX_LENGTH, 'Kwota składki jest nieprawidłowa.');
  if (body.description !== undefined) fields.description = optionalTrimmedString(body.description, DUES_EXTRA_DESCRIPTION_MAX_LENGTH, 'Opis składki jest nieprawidłowy (do 1000 znaków).');
  if (body.dueDate !== undefined) fields.dueDate = body.dueDate === null || body.dueDate === '' ? null : requireDateString(body.dueDate, 'Nieprawidłowy termin płatności (RRRR-MM-DD).');
  return fields;
}

async function handleListaWyjazdowaPostCharge(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  if (body.kind === 'annual') {
    await requireSkladkiAccess(req, res, deps, identity.email);
    const year = requireYear(typeof body.year === 'number' ? String(body.year) : null, 'Nieprawidłowy rok.');
    if ((await listAnnualYears(deps.firestore)).includes(year)) {
      throw new AuthError(`Składka roczna ${year} już istnieje.`, 409);
    }
    const { result: charge } = await executeDeclaredAuditedMutation(
      deps,
      AUDITED_MEMBER_MUTATION_ROUTES.chargeCreate,
      'dues.charge.created',
      async tx => {
        // Re-checked inside the transaction so two concurrent creations cannot both pass.
        if (await getCharge(tx, annualChargeId(year))) throw new AuthError(`Składka roczna ${year} już istnieje.`, 409);
        return {
          actor: { email: identity.email },
          resource: { kind: 'due', key: `due:year:${year}`, display: String(year) },
          changes: [{ field: 'chargeKind', after: 'annual' }, { field: 'year', after: year }],
        };
      },
      tx => saveCharge(tx, newAnnualChargeDoc(year, identity.email)),
    );
    sendJson(res, 200, { charge: chargeView(charge, identity.email, true) });
    return;
  }
  if (body.kind !== 'extra') throw new AuthError('Pole kind musi być jednym z: annual, extra.', 400);
  const parsed = readExtraChargeFields(body, true);
  const fields = {
    name: parsed.name as string,
    amount: parsed.amount ?? null,
    description: parsed.description ?? null,
    dueDate: parsed.dueDate ?? null,
  };
  const id = `extra-${randomUUID()}`;
  const { result: charge } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.chargeCreate,
    'dues.charge.created',
    async () => ({
      actor: { email: identity.email },
      resource: { kind: 'due', key: `due:charge:${id}`, display: fields.name },
      changes: [
        { field: 'chargeKind', after: 'extra' },
        { field: 'name', after: fields.name },
        { field: 'amount', after: fields.amount },
        { field: 'dueDate', after: fields.dueDate },
      ],
    }),
    tx => saveCharge(tx, newExtraChargeDoc(id, fields, identity.email)),
  );
  sendJson(res, 200, { charge: chargeView(charge, identity.email, await canManageSkladki(req, res, deps, identity.email)) });
}

async function handleListaWyjazdowaPutCharge(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const id = requireChargeId(url);
  await requireExtraChargeEditor(req, res, deps, identity.email, await getCharge(deps.firestore, id));
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const fields = readExtraChargeFields(body, false);
  if (Object.keys(fields).length === 0) throw new AuthError('Podaj co najmniej jedno pole składki do zmiany.', 400);
  const { result: charge } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.chargeUpdate,
    'dues.charge.updated',
    async tx => {
      const existing = await getCharge(tx, id);
      if (!existing || existing.kind !== 'extra') throw new AuthError('Nie znaleziono takiej składki.', 404);
      const change = (field: 'name' | 'amount' | 'description' | 'dueDate') =>
        fields[field] !== undefined ? [{ field, before: existing[field] ?? null, after: fields[field] ?? null }] : [];
      return {
        actor: { email: identity.email },
        resource: { kind: 'due', key: `due:charge:${id}`, display: fields.name ?? existing.name },
        changes: [...change('name'), ...change('amount'), ...change('description'), ...change('dueDate')],
      };
    },
    async tx => {
      const existing = await getCharge(tx, id);
      if (!existing) throw new AuthError('Nie znaleziono takiej składki.', 404);
      return saveCharge(tx, applyExtraChargeFields(existing, fields, identity.email));
    },
  );
  sendJson(res, 200, { charge: chargeView(charge, identity.email, await canManageSkladki(req, res, deps, identity.email)) });
}

async function handleListaWyjazdowaDeleteCharge(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const id = requireChargeId(url);
  const existing = await requireExtraChargeEditor(req, res, deps, identity.email, await getCharge(deps.firestore, id));
  const statuses = await listExtraStatuses(deps.firestore, id);
  await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.chargeDelete,
    'dues.charge.deleted',
    async () => ({
      actor: { email: identity.email },
      resource: { kind: 'due', key: `due:charge:${id}`, display: existing.name },
      changes: [{ field: 'chargeKind', before: 'extra' }, { field: 'name', before: existing.name }],
    }),
    tx => deleteExtraCharge(tx, id, statuses),
  );
  sendJson(res, 200, { ok: true });
}

async function handleListaWyjazdowaGetExtraStatuses(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  await deps.authenticateWojownicyUpload(req, res);
  const id = requireChargeId(url);
  const charge = await getCharge(deps.firestore, id);
  if (!charge || charge.kind !== 'extra') throw new AuthError('Nie znaleziono takiej składki.', 404);
  const statuses = await listExtraStatuses(deps.firestore, id);
  sendJson(res, 200, { statuses: statuses.map(({ personId, status }) => ({ personId, status })) });
}

async function handleListaWyjazdowaPutExtraStatus(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const id = requireChargeId(url);
  await requireExtraChargeEditor(req, res, deps, identity.email, await getCharge(deps.firestore, id));
  const personIdParam = url.searchParams.get('personId');
  if (!personIdParam) throw new AuthError('Brak identyfikatora osoby.', 400);
  const target = await resolvePersonWriteTarget(deps, personIdParam);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const status = requireDuesStatusBody(body);
  const { result: doc } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.extraStatus,
    'dues.extra.changed',
    async tx => {
      const charge = await getCharge(tx, id);
      if (!charge || charge.kind !== 'extra') throw new AuthError('Nie znaleziono takiej składki.', 404);
      return {
        actor: { email: identity.email },
        resource: { kind: 'due', key: `due:charge:${id}`, display: charge.name },
        changes: [
          { field: 'memberEmail', after: target.personId },
          { field: 'status', before: await getExtraStatus(tx, id, target.personId), after: status },
        ],
      };
    },
    tx => saveExtraStatus(tx, id, target.personId, status, identity.email),
  );
  sendJson(res, 200, { status: { personId: doc.personId, status: doc.status } });
}

// Plain text, stored exactly as typed (line breaks included) - rendered with white-space: pre-wrap
// and textContent on the page, never as HTML.
async function handleListaWyjazdowaPutPaymentInfo(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  await requireSkladkiAccess(req, res, deps, identity.email);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  if (typeof body.text !== 'string') throw new AuthError('Pole text musi być tekstem.', 400);
  const text = body.text.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  if (text.length > DUES_PAYMENT_INFO_MAX_LENGTH) {
    throw new AuthError(`Informacja o płatności może mieć najwyżej ${DUES_PAYMENT_INFO_MAX_LENGTH} znaków.`, 400);
  }
  const digest = (value: string): string => createHash('sha256').update(value).digest('hex');
  const { result: paymentInfo } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.paymentInfo,
    'dues.payment_info.changed',
    async tx => {
      const existing = await getPaymentInfo(tx);
      return {
        actor: { email: identity.email },
        resource: { kind: 'due', key: 'due:payment-info', display: 'Jak płacić' },
        changes: [
          { field: 'feeDigest', before: existing ? digest(existing.text) : null, after: digest(text) },
          { field: 'feeLength', before: existing?.text.length ?? 0, after: text.length },
        ],
      };
    },
    tx => savePaymentInfo(tx, text, identity.email),
  );
  sendJson(res, 200, { paymentInfo: { text: paymentInfo.text, updatedAt: paymentInfo.updatedAt } });
}

// ---------------------------------------------------------------------------------------------
// KRKG-0087: admins and hovdings may manage any accountless person. Accountants may create people
// and may manage only their own attached people as members. Other members may create/update/delete/
// detach only their own "osoba towarzysząca". Merging a person with a real account is admin-only.
// ---------------------------------------------------------------------------------------------

/** Administrators and hovdings may manage other people's accountless-person records. */
async function isPersonManager(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<boolean> {
  try {
    await deps.authenticateAdminOrHovding(req, res);
    return true;
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    return false;
  }
}

/**
 * Resolves person-management role flags in a single pass so auth and role lookups run at most once
 * per request: `isManager` (admin/hovding), `isStaff` (manager, accountant, or admin), and
 * `isAccountantOnly` (accountant without manager privileges).
 */
async function resolvePersonRoleFlags(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ServerDeps,
  email: string,
): Promise<{ isManager: boolean; isStaff: boolean; isAccountantOnly: boolean }> {
  const isManager = await isPersonManager(req, res, deps);
  if (isManager) {
    return { isManager: true, isStaff: true, isAccountantOnly: false };
  }
  const granted = await getEffectiveRoles(deps.firestore, email);
  const isAccountantOnly = granted.includes('accountant');
  if (satisfiesRole(granted, 'accountant')) {
    return { isManager: false, isStaff: true, isAccountantOnly };
  }
  try {
    await deps.authenticateAdmin(req, res);
    return { isManager: false, isStaff: true, isAccountantOnly };
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    return { isManager: false, isStaff: false, isAccountantOnly };
  }
}

/** A member may act on a person only when that person is attached to them (their own personId is their e-mail). */
function requireOwnedOrStaff(identity: { email: string }, person: PersonDoc, staff: boolean): void {
  if (staff) return;
  const owner = person.ownerPersonId?.toLowerCase() ?? null;
  if (owner && owner === identity.email.toLowerCase()) return;
  throw new AuthError('Brak uprawnień do tej osoby.', 403);
}

/** Reads and validates the person fields shared by POST and PUT /lista-wyjazdowa/persons. */
function readPersonWritableFields(body: Record<string, unknown>): PersonWritableFields {
  const weaponIds = body.weaponIds === undefined
    ? []
    : requireArray(body.weaponIds, 'Lista broni ma nieprawidłowy format.').map((id) =>
        requireTrimmedString(id, LW_MAX_NAME_LENGTH, 'Lista broni ma nieprawidłowy format.'));
  return {
    ksywka: optionalTrimmedString(body.ksywka, LW_MAX_NAME_LENGTH, 'Ksywka jest nieprawidłowa.') ?? '',
    firstName: optionalTrimmedString(body.firstName, LW_MAX_NAME_LENGTH, 'Imię jest nieprawidłowe.') ?? '',
    lastName: optionalTrimmedString(body.lastName, LW_MAX_NAME_LENGTH, 'Nazwisko jest nieprawidłowe.') ?? '',
    categoryId: requireTrimmedString(body.categoryId, LW_MAX_NAME_LENGTH, 'Kategoria osoby jest wymagana.'),
    sectionId: requireTrimmedString(body.sectionId, LW_MAX_NAME_LENGTH, 'Sekcja osoby jest wymagana.'),
    weaponIds,
  };
}

function readOwnerPersonId(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value.trim()) throw new AuthError('Pole ownerPersonId jest nieprawidłowe.', 400);
  return value.trim();
}

/** Builds the safe display data needed to let a member recognize a possible accountless duplicate. */
async function getPersonRegistrationDuplicateMatches(
  deps: ServerDeps,
  fields: Pick<PersonWritableFields, 'ksywka' | 'firstName' | 'lastName'>,
  viewerEmail: string,
  targetOwnerPersonId: string | null,
): Promise<Array<{ firstName: string; lastName: string; nickname: string | null; section: string; owner: string | null }>> {
  const duplicates = await findDuplicateAccountlessPersons(deps.firestore, fields, targetOwnerPersonId);
  if (duplicates.length === 0) return [];
  const [members, sections] = await Promise.all([
    listAllMembers(deps.firestore),
    getLookupList(deps.firestore, 'sections'),
  ]);
  const memberByEmail = new Map(members.map((member) => [member.email.toLowerCase(), member]));
  const sectionLabelById = new Map(sections.map((section) => [section.id, section.label]));
  return duplicates.map((person) => {
    const owner = person.ownerPersonId ? memberByEmail.get(person.ownerPersonId.toLowerCase()) ?? null : null;
    const isSelfOwner = person.ownerPersonId?.toLowerCase() === viewerEmail.toLowerCase();
    const ownerHidden = shouldRedactAccountlessOwner(owner, isSelfOwner);
    const ownerNickname = owner?.nickname?.trim();
    const ownerFullName = [owner?.firstName?.trim(), owner?.lastName?.trim()].filter(Boolean).join(' ');
    const ownerName = ownerHidden || !owner
      ? null
      : ownerNickname || ownerFullName || null;
    return {
      firstName: person.firstName,
      lastName: person.lastName,
      nickname: person.ksywka?.trim() || null,
      section: sectionLabelById.get(person.sectionId) ?? '—',
      owner: ownerName,
    };
  });
}

/** Sends the duplicate warning once; only an explicitly confirmed retry skips the lookup. */
async function maybePromptPersonDuplicate(
  deps: ServerDeps,
  res: ServerResponse,
  body: Record<string, unknown>,
  fields: Pick<PersonWritableFields, 'ksywka' | 'firstName' | 'lastName'>,
  viewerEmail: string,
  targetOwnerPersonId: string | null,
): Promise<boolean> {
  if (body.duplicateConfirmed === true) return false;
  const matches = await getPersonRegistrationDuplicateMatches(deps, fields, viewerEmail, targetOwnerPersonId);
  if (matches.length === 0) return false;
  sendJson(res, 409, { error: 'Znaleziono możliwe dopasowania.', duplicateMatches: matches });
  return true;
}

function personMergeError(reason: 'person_not_found' | 'person_already_merged' | 'person_deleted' | 'account_not_found'): AuthError {
  if (reason === 'person_already_merged') return new AuthError('Ta osoba jest już scalona z kontem.', 409);
  if (reason === 'person_deleted') return new AuthError('Ta osoba jest deaktywowana - nie można jej scalić.', 409);
  return new AuthError('Nie znaleziono osoby lub konta.', 404);
}

async function handleListaWyjazdowaPostPerson(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const fields = readPersonWritableFields(body);
  const persistedWeaponIds = applyWeaponCategoryRule(fields).weaponIds;
  let ownerPersonId = readOwnerPersonId(body.ownerPersonId);
  const { isStaff: staff, isAccountantOnly: accountantOnly } = await resolvePersonRoleFlags(req, res, deps, identity.email);
  if (!staff && (!ownerPersonId || ownerPersonId.toLowerCase() !== identity.email.toLowerCase())) {
    throw new AuthError('Brak uprawnień do utworzenia takiej osoby.', 403);
  }
  if (accountantOnly && ownerPersonId) {
    const activeMembers = await deps.listMemberEmails();
    const canonicalOwner = activeMembers.find((email) => email.toLowerCase() === ownerPersonId?.toLowerCase());
    if (!canonicalOwner) {
      throw new AuthError('Nie znaleziono takiego członka.', 404);
    }
    const owner = await getMember(deps.firestore, canonicalOwner);
    const isSelf = canonicalOwner.toLowerCase() === identity.email.toLowerCase();
    if ((!owner || owner.hidden === true) && !isSelf) throw new AuthError('Nie znaleziono takiego członka.', 404);
    ownerPersonId = canonicalOwner.toLowerCase();
  }
  validatePersonFields(fields);
  if (await maybePromptPersonDuplicate(deps, res, body, fields, identity.email, ownerPersonId)) return;
  const personId = randomUUID();
  const { result: person } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.personCreate,
    'person.created',
    {
      actor: { email: identity.email },
      resource: { kind: 'person', key: `person:${personId}`, display: fields.ksywka || personId },
      changes: [
        { field: 'nickname', after: fields.ksywka },
        { field: 'categoryId', after: fields.categoryId },
        { field: 'sectionId', after: fields.sectionId },
        { field: 'weaponCount', after: persistedWeaponIds.length },
        { field: 'ownerPersonId', after: ownerPersonId },
      ],
    },
    tx => createPerson(tx, fields, ownerPersonId, identity.email, personId),
  );
  sendJson(res, 201, { person });
}

async function handleListaWyjazdowaPutPerson(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const personId = requireTrimmedString(body.personId, LW_MAX_NAME_LENGTH, 'Brak identyfikatora osoby.');
  const existing = await getPerson(deps.firestore, personId);
  if (!existing) throw new AuthError('Nie znaleziono takiej osoby.', 404);
  requireOwnedOrStaff(identity, existing, await isPersonManager(req, res, deps));
  const fields = readPersonWritableFields(body);
  const persistedWeaponIds = applyWeaponCategoryRule(fields).weaponIds;
  const { result: person } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.personUpdate,
    'person.updated',
    async tx => {
      const before = await tx.getDoc<PersonDoc>('persons', existing.personId);
      if (!before) throw new AuthError('Nie znaleziono takiej osoby.', 404);
      return {
        actor: { email: identity.email },
        resource: { kind: 'person' as const, key: `person:${before.personId}`, display: before.ksywka || before.personId },
        changes: [
          { field: 'nickname', before: before.ksywka, after: fields.ksywka },
          { field: 'categoryId', before: before.categoryId, after: fields.categoryId },
          { field: 'sectionId', before: before.sectionId, after: fields.sectionId },
          { field: 'weaponCount', before: before.weaponIds.length, after: persistedWeaponIds.length },
        ],
      };
    },
    async tx => {
      const updated = await updatePerson(tx, existing.personId, fields, identity.email);
      if (!updated) throw new AuthError('Nie znaleziono takiej osoby.', 404);
      return updated;
    },
  );
  sendJson(res, 200, { person });
}

async function handleListaWyjazdowaDeletePerson(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const personId = requireTrimmedString(body.personId, LW_MAX_NAME_LENGTH, 'Brak identyfikatora osoby.');
  const existing = await getPerson(deps.firestore, personId);
  if (!existing) throw new AuthError('Nie znaleziono takiej osoby.', 404);
  requireOwnedOrStaff(identity, existing, await isPersonManager(req, res, deps));
  // KRKG-97: the person stops resolving, so their private equipment becomes team equipment (see the
  // release helper). Ids are scanned here; the transaction re-reads each item before writing it.
  const equipmentIds = await listEquipmentIdsOwnedBy(deps.firestore, existing.personId);
  const { result: person } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.personDelete,
    'person.deleted',
    {
      actor: { email: identity.email },
      resource: { kind: 'person', key: `person:${existing.personId}`, display: existing.ksywka || existing.personId },
      changes: [
        { field: 'deleted', before: false, after: true },
        { field: 'releasedEquipment', after: equipmentIds.length },
      ],
    },
    async tx => {
      const ownedIds = await keepEquipmentIdsStillOwnedBy(tx, equipmentIds, existing.personId);
      const deleted = await softDeletePerson(tx, existing.personId, identity.email);
      if (!deleted) throw new AuthError('Nie znaleziono takiej osoby.', 404);
      await releaseEquipmentToTeamInTransaction(tx, ownedIds, deleted.sectionId, identity.email);
      return deleted;
    },
  );
  sendJson(res, 200, { person });
}

// KRKG-0091/KRKG-135: people managers list every person, including deactivated (tombstoned) ones,
// so Zarządzanie ludźmi can show and permanently remove them. Accountants get the same rows
// read-only, with owner identities redacted when hidden or no longer resolvable.
async function handleListaWyjazdowaGetPersons(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const { isManager, isAccountantOnly } = await resolvePersonRoleFlags(req, res, deps, identity.email);
  if (!isManager && !isAccountantOnly) throw new AuthError('Brak uprawnień do tej osoby.', 403);
  const [persons, members] = await Promise.all([
    listPersons(deps.firestore, { includeDeleted: true }),
    listAllMembers(deps.firestore),
  ]);
  const memberByEmail = new Map(members.map((m) => [m.email.toLowerCase(), m]));
  const ownerName = (ownerPersonId: string | null): string | null => {
    if (!ownerPersonId) return null;
    const owner = memberByEmail.get(ownerPersonId.toLowerCase());
    return owner ? (owner.nickname || [owner.firstName, owner.lastName].filter(Boolean).join(' ') || ownerPersonId) : ownerPersonId;
  };
  sendJson(res, 200, {
    persons: persons.map(({ data: person }) => {
      const owner = person.ownerPersonId ? memberByEmail.get(person.ownerPersonId.toLowerCase()) : null;
      const isSelfOwner = person.ownerPersonId?.toLowerCase() === identity.email.toLowerCase();
      const hideOwner = isAccountantOnly && shouldRedactAccountlessOwner(owner ?? null, isSelfOwner);
      return {
        personId: person.personId,
        ksywka: person.ksywka,
        firstName: person.firstName,
        lastName: person.lastName,
        categoryId: person.categoryId,
        sectionId: person.sectionId,
        weaponIds: person.weaponIds,
        ownerPersonId: hideOwner ? null : person.ownerPersonId,
        ownerName: hideOwner ? null : ownerName(person.ownerPersonId),
        ownerLastName: hideOwner ? null : owner?.lastName ?? null,
        deletedAt: person.deletedAt,
        deleted: Boolean(person.deletedAt),
      };
    }),
  });
}

// KRKG-0091: manager-only permanent removal - the person record, profile, every signup, every annual-dues
// record and every extra-charge status keyed by this person. Unlike the tombstone it also drops the person from past trips (their
// counts change); this is the escape hatch for a mistaken duplicate. Immutable audit events are
// never removed, so the purge stays traceable via person.purged. Admin/hovding-only.
async function handleListaWyjazdowaDeletePersonPermanent(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  if (!(await isPersonManager(req, res, deps))) throw new AuthError('Brak uprawnień do tej osoby.', 403);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const personId = requireTrimmedString(body.personId, LW_MAX_NAME_LENGTH, 'Brak identyfikatora osoby.');
  const existing = await getPerson(deps.firestore, personId);
  if (!existing) throw new AuthError('Nie znaleziono takiej osoby.', 404);
  // Collections cannot be scanned inside a Firestore transaction, so the doc ids to delete are
  // resolved first and only the deletes (plus the audit event) run transactionally.
  const [signups, dues, extraStatuses] = await Promise.all([
    deps.firestore.listDocs<{ memberEmail?: string }>('signups'),
    deps.firestore.listDocs<{ email?: string }>('duesAnnual'),
    listExtraStatusesOfPerson(deps.firestore, existing.personId),
  ]);
  const signupIds = signups.filter(({ data }) => data.memberEmail === existing.personId).map(({ id }) => id);
  const duesIds = dues.filter(({ data }) => data.email === existing.personId).map(({ id }) => id);
  // KRKG-97: private equipment outlives the person as team equipment, in their current section.
  const equipmentIds = await listEquipmentIdsOwnedBy(deps.firestore, existing.personId);
  await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.personPurge,
    'person.purged',
    {
      actor: { email: identity.email },
      resource: { kind: 'person', key: `person:${existing.personId}`, display: existing.ksywka || existing.personId },
      changes: [
        { field: 'deleted', before: false, after: true },
        { field: 'droppedSignups', after: signupIds.length },
        { field: 'droppedDues', after: duesIds.length },
        { field: 'droppedExtraDues', after: extraStatuses.length },
        { field: 'releasedEquipment', after: equipmentIds.length },
      ],
    },
    async tx => {
      const ownedIds = await keepEquipmentIdsStillOwnedBy(tx, equipmentIds, existing.personId);
      for (const id of signupIds) await tx.deleteDoc('signups', id);
      for (const id of duesIds) await tx.deleteDoc('duesAnnual', id);
      for (const { id } of extraStatuses) await tx.deleteDoc(EXTRA_STATUS_COLLECTION, id);
      await releaseEquipmentToTeamInTransaction(tx, ownedIds, existing.sectionId, identity.email);
      await tx.deleteDoc('listaWyjazdowaProfile', existing.personId);
      await tx.deleteDoc('persons', existing.personId);
      return { personId: existing.personId };
    },
  );
  sendJson(res, 200, { personId: existing.personId, deletedSignups: signupIds.length, deletedDues: duesIds.length, deletedExtraDues: extraStatuses.length });
}

async function handleListaWyjazdowaPutPersonOwner(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const personId = requireTrimmedString(body.personId, LW_MAX_NAME_LENGTH, 'Brak identyfikatora osoby.');
  // This route is "Odepnij" only - attaching is done at creation (POST /persons).
  if (body.ownerPersonId !== null) throw new AuthError('Odpięcie wymaga ownerPersonId = null.', 400);
  const existing = await getPerson(deps.firestore, personId);
  if (!existing) throw new AuthError('Nie znaleziono takiej osoby.', 404);
  requireOwnedOrStaff(identity, existing, await isPersonManager(req, res, deps));
  const { result: person } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.personOwner,
    'person.detached',
    {
      actor: { email: identity.email },
      resource: { kind: 'person', key: `person:${existing.personId}`, display: existing.ksywka || existing.personId },
      changes: [{ field: 'ownerPersonId', before: existing.ownerPersonId, after: null }],
    },
    async tx => {
      const detached = await detachPerson(tx, existing.personId, identity.email);
      if (!detached) throw new AuthError('Nie znaleziono takiej osoby.', 404);
      return detached;
    },
  );
  sendJson(res, 200, { person });
}

async function handleListaWyjazdowaPutPersonAccount(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const personId = requireTrimmedString(body.personId, LW_MAX_NAME_LENGTH, 'Brak identyfikatora osoby.');
  const accountEmail = requireTrimmedString(body.accountEmail, LW_MAX_NAME_LENGTH, 'Brak adresu e-mail konta.');
  const planned = await planPersonMerge(deps.firestore, personId, accountEmail);
  if (!planned.ok) throw personMergeError(planned.reason);
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.personAccount,
    'person.merged',
    {
      // Which documents actually moved is only known after the merge runs, so the audit input is
      // derived from its result - still inside the same transaction, so the event commits with the
      // business write (plan: "audyt before/after obejmujący przeniesione dokumenty i zmianę opiekuna").
      afterResult: async (_tx, merged: Extract<PersonMergeApplyResult, { ok: true }>) => ({
        actor: { email: identity.email },
        resource: { kind: 'person' as const, key: `person:${planned.plan.personId}`, display: merged.outcome.personDisplay },
        changes: [
          { field: 'accountEmail', after: planned.plan.accountEmail },
          { field: 'mergedInto', after: planned.plan.accountEmail },
          { field: 'ownerPersonId', before: merged.outcome.previousOwnerPersonId, after: null },
          { field: 'movedSignups', after: merged.outcome.movedSignups.length },
          { field: 'movedDues', after: merged.outcome.movedDues.length },
          { field: 'movedExtraDues', after: merged.outcome.movedExtraDues.length },
          { field: 'droppedSignups', after: merged.outcome.droppedSignups.length },
          { field: 'droppedDues', after: merged.outcome.droppedDues.length },
          { field: 'droppedExtraDues', after: merged.outcome.droppedExtraDues.length },
          { field: 'repointedEquipment', after: merged.outcome.repointedEquipment.length },
          { field: 'profileMerged', after: merged.outcome.profileWritten },
        ],
      }),
    },
    async tx => {
      const merged = await applyPersonMerge(tx, planned.plan, identity.email);
      if (!merged.ok) throw personMergeError(merged.reason);
      return merged;
    },
  );
  sendJson(res, 200, { person: result.person });
}

// KRKG-0087: adding a person to a trip straight from the event page. `mode='existing'` signs up an
// already-attached accountless person; `mode='new'` creates the person (section inherited from the
// owner, no account) and signs them up in one transaction, so a failed signup write cannot leave an
// orphan person. The owner must be the caller unless the caller is staff (admin, accountant, or
// hovding), and an existing target must be an accountless person attached to that owner.
async function handleListaWyjazdowaPostQuickAdd(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWojownicyUpload(req, res);
  const body = await readJsonBody<Record<string, unknown>>(req, deps.maxJsonBodyBytes);
  const eventId = requireTrimmedString(body.eventId, LW_MAX_NAME_LENGTH, 'Brak identyfikatora wyjazdu.');
  const ownerPersonId = requireTrimmedString(body.ownerPersonId, LW_MAX_NAME_LENGTH, 'Brak opiekuna.');
  if (body.mode !== 'existing' && body.mode !== 'new') throw new AuthError('Pole mode musi być jednym z: existing, new.', 400);
  const mode = body.mode;

  const event = await getEvent(deps.firestore, eventId);
  if (!event) throw new AuthError('Nie znaleziono wyjazdu.', 404);

  const { isStaff: staff, isAccountantOnly: accountantOnly } = await resolvePersonRoleFlags(req, res, deps, identity.email);
  const caller = await resolvePersonId(deps.firestore, identity.email);
  if (!staff && ownerPersonId.toLowerCase() !== caller.personId.toLowerCase()) {
    throw new AuthError('Brak uprawnień do tego opiekuna.', 403);
  }
  // The owner is a person with an account - an accountless person cannot own anyone.
  const owner = await resolvePersonId(deps.firestore, ownerPersonId);
  if (owner.kind !== 'account') throw new AuthError('Opiekun musi być osobą z kontem.', 400);
  const ownerKey = owner.personId;
  const allowedEmails = await deps.listMemberEmails();
  if (!allowedEmails.includes(ownerKey)) throw new AuthError('Nie znaleziono takiego członka.', 404);
  if (accountantOnly && ownerKey.toLowerCase() !== identity.email.toLowerCase()) {
    const member = await getMember(deps.firestore, ownerKey);
    if (!member || member.hidden === true) throw new AuthError('Nie znaleziono takiego członka.', 404);
  }

  if (mode === 'existing') {
    const personId = requireTrimmedString(body.personId, LW_MAX_NAME_LENGTH, 'Brak identyfikatora osoby.');
    const person = await getPerson(deps.firestore, personId);
    if (!person || person.deletedAt) throw new AuthError('Nie znaleziono takiej osoby.', 404);
    if (person.ownerPersonId?.toLowerCase() !== ownerKey.toLowerCase()) {
      throw new AuthError('Ta osoba nie jest przywiązana do tego opiekuna.', 403);
    }
    const existing = await getSignup(deps.firestore, eventId, person.personId);
    const { result: signup } = await executeDeclaredAuditedMutation(
      deps,
      AUDITED_MEMBER_MUTATION_ROUTES.quickAdd,
      existing ? 'signup.updated' : 'signup.created',
      async tx => {
        const before = await tx.getDoc<SignupDoc>('signups', `${eventId}_${person.personId}`);
        return {
          actor: { email: identity.email },
          resource: { kind: 'signup' as const, key: `signup:${eventId}:${person.personId}`, display: person.ksywka || person.personId },
          changes: [
            { field: 'attending', ...(before ? { before: before.attending } : {}), after: true },
          ],
        };
      },
      tx => saveSignup(tx, eventId, person.personId, { attending: true }, identity.email),
    );
    sendJson(res, 200, { person, signup });
    return;
  }

  const ksywka = optionalTrimmedString(body.ksywka, LW_MAX_NAME_LENGTH, 'Ksywka jest nieprawidłowa.') ?? '';
  const categoryId = requireTrimmedString(body.categoryId, LW_MAX_NAME_LENGTH, 'Kategoria jest wymagana.');
  // KRKG-0103: quick-add used to hardcode empty firstName/lastName - now that validatePersonFields
  // requires both, they have to come from the request body like every other person field.
  const firstName = requireTrimmedString(body.firstName, LW_MAX_NAME_LENGTH, 'Imię osoby jest wymagane.');
  const lastName = requireTrimmedString(body.lastName, LW_MAX_NAME_LENGTH, 'Nazwisko osoby jest wymagane.');
  const ownerMember = await getMember(deps.firestore, ownerKey);
  const sectionId = ownerMember?.sectionId?.trim();
  if (!sectionId) throw new AuthError('Opiekun nie ma ustawionej sekcji.', 400);
  const fields: PersonWritableFields = { ksywka, firstName, lastName, categoryId, sectionId, weaponIds: [] };
  if (await maybePromptPersonDuplicate(deps, res, body, fields, identity.email, ownerKey)) return;
  const personId = randomUUID();
  const { result } = await executeDeclaredAuditedMutation(
    deps,
    AUDITED_MEMBER_MUTATION_ROUTES.quickAdd,
    ['person.created', 'signup.created'],
    [
      {
        actor: { email: identity.email },
        resource: { kind: 'person' as const, key: `person:${personId}`, display: ksywka || personDisplayName(fields) || personId },
        changes: [
          { field: 'nickname', after: ksywka },
          { field: 'categoryId', after: categoryId },
          { field: 'sectionId', after: sectionId },
          { field: 'weaponCount', after: 0 },
          { field: 'ownerPersonId', after: ownerKey },
        ],
      },
      {
        actor: { email: identity.email },
        resource: { kind: 'signup' as const, key: `signup:${eventId}:${personId}`, display: ksywka || personDisplayName(fields) || personId },
        changes: [{ field: 'attending', after: true }],
      },
    ],
    async tx => {
      // saveSignup reads the existing signup before writing, and real Firestore requires every
      // read in a transaction to happen before the first write - so the signup is written first
      // and the person second. createPerson is write-only, so this order keeps the transaction
      // valid; the reverse (person first) makes saveSignup's read a read-after-write and the
      // whole transaction is rejected by Firestore at commit (500).
      const signup = await saveSignup(tx, eventId, personId, { attending: true }, identity.email);
      const person = await createPerson(tx, fields, ownerKey, identity.email, personId);
      return { person, signup };
    },
  );
  sendJson(res, 201, { person: result.person, signup: result.signup });
}

// Structured console log for every destructive gallery action (KRKG-0027's audit requirement) -
// actor, target, outcome, and a correlation id tying a single request's attempt/result together
// in Cloud Run's log output. No dedicated logging store exists in this project; console.log is
// the same mechanism every other error path here already relies on for operator visibility.
function logDestructiveAction(action: string, actorEmail: string, target: string, outcome: 'ok' | 'error', detail?: unknown): void {
  const correlationId = randomUUID();
  console.log(
    JSON.stringify({ audit: true, action, actorEmail, target, outcome, correlationId, at: new Date().toISOString() }),
  );
  if (detail !== undefined) {
    console.error(`[${correlationId}]`, detail);
  }
}

// Only for galleries this service itself created (drive.file scope can't touch anything else -
// see KRKG-0025's design.md) - a folder registered by URL instead goes through /unregister.
// Admin-gated (KRKG-0049) - previously hovding-gated (KRKG-0027), but that Google-Group
// mechanism was never actually configured in production (always denied everyone), and galleries
// don't need their own hovding concept per this repo's current direction.
async function handleDeleteDriveGallery(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const body = await readJsonBody<{ folderId?: string }>(req, deps.maxJsonBodyBytes);
  const folderId = requireDriveId(body.folderId, 'Brak folderId.');
  // KRKG-0108: only an actual gallery (a direct child of the galleries root) may be trashed here -
  // never the root itself, a person's folder or anything else the Drive credential can reach.
  await requireExistingGalleryFolder(deps, folderId);
  try {
    await executeAuditedExternalMutation(
      deps.firestore,
      {
        action: 'gallery.deleted', actor: { email: identity.email },
        resource: { kind: 'gallery', key: `gallery:${folderId}`, display: folderId },
        changes: [{ field: 'name', after: folderId }],
      },
      async () => {
        // First, because only a gallery whose folder still exists can be deleted again: if either
        // step fails, repeating the request finishes the job and leaves nothing behind.
        await deleteGalleryAttribution(deps.firestore, folderId);
        await deps.drive.deleteFolder(folderId);
      },
    );
  } catch (err) {
    logDestructiveAction('delete-drive-gallery', identity.email, folderId, 'error', err);
    throw err;
  }
  logDestructiveAction('delete-drive-gallery', identity.email, folderId, 'ok');
  // Invalidated immediately rather than left to expire on its own TTL, so the deletion is
  // reflected on the next /galleries call instead of up to galleriesCacheTtlMs later.
  galleriesCache = null;
  sendJson(res, 200, { ok: true });
}

async function handleStart(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const body = await readJsonBody<{ name?: unknown; date?: unknown }>(req, deps.maxJsonBodyBytes);
  const date = requireGalleryDate(body.date, 'Brak daty albumu.');
  const name = optionalGalleryName(body.name);
  const folderName = name ? `${date} ${name}` : date;
  // Pre-effect resource protocol - see the matching comment in handleAdminApprovePhoto.
  const correlationId = randomUUID();
  const provisionalResourceKey = `gallery:pending:${correlationId}`;
  const { result: folderId } = await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'gallery.created',
      actor: { email: identity.email },
      resource: { kind: 'gallery', key: provisionalResourceKey, display: name ?? date },
      changes: [{ field: 'name', after: name ?? date }, { field: 'date', after: date }],
    },
    async () => {
      const createdFolderId = await deps.drive.createAlbumFolder(deps.driveParentFolderId, folderName);
      // Made public right away, not deferred to /finalize: the gallery detail view fetches photos
      // client-side straight from Drive's public API (see app.js's DRIVE_API_KEY_PUBLIC), so any
      // file already uploaded needs to be visible even if the submission never reaches /finalize.
      await deps.drive.setFolderPublic(createdFolderId);
      return createdFolderId;
    },
    {
      correlationId,
      provisionalResourceKey,
      eventInput: createdFolderId => ({
        action: 'gallery.created',
        actor: { email: identity.email },
        resource: { kind: 'gallery', key: `gallery:${createdFolderId}`, display: name ?? date },
        changes: [{ field: 'name', after: name ?? date }, { field: 'date', after: date }],
      }),
    },
  );
  const submissionToken = issueSubmissionToken(
    { folderId, sub: identity.sub, exp: Date.now() + SUBMISSION_TTL_MS },
    deps.submissionTokenSecret,
  );
  sendJson(res, 200, { folderId, submissionToken });
}

async function handleUpload(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const folderId = url.searchParams.get('folderId');
  const fileName = url.searchParams.get('fileName');
  const mimeType = url.searchParams.get('mimeType') || 'application/octet-stream';
  if (!folderId || !fileName) throw new AuthError('Brak folderId lub fileName.', 400);
  requireDriveId(folderId, 'Brak folderId lub fileName.');
  requireAllowedMimeType(mimeType, deps.allowedMimeTypes);
  const claims = verifySubmissionToken(requireSubmissionToken(req), deps.submissionTokenSecret);
  checkSubmissionOwnership(claims, folderId, identity.sub);

  // Sanitized before the dedupe key below is computed, so "the same file uploaded twice" and
  // "the stored name" always agree - see sanitizeUploadFileName's comment for what this guards.
  const decodedFileName = sanitizeUploadFileName(fileName, mimeType);
  // Only possible when the client sent Content-Length (a real File body always does) and/or
  // lastModifiedMs (the browser's File.lastModified - both dodaj-galerie.js and
  // dodaj-zdjecia.js send it); skip duplicate detection entirely rather than guess if missing.
  const contentLength = Number(req.headers['content-length']);
  const sizeKnown = Number.isFinite(contentLength);
  const lastModifiedParam = url.searchParams.get('lastModifiedMs');
  const lastModifiedMs =
    lastModifiedParam !== null && Number.isFinite(Number(lastModifiedParam)) ? Number(lastModifiedParam) : undefined;

  // Reserved exactly, in-process, before every write - not an approximation. See the comment
  // above reserveUploadSlot for why this is correct (single Cloud Run instance + a per-folder
  // lock) where the earlier margin-based check wasn't. /finalize's own count check remains as
  // an unconditional backstop regardless.
  async function uploadNow(): Promise<{ id: string }> {
    const reserved = await reserveUploadSlot(deps.drive, folderId as string, deps.maxFilesPerSubmission);
    if (!reserved) {
      throw new AuthError(`Zgłoszenie osiągnęło maksymalną liczbę zdjęć (${deps.maxFilesPerSubmission}).`, 400);
    }
    try {
      return await deps.drive.uploadFileStream(
        folderId as string,
        decodedFileName,
        mimeType,
        validatedUploadStream(req, deps.maxFileBytes, mimeType),
        lastModifiedMs,
      );
    } catch (err) {
      releaseUploadSlot(folderId as string);
      throw err;
    }
  }

  // Only a genuinely new file reaches Drive, so the audit event (gallery.photo.added) is only
  // ever emitted here, wrapping just the real upload effect - never the duplicate-skip fast
  // path above, which changes no state and must stay silent per the story's "successful
  // state-changing action" scope. The intent/correlation is created immediately before the
  // effect, matching every other Drive-writing route in this file (external-operation protocol).
  async function uploadAudited(): Promise<{ id: string }> {
    const { result } = await executeAuditedExternalMutation(
      deps.firestore,
      {
        action: 'gallery.photo.added',
        actor: { email: identity.email },
        resource: { kind: 'gallery', key: `gallery:${folderId}`, display: folderId as string },
        changes: [{ field: 'photoCount', after: 1 }],
      },
      uploadNow,
      {
        // gallery's field allowlist has no fileId (implementation-contract.md's per-action
        // stored-field allowlist table lists only the controlled photoCount/name/date/etc. for
        // this category), so - unlike handleWojownicyUploadPhoto's profile-scoped fileId - the
        // final event stays on the same photoCount=1 change declared in the intent above; there
        // is no final-resource substitution to make here (no provisional key is used either,
        // since /upload always has a real folderId up front).
        eventInput: () => ({
          action: 'gallery.photo.added',
          actor: { email: identity.email },
          resource: { kind: 'gallery', key: `gallery:${folderId}`, display: folderId as string },
          changes: [{ field: 'photoCount', after: 1 }],
        }),
      },
    );
    return result;
  }

  let uploaded: { id: string };
  if (sizeKnown) {
    // A file with this exact (name, size, mtime) already sits in the folder - skip outright
    // rather than writing a second copy (not even counted against maxFilesPerSubmission, since
    // nothing new is being added). The whole check-and-upload for this one key is serialized by
    // dedupeKey - a lock distinct from reserveUploadSlot's own folderId-keyed one, so this never
    // blocks (or gets blocked by) uploads of any *other* file in the same folder - so a
    // concurrent request for the exact same file has to wait for this one's real Drive outcome
    // instead of being told "duplicate" while that outcome is still unknown and could still
    // fail. If it does fail, the waiting request finds the key still unclaimed and uploads for
    // real itself, same as a solo retry would. See fileKeyFor's comment for what "duplicate"
    // does and doesn't mean here.
    const dedupeKey = `dup:${folderId}:${fileKeyFor(decodedFileName, contentLength, lastModifiedMs)}`;
    const result = await withFolderLock(dedupeKey, async () => {
      const key = fileKeyFor(decodedFileName, contentLength, lastModifiedMs);
      let known = folderKnownFileKeys.get(folderId as string);
      if (!known) {
        const existingKeys = await listFolderFileKeys(deps.drive, folderId as string);
        // Another file's upload may have created the folder's map while the listing was loading.
        known = folderKnownFileKeys.get(folderId as string) ?? new Map<string, string | null>();
        folderKnownFileKeys.set(folderId as string, known);
        for (const existingKey of existingKeys) {
          if (!known.has(existingKey)) known.set(existingKey, null);
        }
        if (existingKeys.includes(key)) return null;
      }
      const uploadedId = known.get(key);
      if (uploadedId !== undefined) {
        if (await isKnownFileStillInDrive(deps.drive, folderId as string, key, uploadedId)) return null;
        known.delete(key);
        await releaseSlotOfMissingFile(folderId as string, key, uploadedId);
      }
      const uploadResult = await uploadAudited();
      known.set(key, uploadResult.id);
      return uploadResult;
    });
    if (result === null) {
      await drainRequestBody(req);
      sendJson(res, 200, { ok: true, skipped: true });
      return;
    }
    uploaded = result;
  } else {
    uploaded = await uploadAudited();
  }
  // Best-effort: a failure here shouldn't fail an otherwise-successful upload (the photo is
  // already safely in Drive), just leave it unattributed in the detail view's "Dodane przez".
  try {
    await recordUpload(deps.firestore, folderId, {
      fileId: uploaded.id,
      email: identity.email,
      ...(identity.name ? { name: identity.name } : {}),
      ...(identity.picture ? { picture: identity.picture } : {}),
      uploadedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Nie udało się zapisać informacji o autorze zdjęcia:', err);
  }
  sendJson(res, 200, { ok: true });
}

async function handleStatus(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const folderId = requireDriveId(url.searchParams.get('folderId'), 'Brak folderId.');
  const claims = verifySubmissionToken(requireSubmissionToken(req), deps.submissionTokenSecret);
  checkSubmissionOwnership(claims, folderId, identity.sub);
  const uploadedFiles = await deps.drive.listFiles(folderId);
  sendJson(res, 200, { uploadedFiles });
}

async function handleFinalize(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const body = await readJsonBody<{ folderId?: string; name?: unknown; date?: unknown }>(req, deps.maxJsonBodyBytes);
  const folderId = requireDriveId(body.folderId, 'Brak folderId lub daty.');
  const date = requireGalleryDate(body.date, 'Brak folderId lub daty.');
  const name = optionalGalleryName(body.name);
  const claims = verifySubmissionToken(requireSubmissionToken(req), deps.submissionTokenSecret);
  checkSubmissionOwnership(claims, folderId, identity.sub);

  const uploadedFiles = await deps.drive.listFiles(folderId);
  if (uploadedFiles.length === 0) {
    throw new AuthError('Nie przesłano żadnych zdjęć do tego folderu.', 400);
  }
  if (uploadedFiles.length > deps.maxFilesPerSubmission) {
    throw new AuthError(
      `Zgłoszenie przekracza maksymalną liczbę zdjęć (${deps.maxFilesPerSubmission}). Skontaktuj się z administratorem.`,
      400,
    );
  }

  // The folder was already made public by /start (see its comment) - nothing to do here for
  // that. A failure writing the manifest below simply fails /finalize with no compensating
  // action needed.
  await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'gallery.finalized',
      actor: { email: identity.email },
      resource: { kind: 'gallery', key: `gallery:${folderId}`, display: name ?? folderId },
      changes: [
        ...(name ? [{ field: 'name' as const, after: name }] : []),
        { field: 'date' as const, after: date },
        { field: 'finalized' as const, after: 'true' },
      ],
    },
    async () => {
      await addContributors(deps.firestore, folderId, [identity.email]);
      await deps.drive.writeManifest(folderId, { ...(name ? { name } : {}), date });
    },
  );

  // No albums.json/GitHub commit needed here - the app owns this folder (it created it), so
  // GET /galleries already discovers it live via the manifest just written above. Registering
  // a folder the app did NOT create (an existing external gallery) goes through /register
  // instead, which commits to albums.json for the pipeline-based sync to pick up.
  // Invalidated so the new gallery shows up on the next /galleries call instead of waiting out
  // galleriesCacheTtlMs - same reasoning as handleGalleryPhotosFinalize's cache clear below.
  galleriesCache = null;
  sendJson(res, 200, { ok: true });
}

// Confirms folderId is a real, already-discoverable gallery (one of driveParentFolderId's own
// children) before handing out a token for it - the frontend only ever offers this for a
// gallery it already rendered from GET /galleries, but this endpoint shouldn't just trust an
// arbitrary caller-supplied id.
async function requireExistingGalleryFolder(deps: ServerDeps, folderId: string, options: { allowCached?: boolean } = {}): Promise<void> {
  // KRKG-0108: the per-photo "Dodane przez" read (a display-only lookup made once per viewed photo)
  // may accept a hit in the warm /galleries cache; every mutation or token issuance must not, since
  // the cache can still list a gallery that has since been moved out of the galleries root. A miss
  // always falls back to the live listing (e.g. a gallery created since the cache was built).
  if (options.allowCached && galleriesCache && galleriesCache.expiresAt > Date.now() && galleriesCache.data.some(g => g.id === folderId)) return;
  const folders = await deps.drive.listGalleryFolders(deps.driveParentFolderId);
  if (!folders.some(f => f.id === folderId)) {
    throw new AuthError('Nie znaleziono galerii.', 404);
  }
}

// Starting point for "add photos to an existing gallery" (as opposed to /start, which always
// creates a brand-new folder) - issues a submission token for an already-published gallery so
// the rest of the flow (/upload, then /gallery-photos/finalize below) can reuse the exact same
// per-file upload endpoint and token-ownership machinery as creating a new one.
async function handleGalleryPhotosStart(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateWithStepUp(req, res);
  const body = await readJsonBody<{ folderId?: string }>(req, deps.maxJsonBodyBytes);
  const folderId = requireDriveId(body.folderId, 'Brak folderId.');
  await requireExistingGalleryFolder(deps, folderId);
  const submissionToken = issueSubmissionToken(
    { folderId, sub: identity.sub, exp: Date.now() + SUBMISSION_TTL_MS },
    deps.submissionTokenSecret,
  );
  sendJson(res, 200, { folderId, submissionToken });
}

// Counterpart to /finalize for the same flow - the gallery already has a manifest with its own
// name/date, so this keeps both and only adds the uploader to the gallery's contributors.
//
// setFolderPublic is called here too (idempotent - see its own comment in drive.ts), even though
// /start already makes every new gallery's folder public up front. This is a self-healing
// backstop for galleries created before that existed: their folder was only ever made public in
// /finalize, so a first upload attempt with any failed files left it private forever - a cover
// thumbnail still shows (read server-side with the app's own Drive credentials), but every photo
// is invisible in the gallery detail view, which fetches the file list from the public Drive API
// with an anonymous key that can't see a private folder. Each successful "add photos" round
// re-asserts public sharing, closing that gap for good the first time someone adds more photos.
async function handleGalleryPhotosFinalize(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const body = await readJsonBody<{ folderId?: string }>(req, deps.maxJsonBodyBytes);
  const folderId = requireDriveId(body.folderId, 'Brak folderId.');
  const claims = verifySubmissionToken(requireSubmissionToken(req), deps.submissionTokenSecret);
  checkSubmissionOwnership(claims, folderId, identity.sub);

  const existing = await deps.drive.readManifest(folderId);
  await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'gallery.photo.contribution.finalized',
      actor: { email: identity.email },
      resource: { kind: 'gallery', key: `gallery:${folderId}`, display: existing?.name ?? folderId },
      changes: [{ field: 'contributorEmail', after: identity.email.toLowerCase() }],
    },
    async () => {
      await deps.drive.setFolderPublic(folderId);
      // Before the manifest is rewritten without them, contributors that an older manifest still
      // lists are carried over to Firestore.
      await addContributors(deps.firestore, folderId, mergeContributors(existing?.contributors, [identity.email]));
      await deps.drive.writeManifest(folderId, {
        ...(existing?.name ? { name: existing.name } : {}),
        date: existing?.date ?? new Date().toISOString().slice(0, 10),
      });
    },
  );
  galleriesCache = null;
  sendJson(res, 200, { ok: true });
}

// Same gate as /galleries (KRKG-0031) - lets the gallery detail view show "Dodane przez"
// (avatar/name/timestamp) for each photo to signed-in kruki-group members, without handing
// uploader emails/names/photos to anonymous visitors.
async function handleGalleryPhotoUploaders(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  await deps.authenticate(req, res);
  const folderId = requireDriveId(url.searchParams.get('folderId'), 'Brak folderId.');
  await requireExistingGalleryFolder(deps, folderId, { allowCached: true });
  const uploaders = await listUploads(deps.firestore, deps.drive, folderId);
  sendJson(res, 200, { uploaders });
}

// Mirrors public/galerie/dodaj-galerie.js's isValidAlbumUrl, but this copy is the one that
// actually matters: the browser check is only UX, and POST /register can be called directly by
// anyone holding a valid bearer token, bypassing it entirely. Without a server-side allowlist,
// an allowlisted account could commit a javascript:/data: URL (or any http(s) host) into
// albums.json, which public/galerie/app.js later renders straight into an <a href> - escapeAttr
// there only HTML-escapes the attribute, it does not neutralize a dangerous URL scheme, so that
// would be a stored XSS served to every visitor who opens the gallery link (KRKG-0026). Each
// pattern is anchored immediately after "https://" through to end-of-string, so there is no room
// for a credential prefix (https://evil@photos.app.goo.gl/...) or a lookalike host
// (https://photos.app.goo.gl.evil.example/...) to slip through.
const CANONICAL_GALLERY_URL_PATTERNS = [
  /^https:\/\/photos\.app\.goo\.gl\/[A-Za-z0-9_-]+$/,
  /^https:\/\/photos\.google\.com\/share\/[A-Za-z0-9_-]+$/,
  /^https:\/\/drive\.google\.com\/drive\/folders\/[A-Za-z0-9_-]+$/,
];

function canonicalizeGalleryUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!CANONICAL_GALLERY_URL_PATTERNS.some(pattern => pattern.test(trimmed))) {
    throw new AuthError(
      'Link nie wygląda na udostępniony album Google Photos ani folder Google Drive. Oczekiwany format: https://photos.app.goo.gl/XYZ, https://photos.google.com/share/... lub https://drive.google.com/drive/folders/XYZ.',
      400,
    );
  }
  return trimmed;
}

// KRKG-0108: a gallery's date and name end up in places rendered as HTML (albums.json ->
// albums.generated.json -> galerie/app.js for /register; the Drive manifest and folder name ->
// GET /galleries for /start and /finalize), so neither may be arbitrary text. The date has to be
// exactly what the forms' <input type="date"> sends: YYYY-MM-DD naming a real calendar day, checked
// by round-tripping through setUTCFullYear rather than new Date(string), which would silently roll
// 2024-13-01 over to 2025-01-01 instead of rejecting it.
const GALLERY_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const GALLERY_NAME_MAX_LENGTH = 120;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

function requireGalleryDate(value: unknown, missingMessage: string): string {
  if (value === undefined || value === null || value === '') throw new AuthError(missingMessage, 400);
  const match = typeof value === 'string' ? GALLERY_DATE_PATTERN.exec(value) : null;
  if (!match) throw new AuthError('Nieprawidłowa data albumu (oczekiwany format RRRR-MM-DD).', 400);
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // setUTCFullYear rather than passing the year to Date.UTC, which maps years 0-99 to 1900-1999.
  const parsed = new Date(0);
  parsed.setUTCFullYear(year, month - 1, day);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    throw new AuthError('Nieprawidłowa data albumu (taki dzień nie istnieje).', 400);
  }
  return value as string;
}

// Optional everywhere it's used - an empty or whitespace-only name means "no name", same as the
// forms sending an empty field today.
function optionalGalleryName(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new AuthError('Nieprawidłowa nazwa albumu.', 400);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > GALLERY_NAME_MAX_LENGTH) {
    throw new AuthError(`Nazwa albumu może mieć najwyżej ${GALLERY_NAME_MAX_LENGTH} znaków.`, 400);
  }
  if (CONTROL_CHARACTERS.test(trimmed)) throw new AuthError('Nazwa albumu zawiera niedozwolone znaki.', 400);
  return trimmed;
}

// Lets an already-authenticated, allowlisted user register a gallery that already exists
// (a Google Photos album, or a Drive folder the app itself did NOT create) instead of
// uploading files - replaces the old GitHub Issue/PR submission path with something tied to a
// real authenticated identity rather than self-reported issue-form data. Both URL shapes are
// handled identically, exactly like the pipeline-based sync (sync-albums.ts) already branches
// on URL shape itself - upload-service's Drive OAuth credentials only ever have drive.file
// scope (see KRKG-0025's design.md), which can never write into a folder it didn't create, so
// there is no faster path for Drive URLs than the same albums.json + CI pipeline Photos uses.
async function handleRegister(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticate(req, res);
  const body = await readJsonBody<{ url?: string; name?: unknown; date?: unknown }>(req, deps.maxJsonBodyBytes);
  const { url } = body;
  if (!url) throw new AuthError('Brak adresu URL galerii lub daty.', 400);
  const date = requireGalleryDate(body.date, 'Brak adresu URL galerii lub daty.');
  const name = optionalGalleryName(body.name);
  const canonicalUrl = canonicalizeGalleryUrl(url);

  await executeAuditedExternalMutation(
    deps.firestore,
    {
      action: 'gallery.registered', actor: { email: identity.email },
      resource: { kind: 'gallery', key: `gallery:${canonicalUrl}`, display: name ?? canonicalUrl },
      changes: [{ field: 'url', after: canonicalUrl }, { field: 'date', after: date }],
    },
    async () => deps.github.appendAlbumToMain({
      url: canonicalUrl,
      ...(name ? { nameOverride: name } : {}),
      dateOverride: date,
    }),
  );
  sendJson(res, 200, { ok: true });
}

// Deletes a gallery registered by URL (Photos or Drive-by-URL - both live only as an
// albums.json entry, see handleRegister above) by removing that entry, same auth gate as
// everything else. An app-owned Drive folder is deleted via /delete-drive-gallery instead.
async function handleUnregister(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const identity = await deps.authenticateAdminWithStepUp(req, res);
  const { url } = await readJsonBody<{ url?: string }>(req, deps.maxJsonBodyBytes);
  if (!url) throw new AuthError('Brak adresu URL galerii.', 400);
  try {
    await executeAuditedExternalMutation(
      deps.firestore,
      {
        action: 'gallery.unregistered', actor: { email: identity.email },
        resource: { kind: 'gallery', key: `gallery:${url}`, display: url },
        changes: [{ field: 'url', after: url }],
      },
      async () => deps.github.removeAlbumFromMain(url),
    );
  } catch (err) {
    logDestructiveAction('unregister', identity.email, url, 'error', err);
    throw err;
  }
  logDestructiveAction('unregister', identity.email, url, 'ok');
  sendJson(res, 200, { ok: true });
}

async function handleInstagramPosts(res: ServerResponse): Promise<void> {
  try {
    const posts = await fetchInstagramPosts();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    // Short browser cache, not 6h like the server-side cache in social-media.ts: that server
    // cache already absorbs repeated Graph API calls, so there's no need for the browser to
    // also sit on a stale copy for hours - a long value here made the admin's "refresh cache"
    // button (POST /admin/social-media/refresh, which only clears the server-side cache)
    // invisible to visitors for up to 6h after clicking it.
    res.setHeader('Cache-Control', 'public, max-age=300'); // 5 minutes
    res.writeHead(200);
    res.end(JSON.stringify(posts));
  } catch (error) {
    // The public response never includes the upstream error text (KRKG-0034) - it can carry
    // implementation details or, in a misconfigured deployment, part of a token/key. The full
    // error is still logged server-side, tagged with the same correlationId returned to the
    // caller, so an operator can correlate a support report back to the real cause.
    const correlationId = randomUUID();
    console.error(`[${correlationId}] Instagram posts fetch error:`, error);
    sendJson(res, 500, {
      error: 'Nie udało się pobrać postów z Instagrama.',
      correlationId,
      posts: [],
      source: 'instagram',
      lastUpdated: new Date().toISOString()
    });
  }
}

async function handleFacebookPosts(res: ServerResponse, deps: ServerDeps): Promise<void> {
  try {
    // liveFetchPostCount tells the frontend how many of these posts to compare against its
    // statically-synced archive (KRKG-0035) - included here, rather than a second public
    // endpoint, since this handler already needs to read the setting for nothing extra.
    const [posts, settings] = await Promise.all([fetchFacebookPosts(), getFacebookSettings(deps.drive)]);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    // Short browser cache, not 6h like the server-side cache in social-media.ts: that server
    // cache already absorbs repeated Graph API calls, so there's no need for the browser to
    // also sit on a stale copy for hours - a long value here made the admin's "refresh cache"
    // button (POST /admin/social-media/refresh, which only clears the server-side cache)
    // invisible to visitors for up to 6h after clicking it.
    res.setHeader('Cache-Control', 'public, max-age=300'); // 5 minutes
    res.writeHead(200);
    res.end(JSON.stringify({ ...posts, liveFetchPostCount: settings.liveFetchPostCount }));
  } catch (error) {
    // See handleInstagramPosts's catch block above for why details are not returned publicly.
    const correlationId = randomUUID();
    console.error(`[${correlationId}] Facebook posts fetch error:`, error);
    sendJson(res, 500, {
      error: 'Nie udało się pobrać postów z Facebooka.',
      correlationId,
      posts: [],
      source: 'facebook',
      lastUpdated: new Date().toISOString()
    });
  }
}

async function handleYouTubeVideos(res: ServerResponse): Promise<void> {
  try {
    const data = await fetchYouTubeVideos();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300'); // 5 minutes - see handleFacebookPosts
    res.writeHead(200);
    res.end(JSON.stringify(data));
  } catch (error) {
    // See handleInstagramPosts's catch block above for why details are not returned publicly.
    const correlationId = randomUUID();
    console.error(`[${correlationId}] YouTube videos fetch error:`, error);
    sendJson(res, 500, {
      error: 'Nie udało się pobrać filmów z YouTube.',
      correlationId,
      channelTitle: '',
      channelThumbnail: '',
      channelUrl: '',
      videos: [],
      lastUpdated: new Date().toISOString(),
    });
  }
}

// ---------------------------------------------------------------------------------------------
// KRKG-0050 batch 4/6: audit query, diagnostics, and reconciliation routes.
// ---------------------------------------------------------------------------------------------

/**
 * Query-string parser shared by the admin and member-zone audit list/detail routes - the
 * "zero-or-one primary selector" contract is enforced here as much as inside `queryAuditEvents`
 * itself, since more than one selector query param is a request-shape error the route should
 * reject before ever touching Firestore.
 */
function parseAuditQueryOptions(url: URL): AuditQueryOptions {
  const params = url.searchParams;
  const category = params.get('category');
  const action = params.get('action');
  const actorEmail = params.get('actorEmail');
  const resourceKey = params.get('resourceKey');
  const eventId = params.get('eventId');
  const q = params.get('q');
  if (action && !category) throw new AuditQueryError('Selektor action wymaga podania category.');

  const selectors: AuditPrimarySelector[] = [];
  if (category) selectors.push({ kind: 'categoryAction', category: category as AuditCategory, ...(action ? { action: action as AuditAction } : {}) });
  if (actorEmail) selectors.push({ kind: 'actor', email: actorEmail });
  if (resourceKey) selectors.push({ kind: 'resourceKey', key: resourceKey });
  if (eventId) selectors.push({ kind: 'event', eventId });
  if (q) selectors.push({ kind: 'search', term: q });
  if (selectors.length > 1) throw new AuditQueryError('Można podać tylko jeden selektor podstawowy (category/action, actorEmail, resourceKey, eventId albo q).');

  const from = params.get('from') ?? undefined;
  const to = params.get('to') ?? undefined;
  const cursor = params.get('cursor') ?? undefined;
  const limitParam = params.get('limit');
  let limit: number | undefined;
  if (limitParam !== null) {
    limit = Number(limitParam);
    if (!Number.isFinite(limit) || limit <= 0) throw new AuditQueryError('Nieprawidłowy limit.');
  }
  return { selector: selectors[0] ?? { kind: 'none' }, from, to, cursor, limit };
}

interface AdminAuditAuth {
  identity: SessionClaims;
  isAdmin: boolean;
  isHovding: boolean;
  isAccountant: boolean;
}

/**
 * Resolves who's asking for `/admin/audyt/*` (and its dedicated whoami). Full administrators (the
 * same admin-allowlist-or-admin-role gate as every other `authenticateAdmin` route) get every
 * category; a Firestore-granted hovding gets that same complete administrator-scope history.
 * A Firestore-granted accountant with neither of those roles may still authenticate through this
 * same shell (the fallback branch below) - `viewerCanSeeCategory` only lets an accountant-only
 * viewer see the 'dues' category once here, never anything else this scope covers; diagnostics
 * stays administrator-only regardless, gated separately by `handleAdminAuditDiagnostics`'s own
 * `authenticateAdmin` call.
 */
async function resolveAdminAuditAuth(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<AdminAuditAuth> {
  try {
    const identity = await deps.authenticateAdminOrHovding(req, res);
    const granted = await getEffectiveRoles(deps.firestore, identity.email);
    let isAdmin = granted.includes('admin');
    if (!isAdmin) {
      try {
        await deps.authenticateAdmin(req, res);
        isAdmin = true;
      } catch {
        // Not an allowlisted administrator - only a Firestore-granted hovding may still proceed.
      }
    }
    const isHovding = isAdmin || granted.includes('hovding');
    if (!isAdmin && !isHovding) {
      throw new AuthError('Brak uprawnień do przeglądania audytu.', 403);
    }
    return { identity, isAdmin, isHovding, isAccountant: isAdmin || granted.includes('accountant') };
  } catch (err) {
    // Neither an allowlisted administrator nor a Firestore-granted hovding - a pure accountant
    // may still reach this same shell for dues-category history, the one category their role
    // covers. Re-throws anything other than the expected auth rejection (e.g. a genuine 401 for
    // no session at all still surfaces from the deps.authenticate call below).
    if (!(err instanceof AuthError)) throw err;
    const identity = await deps.authenticate(req, res);
    const granted = await getEffectiveRoles(deps.firestore, identity.email);
    if (!granted.includes('accountant')) throw new AuthError('Brak uprawnień do przeglądania audytu.', 403);
    return { identity, isAdmin: false, isHovding: false, isAccountant: true };
  }
}

async function resolveAdminAuditViewer(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<AuditViewer> {
  const auth = await resolveAdminAuditAuth(req, res, deps);
  return { scope: 'admin', isAdmin: auth.isAdmin, isAccountant: auth.isAccountant, isHovding: auth.isHovding };
}

// Dedicated whoami for the /admin/audyt/ shell. /admin/members/whoami also admits accountant-only
// users, but only to Zarządzanie ludźmi's restricted accountless-person creation flow.
async function handleAdminAuditWhoami(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  const auth = await resolveAdminAuditAuth(req, res, deps);
  sendJson(res, 200, { ...identityResponseBody(auth.identity), isAdmin: auth.isAdmin });
}

async function handleAdminAuditEventsList(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const viewer = await resolveAdminAuditViewer(req, res, deps);
  const page = await queryAuditEvents(deps.firestore, parseAuditQueryOptions(url), viewer);
  sendJson(res, 200, page);
}

async function handleAdminMemberAccountAudit(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const auth = await resolveAdminAuditAuth(req, res, deps);
  if (!auth.isAdmin && !auth.isHovding) throw new AuthError('Brak uprawnień do przeglądania historii konta.', 403);
  const email = url.searchParams.get('email')?.trim().toLowerCase();
  const personId = url.searchParams.get('personId')?.trim();
  if ((email ? 1 : 0) + (personId ? 1 : 0) !== 1) throw new AuthError('Wymagany jest identyfikator konta.', 400);
  if ((email && (!email.includes('@') || email.startsWith('@') || email.endsWith('@'))) || (personId && personId.includes('@'))) {
    throw new AuthError('Nieprawidłowy identyfikator konta.', 400);
  }
  const reference = email || personId!;
  const limitParam = url.searchParams.get('limit');
  const limit = limitParam === null ? 100 : Number(limitParam);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new AuthError('Nieprawidłowy limit.', 400);
  const viewer: AuditViewer = { scope: 'admin', isAdmin: auth.isAdmin, isHovding: auth.isHovding, isAccountant: auth.isAccountant };
  const page = await queryAccountAuditEvents(deps.firestore, {
    reference,
    referenceKind: email ? 'email' : 'personId',
    cursor: url.searchParams.get('cursor') ?? undefined,
    limit,
  }, viewer);
  sendJson(res, 200, { ...page, rows: await withActorNames(deps, page.rows) });
}

async function handleAdminAuditEventDetail(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  const viewer = await resolveAdminAuditViewer(req, res, deps);
  const id = url.searchParams.get('id');
  if (!id) throw new AuthError('Brak id.', 400);
  const row = await getAuditEventDetail(deps.firestore, id, viewer);
  if (!row) throw new AuthError('Nie znaleziono.', 404);
  sendJson(res, 200, row);
}

/** Administrator-only, per implementation-contract.md ("Diagnostics are administrator-only and
 * never contextual member history") - deliberately not open to accountant/hovding-only staff,
 * unlike the list/detail routes above. */
async function handleAdminAuditDiagnostics(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  await deps.authenticateAdmin(req, res);
  const correlationId = url.searchParams.get('correlationId') ?? undefined;
  const rows = await listAuditDiagnostics(deps.firestore, correlationId);
  sendJson(res, 200, { rows });
}

// Member-scope rows carry the actor's e-mail only; show "Imię Nazwisko" from the members
// collection when there is one, otherwise the e-mail stays the displayed identity.
async function withActorNames(deps: ServerDeps, rows: readonly AuditEventRow[]): Promise<AuditEventRow[]> {
  const names = new Map<string, string | undefined>();
  for (const email of new Set(rows.flatMap(row => (row.actor ? [row.actor.email] : [])))) {
    const member = await getMember(deps.firestore, email);
    const fullName = member ? `${member.firstName} ${member.lastName}`.trim() : '';
    names.set(email, fullName || undefined);
  }
  return rows.map(row => {
    const name = row.actor && names.get(row.actor.email);
    return row.actor && name ? { ...row, actor: { ...row.actor, name } } : { ...row };
  });
}

async function handleAuditEventsListPublic(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  await deps.authenticate(req, res);
  const page = await queryAuditEvents(deps.firestore, parseAuditQueryOptions(url), { scope: 'member' });
  sendJson(res, 200, { ...page, rows: await withActorNames(deps, page.rows) });
}

async function handleAuditEventDetailPublic(req: IncomingMessage, res: ServerResponse, url: URL, deps: ServerDeps): Promise<void> {
  await deps.authenticate(req, res);
  const id = url.searchParams.get('id');
  if (!id) throw new AuthError('Brak id.', 400);
  const row = await getAuditEventDetail(deps.firestore, id, { scope: 'member' });
  if (!row) throw new AuthError('Nie znaleziono.', 404);
  sendJson(res, 200, (await withActorNames(deps, [row]))[0]);
}

/**
 * Resource-specific idempotent final-state probes (implementation-contract.md's Scheduler
 * contract), keyed by the audited resource kind. Every resource kind that can appear through
 * `executeAuditedExternalMutation` must have an entry here - not to guarantee a positive
 * existence check for all of them (some genuinely can't, see below), but so that
 * `handleInternalAuditReconcile` always calls `reconcileExternalOperation` and lets its 24-hour
 * `requires_review` boundary apply, instead of short-circuiting to a permanent `not_eligible`
 * that would leave a stuck operation `pending` forever. None of these probes ever repeats the
 * original effect - they only observe whether it already happened, or admit they can't tell.
 */
function buildReconciliationProbes(deps: ServerDeps): Partial<Record<AuditOperationIntent['resource']['kind'], ExternalOperationProbe>> {
  // Always-pending fallback shared by any external-operation resource kind/action where no
  // positive existence probe can be trusted (per implementation-contract.md: never fabricate
  // `succeeded`, never fabricate `failed` merely because the final state can't be observed) -
  // relies entirely on `reconcileExternalOperation`'s 24h `requires_review` boundary. Reused by
  // every non-allowlisted `gallery`- and `person`-kind action below (see driveFolderProbe's
  // comment) as well as by `settingsProbe`/`memberProbe` further down - deliberately worded here
  // without naming specific actions so this comment doesn't go stale as more actions are added.
  const alwaysPendingProbe: ExternalOperationProbe = async () => ({ state: 'pending' });

  const driveFolderProbe = (kind: 'gallery' | 'person'): ExternalOperationProbe => async intent => {
    // Allowlist, not blocklist: for each kind, exactly one creation action is where "the folder
    // now exists" is actual proof of success, because before that operation ran, the folder did
    // not exist yet - `gallery.created` for `gallery`, `profile.person.created` for `person`.
    // Every other action sharing either resource kind reuses a folder (or, for
    // `gallery.registered`/`gallery.unregistered`, a GitHub-hosted URL string - not even a Drive
    // folder id) that already existed for an unrelated reason, so folder existence proves nothing
    // about whether THAT action's own effect happened:
    //  - `gallery.photo.added`/`gallery.finalized`/`gallery.photo.contribution.finalized` and the
    //    non-creation `person`-kind actions (`profile.person.description.updated`,
    //    `.order.updated`, `.category.changed`, `.photo.added`, `.photo.deleted`,
    //    `.photo.main.changed`, `.photo.transferred`, `.in_memoriam.changed`): the folder already
    //    existed before the update ran, so `folderExists` is trivially always true and would
    //    fabricate `succeeded` regardless of whether the update itself ever completed.
    //  - `gallery.deleted`/`profile.person.deleted`: inverted - the folder still existing means
    //    the deletion did NOT happen, so a positive `folderExists` here is exactly the wrong
    //    signal to report success.
    //  - `gallery.registered`/`gallery.unregistered`: their resource key is a GitHub-hosted
    //    gallery URL, not a Drive folder id at all, so calling `deps.drive.folderExists` on it
    //    would be semantically wrong regardless of the false-positive issue above.
    // None of these can be positively confirmed here - same always-pending fallback as
    // `settings`/`member` below, resolved only via the 24h `requires_review` boundary. This is a
    // genuine allowlist for both kinds (not a blocklist), so a future new action added to either
    // kind in ACTION_REGISTRY is safely always-pending by default without anyone having to touch
    // this probe again.
    if (kind === 'gallery' && intent.action !== 'gallery.created') return alwaysPendingProbe(intent);
    if (kind === 'person' && intent.action !== 'profile.person.created') return alwaysPendingProbe(intent);
    // The provisional key is `{kind}:pending:{correlationId}` - there is no folder id to probe
    // for until the effect has actually created one, so a still-provisional intent can only ever
    // be "pending" here (never "failed": Drive folder creation is a single all-or-nothing call,
    // so if it had thrown, `executeAuditedExternalMutation`'s own catch path would already have
    // recorded `failed` synchronously, and this reconciler branch would never see that intent as
    // still open in the first place).
    const provisionalPrefix = `${kind}:pending:`;
    if (intent.resource.key.startsWith(provisionalPrefix)) return { state: 'pending' };
    const folderId = intent.resource.key.slice(`${kind}:`.length);
    const exists = await deps.drive.folderExists(folderId);
    if (!exists) return { state: 'pending' };
    return {
      state: 'succeeded',
      eventInput: {
        action: intent.action,
        actor: intent.actor,
        resource: intent.resource,
        changes: [{ field: 'folderId', after: folderId }],
      },
    };
  };

  // memberSubmission's provisional key (`memberSubmission:pending:{correlationId}`, from
  // handleWojownicyUploadSubmit) upgrades on success to the canonical
  // `member:{actorEmail}:submission:{folderId}` shape (implementation-contract.md's "Pre-effect
  // resource protocol"), not the generic `{kind}:{folderId}` shape driveFolderProbe assumes -
  // handleWojownicyUploadPhoto's own intent (I4 fix) now uses that exact same final shape from
  // the start, so both this kind's mutation routes share one parsing rule here.
  //
  // Same allowlist-vs-blocklist bug as driveFolderProbe above, third instance (see a83ab0a and
  // 13b4709): `profile.photo_submission.created` is the only memberSubmission action where "the
  // submission folder now exists" is proof of success (before it ran, the folder did not exist).
  // `profile.photo_submission.photo_added` (handleWojownicyUploadPhoto) reuses the submission
  // folder that `.created` already made - by I4's own fix it uses that same real, non-provisional
  // key from the outset - so `folderExists` on it is trivially always true and would fabricate
  // `succeeded` for a photo upload that never completed. Allowlist, not blocklist, so a future
  // third memberSubmission-kind action defaults safely to always-pending without anyone having to
  // touch this probe again.
  const memberSubmissionProbe: ExternalOperationProbe = async intent => {
    if (intent.resource.key.startsWith('memberSubmission:pending:')) return { state: 'pending' };
    if (intent.action !== 'profile.photo_submission.created') return alwaysPendingProbe(intent);
    const match = /:submission:([^:]+)$/.exec(intent.resource.key);
    if (!match) return { state: 'pending' };
    const folderId = match[1];
    const exists = await deps.drive.folderExists(folderId);
    if (!exists) return { state: 'pending' };
    return {
      state: 'succeeded',
      eventInput: {
        action: intent.action,
        actor: intent.actor,
        resource: intent.resource,
        changes: [{ field: 'folderId', after: folderId }],
      },
    };
  };

  // GitHub-backed redirects: `redirects.json`'s presence/absence of the path *is* the final
  // state, and `listRedirects` is a plain read - a genuine idempotent existence probe, unlike the
  // two fallback probes below.
  const redirectProbe: ExternalOperationProbe = async intent => {
    const path = intent.resource.key.slice('redirect:'.length);
    const redirects = await deps.github.listRedirects();
    const exists = redirects.some(r => r.path === path);
    const wantsExistence = intent.action === 'site.redirect.created';
    if (exists !== wantsExistence) return { state: 'pending' };
    return {
      state: 'succeeded',
      eventInput: { action: intent.action, actor: intent.actor, resource: intent.resource, changes: [{ field: 'path', after: path }] },
    };
  };

  // `settings:facebook` is Drive-backed (settings.ts), but `AuditOperationIntent` doesn't carry
  // the write's expected value, and the settings file always exists (bootstrapped, default
  // fallback) whether or not this specific update landed - so reading it back can't distinguish
  // "this write happened" from "some earlier write happened". `settings:social-media-cache`
  // clears an in-process cache with no persisted state at all to read back. Neither can produce a
  // real existence check within this batch's scope, so both stay `pending` forever and rely on
  // `reconcileExternalOperation`'s 24h `requires_review` boundary rather than a fabricated probe.
  const settingsProbe: ExternalOperationProbe = alwaysPendingProbe;

  // Sheets-backed member sync (`membership.sheet_backup.synchronized`): `SheetsClient` has no
  // read-back method (see sheets.ts) to confirm a write landed, and building one is out of this
  // batch's scope (flagged as a follow-up in the batch-4 report). Same fallback as settings above
  // - `pending` forever, so the 24h boundary still applies instead of a permanent `not_eligible`.
  const memberProbe: ExternalOperationProbe = alwaysPendingProbe;

  return {
    gallery: driveFolderProbe('gallery'),
    person: driveFolderProbe('person'),
    memberSubmission: memberSubmissionProbe,
    redirect: redirectProbe,
    settings: settingsProbe,
    member: memberProbe,
  };
}

/**
 * Internal, OIDC-authenticated route Cloud Scheduler calls every 15 minutes
 * (plan-addendum.md "Scheduler operational delivery"). Not reachable by any browser session -
 * fails closed (503) if the reconciler service account/audience aren't configured yet, and 401s
 * any caller whose OIDC token isn't a valid, current token issued to that exact service account.
 */
async function handleInternalAuditReconcile(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  if (!deps.auditReconcilerServiceAccountEmail || !deps.auditReconcileAudience) {
    throw new AuthError('Reconciler Schedulera nie jest skonfigurowany.', 503);
  }
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    throw new AuthError('Brak tokenu OIDC.', 401);
  }
  await verifyReconcilerOidcToken(authHeader.slice('Bearer '.length), deps.auditReconcileAudience, deps.auditReconcilerServiceAccountEmail);

  const probes = buildReconciliationProbes(deps);
  // Every kind `buildReconciliationProbes` currently returns is reachable through
  // `executeAuditedExternalMutation`, so this fallback should never actually fire - it exists so
  // a resource kind added later without a matching probe entry still reaches
  // `reconcileExternalOperation`'s 24h `requires_review` boundary instead of silently regressing
  // to a permanent `not_eligible`, the exact bug this fixes for redirect/settings/member today.
  const fallbackPendingProbe: ExternalOperationProbe = async () => ({ state: 'pending' });
  const correlationIds = await listOpenOperationCorrelationIds(deps.firestore);
  const results = [];
  for (const correlationId of correlationIds) {
    const intent = await deps.firestore.getDoc<AuditOperationIntent>('auditOperations', correlationId);
    if (!intent) {
      results.push({ correlationId, outcome: 'not_eligible' as const });
      continue;
    }
    const probe = probes[intent.resource.kind] ?? fallbackPendingProbe;
    results.push(await reconcileExternalOperation(deps.firestore, correlationId, probe));
  }
  sendJson(res, 200, { results });
}

/** Delivers one queued event email; Cloud Tasks retries transient Gmail failures at queue pace. */
async function handleInternalEventEmail(req: IncomingMessage, res: ServerResponse, deps: ServerDeps): Promise<void> {
  if (!deps.emailTaskServiceAccountEmail || !deps.auditReconcileAudience) {
    throw new AuthError('Kolejka powiadomień nie jest skonfigurowana.', 503);
  }
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) throw new AuthError('Brak tokenu OIDC.', 401);
  await (deps.verifyEventEmailTaskToken ?? verifyReconcilerOidcToken)(authHeader.slice('Bearer '.length), deps.auditReconcileAudience, deps.emailTaskServiceAccountEmail);

  const payload = await readJsonBody<Partial<EmailTaskPayload>>(req, deps.maxJsonBodyBytes);
  const { deliveryId } = payload;
  if (typeof deliveryId !== 'string' || !deliveryId || deliveryId.length > 128) {
    console.error(JSON.stringify({ severity: 'ERROR', message: 'event_email_task_invalid_payload', deliveryId: typeof deliveryId === 'string' ? deliveryId : null }));
    res.writeHead(204).end();
    return;
  }

  const taskRetryCountRaw = req.headers['x-cloudtasks-taskretrycount'];
  const taskRetryCount = typeof taskRetryCountRaw === 'string' && /^\d+$/.test(taskRetryCountRaw) ? Number(taskRetryCountRaw) : 0;
  const taskNameHeader = req.headers['x-cloudtasks-taskname'];
  const existing = await deps.firestore.getDoc<{ status?: string; eventId?: string; recipient?: string; message?: MailMessage; taskName?: string }>('emailNotificationDeliveries', deliveryId);
  const taskName = existing?.taskName ?? (typeof taskNameHeader === 'string' ? taskNameHeader : deliveryId);
  if (existing?.status === 'sent' || existing?.status === 'failed') {
    res.writeHead(204).end();
    return;
  }
  const { eventId, recipient, message } = existing ?? {};
  if (!existing || !['queued', 'enqueue_failed', 'retrying', 'sending'].includes(existing.status ?? '') ||
      typeof eventId !== 'string' || typeof recipient !== 'string' || !message || typeof message !== 'object' ||
      message.to !== recipient || typeof message.subject !== 'string' || typeof message.text !== 'string') {
    console.error(JSON.stringify({ severity: 'ERROR', message: 'event_email_task_missing_or_invalid_delivery', deliveryId, taskName, taskRetryCount }));
    res.writeHead(204).end();
    return;
  }

  const sendResult = deps.mailer.sendDetailed
    ? await deps.mailer.sendDetailed(message)
    : await deps.mailer.send(message).then(status => status === 'sent'
      ? { status: 'sent' as const, messageId: null, httpStatus: 200 }
      : { status: 'not_configured' as const });

  if (sendResult.status === 'sent') {
    let deliveryLogPersisted = true;
    try {
      await deps.firestore.setDoc('emailNotificationDeliveries', deliveryId, {
        deliveryId, eventId, recipient, taskName, status: 'sent', attempt: taskRetryCount + 1,
        gmailHttpStatus: sendResult.httpStatus, gmailMessageId: sendResult.messageId, sentAt: new Date().toISOString(),
      });
    } catch (error) {
      // Gmail has accepted the message. A 5xx here would make Cloud Tasks send the same email
      // again, so acknowledge and leave the Gmail message ID in Cloud Logging for reconciliation.
      deliveryLogPersisted = false;
      console.error(JSON.stringify({ severity: 'CRITICAL', message: 'event_email_delivery_log_write_failed_after_gmail_acceptance', deliveryId, taskName, eventId, recipient,
        gmailHttpStatus: sendResult.httpStatus, gmailMessageId: sendResult.messageId,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
    console.info(JSON.stringify({ severity: 'INFO', message: 'event_email_delivery_succeeded', deliveryId, taskName, eventId, recipient, attempt: taskRetryCount + 1, gmailHttpStatus: sendResult.httpStatus, gmailMessageId: sendResult.messageId, deliveryLogPersisted }));
    res.writeHead(204).end();
    return;
  }

  if (sendResult.status === 'failed' && sendResult.retryable && taskRetryCount < 7) {
    await deps.firestore.setDoc('emailNotificationDeliveries', deliveryId, {
      deliveryId, eventId, recipient, taskName, status: 'retrying', attempt: taskRetryCount + 1,
      gmailHttpStatus: sendResult.httpStatus, gmailReason: sendResult.reason, updatedAt: new Date().toISOString(),
    });
    console.warn(JSON.stringify({ severity: 'WARNING', message: 'event_email_delivery_retryable_failure', deliveryId, taskName, eventId, recipient, attempt: taskRetryCount + 1, gmailHttpStatus: sendResult.httpStatus, gmailReason: sendResult.reason }));
    res.writeHead(503).end();
    return;
  }

  await deps.firestore.setDoc('emailNotificationDeliveries', deliveryId, {
    deliveryId, eventId, recipient, taskName, status: 'failed', attempt: taskRetryCount + 1,
    gmailHttpStatus: sendResult.status === 'failed' ? sendResult.httpStatus : null,
    gmailReason: sendResult.status === 'failed' ? sendResult.reason : 'not_configured',
    updatedAt: new Date().toISOString(),
  });
  console.error(JSON.stringify({ severity: 'ERROR', message: 'event_email_delivery_failed', deliveryId, taskName, eventId, recipient, attempt: taskRetryCount + 1,
    gmailHttpStatus: sendResult.status === 'failed' ? sendResult.httpStatus : null,
    gmailReason: sendResult.status === 'failed' ? sendResult.reason : 'not_configured',
    retryable: sendResult.status === 'failed' && sendResult.retryable && taskRetryCount >= 7,
  }));
  res.writeHead(204).end();
}

export function createRequestListener(deps: ServerDeps) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    setCors(res, deps.allowedOrigin);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    // Only the path and query are used for routing, so the base is a constant and the Host header
    // is never read.
    const url = URL.parse(req.url ?? '/', 'http://localhost');
    if (!url) {
      sendJson(res, 400, { error: 'Nieprawidłowy adres żądania.' });
      return;
    }
    try {
      // Enforced once, centrally, for every browser-originated state-changing request rather than per-handler -
      // see design-v2.md "CSRF - one mandatory rule": a route added later inherits this
      // automatically instead of silently shipping without it. GET/OPTIONS are exempt (no side
      // effects to protect, and OPTIONS never reaches this point anyway). Safe to enforce today,
      // ahead of the Phase 1 cutover: every legitimate call already crosses the www.kruki.org ->
      // api.kruki.org origin boundary since Phase 0, and cross-origin fetches always send Origin.
      // The two internal callbacks use bearer OIDC authentication instead of browser cookies and
      // are called by Cloud Tasks / Cloud Scheduler, which do not send an Origin header.
      const isInternalOidcCallback = req.method === 'POST' &&
        (url.pathname === '/internal/audit/reconcile' || url.pathname === '/internal/notifications/email');
      if (req.method !== 'GET' && !isInternalOidcCallback) {
        requireAllowedOrigin(req, deps.allowedOrigin);
      }
      if (req.method === 'GET' && url.pathname === '/whoami') {
        await handleWhoami(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/session/login') {
        await handleSessionLogin(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/session/logout') {
        await handleSessionLogout(req, res);
      } else if (req.method === 'POST' && url.pathname === '/application/pwa-installation') {
        await handlePwaInstallation(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/membership/whoami') {
        await handleMembershipWhoami(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/membership/sections') {
        await handleMembershipSections(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/membership/apply') {
        await handleMembershipApply(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/membership/photos/start') {
        await handleMembershipPhotosStart(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/membership/photo') {
        await handleMembershipPhoto(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/galleries') {
        await handleGalleries(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/about-us') {
        await handleAboutUs(res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/equipment-avatars') {
        if (!rejectIfRateLimited(req, res)) await handleEquipmentAvatars(res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/whoami') {
        await handleAdminWhoami(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/members/whoami') {
        await handleAdminMembersWhoami(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/person-owners') {
        await handleAdminPersonOwners(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/admin/social-media/refresh') {
        await handleAdminRefreshSocialCache(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/members') {
        await handleAdminListMembers(req, res, url, deps);
      } else if (req.method === 'POST' && url.pathname === '/admin/members/transition') {
        await handleAdminMemberTransition(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/members/drive-folder') {
        await handleAdminSetMemberDriveFolder(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/members/profile') {
        await handleAdminUpdateMemberProfile(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/members/weapons') {
        await handleAdminSetMemberWeapons(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/lookup-lists') {
        await handleAdminGetLookupLists(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/admin/members/synchronize') {
        await handleAdminMembersSynchronize(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/members/group-sync') {
        await handleAdminMembersGroupSync(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/roles') {
        await handleAdminListRoles(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/roles') {
        await handleAdminSetRoles(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/audyt/whoami') {
        await handleAdminAuditWhoami(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/audyt/events') {
        await handleAdminAuditEventsList(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/members/account-audit') {
        await handleAdminMemberAccountAudit(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/audyt/event') {
        await handleAdminAuditEventDetail(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/audyt/diagnostics') {
        await handleAdminAuditDiagnostics(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/audyt/events') {
        await handleAuditEventsListPublic(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/audyt/event') {
        await handleAuditEventDetailPublic(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/files') {
        await handleListFiles(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/files') {
        await handleAddFile(req, res, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/files') {
        await handleDeleteFile(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/equipment') {
        await handleListEquipment(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/equipment') {
        await handleAddEquipment(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/equipment') {
        await handleUpdateEquipment(req, res, url, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/equipment') {
        await handleDeleteEquipment(req, res, url, deps);
      } else if (req.method === 'POST' && url.pathname === '/equipment/photos') {
        await handleAddEquipmentPhoto(req, res, url, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/equipment/photos') {
        await handleDeleteEquipmentPhoto(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/equipment/photos/main') {
        await handleSetEquipmentMainPhoto(req, res, url, deps);
      } else if (req.method === 'POST' && url.pathname === '/equipment/groups') {
        await handleAddEquipmentGroup(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/equipment/groups') {
        await handleUpdateEquipmentGroup(req, res, url, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/equipment/groups') {
        await handleDeleteEquipmentGroup(req, res, url, deps);
      } else if (req.method === 'POST' && url.pathname === '/equipment/categories') {
        await handleAddEquipmentCategory(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/equipment/categories') {
        await handleUpdateEquipmentCategory(req, res, url, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/equipment/categories') {
        await handleDeleteEquipmentCategory(req, res, url, deps);
      } else if (req.method === 'POST' && url.pathname === '/internal/audit/reconcile') {
        await handleInternalAuditReconcile(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/internal/notifications/email') {
        await handleInternalEventEmail(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/redirects') {
        await handleAdminListRedirects(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/admin/redirects') {
        await handleAdminCreateRedirect(req, res, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/admin/redirects') {
        await handleAdminDeleteRedirect(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/people/description') {
        await handleAdminUpdateDescription(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/people/order') {
        await handleAdminUpdatePersonOrder(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/people/reorder') {
        await handleAdminReorderPeople(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/people/category') {
        await handleAdminMovePerson(req, res, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/admin/people') {
        await handleAdminDeletePerson(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/people') {
        await handleAdminListPeople(req, res, url, deps);
      } else if (req.method === 'POST' && url.pathname === '/admin/people/photo') {
        await handleAdminUploadPhoto(req, res, url, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/admin/people/photo') {
        await handleAdminDeletePhoto(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/people/photo/main') {
        await handleAdminSetMainPhoto(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/people/photo/transfer') {
        await handleAdminTransferPhoto(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/people/photo/approve') {
        await handleAdminApprovePhoto(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/people/photo/reject') {
        await handleAdminRejectPhoto(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/people/photo/not-public') {
        await handleAdminMarkPhotoNotPublic(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/people/photo/restore') {
        await handleAdminRestorePhotoToPending(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/people/in-memoriam') {
        await handleAdminSetInMemoriam(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/wojownicy-upload/whoami') {
        await handleWojownicyUploadWhoami(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/wojownicy-upload/submit') {
        await handleWojownicyUploadSubmit(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/wojownicy-upload/finish') {
        await handleWojownicyUploadFinish(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/wojownicy-upload/photo') {
        await handleWojownicyUploadPhoto(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/wojownicy-docs') {
        await handleWojownicyDoc(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/member') {
        await handleListaWyjazdowaGetMember(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/member') {
        await handleListaWyjazdowaPutMember(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/profile') {
        await handleListaWyjazdowaGetProfile(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/profile') {
        await handleListaWyjazdowaPutProfile(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/profile/photo') {
        await handleListaWyjazdowaGetProfilePhoto(req, res, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/lista-wyjazdowa/profile/photo') {
        await handleListaWyjazdowaDeleteProfilePhoto(req, res, url, deps);
      } else if (req.method === 'POST' && url.pathname === '/lista-wyjazdowa/profile/photo/main') {
        await handleListaWyjazdowaSetMainPhoto(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/lookup-lists') {
        await handleListaWyjazdowaLookupLists(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/member-profile') {
        await handleMemberProfile(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/events') {
        await handleListaWyjazdowaGetEvents(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/lista-wyjazdowa/events') {
        await handleListaWyjazdowaPostEvent(req, res, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/lista-wyjazdowa/events') {
        await handleListaWyjazdowaDeleteEvent(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/events') {
        await handleListaWyjazdowaPutEvent(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/signups') {
        await handleListaWyjazdowaGetSignups(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/signups/mine') {
        await handleListaWyjazdowaGetMySignup(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/signups') {
        await handleListaWyjazdowaPutSignup(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/roster') {
        await handleListaWyjazdowaGetRoster(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/event-equipment') {
        await handleListaWyjazdowaGetEventEquipment(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/event-equipment') {
        await handleListaWyjazdowaPutEventEquipment(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/person-profile') {
        await handleListaWyjazdowaGetPersonProfile(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/persons') {
        await handleListaWyjazdowaGetPersons(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/lista-wyjazdowa/persons') {
        await handleListaWyjazdowaPostPerson(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/persons') {
        await handleListaWyjazdowaPutPerson(req, res, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/lista-wyjazdowa/persons') {
        await handleListaWyjazdowaDeletePerson(req, res, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/lista-wyjazdowa/persons/permanent') {
        await handleListaWyjazdowaDeletePersonPermanent(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/persons/owner') {
        await handleListaWyjazdowaPutPersonOwner(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/persons/account') {
        await handleListaWyjazdowaPutPersonAccount(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/lista-wyjazdowa/signups/quick-add') {
        await handleListaWyjazdowaPostQuickAdd(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/members/directory') {
        await handleMembersDirectory(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/my-role') {
        await handleListaWyjazdowaGetMyRole(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/signups/skladka') {
        await handleListaWyjazdowaPutSkladkaPaid(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/wpisowe') {
        await handleListaWyjazdowaPutWpisowe(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/dues/mine') {
        await handleListaWyjazdowaGetMyDues(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/dues') {
        await handleListaWyjazdowaGetDues(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/dues') {
        await handleListaWyjazdowaPutDues(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/dues/year-fee') {
        await handleListaWyjazdowaPutDuesYearFee(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/dues/charges') {
        await handleListaWyjazdowaGetCharges(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/lista-wyjazdowa/dues/charges') {
        await handleListaWyjazdowaPostCharge(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/dues/charges') {
        await handleListaWyjazdowaPutCharge(req, res, url, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/lista-wyjazdowa/dues/charges') {
        await handleListaWyjazdowaDeleteCharge(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/lista-wyjazdowa/dues/extra') {
        await handleListaWyjazdowaGetExtraStatuses(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/dues/extra') {
        await handleListaWyjazdowaPutExtraStatus(req, res, url, deps);
      } else if (req.method === 'PUT' && url.pathname === '/lista-wyjazdowa/dues/payment-info') {
        await handleListaWyjazdowaPutPaymentInfo(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/instagram-posts') {
        if (!rejectIfRateLimited(req, res)) await handleInstagramPosts(res);
      } else if (req.method === 'GET' && url.pathname === '/facebook-posts') {
        if (!rejectIfRateLimited(req, res)) await handleFacebookPosts(res, deps);
      } else if (req.method === 'GET' && url.pathname === '/youtube-videos') {
        if (!rejectIfRateLimited(req, res)) await handleYouTubeVideos(res);
      } else if (req.method === 'GET' && url.pathname === '/profile/notifications') {
        await handleGetProfileNotifications(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/profile/notifications') {
        await handlePutProfileNotifications(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/profile/notifications/push') {
        await handlePostProfilePushSubscription(req, res, deps);
      } else if (req.method === 'DELETE' && url.pathname === '/profile/notifications/push') {
        await handleDeleteProfilePushSubscription(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/settings/notifications') {
        await handleAdminGetNotificationSettings(req, res, deps);
      } else if (req.method === 'PUT' && url.pathname === '/admin/settings/notifications') {
        await handleAdminUpdateNotificationSettings(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/admin/settings') {
        await handleAdminGetSettings(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/admin/settings') {
        await handleAdminUpdateSettings(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/delete-drive-gallery') {
        await handleDeleteDriveGallery(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/start') {
        await handleStart(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/register') {
        await handleRegister(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/unregister') {
        await handleUnregister(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/upload') {
        await handleUpload(req, res, url, deps);
      } else if (req.method === 'GET' && url.pathname === '/status') {
        await handleStatus(req, res, url, deps);
      } else if (req.method === 'POST' && url.pathname === '/finalize') {
        await handleFinalize(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/gallery-photos/start') {
        await handleGalleryPhotosStart(req, res, deps);
      } else if (req.method === 'POST' && url.pathname === '/gallery-photos/finalize') {
        await handleGalleryPhotosFinalize(req, res, deps);
      } else if (req.method === 'GET' && url.pathname === '/gallery-photos/uploaders') {
        await handleGalleryPhotoUploaders(req, res, url, deps);
      } else {
        sendJson(res, 404, { error: 'Nie znaleziono.' });
      }
    } catch (err) {
      if (res.headersSent) {
        // The status line can no longer change, so closing the connection is the only way left to
        // tell the client that this response is incomplete.
        console.error(err);
        res.destroy();
      } else if (err instanceof AuthError) {
        sendJson(res, err.status, { error: err.message });
      } else if (err instanceof AuditQueryError) {
        // Deterministic rejection of an unsupported audit query shape (e.g. two primary
        // selectors, or a malformed cursor/date) - implementation-contract.md requires this be a
        // clean 400, never a 500 or a best-effort partial scan.
        sendJson(res, 400, { error: err.message });
      } else {
        console.error(err);
        sendJson(res, 500, { error: 'Błąd serwera.' });
      }
    }
  };
}

// config.ts validates required env vars at import time, so it's only imported here, inside the
// entry-point guard below - importing server.ts as a module (as server.test.ts does) must not
// require every production env var to be set, nor start a real listening server as a side effect.
async function startProductionServer(): Promise<void> {
  const { config } = await import('./config.ts');
  const driveDeps = {
    clientId: config.driveClientId,
    clientSecret: config.driveClientSecret,
    refreshToken: config.driveRefreshToken,
  };
  // See config.ts's docsClientId comment - falls back to driveDeps until that separate Web
  // OAuth client's credential exists, so /wojownicy-docs keeps failing closed (403/404 from
  // Drive) rather than the whole service failing to boot over a not-yet-done one-time setup.
  const docsDriveDeps = config.docsClientId && config.docsClientSecret && config.docsRefreshToken
    ? { clientId: config.docsClientId, clientSecret: config.docsClientSecret, refreshToken: config.docsRefreshToken }
    : driveDeps;
  const firestoreClient = createFirestoreClient(config.firestoreProjectId);
  const adminAllowlist = createSheetAllowlist({ url: config.adminAllowlistSheetUrl });
  const adminAuthorizer = fromAllowlist(adminAllowlist);
  // KRKG-0065: read-only, never used for authorization - see ServerDeps.listGroupEmails.
  const krukiGroupAllowlist = createAppsScriptAllowlist({ url: config.krukiGroupSyncUrl });
  // KRKG-0046: replaces the Apps-Script/Google-Group-backed allowlist that hit Google's daily
  // Groups-read quota in production. A single Firestore members/{email} read is now the sole
  // authorization check for ordinary member site access - admin stays on its own Sheet allowlist
  // (design.md's scope inventory); hovding moved onto Firestore roles too as of KRKG-0049.
  const memberAuthorizer = createFirestoreMemberAuthorizer(firestoreClient);
  // KRKG-0049: the "Zarządzanie ludźmi" page's gate - either the admin allowlist, or a Firestore
  // 'hovding'/'admin' userRoles grant (see roles.ts's createRoleAuthorizer). anyOf tries each in
  // order and only rejects if every one does.
  const adminOrHovdingAuthorizer = anyOf(adminAuthorizer, createRoleAuthorizer(firestoreClient, 'hovding'));
  const sessionVerifyConfig: SessionVerifyConfig = {
    sessionSigningKeys: config.sessionSigningKeys,
    sessionSlidingWindowMs: config.sessionSlidingWindowMs,
    sessionMaxLifetimeMs: config.sessionMaxLifetimeMs,
  };
  // Every *WithStepUp variant does the same two things on top of the plain cookie check: force
  // a live (non-cached) authorization re-check, then require reauthAt within the last
  // reauthFreshnessWindowMs - see design-v2.md Phase 1 point 9 for why that has to be a
  // separate, non-renewable field rather than derived from the (sliding-renewed) session itself.
  // For the Firestore-backed memberAuthorizer, "live re-check" is simply its normal behavior
  // (no cache to force-bypass) - forceRefresh is a no-op there but harmless to pass through.
  function withStepUp(authorizer: Authorizer) {
    return async (req: IncomingMessage, res: ServerResponse): Promise<SessionClaims> => {
      const claims = await verifySessionRequest(req, res, sessionVerifyConfig, authorizer, { forceRefresh: true });
      checkReauthFreshness(claims, Date.now(), config.reauthFreshnessWindowMs);
      return claims;
    };
  }
  // KRKG-0046: disabled (fails safe, "not_configured") until the one-time Sheets OAuth setup
  // (scripts/get-sheets-refresh-token.ts) is done - never a boot-time failure.
  const sheetsClient: SheetsClient =
    config.sheetsClientId && config.sheetsClientSecret && config.sheetsRefreshToken && config.membersBackupSheetId
      ? createSheetsClient({
          clientId: config.sheetsClientId,
          clientSecret: config.sheetsClientSecret,
          refreshToken: config.sheetsRefreshToken,
          sheetId: config.membersBackupSheetId,
        })
      : createDisabledSheetsClient();
  const mailer: Mailer =
    config.gmailClientId && config.gmailClientSecret && config.gmailRefreshToken
      ? createGmailMailer({
          clientId: config.gmailClientId,
          clientSecret: config.gmailClientSecret,
          refreshToken: config.gmailRefreshToken,
          from: config.notificationSender,
        })
      : createDisabledMailer();
  const pusher: Pusher =
    config.vapidPublicKey && config.vapidPrivateKey
      ? createWebPusher({ publicKey: config.vapidPublicKey, privateKey: config.vapidPrivateKey, subject: config.vapidSubject })
      : createDisabledPusher();
  const tasksProjectId = process.env.EMAIL_TASKS_PROJECT_ID ?? 'krucze-galery-upload';
  const emailTaskServiceAccountEmail = `event-email-worker@${tasksProjectId}.iam.gserviceaccount.com`;
  const productionDeps: ServerDeps = {
    drive: createDriveClient(driveDeps, docsDriveDeps),
    github: createGithubClient({ token: config.githubToken, repo: config.githubRepo }),
    peopleSync: createPeopleSyncTrigger({ token: config.githubToken, repo: config.githubRepo, fetchImpl: fetch }),
    firestore: firestoreClient,
    fetchImpl: fetch,
    authenticate: (req, res) => verifySessionRequest(req, res, sessionVerifyConfig, memberAuthorizer),
    authenticateWithStepUp: withStepUp(memberAuthorizer),
    authenticateAdmin: (req, res) => verifySessionRequest(req, res, sessionVerifyConfig, adminAuthorizer),
    authenticateAdminWithStepUp: withStepUp(adminAuthorizer),
    authenticateWojownicyUpload: (req, res) => verifySessionRequest(req, res, sessionVerifyConfig, memberAuthorizer),
    authenticateAdminOrHovding: (req, res) => verifySessionRequest(req, res, sessionVerifyConfig, adminOrHovdingAuthorizer),
    authenticateAdminOrHovdingWithStepUp: withStepUp(adminOrHovdingAuthorizer),
    // KRKG-0046: no longer checks any allowlist - it must succeed for any verified Google
    // identity, member or not, so a not-yet-approved applicant can reach /membership/apply.
    // Authorization for every actual privileged route is still enforced independently and
    // unchanged (verifySessionRequest above) - this only changes when a non-member first
    // receives a session, not what that session can do.
    authenticateSessionLogin: async idToken => verifyGoogleIdToken(idToken, config.googleOAuthClientId),
    authenticateSessionOnly: (req, res) => verifySessionOnly(req, res, sessionVerifyConfig),
    sessionSigningKeys: config.sessionSigningKeys,
    sessionSlidingWindowMs: config.sessionSlidingWindowMs,
    sessionMaxLifetimeMs: config.sessionMaxLifetimeMs,
    reauthFreshnessWindowMs: config.reauthFreshnessWindowMs,
    submissionTokenSecret: config.submissionTokenSecret,
    driveParentFolderId: config.driveParentFolderId,
    wojownicyDocs: config.wojownicyDocs,
    allowedOrigin: config.allowedOrigin,
    maxFileBytes: config.maxFileBytes,
    maxFilesPerSubmission: config.maxFilesPerSubmission,
    allowedMimeTypes: config.allowedMimeTypes,
    maxJsonBodyBytes: config.maxJsonBodyBytes,
    galleriesCacheTtlMs: config.galleriesCacheTtlMs,
    listMemberEmails: () => listActiveMemberEmails(firestoreClient),
    listGroupEmails: () => krukiGroupAllowlist.getEmails(),
    sheetsClient,
    mailer,
    pusher,
    listAdminAllowlistEmails: () => adminAllowlist.getEmails(),
    auditReconcilerServiceAccountEmail: config.auditReconcilerServiceAccountEmail,
    auditReconcileAudience: config.auditReconcileAudience,
    enqueueEventEmail: config.auditReconcileAudience
      ? createCloudTasksEnqueuer({
        projectId: tasksProjectId,
        location: 'europe-west1',
        queueName: 'event-email-notifications',
        serviceUrl: config.auditReconcileAudience,
        serviceAccountEmail: emailTaskServiceAccountEmail,
      })
      : undefined,
    emailTaskServiceAccountEmail,
    equipmentPhotoStorage: config.equipmentPhotosBucket ? createGcsPhotoStorage(config.equipmentPhotosBucket) : undefined,
  };
  const server = createServer(createRequestListener(productionDeps));
  server.listen(config.port, () => {
    console.log(`upload-service listening on :${config.port}`);
  });

  // Pre-warms the auth caches (Google's JWKS, the admin allowlist) as soon as the container
  // boots, in the background - not awaited before listen() above, so this never delays Cloud
  // Run's readiness check. A cold instance already pays real startup latency; without this,
  // whichever visitor's request happens to arrive first also pays for a JWKS fetch plus an
  // allowlist fetch (the Sheet CSV) stacked on top of that, lazily, inline with their own
  // request. Warming here means that cost is paid once at boot instead. KRKG-0046/KRKG-0049: the
  // member and hovding-role authorizers have no cache to warm (a plain Firestore document read
  // per request, no daily quota to protect), so neither is included here.
  Promise.all([fetchGoogleJwks(), adminAllowlist.getEmails()]).catch(err => {
    console.error('Nie udało się wstępnie rozgrzać pamięci podręcznej uwierzytelniania:', err);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startProductionServer();
}
