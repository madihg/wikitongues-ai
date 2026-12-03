import type { NextConfig } from "next";
import { oldHostRedirects } from "./src/lib/old-hosts";

const nextConfig: NextConfig = {
  experimental: {
    // Lets a layout call forbidden() to answer 403 (the Speech Lab pages do,
    // for any account that is not a researcher).
    authInterrupts: true,
  },
  // Pages opened on the app's old vercel.app addresses go to
  // app.wikitongues.org, same path. /api is left alone (src/lib/old-hosts.ts).
  async redirects() {
    return oldHostRedirects();
  },
};

export default nextConfig;
