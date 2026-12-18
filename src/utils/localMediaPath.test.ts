import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAllowedMediaRoots,
  isPathInsideRoots,
  resolveConfinedLocalMediaPath,
} from './localMediaPath';

test('resolveConfinedLocalMediaPath expands tilde and strips quotes inside Desktop', () => {
  const res = resolveConfinedLocalMediaPath('"~/Desktop/clipping_content/Man On_Ep 12_Donovan V2.mp4"', {
    homeDir: '/Users/creator',
    cwd: '/Users/creator/viral-shorts-studio',
    platform: 'darwin',
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.resolvedPath, '/Users/creator/Desktop/clipping_content/Man On_Ep 12_Donovan V2.mp4');
    assert.equal(res.extension, '.mp4');
  }
});

test('resolveConfinedLocalMediaPath blocks directory traversal outside allowed roots', () => {
  const res = resolveConfinedLocalMediaPath('/Users/creator/Desktop/../../etc/passwd.mp4', {
    homeDir: '/Users/creator',
    cwd: '/Users/creator/viral-shorts-studio',
    platform: 'linux',
  });
  assert.equal(res.ok, false);
});

test('isPathInsideRoots enforces separator boundary and prevents prefix spoofing', () => {
  const roots = getAllowedMediaRoots('/Users/creator', '/srv/app');
  assert.equal(isPathInsideRoots('/Users/creator/Desktop/podcast.mp4', roots, 'linux'), true);
  assert.equal(isPathInsideRoots('/Users/creator/DesktopEvil/podcast.mp4', roots, 'linux'), false);
});

test('resolveConfinedLocalMediaPath respects custom LOCAL_MEDIA_ROOTS override', () => {
  const res = resolveConfinedLocalMediaPath('/Volumes/FootageRAID/Ep12.mov', {
    homeDir: '/Users/creator',
    cwd: '/srv/app',
    envRoots: '/Volumes/FootageRAID, ~/Desktop',
    platform: 'darwin',
  });
  assert.equal(res.ok, true);
});
