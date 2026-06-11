import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle for the EC2 deployment (node server.js).
  // Vercel ignores this and keeps its own packaging.
  output: "standalone",
};

export default nextConfig;
