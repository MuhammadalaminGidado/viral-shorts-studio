import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkAudioSamples,
  encodeMonoWav,
  MAX_BROWSER_DECODE_BYTES,
  mixAndDownsampleToMono,
  uint8ArrayToBase64,
  validateBrowserMediaSize,
} from './audioExtractor';

test('mixAndDownsampleToMono averages stereo channels and resamples accurately', () => {
  const left = new Float32Array([0.4, 0.4, 0.8, 0.8]);
  const right = new Float32Array([0.0, 0.0, 0.4, 0.4]);
  const mono = mixAndDownsampleToMono([left, right], 32000, 16000);
  assert.equal(mono.length, 2);
  assert.ok(Math.abs(mono[0] - 0.2) < 1e-5);
  assert.ok(Math.abs(mono[1] - 0.6) < 1e-5);
});

test('encodeMonoWav writes a valid 44-byte RIFF WAVE PCM header and data', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const wav = encodeMonoWav(samples, 16000);
  assert.equal(wav.byteLength, 44 + samples.length * 2);
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.subarray(8, 12)), 'WAVE');
  assert.equal(String.fromCharCode(...wav.subarray(36, 40)), 'data');
  assert.ok(uint8ArrayToBase64(wav).length > 10);
});

test('chunkAudioSamples splits audio into bounded segments with accurate startSeconds', () => {
  const sampleRate = 16000;
  const totalSamples = new Float32Array(sampleRate * 10); // 10s
  const chunks = chunkAudioSamples(totalSamples, sampleRate, 4);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].startSeconds, 0);
  assert.equal(chunks[1].startSeconds, 4);
  assert.equal(chunks[2].startSeconds, 8);
  assert.equal(chunks[2].durationSeconds, 2);
});

test('validateBrowserMediaSize rejects multi-GB video buffers with actionable guidance', () => {
  assert.equal(validateBrowserMediaSize(450 * 1024 * 1024, 'podcast_clip.mp4'), null);
  const err = validateBrowserMediaSize(5937 * 1024 * 1024, 'Man On_Ep 12_Donovan V2.mp4');
  assert.ok(err && err.includes('5937 MB') && err.includes('Local Disk Path'));
  assert.equal(validateBrowserMediaSize(MAX_BROWSER_DECODE_BYTES, 'boundary.mp4'), null);
});
