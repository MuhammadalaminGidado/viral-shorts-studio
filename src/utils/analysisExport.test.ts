import test from 'node:test';
import assert from 'node:assert/strict';
import type { ViralClip } from '../types/studio';
import {
  buildAnalysisExportFilename,
  buildViralMomentsPayload,
  formatViralMomentsJson,
  formatViralMomentsMarkdown,
  resolveClipTagline,
} from './analysisExport';

const SAMPLE_CLIPS: ViralClip[] = [
  {
    id: 'clip-2',
    rank: 2,
    title: 'Retention beats vanity metrics',
    tagline: 'Why obsessed founders ignore downloads and track week-four returns instead.',
    range: '08:12-08:49',
    duration: 37,
    viralScore: 88,
    hookMechanism: 'Contrarian claim that flips conventional startup advice.',
    hookCaption: 'Stop tracking DAU today',
    transcriptExcerpt: 'Downloads lie when users vanish after day three.',
  },
  {
    id: 'clip-1',
    rank: 1,
    title: 'Raising $10M slowed us down',
    tagline: 'The counterintuitive reason their biggest funding round nearly killed product velocity.',
    range: '02:05-02:44',
    duration: 39,
    viralScore: 95,
    hookMechanism: 'High-stakes confession creates an immediate curiosity gap.',
    hookCaption: 'Our $10M round broke us',
  },
];

test('resolveClipTagline uses dedicated tagline and falls back gracefully', () => {
  assert.equal(resolveClipTagline(SAMPLE_CLIPS[1]), SAMPLE_CLIPS[1].tagline);
  assert.equal(
    resolveClipTagline({ title: 'Clip Title', hookCaption: 'Short hook', tagline: '' }),
    'Short hook'
  );
  assert.equal(resolveClipTagline({ title: 'Clip Title', hookCaption: '' }), 'Clip Title');
});

test('buildViralMomentsPayload and formatViralMomentsJson sort by rank and include tagline and range', () => {
  const fixedTs = '2026-12-21T16:45:00.000Z';
  const payload = buildViralMomentsPayload('Founder Episode 12', SAMPLE_CLIPS, fixedTs);
  assert.equal(payload.totalMoments, 2);
  assert.equal(payload.moments[0].rank, 1);
  assert.equal(payload.moments[0].tagline, SAMPLE_CLIPS[1].tagline);
  assert.equal(payload.moments[0].range, '02:05-02:44');
  assert.equal(payload.moments[0].hookCaption, 'Our $10M round broke us');

  const json = JSON.parse(formatViralMomentsJson('Founder Episode 12', SAMPLE_CLIPS, fixedTs));
  assert.equal(json.projectTitle, 'Founder Episode 12');
  assert.equal(json.generatedAt, fixedTs);
  assert.equal(json.moments.length, 2);
  assert.equal(json.moments[1].range, '08:12-08:49');
});

test('formatViralMomentsMarkdown includes rank, title, tagline, range, hook, and score', () => {
  const md = formatViralMomentsMarkdown(
    'Founder Episode 12',
    SAMPLE_CLIPS,
    '2026-12-21T16:45:00.000Z'
  );
  assert.match(md, /# Viral Moments — Founder Episode 12/);
  assert.match(md, /## #1 — Raising \$10M slowed us down/);
  assert.match(md, /\*\*Timestamp range:\*\* `02:05-02:44` \(39s\)/);
  assert.match(md, /\*\*Tagline:\*\* The counterintuitive reason/);
  assert.match(md, /\*\*3\.0s still intro hook:\*\* "Our \$10M round broke us"/);
  assert.match(md, /\*\*Viral score:\*\* 95\/100/);
});

test('buildAnalysisExportFilename produces clean safe filenames', () => {
  assert.equal(
    buildAnalysisExportFilename('My Episode #12!', 'transcript'),
    'my-episode-12_transcript.txt'
  );
  assert.equal(
    buildAnalysisExportFilename('My Episode #12!', 'moments-json'),
    'my-episode-12_viral_moments.json'
  );
  assert.equal(
    buildAnalysisExportFilename('My Episode #12!', 'moments-md'),
    'my-episode-12_viral_moments.md'
  );
});
