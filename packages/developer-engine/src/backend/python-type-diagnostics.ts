import { relative, resolve, sep } from 'node:path';
import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { BackendDiagnostic } from './model.js';
import type { BackendSource } from './analyzer.js';

const count = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const position = Type.Object({ line: count, character: count });
const issue = Type.Object({
  file: Type.String({ minLength: 1 }),
  message: Type.String({ minLength: 1 }),
  severity: Type.Union([
    Type.Literal('error'),
    Type.Literal('warning'),
    Type.Literal('information'),
  ]),
  range: Type.Object({ start: position, end: position }),
  rule: Type.Optional(Type.String()),
});
const schema = Type.Object({
  generalDiagnostics: Type.Array(issue, { maxItems: 10000 }),
  summary: Type.Object({ filesAnalyzed: count, errorCount: count }),
});

function lineIndex(source: string) {
  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1);
  return ({ line, character }: Static<typeof position>) => {
    const base = starts[line];
    let limit = (starts[line + 1] ?? source.length + 1) - 1;
    if (source[limit - 1] === '\r') limit--;
    if (base === undefined || base + character > limit)
      throw new Error('Invalid type diagnostic position.');
    return base + character;
  };
}

export function typeDiagnostics(
  directory: string,
  inputs: BackendSource[],
  status: number,
  report: unknown,
): BackendDiagnostic[] {
  if (!Value.Check(schema, report)) throw new Error('Invalid Python type checker report.');
  const errors = report.generalDiagnostics.filter((d) => d.severity === 'error');
  if (
    report.summary.filesAnalyzed < inputs.length ||
    errors.length !== report.summary.errorCount ||
    status !== (errors.length ? 1 : 0)
  )
    throw new Error('Incomplete or inconsistent Python type check.');
  const sources = new Map(inputs.map((s) => [s.path, s.source]));
  const indices = new Map<string, ReturnType<typeof lineIndex>>();
  return errors.map((d) => {
    const file = relative(directory, resolve(directory, d.file)).split(sep).join('/');
    const source = sources.get(file);
    if (source === undefined)
      throw new Error('Type diagnostic is outside the checked Python sources.');
    const offset = indices.get(file) ?? lineIndex(source);
    indices.set(file, offset);
    const { line, character } = d.range.start;
    const start = offset(d.range.start),
      end = offset(d.range.end);
    if (end < start) throw new Error('Invalid type diagnostic range.');
    return {
      code: 'backend/python-types',
      file,
      line: line + 1,
      column: character + 1,
      start,
      end,
      message: (d.rule ? d.rule + ' · ' : '') + d.message.replaceAll(directory, '<project>'),
    };
  });
}
