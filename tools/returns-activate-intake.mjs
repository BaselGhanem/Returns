#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { decodeSalesMapping } from '../shared-sales-mapping.mjs';
import { prepareSparkRollout } from '../staging/spark-rollout-plan.mjs';
import { makeCompactProvision, provisionCatalogPage } from '../staging/returns-team-catalog-provision.mjs';
import { readReturnsCatalogInput, adminReturnsCatalogStore } from '../staging/returns-team-firestore-store.mjs';

const gatePath = `returns_team_control/current`;
const mappingPath = `returns_settings/sales_mapping`;
const roles = [`representative`, `supervisor`, `returns_manager`, `market_manager`, `finance`];
const scoped = role => roles.slice(0, 2).includes(role);
const normalize = value => String(value ?? ``).trim().toLocaleLowerCase(`ar`).replace(/\s+/g, ` `);

function requireCondition(condition, code) {
  if (!condition) throw new Error(code);
}

export function checkTeam(access, identities, scopes, mapping) {
  const enabled = scopes.docs.filter(snapshot => snapshot.data().enabled === true);
  const team = roles.map(role => {
    const profiles = access.docs.filter(snapshot =>
      snapshot.data().active === true && snapshot.data().role === role);
    requireCondition(profiles.length === 1, `expected-one-active-${role}`);
    const account = profiles[0];
    const proof = identities.docs.find(snapshot => snapshot.id === account.id)?.data();
    requireCondition(proof?.role === role && /^[-_a-zA-Z0-9]{1,128}$/.test(proof.uid ?? ``),
      `missing-confirmed-google-account-${role}`);
    const scope = enabled.find(snapshot => snapshot.id === account.id)?.data();
    if (scoped(role)) {
      requireCondition(scope?.role === role && Boolean(scope.scopeKey), `missing-approved-scope-${role}`);
    }
    return { email: account.id, role, uid: proof.uid, scopeKey: scope?.scopeKey ?? `` };
  });
  requireCondition(enabled.length === 2 && new Set(team.map(actor => actor.uid)).size === team.length,
    `unexpected-enabled-scope-or-shared-account`);
  requireCondition(mapping.pairs.some(([rep, supervisor]) =>
    normalize(rep) === team[0].scopeKey && normalize(supervisor) === team[1].scopeKey),
    `team-not-in-approved-mapping`);
  return team;
}

