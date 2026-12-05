import { VoiceStudio } from "@/components/voice-studio";
import { getVoiceStore } from "@/lib/db";
import type { Voice } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 首屏直接带出本地声音；数据库不可读时回退空列表，错误仍由客户端刷新提示。 */
function readInitialVoices(): Voice[] {
  try {
    return getVoiceStore().list();
  } catch {
    return [];
  }
}

export default function Home() {
  return <VoiceStudio initialVoices={readInitialVoices()} />;
}
