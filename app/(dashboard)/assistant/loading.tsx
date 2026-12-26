export default function AssistantLoading() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="space-y-2">
        <div className="h-7 w-40 rounded-lg bg-slate-200" />
        <div className="h-4 w-80 rounded bg-slate-200" />
      </div>
      <div className="h-[520px] rounded-2xl border border-slate-200 bg-white p-6" />
    </div>
  );
}
