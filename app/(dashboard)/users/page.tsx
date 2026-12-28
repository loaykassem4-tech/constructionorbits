import { ErrorBanner } from "@/components/ErrorBanner";
import { UsersManagementClient } from "@/components/UsersManagementClient";
import { listManagedUsers } from "@/lib/admin-users";
import { requirePermission } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function UsersAdminPage() {
  const admin = await requirePermission("users:manage", {
    nextPath: "/users",
  });

  const { users, activeAdminCount, error } = await listManagedUsers(admin);

  if (error) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            إدارة المستخدمين والصلاحيات
          </h1>
        </div>
        <ErrorBanner message={error} />
      </div>
    );
  }

  return (
    <UsersManagementClient
      users={users}
      currentAdminId={admin.id}
      activeAdminCount={activeAdminCount}
    />
  );
}
