// Single-file ESM. Only explicitly selected text arrives from the host.
export default function inventory(request) {
  const [source] = request.input.sources;
  const items = source.text.trim().split(/\r?\n/u);
  switch (request.capability) {
    case 'context':
      return {
        status: 'ok',
        output: { kind: 'context', references: [{ file: source.file, line: 1 }] },
      };
    case 'build':
      return {
        status: 'ok',
        output: { kind: 'build', outputs: [{ name: 'inventory', text: JSON.stringify(items) }] },
      };
    case 'test': {
      const failed = items.filter((item) => !item.trim()).length;
      return {
        status: 'ok',
        output: { kind: 'test', passed: items.length - failed, failed, skipped: 0 },
      };
    }
    default:
      return { status: 'unsupported' };
  }
}
