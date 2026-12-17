import { objects, type Contract, type Storage } from './memory-data.ts';
export function memory(contract: Contract): Storage {
  const { data, get, validate, checked, FileError } = objects(contract);
  return {
    async write(key, source, options) {
      validate(key, options);
      const chunks: Buffer[] = [];
      for await (const chunk of checked(source, options)) chunks.push(Buffer.from(chunk));
      validate(key, options);
      if (data.has(key)) throw new FileError(409);
      data.set(key, Buffer.concat(chunks));
    },
    async *read(key, options) {
      const bytes = get(key, options);
      for (let i = 0; i < bytes.length; i += 65536) {
        validate(key, options);
        yield await Promise.resolve(Uint8Array.from(bytes.subarray(i, i + 65536)));
      }
    },
    stat: (key, o) => Promise.resolve().then(() => ({ size: get(key, o).length })),
    delete: (key, o) =>
      Promise.resolve().then(() => {
        validate(key, o);
        data.delete(key);
      }),
  };
}
