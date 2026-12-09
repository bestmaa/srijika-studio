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
  expect(signature('src/Client.tsx', 'DefaultArgument').fixtureRequired).toBe(false);
  expect(signature('src/Server.tsx', 'Server')).toEqual({ client: false, fixtureRequired: false });
});
