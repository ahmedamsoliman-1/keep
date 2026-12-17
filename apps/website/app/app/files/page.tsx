import { notFound, redirect } from "next/navigation";

import { FileSecretWorkspace } from "@/components/files/file-secret-workspace";
import { AppShell } from "@/components/layout/app-shell";
import {
  isEmailVerificationRequired,
  isFileSecretsEnabled,
} from "@/lib/features";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function FileSecretsPage() {
  if (!isFileSecretsEnabled()) notFound();
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (isEmailVerificationRequired() && !user.emailVerified) {
    redirect("/verify-email");
  }

  return (
    <AppShell
      eyebrow="Workspace"
      title="File Secrets"
      userEmail={user.email}
      userName={user.displayName}
    >
      <section className="mx-auto max-w-6xl">
        <FileSecretWorkspace />
      </section>
    </AppShell>
  );
}
