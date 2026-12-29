export interface ProductWorkDiagnostic {
  file: string;
  line: number;
  message: string;
}
export interface ProductWorkCheck {
  name: string;
  ok: boolean;
  checkedFiles: number;
  diagnostics: ProductWorkDiagnostic[];
}
export interface ProductWorkProof {
  ok: boolean;
  scope: 'affected' | 'full';
  reason: string;
  checks: ProductWorkCheck[];
  tests: string[];
  testsExecuted: false;
}
export interface ProductRepair {
  planId: string | null;
  files: string[];
  diff: string;
  proof: ProductWorkProof;
  reason: string;
}
