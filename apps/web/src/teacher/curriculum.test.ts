import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLASS_LEVELS,
  getAllSubjects,
  getSubjectsForClass,
  isOLevel,
  normalizeSubjectForClass
} from './curriculum';

test('CLASS_LEVELS covers S1 through S6', () => {
  assert.deepEqual([...CLASS_LEVELS], ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']);
});

test('isOLevel distinguishes S1-S3 from S4-S6', () => {
  assert.equal(isOLevel('S1'), true);
  assert.equal(isOLevel('s3'), true);
  assert.equal(isOLevel('S4'), false);
  assert.equal(isOLevel('S6'), false);
});

test('getSubjectsForClass returns full REB subjects beyond Biology', () => {
  const oLevel = getSubjectsForClass('S2');
  assert.ok(oLevel.includes('Mathematics'));
  assert.ok(oLevel.includes('Physics'));
  assert.ok(oLevel.includes('Chemistry'));
  assert.ok(oLevel.includes('Biology and Health Sciences'));
  assert.ok(oLevel.includes('Kinyarwanda'));
  assert.ok(oLevel.includes('History and Citizenship'));
  assert.ok(oLevel.length >= 15);

  const aLevel = getSubjectsForClass('S5');
  assert.ok(aLevel.includes('Biology'));
  assert.ok(aLevel.includes('Subsidiary Mathematics'));
  assert.ok(aLevel.includes('Computer Science'));
  assert.ok(aLevel.includes('Economics'));
  assert.ok(aLevel.includes('General Studies and Communication Skills'));
  assert.ok(aLevel.length >= 18);
});

test('getAllSubjects deduplicates overlapping subjects', () => {
  const all = getAllSubjects();
  assert.equal(new Set(all).size, all.length);
  assert.ok(all.includes('Mathematics'));
  assert.ok(all.includes('Biology'));
  assert.ok(all.includes('Biology and Health Sciences'));
});

test('normalizeSubjectForClass maps between O-Level and A-Level names cleanly', () => {
  assert.equal(normalizeSubjectForClass('Biology', 'S1'), 'Biology and Health Sciences');
  assert.equal(normalizeSubjectForClass('Biology and Health Sciences', 'S4'), 'Biology');
  assert.equal(normalizeSubjectForClass('History', 'S3'), 'History and Citizenship');
  assert.equal(normalizeSubjectForClass('Geography and Environment', 'S6'), 'Geography');
  assert.equal(normalizeSubjectForClass('Mathematics', 'S1'), 'Mathematics');
  assert.equal(normalizeSubjectForClass('Robotics', 'S4'), 'Robotics');
});
