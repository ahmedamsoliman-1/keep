import {
  deleteVersionRequestSchema,
  updatePromptItemRequestSchema,
} from "@keephq/api-contract";
import { FirestorePromptRepository } from "@keephq/firebase/repositories/prompt";
import type { NextRequest } from "next/server";

import {
  errorResponse,
  invalidRequestResponse,
  successResponse,
} from "@/lib/api-response";
import { isPromptsEnabled } from "@/lib/features";
import { getAdminFirestore } from "@/lib/firebase-admin";
import { getWriteAccess } from "@/lib/request-auth";
import { trackKeepEvent } from "@/lib/trail-pulse";

export const dynamic = "force-dynamic";

function disabledResponse(requestId: string) {
  return errorResponse(
    { code: "PROMPTS_DISABLED", message: "Keep Prompts is not enabled." },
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
      code: "PROMPT_VERSION_CONFLICT",
      message: "The prompt was changed on another device.",
      details: { expectedVersion: expected, currentVersion: current },
    },
    requestId,
    409,
  );
}

function notFound(requestId: string) {
  return errorResponse(
    { code: "PROMPT_ITEM_NOT_FOUND", message: "Prompt not found." },
    requestId,
    404,
  );
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ promptId: string }> },
) {
  const requestId = crypto.randomUUID();
  if (!isPromptsEnabled()) return disabledResponse(requestId);

  const access = await getWriteAccess(request, "prompts:write");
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

  const parsed = updatePromptItemRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return invalidRequestResponse(requestId);
  const { promptId } = await context.params;

  try {
    const result = await new FirestorePromptRepository(
      getAdminFirestore(),
    ).update(access.ownerId, promptId, parsed.data);
    if (!result) return notFound(requestId);
    if ("conflictVersion" in result)
      return versionConflict(
        requestId,
        parsed.data.expectedVersion,
        result.conflictVersion,
      );
    trackKeepEvent({
      event: "prompt.updated",
      userId: access.ownerId,
      properties: { promptId },
    });
    return successResponse(result, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The prompt could not be updated.",
      },
      requestId,
      503,
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ promptId: string }> },
) {
  const requestId = crypto.randomUUID();
  if (!isPromptsEnabled()) return disabledResponse(requestId);

  const access = await getWriteAccess(request, "prompts:write");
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
  const { promptId } = await context.params;

  try {
    const result = await new FirestorePromptRepository(
      getAdminFirestore(),
    ).delete(access.ownerId, promptId, parsed.data.expectedVersion);
    if (!result) return notFound(requestId);
    if ("conflictVersion" in result)
      return versionConflict(
        requestId,
        parsed.data.expectedVersion,
        result.conflictVersion,
      );
    trackKeepEvent({
      event: "prompt.deleted",
      userId: access.ownerId,
      properties: { promptId },
    });
    return successResponse(result, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The prompt could not be deleted.",
      },
      requestId,
      503,
    );
  }
}
