// Lightweight post-processing for generated songs: trim silence, normalize
// loudness, and apply a gentle limiter. Returns a WAV blob URL-ready Blob.
// Runs entirely in the browser so the 5-minute server limit is not affected.

export async function processAudioUrl(url: string): Promise<Blob> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error('audio fetch failed');
  const arrayBuffer = await response.arrayBuffer();
  const AudioContextCtor =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioContextCtor();
  const buffer = await ctx.decodeAudioData(arrayBuffer.slice(0));

  const channels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const data: Float32Array[] = [];
  for (let c = 0; c < channels; c++) data.push(buffer.getChannelData(c));

  // Trim leading/trailing silence.
  const threshold = 0.01;
  let start = 0;
  let end = data[0].length;
  outer: for (let i = 0; i < data[0].length; i++) {
    for (let c = 0; c < channels; c++) {
      if (Math.abs(data[c][i]) > threshold) {
        start = Math.max(0, i - Math.floor(sampleRate * 0.02));
        break outer;
      }
    }
  }
  outer2: for (let i = data[0].length - 1; i >= start; i--) {
    for (let c = 0; c < channels; c++) {
      if (Math.abs(data[c][i]) > threshold) {
        end = Math.min(data[0].length, i + Math.floor(sampleRate * 0.02));
        break outer2;
      }
    }
  }
  if (end <= start) {
    start = 0;
    end = data[0].length;
  }

  const trimmedLength = end - start;
  const offline = new OfflineAudioContext(channels, trimmedLength, sampleRate);

  // Compute RMS for normalization.
  let sum = 0;
  let count = 0;
  for (let c = 0; c < channels; c++) {
    for (let i = start; i < end; i++) {
      const v = data[c][i];
      sum += v * v;
      count++;
    }
  }
  const rms = Math.sqrt(sum / Math.max(1, count));
  const targetRms = 0.1995; // about -14 dBFS
  const gain = rms > 0 ? Math.min(4, Math.max(0.5, targetRms / rms)) : 1;

  const sourceBuffer = offline.createBuffer(channels, trimmedLength, sampleRate);
  for (let c = 0; c < channels; c++) {
    const out = sourceBuffer.getChannelData(c);
    for (let i = 0; i < trimmedLength; i++) out[i] = data[c][start + i];
  }

  const src = offline.createBufferSource();
  src.buffer = sourceBuffer;

  const gainNode = offline.createGain();
  gainNode.gain.value = gain;

  const compressor = offline.createDynamicsCompressor();
  compressor.threshold.value = -3;
  compressor.knee.value = 3;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.25;

  src.connect(gainNode);
  gainNode.connect(compressor);
  compressor.connect(offline.destination);
  src.start(0);

  const rendered = await offline.startRendering();

  // Encode to 16-bit WAV.
  const wavBuffer = encodeWav(rendered);
  await ctx.close();
  return new Blob([wavBuffer], { type: 'audio/wav' });
}

function encodeWav(buffer: AudioBuffer): ArrayBuffer {
  const channels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataSize = length * blockAlign;
  const headerSize = 44;
  const totalSize = headerSize + dataSize;
  const arrayBuffer = new ArrayBuffer(totalSize);
  const view = new DataView(arrayBuffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, totalSize - 8, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < channels; c++) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(c)[i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return arrayBuffer;
}

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}
