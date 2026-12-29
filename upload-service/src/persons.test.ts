import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInMemoryFirestoreClient } from './firestore.ts';
import { getExtraStatus, listExtraStatuses } from './dues.ts';
import {
  applyPersonMerge,
  applyWeaponCategoryRule,
  createPerson,
  detachPerson,
  findDuplicateAccountlessPersons,
  getPerson,
  listPersons,
  mergePersonIntoAccount,
  personDisplayName,
  planPersonMerge,
  resolvePersonId,
  softDeletePerson,
  updatePerson,
  validatePersonFields,
  weaponAllowedForCategory,
} from './persons.ts';

const baseFields = {
  ksywka: 'Wilk',
  firstName: 'Jan',
  lastName: 'Kowalski',
  categoryId: 'wojownik',
  sectionId: 'krakow',
  weaponIds: ['tarcza'],
};

const accountEmail = 'kasia@example.test';

function seedAccount(
  client: ReturnType<typeof createInMemoryFirestoreClient>,
  overrides: Record<string, unknown> = {},
): void {
  client.seed('members', accountEmail, {
    email: accountEmail,
    lastName: 'Nowak',
    firstName: 'Kasia',
    nickname: 'Kasia',
    sectionId: 'warszawa',
    categoryId: 'thing',
    status: 'active',
    ...overrides,
  });
}

test('createPerson generates a personId and defaults account/tombstone/merge fields to null', async () => {
  const client = createInMemoryFirestoreClient();
  const person = await createPerson(client, baseFields, 'opiekun@example.test', 'admin@example.test');

  assert.ok(person.personId.length > 0, 'a personId must be generated');
  assert.equal(person.email, null);
  assert.equal(person.deletedAt, null);
  assert.equal(person.mergedInto, null);
  assert.equal(person.ownerPersonId, 'opiekun@example.test');
  assert.equal(person.createdBy, 'admin@example.test');
  assert.deepEqual((await getPerson(client, person.personId))?.weaponIds, ['tarcza']);
});

test('validatePersonFields rejects a missing category or section at runtime', () => {
  assert.throws(() => validatePersonFields({ ...baseFields, categoryId: '' }), /Kategoria osoby jest wymagana/);
  assert.throws(() => validatePersonFields({ ...baseFields, categoryId: '   ' }), /Kategoria osoby jest wymagana/);
  assert.throws(() => validatePersonFields({ ...baseFields, sectionId: '' }), /Sekcja osoby jest wymagana/);
  assert.doesNotThrow(() => validatePersonFields(baseFields));
});

// KRKG-0103: firstName/lastName are now required on every person, the same as category/section.
test('validatePersonFields rejects a missing first or last name at runtime', () => {
  assert.throws(() => validatePersonFields({ ...baseFields, firstName: '' }), /Imię osoby jest wymagane/);
  assert.throws(() => validatePersonFields({ ...baseFields, firstName: '   ' }), /Imię osoby jest wymagane/);
  assert.throws(() => validatePersonFields({ ...baseFields, lastName: '' }), /Nazwisko osoby jest wymagane/);
  assert.throws(() => validatePersonFields({ ...baseFields, lastName: '   ' }), /Nazwisko osoby jest wymagane/);
  assert.doesNotThrow(() => validatePersonFields(baseFields));
});

test('createPerson and updatePerson both enforce the category/section/name rule', async () => {
  const client = createInMemoryFirestoreClient();
  await assert.rejects(() => createPerson(client, { ...baseFields, sectionId: '' }, null, 'admin@example.test'), /Sekcja/);
  await assert.rejects(() => createPerson(client, { ...baseFields, firstName: '' }, null, 'admin@example.test'), /Imię/);
  await assert.rejects(() => createPerson(client, { ...baseFields, lastName: '' }, null, 'admin@example.test'), /Nazwisko/);

  const person = await createPerson(client, baseFields, null, 'admin@example.test');
  await assert.rejects(() => updatePerson(client, person.personId, { ...baseFields, categoryId: '' }, 'admin@example.test'), /Kategoria/);
});

