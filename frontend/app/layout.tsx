import type { Metadata } from "next";

import "./globals.css";
import "./design.css";

export const metadata: Metadata = {
  title: "InsightPilot",
  description: "面向销售运营场景的企业级 AI 运营参谋与风险闭环指挥台"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        {/* 首次使用默认浅色，后续遵循用户主动选择。 */}
        <script dangerouslySetInnerHTML={{ __html: "try{document.documentElement.dataset.theme=localStorage.getItem('pilot-theme')==='dark'?'dark':'light'}catch{}" }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
