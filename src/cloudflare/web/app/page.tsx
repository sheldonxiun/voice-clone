import { VoiceStudio } from "@/components/voice-studio";
import { CLOUD_UPLOAD_POLICY } from "@/lib/upload-policy";

export default function CloudHome() {
  return <VoiceStudio uploadPolicy={CLOUD_UPLOAD_POLICY} />;
}
