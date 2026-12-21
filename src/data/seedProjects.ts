import type { AssetItem, ProjectData } from '../types/studio';

export const GENERATED_IMAGES = {
  podcastThumb: '/src/assets/images/project_podcast_thumb_1797514099211.jpg',
  keynoteThumb: '/src/assets/images/project_keynote_thumb_1797514098571.jpg',
  shortFounders: '/src/assets/images/short_thumb_founders_1797514097652.jpg',
  bgObsidian: '/src/assets/images/bg_studio_obsidian_1797514097839.jpg',
  channelLogo: '/src/assets/images/logo_channel_mark_1797514097497.jpg',
} as const;

export const SEED_SHARED_ASSETS: AssetItem[] = [
  {
    id: 'shared-logo-channel-mark',
    name: 'Studio Channel Mark',
    originalFilename: 'channel_mark_amber.png',
    category: 'logo',
    scope: 'shared',
    relativePath: '_shared_assets/channel_mark_amber.png',
    previewUrl: GENERATED_IMAGES.channelLogo,
    mimeType: 'image/png',
    sizeBytes: 184320,
    width: 1024,
    height: 1024,
    createdAt: '2026-12-10T09:00:00Z',
  },
];

export const SAMPLE_TRANSCRIPT = `[04:12] Host: People assume raising $10 million solves distribution, right?
[04:16] Guest: It actually makes your product worse for six months.
[04:20] Host: Wait, worse how? You have twice the engineers.
[04:23] Guest: Because the day the wire hits, every decision stops being about the user in front of you. You start building slides for the next board deck.
[04:31] Guest: When we had $14,000 left in checking, we shipped three features in a weekend because a single customer threatened to churn on Monday morning.
[04:41] Guest: That constraint forced clarity. Capital removes the feedback loop.
[04:47] Host: So how do you recreate that urgency once you do have capital?
[04:51] Guest: Artificial deadlines. Small autonomous pods of two people. No roadmap longer than 14 days.

[18:05] Host: What was the single metric you obsessed over in year one?
[18:09] Guest: Not signups. Not DAU. We tracked "Day-14 second-session return without an email nudge."
[18:17] Guest: If someone came back two weeks later entirely from memory, we knew we built a habit, not a curiosity click.`;

const DEFAULT_SRT_EP42 = `1
00:00:00,000 --> 00:00:02,300
Funding makes products worse

2
00:00:02,300 --> 00:00:04,500
for the first six months.

3
00:00:04,500 --> 00:00:07,200
The day the wire hits,

4
00:00:07,200 --> 00:00:10,400
you stop building for users

5
00:00:10,400 --> 00:00:13,100
and build for board decks.

6
00:00:13,100 --> 00:00:16,800
With $14k left in checking,

7
00:00:16,800 --> 00:00:20,400
we shipped three features overnight.

8
00:00:20,400 --> 00:00:24,000
Constraint forces clarity.

9
00:00:24,000 --> 00:00:27,500
Capital removes the feedback loop.`;

