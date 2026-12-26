import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ResetPasswordPage() {
  let hasServerSession = false;
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    hasServerSession = Boolean(user);
  } catch {
    hasServerSession = false;
  }

  return <ResetPasswordForm hasServerSession={hasServerSession} />;
}
