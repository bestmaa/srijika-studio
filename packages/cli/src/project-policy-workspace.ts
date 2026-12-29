import { disclosurePolicy, SrijikaProjectFileSystem } from '@srijika/developer-engine';
import { checkProjectPolicy, projectPolicyDetails } from './project-policy.js';
import type { Check } from './workspace-checks.js';

interface PolicyRoot {
  id: string;
  root: string;
}

export async function workspacePolicyLayers(
  root: string,
  projects: readonly PolicyRoot[] = [],
): Promise<Check[]> {
  const fs = await SrijikaProjectFileSystem.open(root);
  const layers: Check[] = [];
  for (const project of [{ id: 'workspace', root: '.' }, ...projects]) {
    const isWorkspace = project.root === '.';
    const scope = isWorkspace ? fs.root : fs.resolve(project.root);
    const policy = await checkProjectPolicy(scope);
    if (!policy) continue;
    const parent = await disclosurePolicy(fs.root).catch(() => undefined);
    const child = isWorkspace ? parent : await disclosurePolicy(scope).catch(() => undefined);
    const visible =
      parent?.allowsText(project.id) &&
      child?.allowsText(project.id) &&
      (isWorkspace || parent?.allowsPath(project.root));
    layers.push({
      app: visible ? project.id : '[withheld]',
      layer: 'product policy',
      status: policy.enabled ? policy.status : 'skipped',
      checkedFiles: policy.checkedFiles,
      details: visible ? projectPolicyDetails(policy) : ['Product policy details withheld.'],
    });
  }
  return layers;
}

export function printWorkspacePolicy(layers: readonly Check[]) {
  for (const { app, status, details } of layers) {
    console.log(`${app} · product policy · ${status}`);
    for (const detail of details) console.error('  ' + detail);
  }
}
