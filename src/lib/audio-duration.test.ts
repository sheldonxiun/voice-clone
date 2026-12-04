import { audioFormatFromFilename, readAudioDuration } from "./audio-duration";
import { makeMp3, makeWav } from "@/test/audio-fixtures";

function withId3v2(bytes: Uint8Array, tagSize = 100): Uint8Array {
  const combined = new Uint8Array(10 + tagSize + bytes.length);
  combined.set([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, tagSize], 0);
  combined.set(bytes, 10 + tagSize);
  return combined;
}

describe("audioFormatFromFilename", () => {
  it("只接受 MP3 与 WAV 扩展名", () => {
    expect(audioFormatFromFilename("sample.mp3")).toBe("mp3");
    expect(audioFormatFromFilename("SAMPLE.WAV")).toBe("wav");
    expect(audioFormatFromFilename("sample.m4a")).toBeNull();
    expect(audioFormatFromFilename("sample.opus")).toBeNull();
    expect(audioFormatFromFilename("sample")).toBeNull();
  });
});

describe("readAudioDuration", () => {
  it("读取 WAV 时长", () => {
    expect(readAudioDuration(makeWav(60), "wav")).toBeCloseTo(60, 1);
    expect(readAudioDuration(makeWav(30), "wav")).toBeCloseTo(30, 1);
    expect(readAudioDuration(makeWav(90), "wav")).toBeCloseTo(90, 1);
  });

  it("读取 MP3 时长", () => {
    expect(readAudioDuration(makeMp3(60), "mp3")).toBeCloseTo(60, 1);
    expect(readAudioDuration(makeMp3(30), "mp3")).toBeCloseTo(30, 1);
    expect(readAudioDuration(makeMp3(90), "mp3")).toBeCloseTo(90, 1);
  });

  it("跳过 MP3 开头的 ID3v2 标签", () => {
    const tagged = withId3v2(makeMp3(60));
    expect(readAudioDuration(tagged, "mp3")).toBeCloseTo(60, 1);
  });

  it("无法识别的音频返回 null", () => {
    expect(readAudioDuration(new Uint8Array([1, 2, 3]), "wav")).toBeNull();
    expect(readAudioDuration(new Uint8Array([1, 2, 3]), "mp3")).toBeNull();
    expect(readAudioDuration(new Uint8Array(), "wav")).toBeNull();
  });
});
