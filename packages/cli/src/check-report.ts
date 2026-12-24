import { pathToFileURL } from 'node:url';
import type { CheckReportOptions } from '@srijika/developer-engine';
export { reactCheckReport } from '@srijika/developer-engine';
import { booleanOption, stringOption, type ParsedArguments } from './arguments.js';

export const reportFlags = ['report', 'history', 'edited'];

export function reportOptions(parsed: ParsedArguments): CheckReportOptions | undefined {
  const history = stringOption(parsed, 'history');
  const edited = stringOption(parsed, 'edited');
  if (!booleanOption(parsed, 'report')) {
    if (history !== undefined || edited !== undefined)
      throw new Error('Use --history and --edited with --report.');
    return;
  }
  if (history !== undefined && history !== 'save' && history !== 'clear' && history !== 'off')
    throw new Error('Use --history save, clear or off.');
  const options: CheckReportOptions = { history: history ?? 'off' };
  if (edited !== undefined) {
    const [file, line, ...extra] = edited.split(':');
    if (
      !file ||
      file.length > 320 ||
      /[\\\p{Cc}]/u.test(file) ||
      file.split('/').some((part) => !part || part === '.' || part === '..') ||
      extra.length ||
      (line !== undefined && !/^[1-9]\d{0,8}$/.test(line))
    )
      throw new Error('Use --edited with a relative path and optional :line.');
    options.edited = { file, ...(line && { line: Number(line) }) };
  }
  return options;
}

// Accept only a frame from the exact selected test file. Never copy test names, errors or stacks.
export function testLocation(file: string, error: Error, line = 1, column = 1) {
  const cause = error.cause;
  const stack = cause instanceof Error ? cause.stack : undefined;
  if (stack) {
    const url = pathToFileURL(file).href;
    for (const frame of stack.slice(0, 8192).split('\n').slice(1, 21)) {
      const match = /^\s*at (?:.*? \()?(.+):(\d{1,9}):(\d{1,9})\)?$/.exec(frame);
      if (match && (match[1] === file || match[1] === url))
        return { line: Number(match[2]), column: Number(match[3]), code: 'test-frame' };
    }
  }
  return { line, column, code: 'test-definition' };
}
