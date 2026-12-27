import { expect, it, vi } from 'vitest';
import { optimistic } from '../src/static-admin/optimistic.js';

it('shows a provisional value and restores the latest server value after a denial', async () => {
  const render = vi.fn();
  const submit = optimistic<string>('original', render, () => true);
  const result = submit('proposal', () => Promise.resolve('confirmed'));
  expect(render).toHaveBeenLastCalledWith('proposal', true);
  expect(await result).toBe(true);
  expect(render).toHaveBeenLastCalledWith('confirmed', false);
  await expect(submit('denied', () => Promise.reject(new Error('Denied')))).rejects.toThrow(
    'Denied',
  );
  expect(render).toHaveBeenLastCalledWith('confirmed', false);
});

it('ignores outdated success and failure, including completions after navigation', async () => {
  const render = vi.fn();
  let active = true;
  const submit = optimistic<string>('original', render, () => active);
  let finish!: (value: string) => void;
  const slow = submit(
    'first',
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const failed = submit('second', () => Promise.reject(new Error('Late denial')));
  expect(await submit('third', () => Promise.resolve('latest'))).toBe(true);
  finish('stale');
  expect(await slow).toBe(false);
  expect(await failed).toBe(false);
  expect(render).toHaveBeenLastCalledWith('latest', false);
  const late = submit('outgoing', () => Promise.resolve('incoming'));
  active = false;
  expect(await late).toBe(false);
  expect(render).toHaveBeenLastCalledWith('outgoing', true);
  const commit = vi.fn();
  expect(await submit('detached', commit)).toBe(false);
  expect(commit).not.toHaveBeenCalled();
});
