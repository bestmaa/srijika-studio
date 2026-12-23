// @vitest-environment jsdom

import { expect, it } from 'vitest';
import { srijikaMark } from '../../packages/developer-engine/src/brand';

it('renders the default artwork inline and keeps a custom admin name as text', async () => {
  const root = document.createElement('div');
  root.id = 'app';
  root.dataset['mount'] = '/admin';
  document.body.append(root);
  const { logo, setBrand } = await import('../../packages/cli/src/static-admin/dom');
  const panel = logo();
  const svg = panel.querySelector('svg.mark');
  const artwork = new DOMParser().parseFromString(srijikaMark, 'image/svg+xml').documentElement;
  expect(panel.textContent).toBe('Srijika Studio');
  artwork.setAttribute('class', 'mark');
  artwork.setAttribute('aria-hidden', 'true');
  expect(svg?.isEqualNode(artwork)).toBe(true);
  expect(panel.querySelector('img')).toBeNull();
  const name = 'Kitchen <img src="logo">';
  setBrand(name);
  const custom = logo();
  expect(custom.textContent).toBe(name);
  expect(custom.querySelector('svg, img')).toBeNull();
  root.remove();
});
