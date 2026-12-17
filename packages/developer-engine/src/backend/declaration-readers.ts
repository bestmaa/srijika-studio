import type { BackendSource } from './analyzer.js';
import type { NativeDeclaration } from './declaration-native.js';
import { readGoDeclaration } from './declaration-go.js';
import { readPythonDeclaration } from './declaration-python.js';
import { readRustDeclaration } from './declaration-rust.js';

type NativeReader = (input: BackendSource) => NativeDeclaration;
const nativeReaders: Record<string, NativeReader> = {
  '.resource.go': readGoDeclaration,
  '.resource.py': readPythonDeclaration,
  '.resource.rs': readRustDeclaration,
};

export const resourceSuffixes = ['.resource.ts', ...Object.keys(nativeReaders)];

export function nativeReader(file: string) {
  const suffix = Object.keys(nativeReaders).find((key) => file.endsWith(key));
  return suffix ? nativeReaders[suffix] : undefined;
}
