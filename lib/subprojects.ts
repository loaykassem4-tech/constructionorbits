import type {
  ProjectEvmItem,
  ProjectEvmMetrics,
  ProjectEvmRollupItem,
} from "./types";

export interface HierarchyNode {
  id: string;
  parent_project_id: string | null;
}

export type SubprojectValidationCode =
  | "OK"
  | "SELF_PARENT_FORBIDDEN"
  | "PARENT_PROJECT_NOT_FOUND"
  | "SUBPROJECT_DEPTH_EXCEEDED"
  | "PARENT_HAS_SUBPROJECTS";

export interface SubprojectValidationResult {
  ok: boolean;
  code: SubprojectValidationCode;
  message?: string;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function sumNullableNumbers(
  values: Array<number | null | undefined>
): number | null {
  let hasValue = false;
  let total = 0;
  for (const val of values) {
    if (typeof val === "number" && Number.isFinite(val)) {
      hasValue = true;
      total += val;
    }
  }
  return hasValue ? roundTo(total, 2) : null;
}

/**
 * Computes EVM derived metrics strictly from summed EV, PV, AC, BAC.
 * CPI = SUM(EV) / SUM(AC), SPI = SUM(EV) / SUM(PV).
 * Never averages individual project ratios.
 */
export function computeEvmFromSums(sums: {
  total_contract_value: number | null;
  total_budget_bac: number | null;
  total_pv: number | null;
  total_ev: number | null;
  total_ac: number | null;
}): ProjectEvmMetrics {
  const { total_contract_value, total_budget_bac, total_pv, total_ev, total_ac } =
    sums;

  const cost_variance_cv =
    total_ev === null && total_ac === null
      ? null
      : roundTo((total_ev ?? 0) - (total_ac ?? 0), 2);

  const schedule_variance_sv =
    total_ev === null && total_pv === null
      ? null
      : roundTo((total_ev ?? 0) - (total_pv ?? 0), 2);

  const cpi =
    total_ac !== null && total_ac > 0 && total_ev !== null
      ? roundTo(total_ev / total_ac, 4)
      : null;

  const spi =
    total_pv !== null && total_pv > 0 && total_ev !== null
      ? roundTo(total_ev / total_pv, 4)
      : null;

  const eac =
    total_budget_bac !== null &&
    total_ac !== null &&
    total_ac > 0 &&
    total_ev !== null &&
    total_ev > 0
      ? roundTo(total_budget_bac / (total_ev / total_ac), 2)
      : null;

  return {
    total_contract_value,
    total_budget_bac,
    total_pv,
    total_ev,
    total_ac,
    cost_variance_cv,
    schedule_variance_sv,
    cpi,
    spi,
    eac,
  };
}

/**
 * Validates single-level parent/sub-project hierarchy rules in BOTH directions:
 *  - No self-parenting
 *  - Target parent must exist and cannot itself be a sub-project
 *  - A project that already has sub-projects cannot become a sub-project
 */
export function validateSubprojectAssignment(
  projects: readonly HierarchyNode[],
  projectId: string | null,
  parentProjectId: string | null
): SubprojectValidationResult {
  if (!parentProjectId) {
    return { ok: true, code: "OK" };
  }

  if (projectId && projectId === parentProjectId) {
    return {
      ok: false,
      code: "SELF_PARENT_FORBIDDEN",
      message: "لا يمكن ربط المشروع بنفسه كمشروع فرعي.",
    };
  }

  const parent = projects.find((p) => p.id === parentProjectId);
  if (!parent) {
    return {
      ok: false,
      code: "PARENT_PROJECT_NOT_FOUND",
      message: "المشروع الرئيسي المحدد غير موجود.",
    };
  }

  if (parent.parent_project_id !== null) {
    return {
      ok: false,
      code: "SUBPROJECT_DEPTH_EXCEEDED",
      message:
        "لا يمكن إضافة مشروع فرعي تحت مشروع فرعي (الحد الأقصى مستوى واحد فقط).",
    };
  }

  if (projectId) {
    const hasChildren = projects.some((p) => p.parent_project_id === projectId);
    if (hasChildren) {
      return {
        ok: false,
        code: "PARENT_HAS_SUBPROJECTS",
        message:
          "لا يمكن تحويل مشروع رئيسي لديه مشاريع فرعية إلى مشروع فرعي.",
      };
    }
  }

  return { ok: true, code: "OK" };
}

/**
 * Computes a parent project's roll-up metrics (own + direct sub-projects)
 * with CPI/SPI derived strictly from summed EV, PV, and AC.
 */
export function computeProjectRollup(
  project: ProjectEvmItem,
  directSubprojects: readonly ProjectEvmItem[]
): ProjectEvmRollupItem {
  const isSubproject = project.parent_project_id !== null;
  const subprojects = isSubproject ? [] : directSubprojects;

  const children_contract_value = sumNullableNumbers(
    subprojects.map((c) => c.total_contract_value)
  );
  const children_budget_bac = sumNullableNumbers(
    subprojects.map((c) => c.total_budget_bac)
  );
  const children_pv = sumNullableNumbers(subprojects.map((c) => c.total_pv));
  const children_ev = sumNullableNumbers(subprojects.map((c) => c.total_ev));
  const children_ac = sumNullableNumbers(subprojects.map((c) => c.total_ac));

  const rollupMetrics = isSubproject
    ? computeEvmFromSums({
        total_contract_value: project.total_contract_value,
        total_budget_bac: project.total_budget_bac,
        total_pv: project.total_pv,
        total_ev: project.total_ev,
        total_ac: project.total_ac,
      })
    : computeEvmFromSums({
        total_contract_value: sumNullableNumbers([
          project.total_contract_value,
          children_contract_value,
        ]),
        total_budget_bac: sumNullableNumbers([
          project.total_budget_bac,
          children_budget_bac,
        ]),
        total_pv: sumNullableNumbers([project.total_pv, children_pv]),
        total_ev: sumNullableNumbers([project.total_ev, children_ev]),
        total_ac: sumNullableNumbers([project.total_ac, children_ac]),
      });

  return {
    ...project,
    ...rollupMetrics,
    is_subproject: isSubproject,
    subprojects_count: subprojects.length,
    own_contract_value: project.total_contract_value,
    own_budget_bac: project.total_budget_bac,
    own_pv: project.total_pv,
    own_ev: project.total_ev,
    own_ac: project.total_ac,
    children_contract_value,
    children_budget_bac,
    children_pv,
    children_ev,
    children_ac,
  };
}

export interface ProjectHierarchyGroup {
  root: ProjectEvmRollupItem;
  subprojects: ProjectEvmRollupItem[];
}

/**
 * Organizes a flat list of projects into root groups + direct sub-projects.
 * Orphan sub-projects (if parent not visible) are safely surfaced as standalone.
 */
export function buildProjectHierarchyGroups(
  projects: readonly ProjectEvmRollupItem[]
): ProjectHierarchyGroup[] {
  const byId = new Map<string, ProjectEvmRollupItem>();
  for (const p of projects) {
    byId.set(p.id, p);
  }

  const childrenByParent = new Map<string, ProjectEvmRollupItem[]>();
  const roots: ProjectEvmRollupItem[] = [];

  for (const p of projects) {
    if (p.parent_project_id && byId.has(p.parent_project_id)) {
      const list = childrenByParent.get(p.parent_project_id) ?? [];
      list.push(p);
      childrenByParent.set(p.parent_project_id, list);
    } else {
      roots.push(p);
    }
  }

  return roots.map((root) => ({
    root,
    subprojects: childrenByParent.get(root.id) ?? [],
  }));
}

export interface PortfolioTotals {
  totalContractValue: number | null;
  totalBudgetBac: number | null;
  totalPv: number | null;
  totalEv: number | null;
  totalAc: number | null;
  cpi: number | null;
  spi: number | null;
}

/**
 * Computes portfolio-level KPI totals WITHOUT double-counting.
 * Only sums root projects (parent_project_id === null), whose roll-up totals
 * already include their direct sub-projects.
 */
export function computePortfolioTotalsWithoutDoubleCounting(
  projects: readonly ProjectEvmRollupItem[]
): PortfolioTotals {
  const projectIds = new Set(projects.map((p) => p.id));
  const rootProjects = projects.filter(
    (p) => !p.parent_project_id || !projectIds.has(p.parent_project_id)
  );

  const sums = {
    total_contract_value: sumNullableNumbers(
      rootProjects.map((p) => p.total_contract_value)
    ),
    total_budget_bac: sumNullableNumbers(
      rootProjects.map((p) => p.total_budget_bac)
    ),
    total_pv: sumNullableNumbers(rootProjects.map((p) => p.total_pv)),
    total_ev: sumNullableNumbers(rootProjects.map((p) => p.total_ev)),
    total_ac: sumNullableNumbers(rootProjects.map((p) => p.total_ac)),
  };

  const evm = computeEvmFromSums(sums);

  return {
    totalContractValue: evm.total_contract_value,
    totalBudgetBac: evm.total_budget_bac,
    totalPv: evm.total_pv,
    totalEv: evm.total_ev,
    totalAc: evm.total_ac,
    cpi: evm.cpi,
    spi: evm.spi,
  };
}
