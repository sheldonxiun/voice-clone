import "@voice-clone/studio/globals.css";

export const metadata = {
  title: "声音克隆与文本转语音",
  description: "私人共享的声音克隆与文本转语音工作台",
  robots: { index: false, follow: false },
};

export default function CloudLayout({ children }: { children: React.ReactNode }) {
  return <html lang="zh-CN"><body className="min-h-screen antialiased">{children}</body></html>;
}
