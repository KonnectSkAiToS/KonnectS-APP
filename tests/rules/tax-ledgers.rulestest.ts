import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, getDocs, collection, setDoc, updateDoc } from 'firebase/firestore';

// Tax records are written only by the payment server (Admin SDK, which skips rules).
// Sellers read their own statements and transactions; company, payroll and archive
// records are admins only.

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-konnects',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'admins', 'boss'), { role: 'admin' });
    await setDoc(doc(db, 'transactions', 't1'), { userId: 'sam', amount: 100 });
    await setDoc(doc(db, 'taxStatements', 'sam', 'years', '2026-27'), { grossPence: 1000 });
    await setDoc(doc(db, 'company_tax_ledger', '2026-05'), { platformFeePence: 50 });
    await setDoc(doc(db, 'employee_payroll_ledger', 'emp1', 'periods', '2026-05'), { grossPayPence: 250000 });
    await setDoc(doc(db, 'taxArchives', 'a1'), { kind: 'company_tax_summary' });
  });
});

const as = (uid: string, claims: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, { email: `${uid}@example.com`, ...claims }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const guest = () => env.authenticatedContext('guest1', { firebase: { sign_in_provider: 'anonymous' } }).firestore();

describe('seller tax records', () => {
  it('the owner reads their own statement and transaction', async () => {
    await assertSucceeds(getDoc(doc(as('sam'), 'taxStatements', 'sam', 'years', '2026-27')));
    await assertSucceeds(getDoc(doc(as('sam'), 'transactions', 't1')));
  });
  it('nobody else does, signed in or not', async () => {
    await assertFails(getDoc(doc(as('eve'), 'taxStatements', 'sam', 'years', '2026-27')));
    await assertFails(getDoc(doc(as('eve'), 'transactions', 't1')));
    await assertFails(getDoc(doc(anon(), 'transactions', 't1')));
    await assertFails(getDoc(doc(guest(), 'taxStatements', 'sam', 'years', '2026-27')));
  });
  it('admins can read them', async () => {
    await assertSucceeds(getDoc(doc(as('boss'), 'taxStatements', 'sam', 'years', '2026-27')));
    await assertSucceeds(getDoc(doc(as('claimed', { admin: true }), 'transactions', 't1')));
  });
  it('nobody can write them from the app, not even the owner or an admin', async () => {
    await assertFails(setDoc(doc(as('sam'), 'taxStatements', 'sam', 'years', '2026-27'), { grossPence: 0 }));
    await assertFails(updateDoc(doc(as('sam'), 'transactions', 't1'), { amount: 1 }));
    await assertFails(setDoc(doc(as('sam'), 'transactions', 't2'), { userId: 'sam', amount: 5 }));
    await assertFails(deleteDoc(doc(as('boss'), 'transactions', 't1')));
  });
});

describe('company, payroll and archive records', () => {
  const paths = [
    ['company_tax_ledger', '2026-05'],
    ['employee_payroll_ledger', 'emp1', 'periods', '2026-05'],
    ['taxArchives', 'a1'],
  ] as const;

  it('only admins can read them', async () => {
    for (const p of paths) {
      await assertSucceeds(getDoc(doc(as('boss'), p[0], ...p.slice(1))));
      await assertFails(getDoc(doc(as('sam'), p[0], ...p.slice(1))));
      await assertFails(getDoc(doc(as('emp1'), p[0], ...p.slice(1))));
    }
    await assertFails(getDocs(collection(as('sam'), 'taxArchives')));
    await assertSucceeds(getDocs(collection(as('boss'), 'taxArchives')));
  });
  it('nobody can write them from the app', async () => {
    for (const p of paths) {
      await assertFails(setDoc(doc(as('boss'), p[0], ...p.slice(1)), { x: 1 }));
      await assertFails(deleteDoc(doc(as('boss'), p[0], ...p.slice(1))));
    }
  });
});
