import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeRwandaProvinceName } from '../src/rwanda-locations.js';

test('corrects the known NISR Eastern Province spelling typo', () => {
  assert.equal(normalizeRwandaProvinceName('Estern Province'), 'Eastern Province');
  assert.equal(normalizeRwandaProvinceName(' estern   province '), 'Eastern Province');
});

test('preserves valid Rwanda province names', () => {
  assert.equal(normalizeRwandaProvinceName('Eastern Province'), 'Eastern Province');
  assert.equal(normalizeRwandaProvinceName('City of Kigali'), 'City of Kigali');
  assert.equal(normalizeRwandaProvinceName('Northern Province'), 'Northern Province');
});
