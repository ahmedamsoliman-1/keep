import { importEnvironmentRequestSchema } from "@keephq/api-contract";
import { FirestoreEnvironmentRepository } from "@keephq/firebase/repositories/environment";
import type { NextRequest } from "next/server";

import {
  errorResponse,
  invalidRequestResponse,
  successResponse,
} from "@/lib/api-response";
import { getAdminFirestore } from "@/lib/firebase-admin";
import { getWriteAccess } from "@/lib/request-auth";
import { trackKeepEvent } from "@/lib/trail-pulse";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ environmentId: string }> },
) {
  const requestId = crypto.randomUUID();
  const access = await getWriteAccess(request, "variables:write");
  if (!access.ok) {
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
  }

  const parsed = importEnvironmentRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return invalidRequestResponse(requestId);

  const { environmentId } = await context.params;
  try {
    const result = await new FirestoreEnvironmentRepository(
      getAdminFirestore(),
    ).importVariables(access.ownerId, environmentId, parsed.data);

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
          message: "The environment changed before the import was committed.",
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
          message: "This operation ID was already used for another import.",
        },
        requestId,
        409,
      );
    }
    if ("identityConflict" in result) {
      return errorResponse(
        {
          code: "DUPLICATE_VARIABLE",
          message: "An imported variable no longer matches the current key.",
        },
        requestId,
        409,
      );
    }

    trackKeepEvent({
      id: `environment.import:${parsed.data.operationId}`,
      event: "environment.variables.imported",
      userId: access.ownerId,
      properties: {
        environmentId,
        variableCount: parsed.data.variables.length,
      },
    });
    return successResponse(result, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The import could not be committed.",
      },
      requestId,
      503,
    );
  }
}
