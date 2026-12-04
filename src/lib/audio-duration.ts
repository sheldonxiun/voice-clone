export const MIN_AUDIO_DURATION_SECONDS = 30;
export const MAX_AUDIO_DURATION_SECONDS = 90;

export type AudioFormat = "mp3" | "wav";

function matches(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset < 0 || offset + text.length > bytes.length) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

function chunkId(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

/** 按扩展名判断格式；仅接受 MP3 与 WAV。 */
export function audioFormatFromFilename(filename: string): AudioFormat | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".wav")) return "wav";
  if (lower.endsWith(".mp3")) return "mp3";
  return null;
}

function readWavDuration(bytes: Uint8Array): number | null {
  if (bytes.length < 12 || !matches(bytes, 0, "RIFF") || !matches(bytes, 8, "WAVE")) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let byteRate = 0;
  let dataSize: number | null = null;

  while (offset + 8 <= bytes.length) {
    const id = chunkId(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const payload = offset + 8;
    const available = bytes.length - payload;

    if (id === "fmt " && size >= 16 && available >= 16) {
      const sampleRate = view.getUint32(payload + 4, true);
      const declaredByteRate = view.getUint32(payload + 8, true);
      const blockAlign = view.getUint16(payload + 12, true);
      byteRate = declaredByteRate || sampleRate * blockAlign;
    } else if (id === "data") {
      dataSize = size === 0xffffffff || size > available ? available : size;
    }

    if (byteRate > 0 && dataSize !== null) break;

    const advance = size + (size & 1);
    if (size === 0xffffffff || advance > available) break;
    offset = payload + advance;
  }

  if (byteRate <= 0 || dataSize === null || dataSize <= 0) return null;
  return dataSize / byteRate;
}

interface Mp3Frame {
  frameLength: number;
  sampleRate: number;
  samplesPerFrame: number;
  isMpeg1: boolean;
  isMono: boolean;
}

const MP3_BITRATES: Record<1 | 2 | 25, readonly number[]> = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  25: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

const MP3_SAMPLE_RATES: Record<1 | 2 | 25, readonly number[]> = {
  1: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  25: [11025, 12000, 8000],
};

function parseMp3Header(bytes: Uint8Array, offset: number): Mp3Frame | null {
  if (offset < 0 || offset + 4 > bytes.length) return null;
  if (bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe0) !== 0xe0) return null;

  const versionBits = (bytes[offset + 1] >> 3) & 0x03;
  const layerBits = (bytes[offset + 1] >> 1) & 0x03;
  // 只支持最常见的 Layer III；Layer I/II 在 .mp3 中极少见。
  if (layerBits !== 0x01) return null;

  const version = versionBits === 3 ? 1 : versionBits === 2 ? 2 : versionBits === 0 ? 25 : null;
  if (version === null) return null;

  const bitrateIndex = (bytes[offset + 2] >> 4) & 0x0f;
  const sampleRateIndex = (bytes[offset + 2] >> 2) & 0x03;
  if (bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) return null;

  const bitrate = MP3_BITRATES[version][bitrateIndex];
  const sampleRate = MP3_SAMPLE_RATES[version][sampleRateIndex];
  if (!bitrate || !sampleRate) return null;

  const padding = (bytes[offset + 2] >> 1) & 0x01;
  const isMpeg1 = version === 1;
  const samplesPerFrame = isMpeg1 ? 1152 : 576;
  const frameLength = Math.floor((samplesPerFrame / 8) * ((bitrate * 1000) / sampleRate)) + padding;
  if (frameLength < 4) return null;

  return {
    frameLength,
    sampleRate,
    samplesPerFrame,
    isMpeg1,
    isMono: ((bytes[offset + 3] >> 6) & 0x03) === 0x03,
  };
}

function id3v2Size(bytes: Uint8Array): number {
  if (bytes.length < 10 || !matches(bytes, 0, "ID3")) return 0;
  const size =
    ((bytes[6] & 0x7f) << 21) |
    ((bytes[7] & 0x7f) << 14) |
    ((bytes[8] & 0x7f) << 7) |
    (bytes[9] & 0x7f);
  const footer = (bytes[5] & 0x10) !== 0 ? 10 : 0;
  return Math.min(10 + size + footer, bytes.length);
}

function findFirstMp3Frame(bytes: Uint8Array, start: number): number {
  const limit = Math.min(bytes.length - 4, start + 65_536);
  for (let offset = start; offset <= limit; offset += 1) {
    if (parseMp3Header(bytes, offset)) return offset;
  }
  return -1;
}

function readXingFrames(bytes: Uint8Array, frameStart: number, header: Mp3Frame): number | null {
  const sideInfo = header.isMpeg1
    ? header.isMono
      ? 17
      : 32
    : header.isMono
      ? 9
      : 17;
  const xing = frameStart + 4 + sideInfo;
  if (matches(bytes, xing, "Xing") || matches(bytes, xing, "Info")) {
    const flags = readUint32BE(bytes, xing + 4);
    if (flags !== null && (flags & 0x01) !== 0) {
      const frames = readUint32BE(bytes, xing + 8);
      if (frames && frames > 0) return (frames * header.samplesPerFrame) / header.sampleRate;
    }
  }
  const vbri = frameStart + 4 + 32;
  if (matches(bytes, vbri, "VBRI")) {
    const frames = readUint32BE(bytes, vbri + 14);
    if (frames && frames > 0) return (frames * header.samplesPerFrame) / header.sampleRate;
  }
  return null;
}

function readUint32BE(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 4 > bytes.length) return null;
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function readMp3Duration(bytes: Uint8Array): number | null {
  const first = findFirstMp3Frame(bytes, id3v2Size(bytes));
  if (first === -1) return null;

  const firstHeader = parseMp3Header(bytes, first);
  if (!firstHeader) return null;

  const xingDuration = readXingFrames(bytes, first, firstHeader);
  if (xingDuration !== null) return xingDuration;

  let offset = first;
  let frames = 0;
  let totalSamples = 0;
  let sampleRate = firstHeader.sampleRate;

  while (offset + 4 <= bytes.length) {
    const header = parseMp3Header(bytes, offset);
    if (!header || offset + header.frameLength > bytes.length) break;
    frames += 1;
    totalSamples += header.samplesPerFrame;
    sampleRate = header.sampleRate;
    offset += header.frameLength;
  }

  if (frames === 0) return null;
  return totalSamples / sampleRate;
}

/**
 * 读取 MP3/WAV 时长（秒）。无法识别或文件损坏时返回 null。
 * MP3 优先使用 Xing/VBRI 帧数，否则逐帧累计；WAV 使用 data 大小与 byteRate。
 */
export function readAudioDuration(bytes: Uint8Array, format: AudioFormat): number | null {
  return format === "wav" ? readWavDuration(bytes) : readMp3Duration(bytes);
}
