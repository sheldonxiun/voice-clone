import { VoiceStudio } from "@voice-clone/studio/components/voice-studio";
import { CLOUD_UPLOAD_POLICY } from "@voice-clone/shared/upload-policy";

export default function CloudHome() {
  return <VoiceStudio uploadPolicy={CLOUD_UPLOAD_POLICY} />;
}
