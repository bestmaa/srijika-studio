import ts from 'typescript';

export function nextOwnerSignatures(
  entries: readonly string[],
  sources: Readonly<Record<string, string>>,
  aliases: Readonly<Record<string, string>>,
) {
  // Resolve owner signatures against the same bounded source snapshot used by the contract.
  const emptyName = '/__srijika_empty_fixture.d.ts';
  const files = new Map(Object.entries(sources).map(([name, source]) => ['/' + name, source]));
  files.set(emptyName, 'type EmptyFixture = {};');
  const options: ts.CompilerOptions = {
    noLib: true,
    types: [],
    strict: true,
    allowJs: true,
    jsx: ts.JsxEmit.Preserve,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: Object.fromEntries(
      Object.entries(aliases).map(([name, target]) => [
        name.endsWith('/') ? name + '*' : name,
        ['/' + target + (name.endsWith('/') ? '/*' : '')],
      ]),
    ),
  };
  const host: ts.CompilerHost = {
    ...ts.createCompilerHost(options),
    getCurrentDirectory: () => '/',
    getCanonicalFileName: (name) => name,
    directoryExists: () => true,
    getDirectories: () => [],
    realpath: (name) => name,
    fileExists: (name) => files.has(name),
    readFile: (name) => files.get(name),
    getSourceFile(name, target) {
      const text = files.get(name);
      return text === undefined ? undefined : ts.createSourceFile(name, text, target, true);
    },
  };
  const program = ts.createProgram(
    [emptyName, ...entries.map((name) => '/' + name)],
    options,
    host,
  );
  const checker = program.getTypeChecker();
  const empty = checker.getTypeAtLocation(program.getSourceFile(emptyName)!.statements[0]!);
  function hasUnknownBase(type: ts.Type, seen: Set<ts.Type>): boolean {
    if (type.flags & ts.TypeFlags.Any) return true;
    if (seen.has(type)) return false;
    seen.add(type);
    if (type.isUnionOrIntersection()) return type.types.some((part) => hasUnknownBase(part, seen));
    for (const declaration of type.symbol?.declarations ?? []) {
      if (!ts.isInterfaceDeclaration(declaration)) continue;
      for (const clause of declaration.heritageClauses ?? []) {
        for (const base of clause.types) {
          if (hasUnknownBase(checker.getTypeAtLocation(base), seen)) return true;
        }
      }
    }
    return false;
  }
  return (entry: string, symbolName: string) => {
    const source = program.getSourceFile('/' + entry);
    const module = source && checker.getSymbolAtLocation(source);
    const symbol =
      module && checker.getExportsOfModule(module).find((item) => item.name === symbolName);
    const target =
      symbol && (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
    const owner = target?.valueDeclaration;
    const signatures =
      owner && checker.getTypeOfSymbolAtLocation(target, owner).getCallSignatures();
    const client = [source, owner?.getSourceFile()].some((file) => {
      for (const stmt of file?.statements ?? []) {
        if (!ts.isExpressionStatement(stmt) || !ts.isStringLiteral(stmt.expression)) break;
        if (stmt.expression.text === 'use client') return true;
      }
      return false;
    });
    const canRenderEmpty = signatures?.some((signature) => {
      const argument = signature.parameters[0];
      if (!argument) return true;
      if (!owner) return false;
      const props = checker.getTypeOfSymbolAtLocation(argument, owner);
      // JSX passes an object even when every attribute is omitted.
      return checker.isTypeAssignableTo(empty, props) && !hasUnknownBase(props, new Set());
    });
    return { client, fixtureRequired: !canRenderEmpty };
  };
}
