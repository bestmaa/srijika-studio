export type Options = { limit: number; signal?: AbortSignal };
type Source = AsyncIterable<Uint8Array>;

export interface Contract {
  validate: (key: string, options: Options) => void;
  checked: (source: Source, options: Options) => Source;
  FileError: new (status: 404 | 409 | 413) => Error;
}

export interface Storage {
  read(key: string, options: Options): Source;
  write(key: string, source: Source, options: Options): Promise<void>;
  stat(key: string, options: Options): Promise<{ size: number }>;
  delete(key: string, options: Options): Promise<void>;
}

export function objects(contract: Contract) {
  const { validate, FileError } = contract;
  const data = new Map<string, Buffer>();
  function get(key: string, options: Options) {
    validate(key, options);
    const entry = data.get(key);
    if (!entry) throw new FileError(404);
    if (entry.length > options.limit) throw new FileError(413);
    return entry;
  }
  return { data, get, ...contract };
}
