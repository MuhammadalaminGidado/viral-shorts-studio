export interface AudioChunkPayload {
  index: number;
  startSeconds: number;
  durationSeconds: number;
  mimeType: 'audio/wav';
  base64: string;
  sizeBytes: number;
}

export function mixAndDownsampleToMono(
  channels: Float32Array[],
  sourceSampleRate: number,
  targetSampleRate: number
): Float32Array {
  if (channels.length === 0 || channels[0].length === 0) {
    return new Float32Array(0);
  }
  const sourceLength = channels[0].length;
  const numChannels = channels.length;

  // Mix down to mono first
  const mono = new Float32Array(sourceLength);
  for (let i = 0; i < sourceLength; i++) {
    let sum = 0;
    for (let c = 0; c < numChannels; c++) {
      sum += channels[c][i] ?? 0;
    }
    mono[i] = sum / numChannels;
  }

  if (sourceSampleRate === targetSampleRate || sourceSampleRate <= 0 || targetSampleRate <= 0) {
    return mono;
  }

  const ratio = sourceSampleRate / targetSampleRate;
  const targetLength = Math.max(1, Math.floor(sourceLength / ratio));
  const output = new Float32Array(targetLength);

  for (let i = 0; i < targetLength; i++) {
    const startIdx = Math.floor(i * ratio);
    const endIdx = Math.min(sourceLength, Math.floor((i + 1) * ratio));
    if (endIdx <= startIdx) {
      output[i] = mono[Math.min(sourceLength - 1, startIdx)];
    } else {
      let acc = 0;
      for (let j = startIdx; j < endIdx; j++) {
        acc += mono[j];
      }
      output[i] = acc / (endIdx - startIdx);
    }
  }

  return output;
}

export function encodeMonoWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const dataSize = numSamples * 2; // 16-bit PCM
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM (1)
  view.setUint16(22, 1, true); // NumChannels = 1 (mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate = SampleRate * 1 * 2
  view.setUint16(32, 2, true); // BlockAlign = 2
  view.setUint16(34, 16, true); // BitsPerSample = 16
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

export function chunkAudioSamples(
  samples: Float32Array,
  sampleRate: number,
  maxChunkSeconds: number = 90
): Array<{ startSeconds: number; durationSeconds: number; samples: Float32Array }> {
  if (samples.length === 0 || sampleRate <= 0) return [];
  const maxSamples = Math.max(sampleRate, Math.floor(maxChunkSeconds * sampleRate));
  const chunks: Array<{ startSeconds: number; durationSeconds: number; samples: Float32Array }> = [];

  for (let offset = 0; offset < samples.length; offset += maxSamples) {
    const end = Math.min(samples.length, offset + maxSamples);
    const slice = samples.subarray(offset, end);
    chunks.push({
      startSeconds: Math.round((offset / sampleRate) * 100) / 100,
      durationSeconds: Math.max(0.5, Math.round((slice.length / sampleRate) * 100) / 100),
      samples: slice,
    });
  }

  return chunks;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export const MAX_BROWSER_DECODE_BYTES = 1500 * 1024 * 1024; // 1.5 GB safe browser ArrayBuffer ceiling

export function validateBrowserMediaSize(sizeBytes: number, filename: string): string | null {
  if (sizeBytes > MAX_BROWSER_DECODE_BYTES) {
    const sizeMb = Math.round(sizeBytes / (1024 * 1024));
    return `"${filename}" (${sizeMb} MB) exceeds browser memory limits for direct video decoding. Enter its Local Disk Path to extract audio with ffmpeg on your local server, or attach an exported MP3/WAV/M4A audio file for browser preview.`;
  }
  return null;
}

export async function extractMediaForTranscription(file: File): Promise<{
  mode: 'audio-chunks' | 'direct-media';
  chunks: Array<{
    index: number;
    startSeconds: number;
    durationSeconds: number;
    mimeType: string;
    base64: string;
    sizeBytes: number;
  }>;
}> {
  const oversizedError = validateBrowserMediaSize(file.size, file.name);
  if (oversizedError) {
    throw new Error(oversizedError);
  }

  const MAX_DIRECT_BYTES = 16 * 1024 * 1024;
  const TARGET_SAMPLE_RATE = 16000;

  if (typeof window !== 'undefined' && ('AudioContext' in window || 'webkitAudioContext' in window)) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    const ctx = new AudioCtx();
    try {
      const arrayBuffer = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      const channels: Float32Array[] = [];
      for (let c = 0; c < decoded.numberOfChannels; c++) {
        channels.push(decoded.getChannelData(c));
      }
      const monoSamples = mixAndDownsampleToMono(channels, decoded.sampleRate, TARGET_SAMPLE_RATE);
      const rawChunks = chunkAudioSamples(monoSamples, TARGET_SAMPLE_RATE, 90);

      if (rawChunks.length > 0) {
        return {
          mode: 'audio-chunks',
          chunks: rawChunks.map((chunk, idx) => {
            const wavBytes = encodeMonoWav(chunk.samples, TARGET_SAMPLE_RATE);
            return {
              index: idx,
              startSeconds: chunk.startSeconds,
              durationSeconds: chunk.durationSeconds,
              mimeType: 'audio/wav',
              base64: uint8ArrayToBase64(wavBytes),
              sizeBytes: wavBytes.byteLength,
            };
          }),
        };
      }
    } catch {
      // Fall through to direct media upload for small files or containers browser cannot decode
    } finally {
      await ctx.close().catch(() => {});
    }
  }

  if (file.size > MAX_DIRECT_BYTES) {
    throw new Error(
      `Could not decode audio track from "${file.name}" (${Math.round(file.size / (1024 * 1024))} MB) in the browser. Enter its Local Disk Path for local ffmpeg extraction, or attach a smaller MP4/MP3/WAV file.`
    );
  }

  const rawBytes = new Uint8Array(await file.arrayBuffer());
  return {
    mode: 'direct-media',
    chunks: [
      {
        index: 0,
        startSeconds: 0,
        durationSeconds: 30,
        mimeType: file.type || 'video/mp4',
        base64: uint8ArrayToBase64(rawBytes),
        sizeBytes: rawBytes.byteLength,
      },
    ],
  };
}