test('findDuplicateAccountlessPersons matches nickname or full name case-insensitively and excludes retired or account-linked people', async () => {
  const client = createInMemoryFirestoreClient();
  const nicknameMatch = await createPerson(client, {
    ...baseFields,
    ksywka: '  Cień  ',
    firstName: 'Marek',
    lastName: 'Nowak',
  }, 'opiekun@example.test', 'admin@example.test');
  const nameMatch = await createPerson(client, {
    ...baseFields,
    ksywka: 'Orzeł',
    firstName: 'Michał   Jan',
    lastName: 'Żółć',
  }, null, 'admin@example.test');
  const accountMatch = await createPerson(client, {
    ...baseFields,
    ksywka: 'Cień',
    firstName: 'Michał Jan',
    lastName: 'Żółć',
  }, 'opiekun@example.test', 'admin@example.test');
  await client.setDoc('persons', accountMatch.personId, { email: 'linked@example.test' });
  const deletedMatch = await createPerson(client, {
    ...baseFields,
    ksywka: 'Cień',
    firstName: 'Michał Jan',
    lastName: 'Żółć',
  }, 'opiekun@example.test', 'admin@example.test');
  await softDeletePerson(client, deletedMatch.personId, 'admin@example.test');
  await createPerson(client, {
    ...baseFields,
    ksywka: 'Sokół',
    firstName: 'Jan Maria',
    lastName: 'Kowalski',
  }, null, 'admin@example.test');

  const matches = await findDuplicateAccountlessPersons(client, {
    ...baseFields,
    ksywka: 'cień',
    firstName: ' michAł Jan ',
    lastName: ' ŻÓŁĆ ',
  });

  assert.deepEqual(matches.map((person) => person.personId).sort(), [nicknameMatch.personId, nameMatch.personId].sort());
  const ambiguousNameMatches = await findDuplicateAccountlessPersons(client, {
    ...baseFields,
    ksywka: 'Different nickname',
    firstName: 'Jan',
    lastName: 'Maria Kowalski',
  });
  assert.equal(ambiguousNameMatches.length, 0, 'first and last names must match their own fields');

  await client.setDoc('persons', 'legacy-empty-name', {
    personId: 'legacy-empty-name',
    ksywka: '',
    firstName: '',
    lastName: '',
    email: null,
    mergedInto: null,
    deletedAt: null,
  } as never);
  const emptyNameMatches = await findDuplicateAccountlessPersons(client, {
    ...baseFields,
    ksywka: 'Another nickname',
    firstName: '',
    lastName: '',
  });
  assert.equal(emptyNameMatches.length, 0, 'empty names must not match legacy records with empty names');
});

test('findDuplicateAccountlessPersons matches a first name only within the requested owner account', async () => {
  const client = createInMemoryFirestoreClient();
  const sameOwner = await createPerson(client, {
    ...baseFields, ksywka: 'Inna ksywka', firstName: 'Kasia', lastName: 'Nowak',
  }, 'opiekun@example.test', 'admin@example.test');
  await createPerson(client, {
    ...baseFields, ksywka: 'Jeszcze inna', firstName: 'Kasia', lastName: 'Lis',
  }, 'inny@example.test', 'admin@example.test');
  await createPerson(client, {
    ...baseFields, ksywka: 'Bez opiekuna', firstName: 'Kasia', lastName: 'Kot',
  }, null, 'admin@example.test');

  const matches = await findDuplicateAccountlessPersons(client, {
    ...baseFields, ksywka: 'Nowa', firstName: ' kasia ', lastName: 'Kowalska',
  }, 'OPIEKUN@example.test');

  assert.deepEqual(matches.map((person) => person.personId), [sameOwner.personId]);
});

test('findDuplicateAccountlessPersons sorts matches by Polish full name, then nickname', async () => {
  const client = createInMemoryFirestoreClient();
  await client.setDoc('persons', 'z-name', {
    personId: 'z-name', ksywka: 'duplicate', firstName: 'Żaneta', lastName: 'Nowak', email: null, mergedInto: null,
  } as never);
  await client.setDoc('persons', 'a-name', {
    personId: 'a-name', ksywka: 'duplicate', firstName: 'Anna', lastName: 'Nowak', email: null, mergedInto: null,
  } as never);
  await client.setDoc('persons', 'same-name-z', {
    personId: 'same-name-z', ksywka: 'Zorro', firstName: 'Ewa', lastName: 'Lis', email: null, mergedInto: null,
  } as never);
  await client.setDoc('persons', 'same-name-a', {
    personId: 'same-name-a', ksywka: 'Aga', firstName: 'Ewa', lastName: 'Lis', email: null, mergedInto: null,
  } as never);
  await client.setDoc('persons', 'tie-z', {
    personId: 'tie-z', ksywka: 'Duplikat', firstName: 'Ewa', lastName: 'Lis', email: null, mergedInto: null,
  } as never);
  await client.setDoc('persons', 'tie-a', {
    personId: 'tie-a', ksywka: 'Duplikat', firstName: 'Ewa', lastName: 'Lis', email: null, mergedInto: null,
  } as never);

  const matches = await findDuplicateAccountlessPersons(client, { ksywka: 'duplicate', firstName: 'Ewa', lastName: 'Lis' });

  assert.deepEqual(matches.map((person) => person.personId), ['a-name', 'same-name-a', 'tie-a', 'tie-z', 'same-name-z', 'z-name']);
});

