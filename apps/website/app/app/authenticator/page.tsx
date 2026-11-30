import { notFound, redirect } from "next/navigation";

import { AuthenticatorWorkspace } from "@/components/authenticator/authenticator-workspace";
import { AppShell } from "@/components/layout/app-shell";
import {
  isAuthenticatorEnabled,
  isEmailVerificationRequired,
} from "@/lib/features";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AuthenticatorPage() {
  if (!isAuthenticatorEnabled()) notFound();
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (isEmailVerificationRequired() && !user.emailVerified) {
    redirect("/verify-email");
  }

  return (
    <AppShell
      eyebrow="Workspace"
      title="Authenticator"
      userEmail={user.email}
      userName={user.displayName}
    >
      <section className="mx-auto max-w-6xl">
        <AuthenticatorWorkspace />
      </section>
    </AppShell>
  );
}
