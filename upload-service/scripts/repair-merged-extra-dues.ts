import { EXTRA_STATUS_COLLECTION, extraStatusId, type ExtraStatusDoc } from '../src/dues.ts';
import { createFirestoreClient, type FirestoreLikeClient } from '../src/firestore.ts';
import type { PersonDoc } from '../src/persons.ts';

/**
 * One-off repair of extra-charge statuses that stayed under a person's old id after the person was
 * merged into an account. Each is moved to the account; where the account already has its own status
 * for that charge, the account's status stays and the old one is removed, as in a merge today.
 *
 * Statuses under an id that belongs to neither a person nor a member (left by a permanent removal)
 * are only reported.
 *
 * Shows what it would do by default; writes only with --apply. Safe to re-run:
 *   npx tsx scripts/repair-merged-extra-dues.ts [--apply]
 */

export interface RepairReport {
  moved: string[];
  dropped: string[];
  ownerless: string[];
}

export async function repairMergedExtraDues(client: FirestoreLikeClient, apply: boolean): Promise<RepairReport> {
  const [statuses, persons, members] = await Promise.all([
    client.listDocs<ExtraStatusDoc>(EXTRA_STATUS_COLLECTION),
    client.listDocs<PersonDoc>('persons'),
    client.listDocs<object>('members'),
  ]);
  const personByKey = new Map(persons.map(({ data }) => [data.personId.toLowerCase(), data]));
  const memberKeys = new Set(members.map(({ id }) => id.toLowerCase()));
  const report: RepairReport = { moved: [], dropped: [], ownerless: [] };

  for (const { id } of statuses.filter(({ data }) => personByKey.get(data.personId.toLowerCase())?.mergedInto)) {
    const outcome = await client.runTransaction(async (tx) => {
      const status = await tx.getDoc<ExtraStatusDoc>(EXTRA_STATUS_COLLECTION, id);
      const account = status && personByKey.get(status.personId.toLowerCase())?.mergedInto;
      if (!status || !account) return null;
      const targetId = extraStatusId(status.chargeId, account);
      const target = await tx.getDoc<ExtraStatusDoc>(EXTRA_STATUS_COLLECTION, targetId);
      if (apply) {
        if (!target) await tx.setDoc(EXTRA_STATUS_COLLECTION, targetId, { ...status, personId: account.toLowerCase() });
        await tx.deleteDoc(EXTRA_STATUS_COLLECTION, id);
      }
      return target ? 'dropped' : 'moved';
    });
    if (outcome) report[outcome].push(id);
  }
  for (const { id, data } of statuses) {
    const key = data.personId.toLowerCase();
    if (!personByKey.has(key) && !memberKeys.has(key)) report.ownerless.push(id);
  }
  return report;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const report = await repairMergedExtraDues(createFirestoreClient(), apply);
  console.log(apply ? 'Extra-charge status repair' : 'Extra-charge status repair (dry run, nothing written)');
  console.log(`  moved to the account: ${report.moved.length}`);
  console.log(`  removed, the account has its own status: ${report.dropped.length}`);
  console.log(`  without any owner, left untouched: ${report.ownerless.length}`);
}

if (process.argv[1] && process.argv[1].endsWith('repair-merged-extra-dues.ts')) {
  main().catch((err) => {
    console.error('Repair failed:', err);
    process.exitCode = 1;
  });
}
