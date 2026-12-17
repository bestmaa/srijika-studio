import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';

export interface PythonTypeRequest {
  directory: string;
  project: string;
}

export type PythonTypeChecker = (request: PythonTypeRequest) => Promise<{
  status: number;
  report: unknown;
}>;

function checkerEnvironment(script: boolean) {
  const env: NodeJS.ProcessEnv = { PYTHONNOUSERSITE: '1', PYTHONSAFEPATH: '1' };
  for (const key of [
    'PATH',
    'SYSTEMROOT',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'HOME',
    'USERPROFILE',
  ]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  if (script && process.versions['electron']) env['ELECTRON_RUN_AS_NODE'] = '1';
  return env;
}

export function pythonTypeCommand(executable: string): PythonTypeChecker {
  if (!isAbsolute(executable)) throw new Error('Pass an absolute path to a trusted type checker.');
  const script = /\.[cm]?js$/iu.test(executable);
  return ({ directory, project }) =>
    new Promise((resolve, reject) => {
      const args = ['--project', project, '--outputjson'];
      if (script) args.unshift(executable);
      execFile(
        script ? process.execPath : executable,
        args,
        {
          cwd: directory,
          env: checkerEnvironment(script),
          encoding: 'utf8',
          windowsHide: true,
          timeout: 45000,
          maxBuffer: 4 * 1024 * 1024,
        },
        (error, stdout) => {
          if (error && (error.code !== 1 || error.killed || error.signal)) {
            reject(
              new Error(
                'Python type checker failed. Check the executable, setup and output limits.',
              ),
            );
            return;
          }
          try {
            const report: unknown = JSON.parse(stdout);
            resolve({ status: error ? 1 : 0, report });
          } catch {
            reject(new Error('Expected a JSON report from the Python type checker.'));
          }
        },
      );
    });
}
