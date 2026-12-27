import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { parsePerformanceReport } from './performance-report';

export const traceFile = 'srijika.trace.json';
export const budgetFile = 'srijika.performance.json';

export async function inspectPerformance(root: string, cli: unknown, signal: AbortSignal) {
  if (
    typeof cli !== 'string' ||
    !isAbsolute(cli) ||
    /^[/\\]{2}/u.test(cli) ||
    /\.(?:cmd|bat)$/iu.test(cli)
  )
    throw new Error(
      'Set srijika.performanceCli in User Settings to an absolute, trusted Srijika executable or cli.mjs path.',
    );

  const script = /\.[cm]?js$/iu.test(cli);
  const args = ['performance', 'inspect', traceFile, '--project', root, '--json'];
  if (script) args.unshift(cli);
  const env: NodeJS.ProcessEnv = {};
  for (const name of [
    'PATH',
    'SYSTEMROOT',
    'TEMP',
    'TMP',
    'TMPDIR',
    'HOME',
    'USERPROFILE',
    'LANG',
  ]) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  if (script && process.versions['electron']) env['ELECTRON_RUN_AS_NODE'] = '1';
  let result;
  try {
    result = await promisify(execFile)(script ? process.execPath : cli, args, {
      cwd: root,
      env,
      signal,
      encoding: 'utf8',
      shell: false,
      windowsHide: true,
      timeout: 15000,
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch {
    throw new Error(
      'Inspection failed. Check the saved trace, optional budget and CLI path. Run srijika performance inspect in the selected folder for details.',
    );
  }
  return parsePerformanceReport(result.stdout);
}
