import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      bodySizeLimit: '50mb',
      allowedOrigins: ['facultative-earline-aggregable.ngrok-free.dev'],
    },
  },
  turbopack: {
    root: path.resolve(__dirname),
    resolveAlias: {
      canvas: 'false',
      encoding: 'false',
    },
  },
  allowedDevOrigins: ['facultative-earline-aggregable.ngrok-free.dev'],
  webpack: (config) => {
    config.resolve.alias.canvas = false;
    config.resolve.alias.encoding = false;
    if (!config.resolve.fallback) {
      config.resolve.fallback = {};
    }
    config.resolve.fallback.canvas = false;
    config.resolve.fallback.encoding = false;
    return config;
  },
  serverExternalPackages: ["canvas"]
};

export default nextConfig;
