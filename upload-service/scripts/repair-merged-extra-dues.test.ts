import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInMemoryFirestoreClient } from '../src/firestore.ts';
import { repairMergedExtraDues } from './repair-merged-extra-dues.ts';

test('repairMergedExtraDues moves statuses of merged people to their account, and writes only when applied', async () => {
  const client = createInMemoryFirestoreClient();
  const seedStatus = (chargeId: string, personId: string, status: string) =>
    client.seed('duesExtraStatus', `${chargeId}_${personId}`, { chargeId, personId, status, updatedBy: 'x', updatedAt: 'x' });
  client.seed('persons', 'merged', { personId: 'merged', mergedInto: 'ala@example.test' });
  client.seed('persons', 'live', { personId: 'live' });
  client.seed('members', 'ala@example.test', { email: 'ala@example.test' });
  seedStatus('namiot', 'merged', 'unpaid');
  seedStatus('wiata', 'merged', 'unpaid');
  seedStatus('wiata', 'ala@example.test', 'paid');
  seedStatus('namiot', 'live', 'paid');
  seedStatus('namiot', 'purged', 'paid');
  const expected = { moved: ['namiot_merged'], dropped: ['wiata_merged'], ownerless: ['namiot_purged'] };
  const ids = async () => (await client.listDocs('duesExtraStatus')).map(d => d.id).sort();

  const before = await ids();
  assert.deepEqual(await repairMergedExtraDues(client, false), expected);
  assert.deepEqual(await ids(), before, 'a dry run writes nothing');

  assert.deepEqual(await repairMergedExtraDues(client, true), expected);
  assert.deepEqual(await ids(), ['namiot_ala@example.test', 'namiot_live', 'namiot_purged', 'wiata_ala@example.test']);
  const status = async (id: string) => (await client.getDoc<{ status: string; personId: string }>('duesExtraStatus', id));
  assert.deepEqual([(await status('namiot_ala@example.test'))?.status, (await status('namiot_ala@example.test'))?.personId], ['unpaid', 'ala@example.test']);
  assert.equal((await status('wiata_ala@example.test'))?.status, 'paid');

  assert.deepEqual(await repairMergedExtraDues(client, true), { moved: [], dropped: [], ownerless: ['namiot_purged'] });
});