test('findDuplicateAccountlessPersons normalizes decomposed Polish Unicode and excludes merged-only records', async () => {
  const client = createInMemoryFirestoreClient();
  const decomposedName = 'Z\u0307aneta';
  await client.setDoc('persons', 'nfd-name', {
    personId: 'nfd-name', ksywka: 'Kropka', firstName: decomposedName, lastName: 'Nowak', email: null, mergedInto: null,
  } as never);
  await client.setDoc('persons', 'merged-only', {
    personId: 'merged-only', ksywka: 'Kropka', firstName: 'Żaneta', lastName: 'Nowak',
    email: null, mergedInto: 'member@example.test', deletedAt: null,
  } as never);

  const matches = await findDuplicateAccountlessPersons(client, {
    ksywka: 'different', firstName: 'Żaneta', lastName: 'Nowak',
  });

  assert.deepEqual(matches.map((person) => person.personId), ['nfd-name']);
});

test('findDuplicateAccountlessPersons sorts equivalent legacy whitespace by personId', async () => {
  const client = createInMemoryFirestoreClient();
  await client.setDoc('persons', 'space-z', {
    personId: 'space-z', ksywka: ' Duplicate ', firstName: 'Ewa  ', lastName: '  Lis', email: null, mergedInto: null,
  } as never);
  await client.setDoc('persons', 'space-a', {
    personId: 'space-a', ksywka: 'Duplicate', firstName: 'Ewa', lastName: 'Lis', email: null, mergedInto: null,
  } as never);

  const matches = await findDuplicateAccountlessPersons(client, {
    ksywka: 'duplicate', firstName: 'Someone', lastName: 'Else',
  });

  assert.deepEqual(matches.map((person) => person.personId), ['space-a', 'space-z']);
});

test('weapon rule: Niewiasta and Bobo never keep a weapon list', async () => {
  assert.equal(weaponAllowedForCategory('niewiasta'), false);
  assert.equal(weaponAllowedForCategory('bobo'), false);
  assert.equal(weaponAllowedForCategory('thing'), true);

  assert.deepEqual(
    applyWeaponCategoryRule({ ...baseFields, categoryId: 'niewiasta', weaponIds: ['tarcza'] }).weaponIds,
    [],
  );

  const client = createInMemoryFirestoreClient();
  const person = await createPerson(client, { ...baseFields, categoryId: 'bobo' }, null, 'admin@example.test');
  assert.deepEqual(person.weaponIds, []);

  const updated = await updatePerson(client, person.personId, { ...baseFields, categoryId: 'thing' }, 'admin@example.test');
  assert.deepEqual(updated?.weaponIds, ['tarcza']);

  const back = await updatePerson(client, person.personId, { ...baseFields, categoryId: 'bobo' }, 'admin@example.test');
  assert.deepEqual(back?.weaponIds, [], 'switching back to Bobo must clear the weapon again');
});

test('personDisplayName tolerates a person created with no names at all', () => {
  assert.equal(personDisplayName({ firstName: 'Jan', lastName: 'Kowalski' }), 'Jan Kowalski');
  assert.equal(personDisplayName({ firstName: 'Jan', lastName: '' }), 'Jan');
  assert.equal(personDisplayName({ firstName: '', lastName: '' }), null);
});

test('listPersons hides tombstoned people by default and includes them on request', async () => {
  const client = createInMemoryFirestoreClient();
  const kept = await createPerson(client, baseFields, null, 'admin@example.test');
  const removed = await createPerson(client, { ...baseFields, ksywka: 'Cień' }, null, 'admin@example.test');

  const deleted = await softDeletePerson(client, removed.personId, 'admin@example.test');
  assert.ok(deleted?.deletedAt, 'softDeletePerson must stamp deletedAt');

  const current = await listPersons(client);
  assert.deepEqual(current.map((d) => d.id), [kept.personId], 'a tombstoned person must leave current lists');

  const historical = await listPersons(client, { includeDeleted: true });
  assert.equal(historical.length, 2, 'historical reads must still resolve the tombstoned person');
});

