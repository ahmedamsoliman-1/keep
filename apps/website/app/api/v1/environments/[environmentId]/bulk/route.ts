import { bulkEnvironmentRequestSchema } from "@keephq/api-contract";
import { FirestoreEnvironmentRepository } from "@keephq/firebase/repositories/environment";
import type { NextRequest } from "next/server";

import {
  errorResponse,
  invalidRequestResponse,
  successResponse,
} from "@/lib/api-response";
import { getAdminFirestore } from "@/lib/firebase-admin";
import { hasTrustedOrigin } from "@/lib/request-security";
import { getSessionUser } from "@/lib/session";
import { trackKeepEvent } from "@/lib/trail-pulse";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ environmentId: string }> },
) {
  const requestId = crypto.randomUUID();
  if (!hasTrustedOrigin(request)) {
    return errorResponse(
      { code: "FORBIDDEN", message: "The request origin is not allowed." },
      requestId,
      403,
    );
  }
  const user = await getSessionUser();
  if (!user) {
    return errorResponse(
      { code: "UNAUTHENTICATED", message: "Authentication is required." },
      requestId,
      401,
    );
  }
  const parsed = bulkEnvironmentRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return invalidRequestResponse(requestId);

  const { environmentId } = await context.params;
  try {
    const result = await new FirestoreEnvironmentRepository(
      getAdminFirestore(),
    ).bulkVariables(user.id, environmentId, parsed.data);
    if (!result) {
      return errorResponse(
        { code: "FORBIDDEN", message: "The environment is unavailable." },
        requestId,
        404,
      );
    }
    if ("conflictVersion" in result) {
      return errorResponse(
        {
          code: "ENVIRONMENT_VERSION_CONFLICT",
          message: "The environment changed before the bulk update.",
          details: {
            expectedVersion: parsed.data.expectedVersion,
            currentVersion: result.conflictVersion,
          },
        },
        requestId,
        409,
      );
    }
    if ("idempotencyConflict" in result) {
      return errorResponse(
        {
          code: "IDEMPOTENCY_CONFLICT",
          message: "This operation ID was already used for another mutation.",
        },
        requestId,
        409,
      );
    }
    if ("duplicate" in result) {
      return errorResponse(
        {
          code: "DUPLICATE_VARIABLE",
          message: "The bulk transformation would create duplicate keys.",
        },
        requestId,
        409,
      );
    }
    if ("missingVariable" in result) {
      return errorResponse(
        {
          code: "PARTIAL_BULK_OPERATION_FAILURE",
          message: "One or more selected variables are no longer available.",
        },
        requestId,
        409,
      );
    }
    trackKeepEvent({
      id: `environment.bulk:${parsed.data.operationId}`,
      event: "environment.variables.bulk.updated",
      userId: user.id,
      properties: {
        environmentId,
        operationCount:
          parsed.data.updates.length + parsed.data.deleteIds.length,
      },
    });
    return successResponse(result, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The bulk operation could not be committed.",
      },
      requestId,
      503,
    );
  }
}
