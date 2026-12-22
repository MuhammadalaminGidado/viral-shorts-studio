import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCliPreviewCommand,
  buildRenderBaseFilename,
  formatSecondsToTimecode,
  formatSrt,
  getActiveCueAtRenderTime,
  inferQualityFromDimensions,
  isValidTimeRange,
  nextVersionedFilename,
  parseRangeToDuration,
  parseSrt,
  parseTimecodeToSeconds,
  sanitizeVideoFilename,
  shiftSrtCues,
  slugifyProjectName,
  validateBuildShortPayload,
} from './timecode';
import type { RenderConfig } from '../types/studio';

test('inferQualityFromDimensions and sanitizeVideoFilename map local videos accurately', () => {
  assert.equal(inferQualityFromDimensions(3840, 2160), '4k');
  assert.equal(inferQualityFromDimensions(2560, 1440), '2k');
  assert.equal(inferQualityFromDimensions(1920, 1080), '1080p');
  assert.equal(inferQualityFromDimensions(1280, 720), '720p');
  assert.equal(sanitizeVideoFilename('my raw clip.mov'), 'my_raw_clip.mov');
  assert.equal(sanitizeVideoFilename('interview cut'), 'interview_cut.mp4');
});

test('slugifyProjectName normalizes titles into clean folder slugs', () => {
  assert.equal(slugifyProjectName('Founder Podcast Ep. 42!'), 'founder-podcast-ep-42');
  assert.equal(slugifyProjectName('   '), 'untitled-project');
});

test('timecode parsing and range duration math', () => {
  assert.equal(parseTimecodeToSeconds('04:15'), 255);
  assert.equal(parseTimecodeToSeconds('1:02:05'), 3725);
  assert.equal(formatSecondsToTimecode(255), '04:15');
  assert.equal(parseRangeToDuration('04:15-04:52'), 37);
  assert.equal(isValidTimeRange('04:15-04:52'), true);
  assert.equal(isValidTimeRange('04:52-04:15'), false);
});

test('SRT parsing, formatting, and +3.0s intro shift', () => {
  const raw = `1
00:00:00,000 --> 00:00:02,400
Nobody talks about this

2
00:00:02,400 --> 00:00:04,900
until they burn out`;

  const cues = parseSrt(raw);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Nobody talks about this');

  const shifted = shiftSrtCues(cues, 3.0);
  assert.equal(shifted[0].startTime, '00:00:03,000');
  assert.equal(shifted[0].endTime, '00:00:05,400');

  const reserialized = formatSrt(cues);
  assert.match(reserialized, /00:00:00,000 --> 00:00:02,400/);
});

test('getActiveCueAtRenderTime respects 3.0s still intro window', () => {
  const cues = parseSrt(`1\n00:00:00,000 --> 00:00:02,500\nFirst line`);
  assert.equal(getActiveCueAtRenderTime(cues, 1.5), null);
  assert.equal(getActiveCueAtRenderTime(cues, 3.5)?.text, 'First line');
  assert.equal(getActiveCueAtRenderTime(cues, 6.0), null);
});

test('validateBuildShortPayload and buildCliPreviewCommand handle text styling and positioning', () => {
  const validConfig: RenderConfig = {
    sourceVideoId: 'src-1',
    sourcePath: 'source/ep42.mp4',
    range: '04:15-04:48',
    quality: '1080p',
    hookText: 'Why 90% of teams quit early',
    introMode: 'timestamp',
    hookAt: '04:20',
    bgMode: 'blur',
    bgColor: '#09090b',
    font: 'Montserrat',
    fontSize: 64,
    captionMarginTop: 120,
    fontWeight: 'black',
    fontItalic: true,
    textCase: 'uppercase',
    textColor: '#FACC15',
    outlineColor: '#000000',
    outlineWidth: 4,
    captionBgStyle: 'shadow',
    captionAlignment: 2,
    captionMarginX: 64,
    hookPosition: 'top',
    srtContent: '',
    logoPos: 'bottom-center',
    logoWidth: 260,
    logoOpacity: 0.95,
    overlays: [],
    bgmDb: -21,
    youtubeTitle: 'Why Teams Quit Early',
    youtubeDescription: 'Full clip breakdown.',
    hashtags: ['#Shorts'],
  };

  assert.deepEqual(validateBuildShortPayload(validConfig), []);
  const cli = buildCliPreviewCommand('ep-42', validConfig);
  assert.match(cli, /--font "Montserrat"/);
  assert.match(cli, /--caption-align 2/);
  assert.match(cli, /--hook-pos top/);
  assert.match(cli, /--text-case uppercase/);

  const broken = {
    ...validConfig,
    range: '05:00-04:00',
    hookText: '',
    bgMode: 'solid' as const,
    bgColor: 'badhex',
    textColor: 'nope',
  };
  const errors = validateBuildShortPayload(broken);
  assert.equal(errors.length, 4);

  const toggledOffConfig: RenderConfig = {
    ...validConfig,
    hookText: '',
    showHookCaption: false,
    showSubtitles: false,
  };
  assert.deepEqual(validateBuildShortPayload(toggledOffConfig), []);
  const offCli = buildCliPreviewCommand('ep-42', toggledOffConfig);
  assert.match(offCli, /--no-hook-caption/);
  assert.match(offCli, /--no-subtitles/);
  assert.doesNotMatch(offCli, /--hook-text/);
  assert.doesNotMatch(offCli, /--permanent-hook-caption/);

  const permanentCli = buildCliPreviewCommand('ep-42', {
    ...validConfig,
    permanentHookCaption: true,
    videoScale: 80,
    videoOffsetY: -10,
  });
  assert.match(permanentCli, /--permanent-hook-caption/);
  assert.match(permanentCli, /--video-scale 80/);
  assert.match(permanentCli, /--video-offset-y -10/);

  const badScaleErrors = validateBuildShortPayload({
    ...validConfig,
    videoScale: 250,
  });
  assert.equal(badScaleErrors.length, 1);
});

test('nextVersionedFilename appends (1) and increments strictly without overwriting old videos', () => {
  const base = buildRenderBaseFilename({
    youtubeTitle: 'Why Teams Quit Early',
    quality: '1080p',
    sourcePath: 'source/ep42.mp4',
  });
  assert.equal(base, 'why-teams-quit-early_1080p.mp4');

  // First new render always gets (1)
  assert.equal(nextVersionedFilename(base, []), 'why-teams-quit-early_1080p (1).mp4');

  // Existing unversioned legacy file is left untouched; new render gets (1)
  assert.equal(
    nextVersionedFilename(base, ['why-teams-quit-early_1080p.mp4']),
    'why-teams-quit-early_1080p (1).mp4'
  );

  // Subsequent renders increment (2), (3), jumping past any gaps
  assert.equal(
    nextVersionedFilename(base, [
      'why-teams-quit-early_1080p (1).mp4',
      'why-teams-quit-early_1080p (2).mp4',
    ]),
    'why-teams-quit-early_1080p (3).mp4'
  );
  assert.equal(
    nextVersionedFilename(base, [
      'why-teams-quit-early_1080p (1).mp4',
      'why-teams-quit-early_1080p (4).mp4',
    ]),
    'why-teams-quit-early_1080p (5).mp4'
  );

  // Already-versioned input does not double-append (1) (1)
  assert.equal(
    nextVersionedFilename('why-teams-quit-early_1080p (1).mp4', [
      'why-teams-quit-early_1080p (1).mp4',
    ]),
    'why-teams-quit-early_1080p (2).mp4'
  );
});
