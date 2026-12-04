import {
  hasDuplicateVoiceName,
  normalizeVoiceName,
  validateVoiceName,
  voiceNameKey,
} from "./voice-name";

describe("normalizeVoiceName", () => {
  it("去除首尾空白并折叠内部空白", () => {
    expect(normalizeVoiceName("  我的  声音 \n ")).toBe("我的 声音");
  });
});

describe("voiceNameKey", () => {
  it("忽略大小写、全角差异和多余空白", () => {
    expect(voiceNameKey("  ＶＯＩＣＥ   模型 ")).toBe(voiceNameKey("voice 模型"));
  });
});

describe("validateVoiceName", () => {
  it("拒绝空名称、超长名称和控制字符", () => {
    expect(validateVoiceName("   ")).toContain("请输入");
    expect(validateVoiceName("名".repeat(101))).toContain("1–100");
    expect(validateVoiceName("名\u0001称")).toContain("控制字符");
  });

  it("接受合法名称", () => {
    expect(validateVoiceName("  我的声音  ")).toBeNull();
  });
});

describe("hasDuplicateVoiceName", () => {
  it("按规范化后的键判断同名", () => {
    const voices = [{ name: "Voice 模型" }];
    expect(hasDuplicateVoiceName("  voice   模型 ", voices)).toBe(true);
    expect(hasDuplicateVoiceName("另一个声音", voices)).toBe(false);
    expect(hasDuplicateVoiceName("   ", voices)).toBe(false);
  });
});
