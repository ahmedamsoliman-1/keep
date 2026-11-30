import { createPromptItemRequestSchema } from "@keephq/api-contract";
import { FirestorePromptRepository } from "@keephq/firebase/repositories/prompt";
import type { NextRequest } from "next/server";

import {
  errorResponse,
  invalidRequestResponse,
  successResponse,
} from "@/lib/api-response";
import { isPromptsEnabled } from "@/lib/features";
import { getAdminFirestore } from "@/lib/firebase-admin";
import { getRequestPrincipal, getWriteAccess } from "@/lib/request-auth";
import { trackKeepEvent } from "@/lib/trail-pulse";

export const dynamic = "force-dynamic";

function disabledResponse(requestId: string) {
  return errorResponse(
    { code: "PROMPTS_DISABLED", message: "Keep Prompts is not enabled." },
    requestId,
    404,
  );
}

export async function GET(request: NextRequest) {
  const requestId = crypto.randomUUID();
  if (!isPromptsEnabled()) return disabledResponse(requestId);

  const principal = await getRequestPrincipal(request, "prompts:read");
  if (!principal)
    return errorResponse(
      { code: "UNAUTHENTICATED", message: "Authentication is required." },
      requestId,
      401,
    );

  try {
    const items = await new FirestorePromptRepository(getAdminFirestore()).list(
      principal.id,
    );
    return successResponse({ items }, requestId);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "Prompts could not be loaded.",
      },
      requestId,
      503,
    );
  }
}

export async function POST(request: NextRequest) {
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

  const parsed = createPromptItemRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return invalidRequestResponse(requestId);

  try {
    const result = await new FirestorePromptRepository(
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
          code: "DUPLICATE_PROMPT",
          message: "A prompt with this id already exists.",
        },
        requestId,
        409,
      );
    trackKeepEvent({
      event: "prompt.created",
      userId: access.ownerId,
      properties: { promptId: result.item.id },
    });
    return successResponse(result, requestId, 201);
  } catch {
    return errorResponse(
      {
        code: "FIRESTORE_UNAVAILABLE",
        message: "The prompt could not be saved.",
      },
      requestId,
      503,
    );
  }
}
