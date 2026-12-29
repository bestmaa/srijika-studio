export const productLineLimit = 28;

export const productProfiles = {
  game: {
    ownersRoot: 'src/systems',
    maxMeaningfulLines: productLineLimit,
    example: 'physics/step.ts',
    purpose: 'Keep gameplay systems independent of private simulation and rendering details.',
  },
  saas: {
    ownersRoot: 'src/features',
    maxMeaningfulLines: productLineLimit,
    example: 'subscriptions/plan.ts',
    purpose: 'Keep tenant-facing features independent of other feature implementations.',
  },
  'e-commerce': {
    ownersRoot: 'src/domains',
    maxMeaningfulLines: productLineLimit,
    example: 'checkout/price.ts',
    purpose: 'Separate catalog, checkout and fulfillment code behind shared contracts.',
  },
  restaurant: {
    ownersRoot: 'src/stations',
    maxMeaningfulLines: productLineLimit,
    example: 'kitchen/ticket.ts',
    purpose: 'Separate ordering, kitchen and counter workflows.',
  },
  healthcare: {
    ownersRoot: 'src/workflows',
    maxMeaningfulLines: productLineLimit,
    example: 'intake/form.ts',
    purpose: 'Separate intake, scheduling and record workflows for review.',
  },
  crm: {
    ownersRoot: 'src/modules',
    maxMeaningfulLines: productLineLimit,
    example: 'leads/assignment.ts',
    purpose: 'Keep customer, lead and deal modules independently testable.',
  },
  api: {
    ownersRoot: 'src/features',
    maxMeaningfulLines: productLineLimit,
    example: 'orders/handler.ts',
    purpose: 'Keep service features private and handlers small.',
  },
} as const;

export type ProductProfile = keyof typeof productProfiles | 'custom';

export interface ProductRules {
  version: 2;
  profile: ProductProfile;
  enabled: boolean;
  ownersRoot: string;
  sharedRoot: string;
  maxMeaningfulLines: number;
  tests: false | { root: string };
  libraries: { allow: string[]; deny: string[] };
  backend?: { maxMeaningfulLines: number };
}

export interface ProductRuleDiagnostic {
  code: string;
  file: string;
  line: number;
  column: number;
  message: string;
  remediation: string;
}

export interface ProductRuleReport {
  version: 1;
  ok: boolean;
  enabled: boolean;
  policy: ProductRules | null;
  checkedFiles: number;
  diagnostics: ProductRuleDiagnostic[];
  truncated: boolean;
}
