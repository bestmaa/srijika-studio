import type { SyntaxNode } from '@lezer/common';

type Text = (node: SyntaxNode) => string;

// Match named test entry points, not methods, helpers, TestMain(*testing.M),
// or the examples that go test only compiles. The testing package may be aliased.
export function goTestName(node: SyntaxNode, text: Text) {
  const id = node.getChild('DefName');
  const parameters = node.getChild('Parameters');
  const block = node.getChild('Block');
  if (!id || !parameters || !block || node.getChild('TypeParams')) return;
  let next = parameters.nextSibling;
  while (next?.name === 'BlockComment') next = next.nextSibling;
  if (next?.from !== block.from) return;
  const name = text(id);
  const prefix = /^(Test|Benchmark|Fuzz|Example)(?!\p{Ll})/u.exec(name)?.[1];
  if (!prefix) return;
  const args = parameters.getChildren('Parameter');
  if (prefix === 'Example') {
    if (!args.length && output(block, text)) return id;
    return;
  }
  const arg = args[0];
  if (args.length !== 1 || !arg || arg.getChildren('DefName').length > 1) return;
  const pointer = arg.getChild('PointerType');
  const type = (pointer?.getChild('QualifiedType') ?? pointer)?.getChild('TypeName');
  if (type && text(type) === prefix[0]) return id;
}

function output(block: SyntaxNode, text: Text) {
  let first = block.lastChild?.prevSibling;
  if (first?.name !== 'LineComment' && first?.name !== 'BlockComment') return false;
  while (first.prevSibling?.name === 'LineComment') first = first.prevSibling;
  return /^(?:\/\/|\/\*)\s*(?:unordered\s+)?output:/iu.test(text(first));
}
