// Which browsers are told that they may delete the workspace by themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storageAdvice } from '../../v3/dist/storagenotice.js';

const apple = { vendor: 'Apple Computer, Inc.', touchPoints: 0, installed: false };

test('Safari on a Mac: visit weekly and keep a backup, with no Home Screen step', () => {
  const a = storageAdvice(apple);
  assert.match(a.text, /7 days of use without a visit.*once a week.*encrypted backup/);
  assert.doesNotMatch(a.text, /Home Screen/);
});
test('iPhone and iPad: Home Screen, and how to move data that is already entered', () => {
  const a = storageAdvice({ ...apple, touchPoints: 5 });
  assert.match(a.title, /Home Screen/);
  assert.match(a.text, /starts empty there.*download a backup here first and restore it there/);
});
test('nothing for an installed app or for other engines', () => {
  assert.equal(storageAdvice({ ...apple, touchPoints: 5, installed: true }), null);
  assert.equal(storageAdvice({ ...apple, vendor: 'Google Inc.', touchPoints: 5 }), null);
  assert.equal(storageAdvice({ ...apple, vendor: '' }), null);
  assert.equal(storageAdvice({ touchPoints: 5, installed: false }), null);
});
