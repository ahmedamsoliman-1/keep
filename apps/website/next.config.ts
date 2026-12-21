import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const workspaceRoot = new URL("../..", import.meta.url).pathname;
loadEnvConfig(
  workspaceRoot,
  process.env.NODE_ENV !== "production",
  console,
  true,
);

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_FIREBASE_API_KEY: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN:
      process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    NEXT_PUBLIC_FIREBASE_PROJECT_ID:
      process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET:
      process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID:
      process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    NEXT_PUBLIC_FIREBASE_APP_ID: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
    NEXT_PUBLIC_USE_FIREBASE_EMULATORS:
      process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS,
    NEXT_PUBLIC_REQUIRE_EMAIL_VERIFICATION:
      process.env.NEXT_PUBLIC_REQUIRE_EMAIL_VERIFICATION ?? "false",
  },
  outputFileTracingRoot: workspaceRoot,
  reactStrictMode: true,
  transpilePackages: [
    "@keephq/api-client",
    "@keephq/api-contract",
    "@keephq/config",
    "@keephq/firebase",
  ],
};

export default withSentryConfig(nextConfig, {
  org: "aamsdn",
  project: "keep",

  // Build-time auth token for source-map upload (set in Vercel, never committed)
  authToken: process.env.SENTRY_AUTH_TOKEN,

  // Upload a wider set of client files for readable production stack traces
  widenClientFileUpload: true,

  // Only print upload logs in CI
  silent: !process.env.CI,
});
