import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInMemoryFirestoreClient } from '../src/firestore.ts';
import { repairMergedExtraDues } from './repair-merged-extra-dues.ts';

test('repairMergedExtraDues moves statuses of merged people to their account, and writes only when applied', async () => {
  const client = createInMemoryFirestoreClient();
  const seedStatus = (chargeId: string, personId: string, status: string) =>
    client.seed('duesExtraStatus', `${chargeId}_${personId}`, { chargeId, personId, status, updatedBy: 'x', updatedAt: 'x' });
  client.seed('persons', 'merged', { personId: 'merged', mergedInto: 'ala@example.test' });
  client.seed('persons', 'merged-too', { personId: 'merged-too', mergedInto: 'ala@example.test' });
  client.seed('persons', 'live', { personId: 'live' });
  client.seed('members', 'ala@example.test', { email: 'ala@example.test' });
  seedStatus('namiot', 'merged', 'unpaid');
  seedStatus('wiata', 'merged', 'unpaid');
  seedStatus('wiata', 'ala@example.test', 'paid');
  seedStatus('namiot', 'merged-too', 'paid');
  seedStatus('namiot', 'live', 'paid');
  seedStatus('namiot', 'purged', 'paid');
  const expected = {
    entries: [
      { id: 'namiot_merged', accountStatusId: 'namiot_ala@example.test', status: 'unpaid', outcome: 'moved' },
      { id: 'namiot_merged-too', accountStatusId: 'namiot_ala@example.test', status: 'paid', outcome: 'dropped' },
      { id: 'wiata_merged', accountStatusId: 'wiata_ala@example.test', status: 'unpaid', outcome: 'dropped' },
    ],
    ownerless: ['namiot_purged'],
  };
  const sorted = async (apply: boolean) => {
    const { entries, ownerless } = await repairMergedExtraDues(client, apply);
    return { entries: entries.sort((a, b) => a.id.localeCompare(b.id)), ownerless };
  };
  const ids = async () => (await client.listDocs('duesExtraStatus')).map(d => d.id).sort();

  const before = await ids();
  assert.deepEqual(await sorted(false), expected);
  assert.deepEqual(await ids(), before, 'a dry run writes nothing');

  assert.deepEqual(await sorted(true), expected);
  assert.deepEqual(await ids(), ['namiot_ala@example.test', 'namiot_live', 'namiot_purged', 'wiata_ala@example.test']);
  const status = async (id: string) => (await client.getDoc<{ status: string; personId: string }>('duesExtraStatus', id));
  assert.deepEqual([(await status('namiot_ala@example.test'))?.status, (await status('namiot_ala@example.test'))?.personId], ['unpaid', 'ala@example.test']);
  assert.equal((await status('wiata_ala@example.test'))?.status, 'paid');

  assert.deepEqual(await repairMergedExtraDues(client, true), { entries: [], ownerless: ['namiot_purged'] });
});

test('repairMergedExtraDues keeps the second status when the account lost the first one during the run', async () => {
  const client = createInMemoryFirestoreClient();
  for (const personId of ['first', 'second']) {
    client.seed('persons', personId, { personId, mergedInto: 'ala@example.test' });
    client.seed('duesExtraStatus', `namiot_${personId}`, { chargeId: 'namiot', personId, status: 'paid' });
  }
  let transactions = 0;
  const interrupted: typeof client = {
    ...client,
    runTransaction: async fn => {
      transactions += 1;
      if (transactions === 2) await client.deleteDoc('duesExtraStatus', 'namiot_ala@example.test');
      return client.runTransaction(fn);
    },
  };
  await repairMergedExtraDues(interrupted, true);
  assert.equal((await client.getDoc<{ status: string }>('duesExtraStatus', 'namiot_ala@example.test'))?.status, 'paid');
});