test('detachPerson clears the owner and keeps the person otherwise intact', async () => {
  const client = createInMemoryFirestoreClient();
  const person = await createPerson(client, baseFields, 'opiekun@example.test', 'admin@example.test');

  const detached = await detachPerson(client, person.personId, 'admin@example.test');
  assert.equal(detached?.ownerPersonId, null);
  assert.deepEqual(detached?.weaponIds, ['tarcza'], 'detaching must not touch the person data');
});

test('resolvePersonId: an existing person resolves to kind "person"', async () => {
  const client = createInMemoryFirestoreClient();
  const person = await createPerson(client, baseFields, null, 'admin@example.test');

  const resolved = await resolvePersonId(client, person.personId);
  assert.equal(resolved.kind, 'person');
  assert.equal(resolved.personId, person.personId);
});

test('resolvePersonId: an account resolves to the lowercased e-mail', async () => {
  const client = createInMemoryFirestoreClient();
  seedAccount(client);

  const resolved = await resolvePersonId(client, 'Kasia@Example.test');
  assert.equal(resolved.kind, 'account');
  assert.equal(resolved.personId, accountEmail);
});

test('resolvePersonId: an allowlisted member with no members document still resolves to the e-mail', async () => {
  const client = createInMemoryFirestoreClient();

  // Deliberately no members/{email} document: existence for the account branch is the caller's
  // allowlist check, not this resolver - see ResolvedPerson's own comment.
  const resolved = await resolvePersonId(client, 'Ala@Example.test');
  assert.equal(resolved.kind, 'account');
  assert.equal(resolved.personId, 'ala@example.test');
});

test('resolvePersonId: an unknown value falls to the account branch, which the caller must allowlist-check', async () => {
  const client = createInMemoryFirestoreClient();

  const unknownUuid = await resolvePersonId(client, 'nie-istnieje-0000');
  assert.equal(unknownUuid.kind, 'account', 'an unknown UUID is not an existing person, so it lands in the account branch');
  assert.equal(unknownUuid.personId, 'nie-istnieje-0000', 'and is what the caller will reject via the allowlist (404)');
});

test('merge: the person becomes a normal member keyed by the account e-mail', async () => {
  const client = createInMemoryFirestoreClient();
  seedAccount(client, { lastName: '', firstName: '', nickname: null, sectionId: '', categoryId: null });
  const person = await createPerson(client, baseFields, 'opiekun@example.test', 'admin@example.test');
  const eventId = 'event-1';

  client.seed('signups', `${eventId}_${person.personId}`, {
    eventId,
    memberEmail: person.personId,
    attending: true,
    skladkaPaid: false,
  });
  client.seed('duesAnnual', `${person.personId}_2026`, { email: person.personId, year: 2026, status: 'paid' });
  client.seed('duesExtraStatus', `namiot_${person.personId}`, { chargeId: 'namiot', personId: person.personId, status: 'unpaid' });
  client.seed('duesExtraStatus', `wiata_${person.personId}`, { chargeId: 'wiata', personId: person.personId, status: 'paid' });
  client.seed('duesExtraStatus', 'namiot_other@example.test', { chargeId: 'namiot', personId: 'other@example.test', status: 'paid' });
  client.seed('listaWyjazdowaProfile', person.personId, { weaponIds: ['tarcza'], wpisowePaid: false });

  const result = await mergePersonIntoAccount(client, person.personId, 'Kasia@Example.test', 'admin@example.test');
  assert.equal(result.ok, true);
  if (!result.ok) return;

  const merged = await getPerson(client, person.personId);
  assert.equal(merged?.mergedInto, accountEmail, 'the retired UUID must point at the account e-mail');
  assert.ok(merged?.deletedAt, 'a merged person must be tombstoned so it leaves current lists');
  assert.equal(merged?.ownerPersonId, null, 'a member never keeps an owner');

  const member = await client.getDoc<Record<string, unknown>>('members', accountEmail);
  assert.equal(member?.firstName, 'Jan', 'the person fills the account first name when it is empty');
  assert.equal(member?.lastName, 'Kowalski', 'the person fills the account last name when it is empty');
  assert.equal(member?.nickname, 'Wilk');
  assert.equal(member?.sectionId, 'krakow');
  assert.equal(member?.categoryId, 'wojownik');

  const movedSignup = await client.getDoc<{ memberEmail: string }>('signups', `${eventId}_${accountEmail}`);
  assert.equal(movedSignup?.memberEmail, accountEmail, 'the moved signup must be keyed and stamped with the account');
  assert.equal(await client.getDoc('signups', `${eventId}_${person.personId}`), null);

  const movedDues = await client.getDoc<{ email: string }>('duesAnnual', `${accountEmail}_2026`);
  assert.equal(movedDues?.email, accountEmail);
  assert.equal(await client.getDoc('duesAnnual', `${person.personId}_2026`), null);

  assert.equal(await getExtraStatus(client, 'namiot', accountEmail), 'unpaid', 'an unpaid extra charge follows the person');
  assert.equal(await getExtraStatus(client, 'wiata', accountEmail), 'paid', 'a paid extra charge follows the person');
  assert.deepEqual((await listExtraStatuses(client, 'namiot')).map(s => s.personId).sort(), [accountEmail, 'other@example.test']);
  assert.deepEqual(result.outcome.movedExtraDues.sort(), [`namiot_${accountEmail}`, `wiata_${accountEmail}`]);

  const movedProfile = await client.getDoc<{ weaponIds: string[] }>('listaWyjazdowaProfile', accountEmail);
  assert.deepEqual(movedProfile?.weaponIds, ['tarcza'], 'the person weapons become the account weapons');
  assert.equal(await client.getDoc('listaWyjazdowaProfile', person.personId), null);

  const current = await listPersons(client);
  assert.deepEqual(current, [], 'a merged person is not a live accountless person any more');

  const resolved = await resolvePersonId(client, person.personId);
  assert.equal(resolved.kind, 'account');
  assert.equal(resolved.personId, accountEmail, 'the retired UUID must resolve to the account');
});

