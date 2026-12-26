import { SidebarShell } from "@/components/SidebarShell";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireUser();

  return (
    <SidebarShell
      user={{
        fullName: user.full_name,
        role: user.role,
      }}
    >
      {children}
    </SidebarShell>
  );
}
