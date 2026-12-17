export interface SourceScan {
  files: {
    path: string;
    source: string;
    imports: {
      path?: string;
      line: number;
      column: number;
      reason: string;
    }[];
    tests?: { name: string; line: number; column: number }[];
  }[];
  inputs: string[];
}
