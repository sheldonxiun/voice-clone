import { audioFormatFromFilename, readAudioDuration, readAudioFileDuration } from "./audio-duration";
import { makeMp3, makeWav } from "@test/fixtures/audio-fixtures";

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

describe("readAudioFileDuration", () => {
  function asBlob(bytes: Uint8Array): Blob {
    return new Blob([new Uint8Array(bytes)]);
  }

  it.each([30, 60, 90])("按固定窗口读取 %s 秒 MP3/WAV，与同步结果一致", async (seconds) => {
    for (const format of ["wav", "mp3"] as const) {
      const bytes = format === "wav" ? makeWav(seconds) : makeMp3(seconds);
      const file = asBlob(bytes);
      const wholeRead = vi.spyOn(file, "arrayBuffer").mockRejectedValue(new Error("whole-file read"));
      const slice = vi.spyOn(file, "slice");
      expect(await readAudioFileDuration(file, format)).toBe(readAudioDuration(bytes, format));
      expect(wholeRead).not.toHaveBeenCalled();
      expect(slice.mock.calls.every(([start = 0, end = file.size]) => end - start <= 65_536)).toBe(true);
    }
  });

  it("识别搜索窗口边界上的 MP3 帧头，并继续逐帧累计", async () => {
    const audio = makeMp3(30);
    const bytes = new Uint8Array(65_535 + audio.length);
    bytes.set(audio, 65_535);
    expect(await readAudioFileDuration(asBlob(bytes), "mp3")).toBe(readAudioDuration(bytes, "mp3"));
  });

  it("跳过巨大 ID3 标签而不读取整个标签", async () => {
    const audio = makeMp3(30);
    const tagSize = 2 * 1024 * 1024;
    const bytes = new Uint8Array(10 + tagSize + audio.length);
    bytes.set([0x49, 0x44, 0x33, 4, 0, 0,
      (tagSize >>> 21) & 0x7f, (tagSize >>> 14) & 0x7f,
      (tagSize >>> 7) & 0x7f, tagSize & 0x7f]);
    bytes.set(audio, 10 + tagSize);
    const file = asBlob(bytes);
    const slice = vi.spyOn(file, "slice");
    expect(await readAudioFileDuration(file, "mp3")).toBe(readAudioDuration(audio, "mp3"));
    expect(slice.mock.calls.some(([start]) => start === tagSize + 10)).toBe(true);
    const requestedBytes = slice.mock.calls.reduce((total, [start = 0, end = file.size]) => total + end - start, 0);
    expect(requestedBytes).toBeLessThan(tagSize);
  });

  it.each(["Xing", "VBRI"])("复用 %s 的帧数时长", async (index) => {
    const bytes = makeMp3(1);
    const offset = 36;
    for (let i = 0; i < index.length; i += 1) bytes[offset + i] = index.charCodeAt(i);
    const view = new DataView(bytes.buffer);
    if (index === "Xing") view.setUint32(offset + 4, 1, false);
    view.setUint32(offset + (index === "Xing" ? 8 : 14), 2297, false);
    expect(await readAudioFileDuration(asBlob(bytes), "mp3")).toBe(readAudioDuration(bytes, "mp3"));
  });

  it("跳过 WAV 的奇数大小未知 chunk，并读取窗口外的 fmt/data", async () => {
    const audio = makeWav(30);
    const junkSize = 65_523;
    const extra = 8 + junkSize + 1;
    const bytes = new Uint8Array(audio.length + extra);
    bytes.set(audio.subarray(0, 12));
    bytes.set([0x4a, 0x55, 0x4e, 0x4b], 12);
    new DataView(bytes.buffer).setUint32(16, junkSize, true);
    bytes.set(audio.subarray(12), 12 + extra);
    expect(await readAudioFileDuration(asBlob(bytes), "wav")).toBe(readAudioDuration(bytes, "wav"));
  });

  it("截断、空文件、损坏头与超出文件的 ID3 标签不会循环", async () => {
    const invalid = [new Uint8Array(), new Uint8Array([1, 2, 3]), makeMp3(1).subarray(0, 20),
      new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0x7f, 0x7f, 0x7f, 0x7f])];
    for (const bytes of invalid) {
      for (const format of ["wav", "mp3"] as const) {
        expect(await readAudioFileDuration(asBlob(bytes), format)).toBe(readAudioDuration(bytes, format));
      }
    }
    const wav = makeWav(30).subarray(0, 100);
    expect(await readAudioFileDuration(asBlob(wav), "wav")).toBe(readAudioDuration(wav, "wav"));
  });

  it("读取失败时返回 null", async () => {
    const file = asBlob(makeWav(30));
    vi.spyOn(file, "slice").mockImplementation(() => { throw new Error("unreadable"); });
    expect(await readAudioFileDuration(file, "wav")).toBeNull();
  });
});
