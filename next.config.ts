import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Invite links carry a token in the address, so never pass addresses on to other sites.
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: { position: "bottom-right" },
  agentRules: false,
  serverExternalPackages: ["@electric-sql/pglite"],
  headers: async () => [
    { source: "/:path*", headers: securityHeaders },
  ],
};

export default config;
