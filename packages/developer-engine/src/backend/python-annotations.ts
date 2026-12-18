import { parser } from '@lezer/python';
import type { BackendSource } from './analyzer.js';
import type { BackendDiagnostic } from './model.js';

export function missingReturnTypes({ path, source }: BackendSource): BackendDiagnostic[] {
  const issues: BackendDiagnostic[] = [];
  const lines = [0];
  for (let index = 0; index < source.length; index++)
    if (source[index] === '\n') lines.push(index + 1);
  let index = 0;
  parser.parse(source).iterate({
    enter(node) {
      if (node.name !== 'FunctionDefinition' || node.node.getChild('TypeDef')) return;
      const name = node.node.getChild('VariableName');
      if (!name) return;
      while (index + 1 < lines.length && lines[index + 1]! <= name.from) index++;
      issues.push({
        file: path,
        code: 'backend/python-return-type',
        start: name.from,
        end: name.to,
        line: index + 1,
        column: name.from - lines[index]! + 1,
        message: 'Add an explicit return annotation for ' + source.slice(name.from, name.to) + '.',
      });
    },
  });
  return issues;
}
