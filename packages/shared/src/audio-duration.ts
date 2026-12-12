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

function id3v2Size(bytes: Uint8Array, totalBytes = bytes.length): number {
  if (bytes.length < 10 || !matches(bytes, 0, "ID3")) return 0;
  const size =
    ((bytes[6] & 0x7f) << 21) |
    ((bytes[7] & 0x7f) << 14) |
    ((bytes[8] & 0x7f) << 7) |
    (bytes[9] & 0x7f);
  const footer = (bytes[5] & 0x10) !== 0 ? 10 : 0;
  return Math.min(10 + size + footer, totalBytes);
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

const FILE_READ_BYTES = 65_536;

/** 仅保留一个读取窗口；跳过标签、WAV 数据等内容时不读取其原始字节。 */
class AudioFileReader {
  private start = -1;
  private bytes = new Uint8Array();

  constructor(private readonly file: Blob) {}

  async read(offset: number, length: number): Promise<Uint8Array> {
    const end = Math.min(this.file.size, offset + length);
    if (offset < this.start || end > this.start + this.bytes.length) {
      this.start = offset;
      this.bytes = new Uint8Array(
        await this.file.slice(offset, Math.min(this.file.size, offset + FILE_READ_BYTES)).arrayBuffer(),
      );
    }
    return this.bytes.subarray(offset - this.start, end - this.start);
  }
}

async function readWavFileDuration(file: Blob, reader: AudioFileReader): Promise<number | null> {
  const prefix = await reader.read(0, 12);
  if (prefix.length < 12 || !matches(prefix, 0, "RIFF") || !matches(prefix, 8, "WAVE")) {
    return null;
  }
  let offset = 12;
  let byteRate = 0;
  let dataSize: number | null = null;
  while (offset + 8 <= file.size) {
    const chunk = await reader.read(offset, 8);
    const id = chunkId(chunk, 0);
    const size = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength).getUint32(4, true);
    const payload = offset + 8;
    const available = file.size - payload;
    if (id === "fmt " && size >= 16 && available >= 16) {
      const format = await reader.read(payload, 16);
      const view = new DataView(format.buffer, format.byteOffset, format.byteLength);
      byteRate = view.getUint32(8, true) || view.getUint32(4, true) * view.getUint16(12, true);
    } else if (id === "data") {
      dataSize = size === 0xffffffff || size > available ? available : size;
    }
    if (byteRate > 0 && dataSize !== null) break;
    const advance = size + (size & 1);
    if (size === 0xffffffff || advance > available) break;
    offset = payload + advance;
  }
  return byteRate > 0 && dataSize !== null && dataSize > 0 ? dataSize / byteRate : null;
}

async function readMp3FileDuration(file: Blob, reader: AudioFileReader): Promise<number | null> {
  const start = id3v2Size(await reader.read(0, 10), file.size);
  const limit = Math.min(file.size - 4, start + 65_536);
  let first = -1;
  // 搜索窗口之间保留三个字节的重叠，避免漏掉跨窗口的帧头。
  for (let offset = start; offset <= limit;) {
    const bytes = await reader.read(offset, Math.min(FILE_READ_BYTES, limit - offset + 4));
    const candidates = Math.min(bytes.length - 3, limit - offset + 1);
    if (candidates <= 0) return null;
    for (let index = 0; index < candidates; index += 1) {
      if (parseMp3Header(bytes, index)) {
        first = offset + index;
        break;
      }
    }
    if (first !== -1) break;
    offset += candidates;
  }
  if (first === -1) return null;
  const prefix = await reader.read(first, 54);
  const firstHeader = parseMp3Header(prefix, 0);
  if (!firstHeader) return null;
  const indexed = readXingFrames(prefix, 0, firstHeader);
  if (indexed !== null) return indexed;

  let offset = first;
  let frames = 0;
  let totalSamples = 0;
  let sampleRate = firstHeader.sampleRate;
  while (offset + 4 <= file.size) {
    const header = parseMp3Header(await reader.read(offset, 4), 0);
    if (!header || offset + header.frameLength > file.size) break;
    frames += 1;
    totalSamples += header.samplesPerFrame;
    sampleRate = header.sampleRate;
    offset += header.frameLength;
  }
  return frames > 0 ? totalSamples / sampleRate : null;
}

/** 与字节数组解析保持相同规则，每次最多读取 64 KiB，不读取整个 File。 */
export async function readAudioFileDuration(file: Blob, format: AudioFormat): Promise<number | null> {
  try {
    const reader = new AudioFileReader(file);
    return format === "wav"
      ? await readWavFileDuration(file, reader)
      : await readMp3FileDuration(file, reader);
  } catch {
    return null;
  }
}
