import { planInstall, install, type AddOptions } from './planner.js';
import { catalog } from './catalog.js';
export { moduleSupport } from './support.js';
export type { AddOptions } from './planner.js';
export const moduleNames = [
  'auth',
  'roles',
  'audit',
  'settings',
  'file-upload',
  'notifications',
  'reporting',
  'inventory',
  'billing',
  'payroll',
  'payments',
  'messaging',
  'subscriptions',
  'leaderboard',
  'rewards',
  'lobby',
] as const;
export function isModule(name: unknown): name is (typeof moduleNames)[number] {
  return moduleNames.some((item) => item === name);
}
export function planModules(root: string, name: string, options: AddOptions = {}) {
  return planInstall(root, name, options, catalog);
}
export function applyModules(root: string, name: string, planId: string, options: AddOptions = {}) {
  return install(root, name, planId, options, catalog);
}
