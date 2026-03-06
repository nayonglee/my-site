import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nayoung!",
  description: "5분 픽셀 그리드 주간 플래너",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}