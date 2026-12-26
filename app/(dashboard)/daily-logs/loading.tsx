export default function DailyLogsLoading() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <div className="h-7 w-40 rounded-lg bg-slate-200" />
          <div className="h-4 w-72 rounded-md bg-slate-200" />
        </div>
        <div className="h-10 w-44 rounded-xl bg-slate-200" />
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-9 w-32 rounded-xl bg-slate-200" />
        ))}
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="divide-y divide-slate-100">
          {[1, 2, 3, 4, 5].map((row) => (
            <div key={row} className="flex items-center justify-between gap-4 p-4">
              <div className="space-y-2">
                <div className="h-4 w-48 rounded bg-slate-200" />
                <div className="h-3 w-32 rounded bg-slate-100" />
              </div>
              <div className="h-6 w-20 rounded-full bg-slate-200" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
