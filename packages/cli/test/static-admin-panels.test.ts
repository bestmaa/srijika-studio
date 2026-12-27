import { expect, it, vi } from 'vitest';
import { mayWarm, panelLoader, PanelUnavailable } from '../src/static-admin/panels.js';

it('shares a panel load across intent and navigation and permits a retry after failure', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce('ready');
  const open = panelLoader(load);
  const first = open();
  expect(open()).toBe(first);
  await expect(first).rejects.toBeInstanceOf(PanelUnavailable);
  await expect(open()).resolves.toBe('ready');
  await expect(open()).resolves.toBe('ready');
  expect(load).toHaveBeenCalledTimes(2);
});

it('skips optional transfers when offline or on a constrained connection', () => {
  expect(mayWarm(true)).toBe(true);
  expect(mayWarm(false)).toBe(false);
  expect(mayWarm(true, { saveData: true })).toBe(false);
  expect(mayWarm(true, { effectiveType: 'slow-2g' })).toBe(false);
  expect(mayWarm(true, { effectiveType: '2g' })).toBe(false);
  expect(mayWarm(true, { effectiveType: '4g' })).toBe(true);
});
