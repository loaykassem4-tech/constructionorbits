import { FloatingAssistantAndWhatsApp } from "@/components/FloatingAssistantAndWhatsApp";
import { SidebarShell } from "@/components/SidebarShell";
import { requireUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireUser();
  const canUseAssistant = hasPermission(user.role, "assistant:use");
  const isAssistantConfigured = Boolean(
    process.env.N8N_READ_AGENT_WEBHOOK?.trim()
  );

  return (
    <SidebarShell
      user={{
        fullName: user.full_name,
        role: user.role,
      }}
    >
      {children}
      <FloatingAssistantAndWhatsApp
        userId={user.id}
        userRole={user.role}
        canUseAssistant={canUseAssistant}
        isConfigured={isAssistantConfigured}
      />
    </SidebarShell>
  );
}
