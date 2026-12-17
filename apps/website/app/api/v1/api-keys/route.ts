import { createApiKeyItemRequestSchema } from "@keephq/api-contract";
import { FirestoreApiKeyRepository } from "@keephq/firebase/repositories/api-key";
import type { NextRequest } from "next/server";

import {
  errorResponse,
  invalidRequestResponse,
  successResponse,
} from "@/lib/api-response";
import { isApiKeysEnabled } from "@/lib/features";
import { getAdminFirestore } from "@/lib/firebase-admin";
import { getRequestPrincipal, getWriteAccess } from "@/lib/request-auth";
import { trackKeepEvent } from "@/lib/trail-pulse";

export const dynamic = "force-dynamic";

function disabledResponse(requestId: string) {
  return errorResponse(
    { code: "API_KEYS_DISABLED", message: "Keep API Keys is not enabled." },
    requestId,
    404,
  );
}

export async function GET(request: NextRequest) {
  const requestId = crypto.randomUUID();
  if (!isApiKeysEnabled()) return disabledResponse(requestId);

  const principal = await getRequestPrincipal(request, "apikeys:read");
  if (!principal)
    return errorResponse(
      { code: "UNAUTHENTICATED", message: "Authentication is required." },
      requestId,
      401,
    );

  try {
    const items = await new FirestoreApiKeyRepository(getAdminFirestore()).list(
      principal.id,
    );
    return successResponse({ items }, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "API keys could not be loaded.",
      },
      requestId,
      503,
    );
  }
}

export async function POST(request: NextRequest) {
  const requestId = crypto.randomUUID();
  if (!isApiKeysEnabled()) return disabledResponse(requestId);

  const access = await getWriteAccess(request, "apikeys:write");
  if (!access.ok)
    return access.reason === "forbidden"
      ? errorResponse(
          { code: "FORBIDDEN", message: "The request origin is not allowed." },
          requestId,
          403,
        )
      : errorResponse(
          { code: "UNAUTHENTICATED", message: "Authentication is required." },
          requestId,
          401,
        );

  const parsed = createApiKeyItemRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return invalidRequestResponse(requestId);

  try {
    const result = await new FirestoreApiKeyRepository(
      getAdminFirestore(),
    ).create(access.ownerId, parsed.data);
    if (!result)
      return errorResponse(
        { code: "FORBIDDEN", message: "A vault is required." },
        requestId,
        404,
      );
    if ("duplicate" in result)
      return errorResponse(
        {
          code: "DUPLICATE_API_KEY",
          message: "An API key with this id already exists.",
        },
        requestId,
        409,
      );
    trackKeepEvent({
      event: "api_key.created",
      userId: access.ownerId,
      properties: { itemId: result.item.id },
    });
    return successResponse(result, requestId, 201);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The API key could not be saved.",
      },
      requestId,
      503,
    );
  }
}
