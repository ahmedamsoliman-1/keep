import "server-only";

import {
  TrailPulse,
  type JsonObject,
  type TrailPulseEvent,
} from "@aamsdn/trail-pulse";
import { after } from "next/server";

type KeepEvent = Omit<TrailPulseEvent, "event" | "properties" | "context"> & {
  event: string;
  properties?: JsonObject;
  context?: JsonObject;
};

let client: TrailPulse | null | undefined;

function getClient() {
  if (client !== undefined) return client;

  const endpoint = process.env.TRAILPULSE_URL?.trim();
  const secretKey = process.env.TRAILPULSE_SECRET_KEY?.trim();
  client =
    endpoint && secretKey
      ? new TrailPulse({
          endpoint,
          secretKey,
          timeoutMs: 5_000,
          retries: 3,
          userAgent: "keep-website",
        })
      : null;
  return client;
}

/**
 * Queues non-sensitive product telemetry after the response is committed.
 * TrailPulse is optional and must never affect the user's Keep operation.
 */
export function trackKeepEvent(event: KeepEvent) {
  const trailPulse = getClient();
  if (!trailPulse) return;

  after(async () => {
    try {
      await trailPulse.track(
        {
          ...event,
          context: {
            service: "keep-website",
            ...event.context,
          },
        },
        event.id ? { idempotencyKey: event.id } : undefined,
      );
    } catch {
      // Analytics is deliberately best-effort. Never log event payloads or keys.
    }
  });
}
