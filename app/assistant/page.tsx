import { AssistantChat } from "@/components/AssistantChat";

export const dynamic = "force-dynamic";

export default function AssistantPage() {
  const isConfigured = Boolean(process.env.N8N_READ_AGENT_WEBHOOK?.trim());

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          المساعد الذكي
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          استعلام فوري عن حالة يوميات الموقع، العمالة، والمعوقات الميدانية بصلاحية قراءة فقط.
        </p>
      </div>

      <AssistantChat isConfigured={isConfigured} />
    </div>
  );
}
