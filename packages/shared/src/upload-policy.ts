export interface UploadPolicy {
  maxAudioBytes: number;
  maxRequestBytes: number;
  sizeLabel: string;
  cloud: boolean;
}

export const LOCAL_UPLOAD_POLICY: UploadPolicy = {
  maxAudioBytes: 50 * 1024 * 1024,
  maxRequestBytes: 51 * 1024 * 1024,
  sizeLabel: "50 MiB",
  cloud: false,
};

export const CLOUD_UPLOAD_POLICY: UploadPolicy = {
  maxAudioBytes: 50_000_000,
  maxRequestBytes: 51_000_000,
  sizeLabel: "50 MB",
  cloud: true,
};
