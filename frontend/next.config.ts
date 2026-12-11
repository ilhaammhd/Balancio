import type { NextConfig } from "next";

const isMobileExport = process.env.MOBILE_EXPORT === "1";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_BUILD_NUMBER:
      process.env.GITHUB_RUN_NUMBER || process.env.NEXT_PUBLIC_BUILD_NUMBER || "0",
    NEXT_PUBLIC_BUILD_SHA: (
      process.env.GITHUB_SHA ||
      process.env.NEXT_PUBLIC_BUILD_SHA ||
      "local"
    ).slice(0, 7),
    NEXT_PUBLIC_BUILD_TIME: new Date().toISOString(),
  },
  // Static export bundled into the Android APK via Capacitor.
  output: isMobileExport ? "export" : undefined,
  trailingSlash: isMobileExport,
  images: isMobileExport ? { unoptimized: true } : undefined,
};

export default nextConfig;
