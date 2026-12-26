import { AlertTriangle } from "lucide-react";

export function ErrorBanner({
  message,
  title = "حدث خطأ",
}: {
  message: string;
  title?: string;
}) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3.5 text-sm text-red-900"
    >
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        <p className="mt-0.5 text-red-800">{message}</p>
      </div>
    </div>
  );
}
