export interface GenUIArtifact {
  readonly id: string;
  readonly title: string;
  readonly code: string;
  readonly source?: 'starter' | 'session';
  readonly allowedActions?: readonly string[];
}

export interface ActionValidationResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

export interface GenUIParseErrorLike {
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
}

export const STARTER_ARTIFACTS: readonly GenUIArtifact[] = [
  {
    id: 'dashboard',
    title: 'Observatory Dashboard',
    source: 'starter',
    allowedActions: [],
    code: [
      'root = Container("column", 1, "round", [header, status, gauge, spark, tok])',
      'header = Text("TERMINA OBSERVATORY", "cyan", true, false)',
      'status = StatusMessage("Runtime services healthy", "success")',
      'gauge = Gauge(42, "Context Window Utilization", 24)',
      'spark = Sparkline([14, 22, 35, 48, 42, 38, 40, 42])',
      'tok = TokenCounter(4200, 10000, "tokens")',
    ].join('\n'),
  },
  {
    id: 'form',
    title: 'Cluster Config',
    source: 'starter',
    allowedActions: ['deployApp', 'cancelDeploy'],
    code: [
      'root = Container("column", 1, "round", [title, info, cluster, region, confirm])',
      'title = Text("Target Service Configuration", "yellow", true, false)',
      'info = Alert("Environment Setup", "Select runtime cluster and region below", "info")',
      'cluster = Select("cluster", "Target Cluster", ["production-k8s", "staging-cluster", "dev-sandbox"])',
      'region = Select("region", "Cloud Region", ["us-east-1", "eu-central-1", "ap-south-1"])',
      'confirm = Confirm("Apply Deployment", "deployApp", "cancelDeploy")',
    ].join('\n'),
  },
  {
    id: 'diff',
    title: 'Patch Review',
    source: 'starter',
    allowedActions: ['approvePatch', 'rejectPatch'],
    code: [
      'root = Container("column", 1, "round", [header, diff, confirm])',
      'header = Text("Tool Output Patch Review", "magenta", true, false)',
      'diff = DiffView("--- a/config.json\\n+++ b/config.json\\n@@ -1,3 +1,3 @@\\n-  \\"mode\\": \\"sandbox\\"\\n+  \\"mode\\": \\"production\\"")',
      'confirm = Confirm("Approve Patch", "approvePatch", "rejectPatch")',
    ].join('\n'),
  },
];

export function validateGenUIAction(action: string, allowedActions: readonly string[]): ActionValidationResult {
  if (allowedActions.includes(action)) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: `Action "${action}" is not allowlisted by this host artifact`,
  };
}

export function formatGenUIErrors(errors: readonly GenUIParseErrorLike[] | undefined): string[] {
  if (!errors || errors.length === 0) return [];
  return errors.map((e) => {
    const loc = e.line !== undefined
      ? `Line ${e.line}${e.column !== undefined ? `:${e.column}` : ''} — `
      : '';
    return `${loc}${e.message}`;
  });
}
