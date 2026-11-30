import {
  deleteVersionRequestSchema,
  updateAuthenticatorItemRequestSchema,
} from "@keephq/api-contract";
import { FirestoreAuthenticatorRepository } from "@keephq/firebase/repositories/authenticator";
import type { NextRequest } from "next/server";

import {
  errorResponse,
  invalidRequestResponse,
  successResponse,
} from "@/lib/api-response";
import { isAuthenticatorEnabled } from "@/lib/features";
import { getAdminFirestore } from "@/lib/firebase-admin";
import { getWriteAccess } from "@/lib/request-auth";
import { trackKeepEvent } from "@/lib/trail-pulse";

export const dynamic = "force-dynamic";

function disabledResponse(requestId: string) {
  return errorResponse(
    {
      code: "AUTHENTICATOR_DISABLED",
      message: "Keep Authenticator is not enabled.",
    },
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
      code: "AUTHENTICATOR_VERSION_CONFLICT",
      message: "The authenticator account was changed on another device.",
      details: { expectedVersion: expected, currentVersion: current },
    },
    requestId,
    409,
  );
}

function notFound(requestId: string) {
  return errorResponse(
    {
      code: "AUTHENTICATOR_ITEM_NOT_FOUND",
      message: "Authenticator account not found.",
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
  if (!isAuthenticatorEnabled()) return disabledResponse(requestId);

  const access = await getWriteAccess(request, "authenticator:write");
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

  const parsed = updateAuthenticatorItemRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return invalidRequestResponse(requestId);
  const { itemId } = await context.params;

  try {
    const result = await new FirestoreAuthenticatorRepository(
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
      event: "authenticator.updated",
      userId: access.ownerId,
      properties: { itemId },
    });
    return successResponse(result, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The authenticator account could not be updated.",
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
  if (!isAuthenticatorEnabled()) return disabledResponse(requestId);

  const access = await getWriteAccess(request, "authenticator:write");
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
    const result = await new FirestoreAuthenticatorRepository(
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
      event: "authenticator.deleted",
      userId: access.ownerId,
      properties: { itemId },
    });
    return successResponse(result, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The authenticator account could not be deleted.",
      },
      requestId,
      503,
    );
  }
}
