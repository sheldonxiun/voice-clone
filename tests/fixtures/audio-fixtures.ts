/** 测试用的最小有效音频，仅包含解析时长所需的结构。 */

export function makeWav(seconds: number, sampleRate = 8000): Uint8Array {
  const channels = 1;
  const bitsPerSample = 8;
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const dataSize = Math.round(byteRate * seconds);
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  writeAscii(bytes, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(bytes, 8, "WAVE");
  writeAscii(bytes, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, channels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(bytes, 36, "data");
  view.setUint32(40, dataSize, true);

  return bytes;
}

/** 44.1 kHz、128 kbps、立体声的 Layer III 帧。 */
export function makeMp3(seconds: number): Uint8Array {
  const samplesPerFrame = 1152;
  const sampleRate = 44100;
  const frameLength = 417;
  const frameCount = Math.max(1, Math.round((seconds * sampleRate) / samplesPerFrame));
  const bytes = new Uint8Array(frameLength * frameCount);

  for (let frame = 0; frame < frameCount; frame += 1) {
    const offset = frame * frameLength;
    bytes[offset] = 0xff;
    bytes[offset + 1] = 0xfb;
    bytes[offset + 2] = 0x90;
    bytes[offset + 3] = 0x00;
  }

  return bytes;
}

function writeAscii(bytes: Uint8Array, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    bytes[offset + index] = text.charCodeAt(index);
  }
}
