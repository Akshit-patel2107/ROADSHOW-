import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mapFirebaseError } from './src/lib/firebaseError';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const draftPath = path.resolve(process.cwd(), 'DRAFT_firestore.rules');
const activeRules = fs.existsSync(rulesPath)
  ? fs.readFileSync(rulesPath, 'utf-8')
  : fs.readFileSync(draftPath, 'utf-8');

const blueprint = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf-8')
);

test('Pillar 1 & Safety Net: default deny catch-all exists at top of rules', () => {
  assert.match(activeRules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('Phase 1 Coverage: every blueprint collection has a dedicated match block', () => {
  const paths = Object.keys(blueprint.firestore);
  for (const p of paths) {
    const cleanName = p.split('/').filter(Boolean)[0];
    assert.ok(
      activeRules.includes(`match /${cleanName}/`),
      `Missing match block for collection /${cleanName}/`
    );
  }
});

test('Dirty Dozen P01 & P02: self-assigned admin creation and self role escalation blocked', () => {
  assert.match(activeRules, /incoming\(\)\.role in \['ANALYST', 'VIEWER'\]/);
  assert.match(activeRules, /incoming\(\)\.role == existing\(\)\.role/);
});

test('Dirty Dozen P03: PII isolated in /private subcollection restricted to owner or admin', () => {
  assert.match(activeRules, /match \/private\/\{docId\}/);
  assert.match(activeRules, /allow get: if isValidId\(userId\) && isValidId\(docId\) && \(isOwnerUid\(userId\) \|\| isAdmin\(\)\);/);
});

test('Dirty Dozen P04: email verification strictly enforced on bootstrapped admin', () => {
  assert.match(activeRules, /request\.auth\.token\.email_verified == true/);
  assert.match(activeRules, /isBootstrappedAdmin\(\)/);
});

test('Dirty Dozen P05 & P08: strict hasOnly key allowlists and path ID hardening present', () => {
  assert.ok(activeRules.includes('data.keys().hasOnly('));
  assert.ok(activeRules.includes('isValidId(projectId)'));
  assert.ok(activeRules.includes("id.matches('^[a-zA-Z0-9_\\\\-]+$')"));
});

test('Dirty Dozen P06 & P07: ownerId match and parent project existence enforced', () => {
  assert.ok(activeRules.includes('incoming().ownerId == request.auth.uid'));
  assert.ok(activeRules.includes('isProjectOwner(incoming().projectId)'));
});

test('Dirty Dozen P09: temporal integrity enforces request.time on createdAt and updatedAt', () => {
  assert.ok(activeRules.includes('incoming().createdAt == request.time'));
  assert.ok(activeRules.includes('incoming().updatedAt == request.time'));
});

test('Dirty Dozen P10: originalConflictType is immutable on conflictEvents updates', () => {
  assert.ok(activeRules.includes('incoming().originalConflictType == existing().originalConflictType'));
});

test('Dirty Dozen P11: terminal processingJob statuses locked against non-admin updates', () => {
  assert.ok(activeRules.includes("!(existing().status in ['Completed', 'Failed', 'Cancelled'])"));
});

test('Dirty Dozen P12: auditLogs are strictly append-only (no update or delete)', () => {
  const auditSection = activeRules.slice(activeRules.indexOf('match /auditLogs/'));
  assert.match(auditSection, /allow update: if false;/);
  assert.match(auditSection, /allow delete: if false;/);
});

test('Pillar 8: no blanket allow list rules and no get()/exists() in allow list', () => {
  const listRules = activeRules.match(/allow list:[^;]+;/g) || [];
  assert.ok(listRules.length >= 10, 'Expected explicit allow list rules across collections');
  for (const rule of listRules) {
    assert.ok(!rule.includes('get('), `Cost violation: get() found in ${rule}`);
    assert.ok(!rule.includes('exists('), `Cost violation: exists() found in ${rule}`);
    assert.ok(!/allow list:\s*if\s*isSignedIn\(\)\s*;/.test(rule), `Blanket list rule found: ${rule}`);
  }
});

test('Storage rules enforce default deny, user ownership, email verification, video MIME, and size cap', () => {
  const storageRulesPath = path.resolve(process.cwd(), 'storage.rules');
  assert.ok(fs.existsSync(storageRulesPath), 'storage.rules file must exist');
  const sr = fs.readFileSync(storageRulesPath, 'utf-8');
  assert.match(sr, /service firebase\.storage/);
  assert.match(sr, /match \/\{allPaths=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  assert.match(sr, /match \/videos\/\{userId\}\/\{videoId\}/);
  assert.match(sr, /request\.auth\.uid == userId/);
  assert.match(sr, /request\.auth\.token\.email_verified == true/);
  assert.match(sr, /request\.resource\.contentType\.matches\('video\/\(mp4\|quicktime\|webm\|x-msvideo\|avi\)'\)/);
  assert.doesNotMatch(sr, /allow read, write:\s*if true/);
});

test('Firestore rules align with Storage metadata, AVI MIME type, and 4 interaction tiers', () => {
  assert.match(activeRules, /'storagePath'/);
  assert.match(activeRules, /'storageUrl'/);
  assert.match(activeRules, /'video\/x-msvideo'/);
  assert.match(activeRules, /'Observed collision candidate'/);
  assert.match(activeRules, /'Elevated trajectory conflict'/);
});

test('mapFirebaseError translates raw Storage and Firestore codes into readable UI messages', () => {
  const storagePerm = mapFirebaseError(
    { code: 'storage/unauthorized', message: 'Firebase Storage: User does not have permission to access videos/u1/v1.' },
    'videos/u1/v1'
  );
  assert.match(storagePerm.message, /Firebase Storage/i);
  assert.match(storagePerm.message, /verified email/i);
  assert.doesNotMatch(storagePerm.message, /^\{/);

  const firestorePerm = mapFirebaseError(
    { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
    'videos/v1'
  );
  assert.match(firestorePerm.message, /Firestore/i);
  assert.match(firestorePerm.message, /videos\/v1/);

  const unauth = mapFirebaseError({ code: 'storage/unauthenticated', message: 'Unauthenticated' });
  assert.match(unauth.message, /sign in again/i);

  const canceled = mapFirebaseError({ code: 'storage/canceled', message: 'Canceled' });
  assert.match(canceled.message, /cancelled/i);

  const missingBucket = mapFirebaseError(
    { code: 'storage/bucket-not-found', message: 'Bucket not found' },
    'videos/u1/v1'
  );
  assert.match(missingBucket.message, /bucket/i);
  assert.match(missingBucket.message, /storage\.rules/i);
});
