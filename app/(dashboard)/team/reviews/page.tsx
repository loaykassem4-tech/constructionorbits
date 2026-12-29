import { ErrorBanner } from "@/components/ErrorBanner";
import { ReviewsClient } from "@/components/ReviewsClient";
import { requirePermission } from "@/lib/auth";
import { getReviewsPageData } from "@/lib/reviews-data";

export const dynamic = "force-dynamic";

export default async function PerformanceReviewsPage() {
  const user = await requirePermission("overview:view", {
    nextPath: "/team/reviews",
  });
  const data = await getReviewsPageData(user);

  if (data.error) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          تقييمات الأداء
        </h1>
        <ErrorBanner message={data.error} />
      </div>
    );
  }

  return (
    <ReviewsClient
      callerId={user.id}
      callerRole={user.role}
      data={data}
    />
  );
}
