import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCliPreviewCommand,
  buildRenderBaseFilename,
  formatSecondsToTimecode,
  formatSrt,
  getActiveCueAtRenderTime,
  inferQualityFromDimensions,
  isCaptionVisibleAtTime,
  isValidTimeRange,
  nextVersionedFilename,
  parseRangeToDuration,
  parseSrt,
  parseTimecodeToSeconds,
  resolveBackgroundTuning,
  resolveCaptionAndIntroFlags,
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

  // Clip-only caption with 3s intro delay
  const clipOnlyConfig: RenderConfig = {
    ...validConfig,
    showCaptionOnIntro: false,
    showCaptionOnClip: true,
  };
  const clipOnlyFlags = resolveCaptionAndIntroFlags(clipOnlyConfig);
  assert.equal(clipOnlyFlags.introDelayEnabled, true);
  assert.equal(clipOnlyFlags.introDurationSeconds, 3);
  assert.equal(clipOnlyFlags.showCaptionOnIntro, false);
  assert.equal(clipOnlyFlags.showCaptionOnClip, true);
  assert.equal(clipOnlyFlags.hasAnyCaption, true);
  assert.equal(clipOnlyFlags.captionStartSeconds, 3);
  assert.equal(clipOnlyFlags.captionEndSeconds, null);
  const clipOnlyCli = buildCliPreviewCommand('ep-42', clipOnlyConfig);
  assert.match(clipOnlyCli, /--no-caption-on-intro/);
  assert.match(clipOnlyCli, /--caption-on-clip/);
  assert.doesNotMatch(clipOnlyCli, /--no-intro-delay/);

  // No intro delay (0:00 immediate start) with caption on clip
  const noDelayClipCaption: RenderConfig = {
    ...validConfig,
    introDelayEnabled: false,
    showCaptionOnIntro: true,
    showCaptionOnClip: true,
  };
  const noDelayFlags = resolveCaptionAndIntroFlags(noDelayClipCaption);
  assert.equal(noDelayFlags.introDelayEnabled, false);
  assert.equal(noDelayFlags.introDurationSeconds, 0);
  assert.equal(noDelayFlags.hasAnyCaption, true);
  assert.equal(noDelayFlags.captionStartSeconds, 0);
  assert.equal(noDelayFlags.captionEndSeconds, null);
  const noDelayCli = buildCliPreviewCommand('ep-42', noDelayClipCaption);
  assert.match(noDelayCli, /--no-intro-delay/);
  assert.match(noDelayCli, /--caption-on-clip/);
  assert.doesNotMatch(noDelayCli, /--hook-at/);

  // No intro delay + clip caption off -> no hookText required
  const noDelayNoCaption: RenderConfig = {
    ...validConfig,
    introDelayEnabled: false,
    showCaptionOnIntro: true,
    showCaptionOnClip: false,
    hookText: '',
  };
  assert.deepEqual(validateBuildShortPayload(noDelayNoCaption), []);
  assert.match(buildCliPreviewCommand('ep-42', noDelayNoCaption), /--no-hook-caption/);

  // Full customization: custom intro duration, muted sound, caption timing window, subtitle offset,
  // bg blur/brightness/saturation, video X/Y offset, and custom logo coordinates
  const customConfig: RenderConfig = {
    ...validConfig,
    introDelaySeconds: 1.5,
    introSoundEnabled: false,
    captionStartSeconds: 2.0,
    captionEndSeconds: 8.5,
    subtitleOffsetSeconds: -0.5,
    bgBlurStrength: 40,
    bgBrightness: -30,
    bgSaturation: 60,
    videoScale: 120,
    videoOffsetX: -12,
    videoOffsetY: 8,
    logoPath: '_shared_assets/mark.png',
    logoPositionMode: 'custom',
    logoX: 25,
    logoY: 18,
  };
  assert.deepEqual(validateBuildShortPayload(customConfig), []);
  assert.equal(isCaptionVisibleAtTime(customConfig, 1.0), false);
  assert.equal(isCaptionVisibleAtTime(customConfig, 5.0), true);
  assert.equal(isCaptionVisibleAtTime(customConfig, 9.0), false);
  assert.deepEqual(resolveBackgroundTuning(customConfig), {
    bgBlurStrength: 40,
    bgBrightness: -30,
    bgSaturation: 60,
  });
  const cues = parseSrt(`1\n00:00:01,000 --> 00:00:03,000\nHi`);
  assert.equal(getActiveCueAtRenderTime(cues, 2.2, 1.5, -0.5)?.text, 'Hi');
  const customCli = buildCliPreviewCommand('ep-42', customConfig);
  assert.match(customCli, /--intro-duration 1\.5/);
  assert.match(customCli, /--no-intro-sound/);
  assert.match(customCli, /--caption-start 2/);
  assert.match(customCli, /--caption-end 8\.5/);
  assert.match(customCli, /--subtitle-offset -0\.5/);
  assert.match(customCli, /--bg-blur 40/);
  assert.match(customCli, /--bg-brightness -30/);
  assert.match(customCli, /--bg-saturation 60/);
  assert.match(customCli, /--video-offset-x -12/);
  assert.match(customCli, /--video-offset-y 8/);
  assert.match(customCli, /--logo-x 25/);
  assert.match(customCli, /--logo-y 18/);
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
