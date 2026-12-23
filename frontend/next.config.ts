import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 限定追踪范围，避免打包时扫描用户目录中的其他锁文件。
  outputFileTracingRoot: process.cwd(),
  reactStrictMode: true,
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
