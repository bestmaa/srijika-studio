import { expect, it } from 'vitest';
import { nextOwnerSignatures } from '../src/next-owner-signatures.js';

it('distinguishes empty props, typed fixtures and client entries from project sources', () => {
  const sources = {
    'src/Props.ts':
      'export type Required = { text: string }; export type Optional = { text?: string };',
    'src/Client.tsx': `'use strict';
'use client';
import type { Required, Optional } from '@/Props';
export function Button(props: Required) { return props.text; }
export function OptionalButton(props: Optional) { return props.text ?? ''; }
export function NoArgument() { return ''; }
export function DefaultArgument(props: Required = {text: ''}) { return props.text; }
export function OptionalArgument(props?: Required) { return props?.text; }
export function DefaultOptional(props: Optional = {}) { return props.text; }
`,
    'src/index.ts': "export { Button as Confirm } from './Client';",
    'src/Server.tsx': "export async function Server() { return 'hello'; }",
  };
  const signature = nextOwnerSignatures(Object.keys(sources), sources, { '@/': 'src' });
  expect(signature('src/index.ts', 'Confirm')).toEqual({ client: true, fixtureRequired: true });
  expect(signature('src/Client.tsx', 'OptionalButton')).toEqual({
    client: true,
    fixtureRequired: false,
  });
  expect(signature('src/Client.tsx', 'NoArgument').fixtureRequired).toBe(false);
  expect(signature('src/Client.tsx', 'DefaultArgument').fixtureRequired).toBe(true);
  expect(signature('src/Client.tsx', 'OptionalArgument').fixtureRequired).toBe(true);
  expect(signature('src/Client.tsx', 'DefaultOptional').fixtureRequired).toBe(false);
  expect(signature('src/Server.tsx', 'Server')).toEqual({ client: false, fixtureRequired: false });
});

it('requires a fixture when an external base interface is unavailable in the source snapshot', () => {
  const entry = 'src/Dialog.tsx';
  const source = `import type { DialogProps } from '@example/ui';
interface Base extends DialogProps {}
interface LocalProps extends Base { optional?: string }
interface Optional { label?: string }
interface LocalOptional extends Optional {}
export function DialogUI(props: LocalProps) { return props.label; }
export function OptionalUI(props: LocalOptional) { return props.label ?? ''; }`;
  const signature = nextOwnerSignatures([entry], { [entry]: source }, {});
  expect(signature(entry, 'DialogUI').fixtureRequired).toBe(true);
  expect(signature(entry, 'OptionalUI').fixtureRequired).toBe(false);
});
