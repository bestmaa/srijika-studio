import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// Feed a fixed program to Node over stdin. CLI flags and project runner hooks
// would otherwise be inherited by the test workers.
const runner = `
const { run } = require('node:test');

function verify(files) {
  const selected = new Set(files);
  const seen = new Set();
  let incomplete = false;
  let summary;
  const stream = run({ files, isolation: 'process', concurrency: 1, timeout: 60_000 });
  const observe = ({ skip, todo }) => {
    if (skip !== undefined || todo !== undefined) incomplete = true;
  };
  stream.on('test:pass', observe);
  stream.on('test:fail', observe);
  stream.on('test:summary', ({ file, success, counts }) => {
    if (file === undefined) summary = { success, counts };
    else if (selected.has(file) && counts.passed > 0) seen.add(file);
  });
  stream.on('end', () => {
    const { success, counts } = summary ?? {};
    let status = 'failed';
    if (success && counts.failed === 0 && counts.cancelled === 0) {
      status = counts.passed > 0 && seen.size === files.length && !incomplete && !counts.skipped && !counts.todo
        ? 'passed'
        : 'missing';
    }
    process.stdout.write(JSON.stringify({ status, count: seen.size }));
  });
  stream.resume();
}
`;

const execute = promisify(execFile);

export async function executeGuardTestFiles(
  root: string,
  files: string[],
): Promise<{ status: 'passed' | 'failed' | 'missing'; count: number }> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^NODE_/i.test(key)),
  );
  const child = execute(process.execPath, ['-'], {
    cwd: root,
    env,
    maxBuffer: 16_384,
    timeout: 120_000,
    windowsHide: true,
  });
  child.child.stdin?.on('error', () => undefined);
  child.child.stdin?.end(runner + '\nverify(' + JSON.stringify(files) + ');\n');
  try {
    const { stdout } = await child;
    const { status, count } = JSON.parse(stdout) as { status: unknown; count: unknown };
    if (
      (status === 'passed' || status === 'missing' || status === 'failed') &&
      typeof count === 'number' &&
      Number.isSafeInteger(count) &&
      count >= 0 &&
      count <= files.length &&
      (status !== 'passed' || count === files.length)
    ) {
      return { status, count };
    }
  } catch {
    // Project output is not verification evidence and may contain private data.
  }
  return { status: 'failed' as const, count: 0 };
}
