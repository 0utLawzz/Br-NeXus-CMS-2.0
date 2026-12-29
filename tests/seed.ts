import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { initializeApp } from 'firebase/app';
import {
  connectFirestoreEmulator,
  getFirestore,
  getDoc,
  doc,
  setDoc,
  getDocs,
  collection,
  terminate,
} from 'firebase/firestore';
import { seedPortfolio } from '../src/lib/seedPortfolio';

const projectId = 'demo-nexus';
const port = 8092;
const email = readFileSync('firestore.rules', 'utf8').match(/email.lower\(\) == '([^']+)'/)![1];
const profile = { uid: 'test-admin', displayName: 'Test Admin', email };
function client(uid: string, verified: boolean, address = email) {
  const db = getFirestore(initializeApp({ projectId }, uid));
  connectFirestoreEmulator(db, '127.0.0.1', port, {
    mockUserToken: { sub: uid, email: address, email_verified: verified },
  });
  return db;
}
const db = client(profile.uid, true);
const denied = client('unverified', false);
const marker = client('marker-admin', true, 'marker@example.com');
try {
  const reset = await fetch(
    'http://127.0.0.1:' + port + '/emulator/v1/projects/demo-nexus/databases/(default)/documents',
    { method: 'DELETE' },
  );
  assert.ok(reset.ok);
  await assert.rejects(seedPortfolio(denied, { ...profile, uid: 'unverified' }), /failed at clients/);
  const workspace = doc(db, 'settings', 'workspace');
  await setDoc(workspace, {
    firmName: 'Test Firm',
    currency: 'PKR',
    defaultS1Fee: 999,
    defaultS2Fee: 1,
    defaultS3Fee: 1,
    defaultS4Fee: 1,
    defaultDeliveryFee: 1,
    updatedAt: new Date().toISOString(),
  });
  await seedPortfolio(db, profile);
  const ref = doc(db, 'clients', 'CLI-SAMPLE-01');
  const original = (await getDoc(ref)).data()!;
  assert.ok(!('id' in original));
  await assert.rejects(setDoc(doc(db, 'clients', 'CLI-SAMPLE-BAD'), { ...original, id: 'CLI-SAMPLE-BAD' }), {
    code: 'permission-denied',
  });
  await seedPortfolio(db, profile);
  assert.deepEqual((await getDoc(ref)).data(), original);
  assert.equal((await getDoc(workspace)).get('defaultS1Fee'), 999);
  assert.equal((await getDoc(workspace)).get('demoSeeded'), true);
  const sample = doc(db, 'cases', 'CASE-SAMPLE-01');
  const first = (await getDoc(sample)).data()!;
  await setDoc(sample, { ...first, city: 'Test city' });
  for (const change of [
    { city: 42 },
    { city: null },
    { city: 'x'.repeat(101) },
    { recFee: 1 },
    { s1Paid: -1 },
    { extra: true },
  ]) {
    await assert.rejects(setDoc(sample, { ...first, ...change }), { code: 'permission-denied' });
  }
  const expected = {
    clients: 3,
    agents: 2,
    cases: 8,
    ledger: 10,
    oppositions: 2,
    journals: 2,
    documents: 2,
    auditLogs: 1,
  };
  for (const [name, size] of Object.entries(expected)) {
    const count = (await getDocs(collection(db, name))).size;
    console.log(name, count);
    assert.equal(count, size);
  }
  assert.ok(
    (
      await fetch(
        'http://127.0.0.1:' + port + '/emulator/v1/projects/demo-nexus/databases/(default)/documents',
        { method: 'DELETE' },
      )
    ).ok,
  );
  await seedPortfolio(db, profile);
  assert.equal((await getDoc(workspace)).get('demoSeeded'), true);
  await setDoc(doc(db, 'admins', 'marker-admin'), { active: true });
  await setDoc(doc(marker, 'cases', 'CASE-MARKER'), { ...first, ownerId: 'marker-admin' });
} finally {
  await Promise.all([terminate(db), terminate(denied), terminate(marker)]);
}