test('merge: the account wins every conflict and only has blanks filled', async () => {
  const client = createInMemoryFirestoreClient();
  seedAccount(client);
  const person = await createPerson(client, baseFields, 'opiekun@example.test', 'admin@example.test');
  const eventId = 'event-1';

  client.seed('signups', `${eventId}_${person.personId}`, { eventId, memberEmail: person.personId, attending: true });
  client.seed('signups', `${eventId}_${accountEmail}`, { eventId, memberEmail: accountEmail, attending: false });
  client.seed('duesAnnual', `${person.personId}_2026`, { email: person.personId, year: 2026, status: 'paid' });
  client.seed('duesAnnual', `${accountEmail}_2026`, { email: accountEmail, year: 2026, status: 'unpaid' });
  client.seed('duesExtraStatus', `namiot_${person.personId}`, { chargeId: 'namiot', personId: person.personId, status: 'unpaid' });
  client.seed('duesExtraStatus', `namiot_${accountEmail}`, { chargeId: 'namiot', personId: accountEmail, status: 'paid' });
  client.seed('listaWyjazdowaProfile', person.personId, { weaponIds: ['tarcza'], wpisowePaid: false });
  client.seed('listaWyjazdowaProfile', accountEmail, { weaponIds: ['miecz'], wpisowePaid: true });

  const result = await mergePersonIntoAccount(client, person.personId, accountEmail, 'admin@example.test');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.outcome.droppedSignups, [`${eventId}_${person.personId}`]);
  assert.deepEqual(result.outcome.droppedDues, [`${person.personId}_2026`]);
  assert.deepEqual(result.outcome.droppedExtraDues, [`namiot_${person.personId}`]);
  assert.equal(await getExtraStatus(client, 'namiot', accountEmail), 'paid', 'the account extra-charge status survives');
  assert.equal((await listExtraStatuses(client, 'namiot')).length, 1);
  assert.deepEqual(result.outcome.memberFilled, [], 'a fully populated account has no blanks to fill');

  const member = await client.getDoc<Record<string, unknown>>('members', accountEmail);
  assert.equal(member?.firstName, 'Kasia', 'the account identity is never overwritten');
  assert.equal(member?.lastName, 'Nowak', 'the account identity is never overwritten');
  assert.equal(member?.sectionId, 'warszawa');

  const signup = await client.getDoc<{ attending: boolean }>('signups', `${eventId}_${accountEmail}`);
  assert.equal(signup?.attending, false, 'the account signup survives');
  assert.equal(await client.getDoc('signups', `${eventId}_${person.personId}`), null);

  const dues = await client.getDoc<{ status: string }>('duesAnnual', `${accountEmail}_2026`);
  assert.equal(dues?.status, 'unpaid', 'the account dues survive');
  assert.equal(await client.getDoc('duesAnnual', `${person.personId}_2026`), null);

  const profile = await client.getDoc<{ weaponIds: string[]; wpisowePaid: boolean }>('listaWyjazdowaProfile', accountEmail);
  assert.deepEqual(profile?.weaponIds, ['miecz'], 'the account weapons win over the person weapons');
  assert.equal(profile?.wpisowePaid, true);
  assert.equal(await client.getDoc('listaWyjazdowaProfile', person.personId), null);
});

