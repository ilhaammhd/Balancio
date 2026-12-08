import type { NextConfig } from "next";

const isMobileExport = process.env.MOBILE_EXPORT === "1";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: isMobileExport
    ? "export"
    : process.env.DOCKER_BUILD === "1"
      ? "standalone"
      : undefined,
  trailingSlash: isMobileExport,
  images: isMobileExport ? { unoptimized: true } : undefined,
};

export default nextConfig;
