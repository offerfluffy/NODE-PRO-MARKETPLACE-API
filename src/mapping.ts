export const RATES_EU_NORTH_1 = {
  hoursPerMonth: 730,
  // AWS Fargate Linux/x86 on-demand pricing in eu-north-1 (Stockholm)
  vCpuPerHourUsd: 0.04248,
  gibPerHourUsd: 0.004665,
} as const;

interface ContainerResources {
  requests?: { cpu?: string; memory?: string };
  limits?: { cpu?: string; memory?: string };
}

interface DeploymentContainer {
  resources?: ContainerResources;
}

interface DeploymentInputs {
  spec?: {
    replicas?: number;
    template?: {
      spec?: {
        containers?: DeploymentContainer[];
      };
    };
  };
}

interface PulumiStepState {
  type?: string;
  inputs?: DeploymentInputs;
}

export interface PulumiPreviewStep {
  op?: string;
  newState?: PulumiStepState;
  oldState?: PulumiStepState;
}

export interface PulumiPreviewJson {
  steps?: PulumiPreviewStep[];
}

export function parseCpuCores(raw: string | undefined): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  if (trimmed.endsWith('m')) {
    const milli = Number(trimmed.slice(0, -1));
    return Number.isFinite(milli) ? milli / 1000 : 0;
  }
  const cores = Number(trimmed);
  return Number.isFinite(cores) ? cores : 0;
}

export function parseMemoryGiB(raw: string | undefined): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  const match = /^([0-9]+(?:\.[0-9]+)?)(Ki|Mi|Gi|Ti|K|M|G|T)?$/.exec(trimmed);
  if (!match) return 0;

  const value = Number(match[1]);
  const unit = match[2] ?? '';

  switch (unit) {
    case 'Ki':
      return value / (1024 * 1024);
    case 'Mi':
      return value / 1024;
    case 'Gi':
      return value;
    case 'Ti':
      return value * 1024;
    case 'K':
      return value / 1_000_000;
    case 'M':
      return value / 1_000;
    case 'G':
      return value;
    case 'T':
      return value * 1_000;
    default:
      return value / (1024 * 1024 * 1024);
  }
}

export function calculatePlanCostUsd(plan: PulumiPreviewJson): number {
  let totalMonthlyUsd = 0;

  for (const step of plan.steps ?? []) {
    if (step.op === 'delete') continue;

    const state = step.newState ?? step.oldState;
    if (state?.type !== 'kubernetes:apps/v1:Deployment') continue;

    const spec = state.inputs?.spec;
    const replicas = Number(spec?.replicas ?? 1);
    const containers = spec?.template?.spec?.containers ?? [];

    for (const container of containers) {
      const cpuCores = parseCpuCores(
        container.resources?.requests?.cpu ?? container.resources?.limits?.cpu,
      );
      const memGiB = parseMemoryGiB(
        container.resources?.requests?.memory ??
          container.resources?.limits?.memory,
      );
      const hourlyPerPod =
        cpuCores * RATES_EU_NORTH_1.vCpuPerHourUsd +
        memGiB * RATES_EU_NORTH_1.gibPerHourUsd;

      totalMonthlyUsd += replicas * hourlyPerPod * RATES_EU_NORTH_1.hoursPerMonth;
    }
  }

  return Number(totalMonthlyUsd.toFixed(2));
}