export const SEED_PROJECTS: ProjectData[] = [
  {
    id: 'founder-podcast-ep42',
    slug: 'founder-podcast-ep42',
    title: 'Founder Podcast Ep. 42: Capital vs. Clarity',
    youtubeUrl: 'https://www.youtube.com/watch?v=founderEp42Studio',
    folderPath: '~/Desktop/shorts_projects/founder-podcast-ep42',
    thumbnailUrl: GENERATED_IMAGES.podcastThumb,
    sourceResolution: '2560x1440 (2k)',
    clipCount: 2,
    outputCount: 1,
    assetCount: 3,
    updatedAt: '2026-12-16T18:40:00Z',
    transcript: SAMPLE_TRANSCRIPT,
    sources: [
      {
        id: 'src-ep42-2k',
        filename: 'founder_ep42_master_2k.mp4',
        relativePath: 'source/founder_ep42_master_2k.mp4',
        resolution: '2560x1440',
        quality: '2k',
        durationSeconds: 3420,
        durationFormatted: '57:00',
        sizeMb: 1840,
        thumbnailUrl: GENERATED_IMAGES.podcastThumb,
        youtubeUrl: 'https://www.youtube.com/watch?v=founderEp42Studio',
        downloadedAt: '2026-12-16T16:10:00Z',
      },
    ],
    analyzedClips: [
      {
        id: 'clip-ep42-1',
        rank: 1,
        title: 'Why Raising $10M Hurts Product Velocity',
        tagline: 'Why early cash constraints force sharper product decisions than a bloated Series A.',
        range: '04:12-04:47',
        duration: 35,
        viralScore: 94,
        hookMechanism:
          'Contrarian opening claim challenging startup orthodoxy, followed by a concrete $14k survival anecdote.',
        hookCaption: 'Why raising $10M broke their product',
        transcriptExcerpt:
          '[04:16] Funding actually makes your product worse for six months... With $14,000 left in checking, we shipped three features in a weekend.',
      },
      {
        id: 'clip-ep42-2',
        rank: 2,
        title: 'The Only Retention Metric That Mattered',
        tagline: 'The quiet day-14 behavior that predicted real product-market fit before growth spiked.',
        range: '18:05-18:27',
        duration: 22,
        viralScore: 87,
        hookMechanism:
          'Pattern interrupt dismissing vanity metrics (DAU/signups) in favor of an unexpected behavioral benchmark.',
        hookCaption: 'Forget DAU — track this metric instead',
        transcriptExcerpt:
          '[18:09] Not signups. Not DAU. Day-14 second-session return without an email nudge.',
      },
    ],
    captionsByClip: {
      'clip-ep42-1': {
        clipId: 'clip-ep42-1',
        range: '04:12-04:47',
        srtContent: DEFAULT_SRT_EP42,
        title: 'Why Raising $10M Made Our Product Worse',
        description:
          'Why early constraints beat bloated funding rounds when shipping for real users.',
        hashtags: ['#Shorts', '#Startups', '#Founders', '#ProductDesign', '#Bootstrapping'],
        updatedAt: '2026-12-16T17:15:00Z',
        savedPath: 'captions/clip-ep42-1.srt',
      },
    },
    assets: [
      {
        id: 'asset-ep42-bg-obsidian',
        name: 'Obsidian Studio Texture',
        originalFilename: 'bg_studio_obsidian.jpg',
        category: 'bgImage',
        scope: 'project',
        relativePath: 'assets/bg_studio_obsidian.jpg',
        previewUrl: GENERATED_IMAGES.bgObsidian,
        mimeType: 'image/jpeg',
        sizeBytes: 412900,
        width: 1080,
        height: 1920,
        createdAt: '2026-12-16T16:20:00Z',
      },
      {
        id: 'asset-ep42-hook-still',
        name: 'Host Intense Close-Up',
        originalFilename: 'hook_host_closeup.jpg',
        category: 'hookImage',
        scope: 'project',
        relativePath: 'assets/hook_host_closeup.jpg',
        previewUrl: GENERATED_IMAGES.shortFounders,
        mimeType: 'image/jpeg',
        sizeBytes: 518400,
        width: 1080,
        height: 1920,
        createdAt: '2026-12-16T16:25:00Z',
      },
      {
        id: 'asset-ep42-bgm-tension',
        name: 'Dark Pulse Underscore',
        originalFilename: 'dark_pulse_underscore.mp3',
        category: 'bgm',
        scope: 'project',
        relativePath: 'assets/dark_pulse_underscore.mp3',
        previewUrl: '',
        mimeType: 'audio/mpeg',
        sizeBytes: 2450100,
        durationSeconds: 95,
        createdAt: '2026-12-16T16:30:00Z',
      },
    ],
    outputs: [
      {
        id: 'out-ep42-short-1',
        filename: 'ep42_raising_10m_short_1080p.mp4',
        videoPath: 'output/ep42_raising_10m_short_1080p.mp4',
        thumbnailPath: 'output/ep42_raising_10m_short_1080p_thumbnail.jpg',
        thumbnailUrl: GENERATED_IMAGES.shortFounders,
        resolution: '1080x1920',
        quality: '1080p',
        durationSeconds: 38,
        range: '04:12-04:47',
        hookText: 'Why raising $10M broke their product',
        youtubeTitle: 'Why Raising $10M Made Our Product Worse',
        youtubeDescription:
          'Why early constraints beat bloated funding rounds when shipping for real users.',
        hashtags: ['#Shorts', '#Startups', '#Founders', '#ProductDesign', '#Bootstrapping'],
        createdAt: '2026-12-16T18:35:00Z',
      },
    ],
    savedRenderConfig: {
      sourceVideoId: 'src-ep42-2k',
      sourcePath: 'source/founder_ep42_master_2k.mp4',
      range: '04:12-04:47',
      quality: '1080p',
      hookText: 'Why raising $10M broke their product',
      introMode: 'timestamp',
      hookAt: '04:16',
      bgMode: 'blur',
      bgColor: '#09090b',
      bgImageAssetId: 'asset-ep42-bg-obsidian',
      bgImagePath: 'assets/bg_studio_obsidian.jpg',
      font: 'Helvetica Neue',
      fontSize: 64,
      captionMarginTop: 120,
      fontWeight: 'bold',
      fontItalic: false,
      textCase: 'normal',
      textColor: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 3,
      captionBgStyle: 'box',
      captionBgColor: '#000000',
      captionBgOpacity: 0.65,
      letterSpacing: 0,
      captionAlignment: 8,
      captionMarginX: 48,
      hookPosition: 'top',
      srtContent: DEFAULT_SRT_EP42,
      logoAssetId: 'shared-logo-channel-mark',
      logoPath: '_shared_assets/channel_mark_amber.png',
      logoPos: 'bottom-center',
      logoWidth: 260,
      logoOpacity: 0.95,
      overlays: [
        {
          id: 'ov-seed-1',
          assetId: 'shared-logo-channel-mark',
          path: '_shared_assets/channel_mark_amber.png',
          name: 'Studio Channel Mark',
          previewUrl: GENERATED_IMAGES.channelLogo,
          start: 6,
          end: 12,
        },
      ],
      bgmAssetId: 'asset-ep42-bgm-tension',
      bgmPath: 'assets/dark_pulse_underscore.mp3',
      bgmDb: -21,
      youtubeTitle: 'Why Raising $10M Made Our Product Worse',
      youtubeDescription:
        'Why early constraints beat bloated funding rounds when shipping for real users.',
      hashtags: ['#Shorts', '#Startups', '#Founders', '#ProductDesign', '#Bootstrapping'],
    },
  },
  {
    id: 'ai-summit-keynote',
    slug: 'ai-summit-keynote',
    title: 'Design Systems Keynote 2026',
    youtubeUrl: 'https://www.youtube.com/watch?v=designKeynote2026',
    folderPath: '~/Desktop/shorts_projects/ai-summit-keynote',
    thumbnailUrl: GENERATED_IMAGES.keynoteThumb,
    sourceResolution: '1920x1080 (1080p)',
    clipCount: 1,
    outputCount: 0,
    assetCount: 1,
    updatedAt: '2026-12-15T11:20:00Z',
    transcript: `[02:10] Speaker: Every interface you admire feels fast because someone deleted half the decisions.
[02:18] Speaker: Complexity rarely enters as a big mistake. It enters as twelve polite compromises in a sprint review.`,
    sources: [
      {
        id: 'src-keynote-1080',
        filename: 'design_keynote_2026_1080p.mp4',
        relativePath: 'source/design_keynote_2026_1080p.mp4',
        resolution: '1920x1080',
        quality: '1080p',
        durationSeconds: 1940,
        durationFormatted: '32:20',
        sizeMb: 920,
        thumbnailUrl: GENERATED_IMAGES.keynoteThumb,
        youtubeUrl: 'https://www.youtube.com/watch?v=designKeynote2026',
        downloadedAt: '2026-12-15T10:45:00Z',
      },
    ],
    analyzedClips: [
      {
        id: 'clip-keynote-1',
        rank: 1,
        title: 'Twelve Polite Compromises Kill Speed',
        tagline: 'Great products rarely collapse overnight—they erode one harmless sprint compromise at a time.',
        range: '02:10-02:32',
        duration: 22,
        viralScore: 89,
        hookMechanism: 'Sharp aphorism contrasting admired craft against subtle team drift.',
        hookCaption: 'How great interfaces quietly die',
        transcriptExcerpt:
          '[02:10] Every interface you admire feels fast because someone deleted half the decisions.',
      },
    ],
    captionsByClip: {},
    assets: [
      {
        id: 'asset-keynote-bg',
        name: 'Obsidian Backdrop',
        originalFilename: 'bg_obsidian.jpg',
        category: 'bgImage',
        scope: 'project',
        relativePath: 'assets/bg_obsidian.jpg',
        previewUrl: GENERATED_IMAGES.bgObsidian,
        mimeType: 'image/jpeg',
        sizeBytes: 412900,
        width: 1080,
        height: 1920,
        createdAt: '2026-12-15T11:00:00Z',
      },
    ],
    outputs: [],
    savedRenderConfig: {
      sourceVideoId: 'src-keynote-1080',
      sourcePath: 'source/design_keynote_2026_1080p.mp4',
      range: '02:10-02:32',
      quality: '1080p',
      hookText: 'How great interfaces quietly die',
      introMode: 'timestamp',
      hookAt: '02:14',
      bgMode: 'blur',
      bgColor: '#09090b',
      font: 'Helvetica Neue',
      fontSize: 64,
      captionMarginTop: 120,
      fontWeight: 'bold',
      fontItalic: false,
      textCase: 'normal',
      textColor: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 3,
      captionBgStyle: 'box',
      captionBgColor: '#000000',
      captionBgOpacity: 0.65,
      letterSpacing: 0,
      captionAlignment: 8,
      captionMarginX: 48,
      hookPosition: 'top',
      srtContent: `1
00:00:00,000 --> 00:00:03,100
Every interface you admire

2
00:00:03,100 --> 00:00:06,200
feels fast for one reason:

3
00:00:06,200 --> 00:00:09,600
someone deleted half the decisions.`,
      logoAssetId: 'shared-logo-channel-mark',
      logoPath: '_shared_assets/channel_mark_amber.png',
      logoPos: 'bottom-center',
      logoWidth: 260,
      logoOpacity: 0.95,
      overlays: [],
      bgmDb: -21,
      youtubeTitle: 'How Great Interfaces Quietly Die',
      youtubeDescription: 'Why discipline in removing decisions drives perceived speed.',
      hashtags: ['#Shorts', '#DesignSystems', '#ProductDesign', '#UX', '#Craft'],
    },
  },
];
