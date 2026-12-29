import { AssistantChat } from "@/components/AssistantChat";
import { requirePermission } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function AssistantPage() {
  const user = await requirePermission("assistant:use", {
    nextPath: "/assistant",
  });

  const isConfigured = Boolean(process.env.N8N_READ_AGENT_WEBHOOK?.trim());

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          المساعد الذكي
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          استعلام فوري عن مؤشرات المشاريع، التحليلات والجدول الزمني ضمن نطاق
          صلاحياتك.
        </p>
      </div>

      <AssistantChat
        userId={user.id}
        userRole={user.role}
        isConfigured={isConfigured}
      />
    </div>
  );
}
