// Keep file descriptor use bounded and preserve input order for diagnostics and revisions.
export async function* readBatches<T>(
  paths: readonly string[],
  read: (file: string) => Promise<T>,
) {
  for (let start = 0; start < paths.length; start += 12) {
    const batch = paths.slice(start, start + 12);
    const results = await Promise.allSettled(batch.map(read));
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
      yield result.value;
    }
  }
}
