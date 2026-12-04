export const KNOWN_STATES = ["created", "training", "trained", "failed"] as const;

export type VoiceState = (typeof KNOWN_STATES)[number];

export interface Voice {
  id: string;
  name: string;
  state: VoiceState;
  /** ISO 时间字符串；旧数据或测试夹具可能缺失。 */
  createdAt?: string;
}

export interface VoicesResponse {
  voices: Voice[];
  warning: string | null;
}

export function normalizeState(value: unknown): VoiceState {
  return typeof value === "string" && KNOWN_STATES.includes(value as VoiceState)
    ? (value as VoiceState)
    : "created";
}