export async function activateIntake(db, approval) {
  const revision = typeof approval === `string` ? approval : undefined;
  const expectedCounts = typeof approval === `object` && approval !== null ? approval : undefined;
  requireCondition(approval === undefined || /^[a-f0-9]{64}$/.test(revision ?? ``)
    || (expectedCounts && [expectedCounts.pharmacies, expectedCounts.batches].every(
      value => Number.isSafeInteger(value) && value > 0)), `invalid-activation-approval`);
  const gate = db.doc(gatePath);
  const mapping = db.doc(mappingPath);
  const access = db.collection(`returns_access`);
  const identities = db.collection(`returns_approval_identities`);
  const scopes = db.collection(`returns_team_scopes`);
  const [gateDoc, mappingDoc, accessDocs, identityDocs, scopeDocs] = await Promise.all([
    gate.get(), mapping.get(), access.get(), identities.get(), scopes.get()
  ]);
  requireCondition(gateDoc.data()?.enabled !== true, `intake-already-open`);
  const directory = decodeSalesMapping(mappingDoc.data());
  const team = checkTeam(accessDocs, identityDocs, scopeDocs, directory);
  const catalog = await readReturnsCatalogInput(db);
  const plan = makeCompactProvision(prepareSparkRollout(catalog, { coveredOnly: true }), catalog.revisions);
  requireCondition(plan.writes.length > 0 && plan.writes.length <= 9000, `catalog-outside-one-team-budget`);
  requireCondition(!revision || revision === plan.revision, `approved-plan-revision-changed`);
  requireCondition(!expectedCounts || (expectedCounts.pharmacies === plan.count.pharmacies
    && expectedCounts.batches === plan.count.batches), `approved-catalog-count-changed`);

  // Use the preparation checks, but reject missing documents instead of creating any.
  const store = adminReturnsCatalogStore(db, { mappingRevision: directory.revision });
  const verifyOnly = {
    transaction: run => store.transaction(tx => run({
      ...tx,
      createExclusive() { throw new Error(`prepared-catalog-document-missing`); }
    }))
  };
  let after = 0;
  while (after !== null) {
    const progress = await provisionCatalogPage(plan, verifyOnly, { after, limit: 80 });
    after = progress.next;
  }
  const report = {
    ready: true, intakeOpen: false, schemaVersion: 2, planRevision: plan.revision,
    pharmacies: plan.count.pharmacies, batches: plan.count.batches, documents: plan.writes.length
  };
  if (!approval) return report;

  const imports = db.collection(`returns_imports`).where(`status`, `==`, `completed`);
  const ledgerQueries = [`spark_batch_ledger`, `spark_finance_ledger`, `team_batch_ledger`, `team_finance_ledger`]
    .map(collection => db.collection(collection).limit(1));
  const catalogQueries = [
    [`team_pharmacy_assignments`, plan.count.pharmacies],
    [`team_stock_pages`, plan.count.stockPages],
    [`team_finance_pages`, plan.count.financePages]
  ];
  await db.runTransaction(async tx => {
    const [switchDoc, pilot, latestMapping] = await tx.getAll(gate, db.doc(`returns_workflow_control/single_trial`), mapping);
    const [latestAccess, latestIdentities, latestScopes, latestImports, ledgers, catalogCounts] = await Promise.all([
      tx.get(access), tx.get(identities), tx.get(scopes), tx.get(imports),
      Promise.all([...ledgerQueries, db.collectionGroup(`reservations`).limit(1),
        db.collectionGroup(`charges`).limit(1)].map(query => tx.get(query))),
      Promise.all(catalogQueries.map(async ([collection, expected]) =>
        (await tx.get(db.collection(collection).select().limit(expected + 1))).size === expected))
    ]);
    requireCondition(switchDoc.data()?.enabled !== true, `intake-already-open`);
    requireCondition(pilot.data()?.enabled !== true || pilot.data().expiresAt?.toMillis?.() <= Date.now(),
      `single-trial-still-open`);
    requireCondition(ledgers.every(snapshot => snapshot.empty), `existing-ledger-needs-reconciliation`);
    requireCondition(catalogCounts.every(Boolean), `production-catalog-count-changed`);
    requireCondition(latestMapping.updateTime?.isEqual(mappingDoc.updateTime), `approved-mapping-changed`);
    const latestTeam = checkTeam(latestAccess, latestIdentities, latestScopes, directory);
    requireCondition(isDeepStrictEqual(latestTeam, team), `confirmed-team-changed`);
    const latestSource = latestImports.docs.map(snapshot => ({
      id: snapshot.id, documents: snapshot.data().documents, records: snapshot.data().records,
      completedAtMs: snapshot.data().completedAt?.toMillis?.()
    })).sort((a, b) => a.id.localeCompare(b.id));
    requireCondition(isDeepStrictEqual(latestSource, plan.source), `approved-sales-changed`);
    tx.set(gate, { enabled: true, schemaVersion: 2, catalogRevision: plan.revision }, { merge: true });
  });
  const applied = (await gate.get()).data();
  requireCondition(applied?.enabled === true && applied.schemaVersion === 2 && applied.catalogRevision === plan.revision,
    `intake-activation-readback-failed`);
  return { ...report, intakeOpen: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const target = args[0]?.match(/^--project=(dad-returns|demo-returns)$/)?.[1];
    const revision = args[1]?.match(/^--activate=([a-f0-9]{64})$/)?.[1];
    const counts = args[1]?.match(/^--activate-verified=([1-9]\d*):([1-9]\d*)$/);
    const approval = counts ? { pharmacies: Number(counts[1]), batches: Number(counts[2]) } : revision;
    requireCondition(target && args.length <= 2 && (args.length === 1 || approval)
      && Boolean(process.env.FIRESTORE_EMULATOR_HOST) === (target === `demo-returns`), `invalid-target-or-arguments`);
    const { applicationDefault, initializeApp } = await import(`firebase-admin/app`);
    const { getFirestore } = await import(`firebase-admin/firestore`);
    const app = initializeApp(target === `demo-returns` ? { projectId: target } :
      { projectId: target, credential: applicationDefault() });
    console.log(JSON.stringify(await activateIntake(getFirestore(app), approval), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ error: error.code === 8 ? `firestore-quota-exceeded` : error.code ?? error.message }));
    process.exitCode = 1;
  }
}
