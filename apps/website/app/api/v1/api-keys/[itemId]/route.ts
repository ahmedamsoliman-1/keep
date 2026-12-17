import {
  deleteVersionRequestSchema,
  updateApiKeyItemRequestSchema,
} from "@keephq/api-contract";
import { FirestoreApiKeyRepository } from "@keephq/firebase/repositories/api-key";
import type { NextRequest } from "next/server";

import {
  errorResponse,
  invalidRequestResponse,
  successResponse,
} from "@/lib/api-response";
import { isApiKeysEnabled } from "@/lib/features";
import { getAdminFirestore } from "@/lib/firebase-admin";
import { getWriteAccess } from "@/lib/request-auth";
import { trackKeepEvent } from "@/lib/trail-pulse";

export const dynamic = "force-dynamic";

function disabledResponse(requestId: string) {
  return errorResponse(
    { code: "API_KEYS_DISABLED", message: "Keep API Keys is not enabled." },
    requestId,
    404,
  );
}

function versionConflict(
  requestId: string,
  expected: number,
  current: number | undefined,
) {
  return errorResponse(
    {
      code: "API_KEY_VERSION_CONFLICT",
      message: "The API key was changed on another device.",
      details: { expectedVersion: expected, currentVersion: current },
    },
    requestId,
    409,
  );
}

function notFound(requestId: string) {
  return errorResponse(
    {
      code: "API_KEY_ITEM_NOT_FOUND",
      message: "API key not found.",
    },
    requestId,
    404,
  );
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ itemId: string }> },
) {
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

  const parsed = updateApiKeyItemRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return invalidRequestResponse(requestId);
  const { itemId } = await context.params;

  try {
    const result = await new FirestoreApiKeyRepository(
      getAdminFirestore(),
    ).update(access.ownerId, itemId, parsed.data);
    if (!result) return notFound(requestId);
    if ("conflictVersion" in result)
      return versionConflict(
        requestId,
        parsed.data.expectedVersion,
        result.conflictVersion,
      );
    trackKeepEvent({
      event: "api_key.updated",
      userId: access.ownerId,
      properties: { itemId },
    });
    return successResponse(result, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The API key could not be updated.",
      },
      requestId,
      503,
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ itemId: string }> },
) {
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

  const parsed = deleteVersionRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return invalidRequestResponse(requestId);
  const { itemId } = await context.params;

  try {
    const result = await new FirestoreApiKeyRepository(
      getAdminFirestore(),
    ).delete(access.ownerId, itemId, parsed.data.expectedVersion);
    if (!result) return notFound(requestId);
    if ("conflictVersion" in result)
      return versionConflict(
        requestId,
        parsed.data.expectedVersion,
        result.conflictVersion,
      );
    trackKeepEvent({
      event: "api_key.deleted",
      userId: access.ownerId,
      properties: { itemId },
    });
    return successResponse(result, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The API key could not be deleted.",
      },
      requestId,
      503,
    );
  }
}
