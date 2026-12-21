"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

/**
 * Captures errors that escape every route-level error boundary, anywhere in
 * the App Router. Renders a minimal page because the root layout may be
 * what failed.
 */
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          display: "grid",
          placeItems: "center",
          minHeight: "100vh",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <div style={{ textAlign: "center" }}>
          <h1>Something went wrong</h1>
          <p style={{ opacity: 0.7 }}>
            {error.digest ? `Ref: ${error.digest}` : null}
          </p>
        </div>
      </body>
    </html>
  );
}
