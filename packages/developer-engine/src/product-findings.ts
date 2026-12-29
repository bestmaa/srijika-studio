import { disclosurePolicy } from './disclosure.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import {
  checkProductRules,
  type ProductRuleDiagnostic,
  type ProductRuleReport,
} from './product-rules/index.js';

export function productFindingForError(error: unknown): ProductRuleDiagnostic {
  const message = error instanceof Error ? error.message : '';
  const bounded =
    /^Product scan exceeds (?:16 MiB of source|32 directory levels|4096 source files)\.$/.test(
      message,
    );
  return {
    code: bounded ? 'product/scan' : 'product/config',
    file: 'srijika.rules.json',
    line: 1,
    column: 1,
    message:
      bounded || message.startsWith('srijika.rules.json · ')
        ? message
        : 'Unable to read or evaluate the product policy.',
    remediation: bounded
      ? 'Choose smaller ownership or test roots, then run the check again.'
      : 'Check the policy file, rule values and project paths, then run the check again.',
  };
}

export async function productFindings(root: string): Promise<ProductRuleReport> {
  try {
    return await checkProductRules(root);
  } catch (error) {
    return {
      version: 1,
      ok: false,
      enabled: true,
      policy: null,
      checkedFiles: 0,
      truncated: false,
      diagnostics: [productFindingForError(error)],
    };
  }
}

export async function visibleProductFindings(root: string, diagnostics: ProductRuleDiagnostic[]) {
  if (!diagnostics.length) return [];
  const fs = await SrijikaProjectFileSystem.open(root);
  const cache = new Map<string, ReturnType<typeof disclosurePolicy>>();
  async function permits({ file, message, remediation }: ProductRuleDiagnostic) {
    const parts = file.split('/');
    for (let i = 0; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      let rule = cache.get(dir);
      if (!rule) {
        if (dir) await fs.inspectDirectory(dir);
        rule = disclosurePolicy(dir ? fs.resolve(dir) : fs.root);
        cache.set(dir, rule);
      }
      const policy = await rule;
      if (
        !policy.allowsPath(parts.slice(i).join('/')) ||
        !policy.allowsText(message.replaceAll('\\', '/')) ||
        !policy.allowsText(remediation)
      )
        return false;
    }
    return true;
  }
  const visible: ProductRuleDiagnostic[] = [];
  for (const diagnostic of diagnostics) {
    visible.push(
      (await permits(diagnostic).catch(() => false))
        ? diagnostic
        : {
            ...diagnostic,
            file: '[withheld]',
            message: 'Details withheld. Inspect the finding locally.',
            remediation: 'Review the local policy and source.',
          },
    );
  }
  return visible;
}
