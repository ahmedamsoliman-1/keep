import { notFound, redirect } from "next/navigation";

import { AppShell } from "@/components/layout/app-shell";
import { PromptWorkspace } from "@/components/prompts/prompt-workspace";
import { isEmailVerificationRequired, isPromptsEnabled } from "@/lib/features";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function PromptsPage() {
  if (!isPromptsEnabled()) notFound();
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (isEmailVerificationRequired() && !user.emailVerified) {
    redirect("/verify-email");
  }

  return (
    <AppShell
      eyebrow="Workspace"
      title="Prompts"
      userEmail={user.email}
      userName={user.displayName}
    >
      <section className="mx-auto max-w-5xl">
        <PromptWorkspace />
      </section>
    </AppShell>
  );
}
