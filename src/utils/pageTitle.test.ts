import assert from 'node:assert/strict';
import test from 'node:test';
import { formatPageTitle } from './pageTitle.ts';

test('formatPageTitle formats tab and app name when no project is selected', () => {
  assert.equal(formatPageTitle('source'), 'Source — Viral Shorts Studio');
  assert.equal(formatPageTitle('analysis', ''), 'Analysis — Viral Shorts Studio');
  assert.equal(formatPageTitle('outputs', null), 'Outputs — Viral Shorts Studio');
});

test('formatPageTitle includes active project name and active tab', () => {
  assert.equal(
    formatPageTitle('studio', 'Ep. 42 Capital'),
    'Studio · Ep. 42 Capital — Viral Shorts Studio'
  );
  assert.equal(
    formatPageTitle('assets', '  Launch Keynote  '),
    'Assets · Launch Keynote — Viral Shorts Studio'
  );
});

test('formatPageTitle truncates very long project titles cleanly', () => {
  const longTitle = 'A Very Long Podcast Episode Title That Exceeds Reasonable Browser Tab Width';
  const result = formatPageTitle('analysis', longTitle);
  assert.ok(result.startsWith('Analysis · '));
  assert.ok(result.endsWith(' — Viral Shorts Studio'));
  assert.ok(result.includes('…'));
});
