export const wasmValueTypes = ['i32', 'i64', 'f32', 'f64', 'funcref', 'externref'] as const;
export type WasmValueType = (typeof wasmValueTypes)[number];
export type WasmLimits = { min: number; max: number | null };
export type WasmSignature =
  | { kind: 'function'; parameters: WasmValueType[]; results: WasmValueType[] }
  | ({ kind: 'memory' } & WasmLimits)
  | ({ kind: 'table'; element: 'funcref' | 'externref' } & WasmLimits)
  | { kind: 'global'; value: WasmValueType; mutable: boolean };

const valueTypes = new Map<number, WasmValueType>([
  [0x7f, 'i32'],
  [0x7e, 'i64'],
  [0x7d, 'f32'],
  [0x7c, 'f64'],
  [0x70, 'funcref'],
  [0x6f, 'externref'],
] as const);

const unsupported = (): never => {
  throw new Error('Unsupported WebAssembly interface.');
};
const text = new TextDecoder('utf-8', { fatal: true });

class Reader {
  private offset = 0;
  constructor(private readonly data: Uint8Array) {}

  get done() {
    return this.offset === this.data.length;
  }

  byte() {
    const value = this.data[this.offset++];
    return value ?? unsupported();
  }

  take(length: number) {
    if (length > this.data.length - this.offset) return unsupported();
    const start = this.offset;
    this.offset += length;
    return this.data.subarray(start, this.offset);
  }

  uint() {
    let value = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
      const next = this.byte();
      value += (next & 127) * 2 ** shift;
      if (!(next & 128)) return value <= 0xffffffff ? value : unsupported();
    }
    return unsupported();
  }

  signed(maxBytes: number) {
    for (let index = 0; index < maxBytes; index++) if (!(this.byte() & 128)) return;
    unsupported();
  }

  name() {
    const length = this.uint();
    if (!length || length > 256) return unsupported();
    return text.decode(this.take(length));
  }

  vector<T>(read: () => T, max = 4096): T[] {
    const count = this.uint();
    if (count > max) return unsupported();
    const values: T[] = [];
    for (let index = 0; index < count; index++) values.push(read());
    return values;
  }

  value() {
    return valueTypes.get(this.byte()) ?? unsupported();
  }

  limits(): WasmLimits {
    const flags = this.byte();
    if (flags !== 0 && flags !== 1) return unsupported();
    const min = this.uint();
    return { min, max: flags === 1 ? this.uint() : null };
  }

  table(): WasmSignature {
    const element = this.value();
    if (element !== 'funcref' && element !== 'externref') return unsupported();
    return { kind: 'table', element, ...this.limits() };
  }

  global(): WasmSignature {
    const value = this.value(),
      mutability = this.byte();
    if (mutability > 1) return unsupported();
    return { kind: 'global', value, mutable: mutability === 1 };
  }

  initializer() {
    switch (this.byte()) {
      case 0x41:
        this.signed(5);
        break;
      case 0x42:
        this.signed(10);
        break;
      case 0x43:
        this.take(4);
        break;
      case 0x44:
        this.take(8);
        break;
      case 0x23:
      case 0xd2:
        this.uint();
        break;
      case 0xd0:
        this.signed(5);
        break;
      default:
        unsupported();
    }
    if (this.byte() !== 0x0b) unsupported();
  }
}

export type WasmImport = { module: string; name: string; signature: WasmSignature };
export type WasmExport = { name: string; signature: WasmSignature };

export function readWasmInterface(data: Uint8Array<ArrayBuffer>) {
  // Validation checks the entire module and its indices without instantiating it.
  if (!WebAssembly.validate(data)) return unsupported();
  const reader = new Reader(data);
  if (Buffer.from(reader.take(8)).toString('hex') !== '0061736d01000000') return unsupported();
  const types: WasmSignature[] = [];
  const indices: WasmSignature[][] = [[], [], [], []];
  const imports: WasmImport[] = [],
    exports: WasmExport[] = [];
  const importNames = new Set<string>();
  while (!reader.done) {
    const section = reader.byte();
    const part = new Reader(reader.take(reader.uint()));
    const typeAt = (index: number) => types[index] ?? unsupported();
    const memory = (): WasmSignature => ({ kind: 'memory', ...part.limits() });
    switch (section) {
      case 1:
        types.push(
          ...part.vector(() => {
            if (part.byte() !== 0x60) return unsupported();
            return {
              kind: 'function' as const,
              parameters: part.vector(() => part.value(), 64),
              results: part.vector(() => part.value(), 16),
            };
          }),
        );
        break;
      case 2:
        imports.push(
          ...part.vector(() => {
            const module = part.name(),
              name = part.name(),
              kind = part.byte();
            const index = indices[kind];
            if (!index) return unsupported();
            const signature = [
              () => typeAt(part.uint()),
              () => part.table(),
              memory,
              () => part.global(),
            ][kind]!();
            index.push(signature);
            const key = JSON.stringify([module, name]);
            if (importNames.has(key)) return unsupported();
            importNames.add(key);
            return { module, name, signature };
          }),
        );
        break;
      case 3:
        indices[0]!.push(...part.vector(() => typeAt(part.uint())));
        break;
      case 4:
        indices[1]!.push(...part.vector(() => part.table()));
        break;
      case 5:
        indices[2]!.push(...part.vector(memory));
        break;
      case 6:
        indices[3]!.push(
          ...part.vector(() => {
            const signature = part.global();
            part.initializer();
            return signature;
          }),
        );
        break;
      case 7:
        exports.push(
          ...part.vector(() => {
            const name = part.name(),
              kind = part.byte(),
              index = part.uint();
            return { name, signature: indices[kind]?.[index] ?? unsupported() };
          }),
        );
        break;
      default:
        continue;
    }
    if (!part.done) return unsupported();
  }
  return { imports, exports };
}
