type Effect = () => Promise<void>;

export async function moduleResult(
  query: (sql: string) => Promise<unknown>,
  run: () => Promise<Response>,
  committed: Effect[],
  aborted: Effect[],
) {
  let result: Response;
  try {
    result = await run();
  } catch (error) {
    await query('ROLLBACK');
    for (const undo of aborted.reverse()) await undo();
    throw error;
  }

  try {
    await query(result.ok ? 'COMMIT' : 'ROLLBACK');
  } catch (error) {
    // A lost commit acknowledgement can leave live file references. Reconcile externally.
    if (result.ok) await query('ROLLBACK').catch(() => undefined);
    throw error;
  }
  for (const task of result.ok ? committed : aborted.reverse()) await task();
  return result;
}
