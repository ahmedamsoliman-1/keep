// Sentry tunnel handler — committed on purpose.
//
// On Vercel, withSentryConfig() writes `app/sentry-tunnel/route.js` itself and
// rewrites envelope requests (content-type: application/x-sentry-envelope) to
// it, so events travel through this domain instead of being blocked by ad
// blockers. It writes plain JS, which this app's `allowJs: false` rejects
// during the route type-check — the build fails with "Could not find a
// declaration file for module '.../app/sentry-tunnel/route.js'".
//
// Because this TypeScript file already exists, the SDK skips generating its
// own and the build stays deterministic. Do not delete it while Sentry is in
// use, and do not add a `page.tsx` at this path (the tunnel must stay a route
// handler).
export { POST } from "@sentry/nextjs/tunnel";
