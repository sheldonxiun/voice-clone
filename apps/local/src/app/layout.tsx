import type { Metadata } from "next";
import "@voice-clone/studio/globals.css";

export const metadata: Metadata = {
  title: "声音克隆与文本转语音",
  description: "本机使用的声音克隆与文本转语音工具",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
