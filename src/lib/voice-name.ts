export const VOICE_NAME_MAX_LENGTH = 100;
export const DUPLICATE_NAME_MESSAGE = "已存在同名模型，请修改模型名称。";

/** 去除首尾空白，并把连续空白（含换行）折叠为单个空格。 */
export function normalizeVoiceName(value: string): string {
  return value.trim().replace(/\s+/gu, " ");
}

/** 用于查重的键：忽略大小写、全角/半角差异和多余空白。 */
export function voiceNameKey(value: string): string {
  return normalizeVoiceName(value).normalize("NFKC").toLowerCase();
}

/** 校验命名规则；返回中文错误提示，合法时返回 null。 */
export function validateVoiceName(value: string): string | null {
  const normalized = normalizeVoiceName(value);
  if (!normalized) return "请输入模型名称。";
  if (normalized.length > VOICE_NAME_MAX_LENGTH) return "模型名称需为 1–100 个字符。";
  if (/[\u0000-\u001f\u007f]/u.test(normalized)) return "模型名称不能包含控制字符。";
  return null;
}

export function hasDuplicateVoiceName(
  name: string,
  voices: readonly { name: string }[],
): boolean {
  const key = voiceNameKey(name);
  if (!key) return false;
  return voices.some((voice) => voiceNameKey(voice.name) === key);
}
