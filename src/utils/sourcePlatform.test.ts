import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveMockDownloadFilename,
  detectSourcePlatform,
  extractGoogleDriveFileId,
  formatSourceOriginLabel,
  isGoogleDriveFolderUrl,
  isValidHttpUrl,
  isYouTubeUrl,
} from './sourcePlatform';

test('isValidHttpUrl allows only http and https protocols', () => {
  assert.equal(isValidHttpUrl('https://vimeo.com/123456'), true);
  assert.equal(isValidHttpUrl('http://example.com/video.mp4'), true);
  assert.equal(isValidHttpUrl('file:///Users/me/video.mp4'), false);
  assert.equal(isValidHttpUrl('javascript:alert(1)'), false);
  assert.equal(isValidHttpUrl('not a url'), false);
});

test('isYouTubeUrl matches YouTube domains only', () => {
  assert.equal(isYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isYouTubeUrl('https://youtu.be/dQw4w9WgXcQ'), true);
  assert.equal(isYouTubeUrl('https://m.youtube.com/shorts/abc123'), true);
  assert.equal(isYouTubeUrl('https://vimeo.com/12345678'), false);
  assert.equal(isYouTubeUrl('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view'), false);
  assert.equal(isYouTubeUrl('https://notyoutube.com/watch?v=123'), false);
});

test('extractGoogleDriveFileId handles all supported share link formats', () => {
  assert.equal(
    extractGoogleDriveFileId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractGoogleDriveFileId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractGoogleDriveFileId('https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractGoogleDriveFileId('https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUvWxYz&export=download&confirm=t'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractGoogleDriveFileId('https://drive.google.com/drive/folders/1FolderIdAbCdEfGhIjKl'),
    null
  );
  assert.equal(
    isGoogleDriveFolderUrl('https://drive.google.com/drive/u/0/folders/1FolderIdAbCdEfGhIjKl'),
    true
  );
});

test('detectSourcePlatform classifies YouTube, Drive, direct files, social sites, and invalid URLs', () => {
  const yt = detectSourcePlatform('https://www.youtube.com/watch?v=abc123');
  assert.equal(yt.valid, true);
  assert.equal(yt.origin, 'youtube');
  assert.equal(yt.platform, 'YouTube');
  assert.equal(yt.supportsQualitySelection, true);

  const gdrive = detectSourcePlatform('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view?usp=sharing');
  assert.equal(gdrive.valid, true);
  assert.equal(gdrive.origin, 'gdrive');
  assert.equal(gdrive.platform, 'Google Drive');
  assert.equal(gdrive.supportsQualitySelection, false);
  assert.equal(gdrive.gdriveFileId, '1AbCdEfGhIjKlMnOpQrSt');

  const gdriveFolder = detectSourcePlatform('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrSt');
  assert.equal(gdriveFolder.valid, false);
  assert.equal(gdriveFolder.isGdriveFolder, true);

  const direct = detectSourcePlatform('https://cdn.example.com/episodes/interview_master.mp4?token=xyz123');
  assert.equal(direct.valid, true);
  assert.equal(direct.origin, 'direct');
  assert.equal(direct.platform, 'Direct MP4');
  assert.equal(direct.directFilename, 'interview_master.mp4');
  assert.equal(direct.supportsQualitySelection, false);

  const vimeo = detectSourcePlatform('https://vimeo.com/987654321');
  assert.equal(vimeo.valid, true);
  assert.equal(vimeo.origin, 'web');
  assert.equal(vimeo.platform, 'Vimeo');

  const ig = detectSourcePlatform('https://www.instagram.com/reel/CxYz123/');
  assert.equal(ig.valid, true);
  assert.equal(ig.origin, 'web');
  assert.equal(ig.platform, 'Instagram');
  assert.equal(ig.suggestCookies, true);

  const generic = detectSourcePlatform('https://example.org/watch/clip');
  assert.equal(generic.valid, true);
  assert.equal(generic.origin, 'web');
  assert.equal(generic.platform, 'Web Video');

  const invalid = detectSourcePlatform('file:///etc/passwd');
  assert.equal(invalid.valid, false);
  assert.ok(invalid.error);
});

test('formatSourceOriginLabel and deriveMockDownloadFilename reflect detected origin', () => {
  assert.equal(formatSourceOriginLabel({ origin: 'local' }), 'Local file');
  assert.equal(formatSourceOriginLabel({ origin: 'gdrive', sourcePlatform: 'Google Drive' }), 'Google Drive');
  assert.equal(
    formatSourceOriginLabel({ origin: 'web', sourceUrl: 'https://vimeo.com/123456' }),
    'Vimeo'
  );
  assert.equal(
    deriveMockDownloadFilename(
      'proj',
      'https://cdn.example.com/demo/clip.mov?sig=1',
      '1080p',
      '00:10-00:30'
    ),
    'clip_0010-0030.mov'
  );
  assert.equal(
    deriveMockDownloadFilename(
      'proj',
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view',
      '1080p'
    ),
    'gdrive_1AbCdEfGhIjK.mp4'
  );
});
