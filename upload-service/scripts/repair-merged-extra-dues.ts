import { EXTRA_STATUS_COLLECTION, extraStatusId, type DuesStatus, type ExtraStatusDoc } from '../src/dues.ts';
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

export interface RepairEntry {
  id: string;
  /** The document that holds the account's status for the same charge. */
  accountStatusId: string;
  status: DuesStatus;
  /** `dropped`: the account has its own status, so this one is removed. */
  outcome: 'moved' | 'dropped';
}

export interface RepairReport {
  entries: RepairEntry[];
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
  const report: RepairReport = { entries: [], ownerless: [] };
  // Two people merged into one account can both have a status for a charge. Only the first moves.
  // A dry run writes nothing, so it has to remember that; --apply trusts only what is stored.
  const claimed = new Set<string>();

  for (const { id, data } of statuses) {
    const key = data.personId.toLowerCase();
    const person = personByKey.get(key);
    if (!person && !memberKeys.has(key)) report.ownerless.push(id);
    const account = person?.mergedInto;
    if (!account) continue;

    const accountStatusId = extraStatusId(data.chargeId, account);
    const entry = await client.runTransaction(async (tx): Promise<RepairEntry | null> => {
      const current = await tx.getDoc<ExtraStatusDoc>(EXTRA_STATUS_COLLECTION, id);
      const accountStatus = await tx.getDoc<ExtraStatusDoc>(EXTRA_STATUS_COLLECTION, accountStatusId);
      if (!current) return null;
      const outcome = accountStatus || (!apply && claimed.has(accountStatusId)) ? 'dropped' : 'moved';
      if (apply) {
        if (outcome === 'moved') await tx.setDoc(EXTRA_STATUS_COLLECTION, accountStatusId, { ...current, personId: account.toLowerCase() });
        await tx.deleteDoc(EXTRA_STATUS_COLLECTION, id);
      }
      return { id, accountStatusId, status: current.status, outcome };
    });
    if (!entry) continue;
    claimed.add(accountStatusId);
    report.entries.push(entry);
  }
  return report;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const report = await repairMergedExtraDues(createFirestoreClient(), apply);
  console.log(apply ? 'Extra-charge status repair' : 'Extra-charge status repair (dry run, nothing written)');
  for (const { id, accountStatusId, status, outcome } of report.entries) {
    console.log(outcome === 'moved'
      ? `  move ${id} (${status}) to ${accountStatusId}`
      : `  remove ${id} (${status}): ${accountStatusId} stays`);
  }
  for (const id of report.ownerless) console.log(`  no owner, left untouched: ${id}`);
  if (!report.entries.length) console.log('  nothing to repair.');
}

if (process.argv[1] && process.argv[1].endsWith('repair-merged-extra-dues.ts')) {
  main().catch((err) => {
    console.error('Repair failed:', err);
    process.exitCode = 1;
  });
}
