import {
  deleteVersionRequestSchema,
  updateFileSecretItemRequestSchema,
} from "@keephq/api-contract";
import { FirestoreFileSecretRepository } from "@keephq/firebase/repositories/file-secret";
import type { NextRequest } from "next/server";

import {
  errorResponse,
  invalidRequestResponse,
  successResponse,
} from "@/lib/api-response";
import { isFileSecretsEnabled } from "@/lib/features";
import { getAdminFirestore } from "@/lib/firebase-admin";
import { getWriteAccess } from "@/lib/request-auth";
import { trackKeepEvent } from "@/lib/trail-pulse";

export const dynamic = "force-dynamic";

function disabledResponse(requestId: string) {
  return errorResponse(
    {
      code: "FILE_SECRETS_DISABLED",
      message: "Keep File Secrets is not enabled.",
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
      code: "FILE_SECRET_VERSION_CONFLICT",
      message: "The file secret was changed on another device.",
      details: { expectedVersion: expected, currentVersion: current },
    },
    requestId,
    409,
  );
}

function notFound(requestId: string) {
  return errorResponse(
    {
      code: "FILE_SECRET_ITEM_NOT_FOUND",
      message: "File secret not found.",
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
  if (!isFileSecretsEnabled()) return disabledResponse(requestId);

  const access = await getWriteAccess(request, "filesecrets:write");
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

  const parsed = updateFileSecretItemRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return invalidRequestResponse(requestId);
  const { itemId } = await context.params;

  try {
    const result = await new FirestoreFileSecretRepository(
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
      event: "file_secret.updated",
      userId: access.ownerId,
      properties: { itemId },
    });
    return successResponse(result, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The file secret could not be updated.",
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
  if (!isFileSecretsEnabled()) return disabledResponse(requestId);

  const access = await getWriteAccess(request, "filesecrets:write");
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
    const result = await new FirestoreFileSecretRepository(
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
      event: "file_secret.deleted",
      userId: access.ownerId,
      properties: { itemId },
    });
    return successResponse(result, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The file secret could not be deleted.",
      },
      requestId,
      503,
    );
  }
}