test('merge recomputes blanks and the profile at apply time, so a newer account value is never overwritten', async () => {
  const client = createInMemoryFirestoreClient();
  seedAccount(client, { lastName: '', firstName: '', nickname: null, sectionId: '', categoryId: null });
  const person = await createPerson(client, baseFields, 'opiekun@example.test', 'admin@example.test');
  client.seed('listaWyjazdowaProfile', person.personId, { weaponIds: ['tarcza'], wpisowePaid: false });
  for (const chargeId of ['namiot', 'wiata']) {
    client.seed('duesExtraStatus', `${chargeId}_${person.personId}`, { chargeId, personId: person.personId, status: 'unpaid' });
  }

  const planned = await planPersonMerge(client, person.personId, accountEmail);
  assert.equal(planned.ok, true);
  if (!planned.ok) return;

  // The account fills its own identity and weapons after planning, but before the merge is applied
  // (the same window a transaction retry opens up). Those newer values must survive.
  await client.setDoc('members', accountEmail, { lastName: 'Nowak', firstName: 'Kasia', nickname: 'Kasia', sectionId: 'warszawa', categoryId: 'thing' });
  await client.setDoc('listaWyjazdowaProfile', accountEmail, { weaponIds: ['miecz'], wpisowePaid: false });
  // Payments recorded in the same window must survive as well, and a removed one must not return.
  await client.setDoc('duesExtraStatus', `namiot_${person.personId}`, { status: 'paid' });
  await client.deleteDoc('duesExtraStatus', `wiata_${person.personId}`);

  const applied = await client.runTransaction((tx) => applyPersonMerge(tx, planned.plan, 'admin@example.test'));
  assert.equal(applied.ok, true);
  if (!applied.ok) return;
  assert.equal(await getExtraStatus(client, 'namiot', accountEmail), 'paid', 'the newer payment status must survive');
  assert.deepEqual(applied.outcome.movedExtraDues, [`namiot_${accountEmail}`]);
  assert.deepEqual(applied.outcome.memberFilled, [], 'a now-populated account has no blanks left to fill');

  const member = await client.getDoc<Record<string, unknown>>('members', accountEmail);
  assert.equal(member?.firstName, 'Kasia', 'the newer account name must survive');
  assert.equal(member?.lastName, 'Nowak', 'the newer account name must survive');
  assert.equal(member?.sectionId, 'warszawa');

  const profile = await client.getDoc<{ weaponIds: string[] }>('listaWyjazdowaProfile', accountEmail);
  assert.deepEqual(profile?.weaponIds, ['miecz'], 'the newer account weapons must survive');
});

test('merge refuses an unknown person or account, and a second merge of the same person', async () => {
  const client = createInMemoryFirestoreClient();
  seedAccount(client);

  assert.deepEqual(await mergePersonIntoAccount(client, 'nie-ma-takiej-osoby', accountEmail, 'admin@example.test'), {
    ok: false,
    reason: 'person_not_found',
  });

  const person = await createPerson(client, baseFields, null, 'admin@example.test');
  assert.deepEqual(await mergePersonIntoAccount(client, person.personId, 'brak-konta@example.test', 'admin@example.test'), {
    ok: false,
    reason: 'account_not_found',
  });

  assert.equal((await mergePersonIntoAccount(client, person.personId, accountEmail, 'admin@example.test')).ok, true);
  assert.deepEqual(await mergePersonIntoAccount(client, person.personId, accountEmail, 'admin@example.test'), {
    ok: false,
    reason: 'person_already_merged',
  });
});

test('planPersonMerge reports errors as values so a caller can map them to HTTP statuses', async () => {
  const client = createInMemoryFirestoreClient();
  seedAccount(client);

  assert.deepEqual(await planPersonMerge(client, 'nie-ma-takiej-osoby', accountEmail), { ok: false, reason: 'person_not_found' });

  const person = await createPerson(client, baseFields, null, 'admin@example.test');
  assert.deepEqual(await planPersonMerge(client, person.personId, 'brak-konta@example.test'), { ok: false, reason: 'account_not_found' });
});
