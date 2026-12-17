import { notFound, redirect } from "next/navigation";

import { ApiKeyWorkspace } from "@/components/api-keys/api-key-workspace";
import { AppShell } from "@/components/layout/app-shell";
import { isApiKeysEnabled, isEmailVerificationRequired } from "@/lib/features";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ApiKeysPage() {
  if (!isApiKeysEnabled()) notFound();
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (isEmailVerificationRequired() && !user.emailVerified) {
    redirect("/verify-email");
  }

  return (
    <AppShell
      eyebrow="Workspace"
      title="API Keys"
      userEmail={user.email}
      userName={user.displayName}
    >
      <section className="mx-auto max-w-6xl">
        <ApiKeyWorkspace />
      </section>
    </AppShell>
  );
}
