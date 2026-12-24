import ts from 'typescript';

export const verbs = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']);
export const pathShape = /^\/(?!\/)[a-zA-Z0-9_./:-]{0,240}$/;
export interface RequestVariant {
  target: string;
  method: string;
}

const limit = 16;
// Numeric expressions are only useful in the entire port slot. Never use
// a sample port that might also resolve a dynamic path or host.
const port = '\0';
const loopback = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([^/]+)(\/.*)$/;

function localPath(url: string) {
  const path = url.split(/[?#]/, 1)[0]!;
  const match = loopback.exec(path);
  if (match) {
    const value = match[1]!;
    if (value !== port && (!/^[0-9]{1,5}$/.test(value) || +value < 1 || +value > 65535)) return;
  }
  const target = match ? match[2]! : path;
  if (pathShape.test(target) && !target.split('/').some((s) => s === '.' || s === '..'))
    return target;
}

function methodExpression(options: ts.Expression | undefined) {
  if (!options) return 'GET';
  if (!ts.isObjectLiteralExpression(options)) return;
  let method: ts.Expression | 'GET' = 'GET';
  for (const item of options.properties) {
    if (ts.isSpreadAssignment(item) || ts.isComputedPropertyName(item.name)) return;
    const key = item.name.text;
    if (key === '__proto__') return;
    if (key !== 'method') continue;
    if (ts.isPropertyAssignment(item)) method = item.initializer;
    else if (ts.isShorthandPropertyAssignment(item)) method = item.name;
    else return;
  }
  return method;
}

function references(source: ts.SourceFile) {
  const uses = new Map<string, ts.Identifier[]>();
  let unsafe = false;
  function visit(node: ts.Node) {
    if (ts.isWithStatement(node) || (ts.isIdentifier(node) && node.text === 'eval')) unsafe = true;
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      // A global object can escape, or the test may install its own Fetch implementation.
      if (
        ['globalThis', 'global', 'window', 'self'].includes(node.text) &&
        (!ts.isPropertyAccessExpression(parent) || parent.name.text === 'fetch')
      )
        unsafe = true;
      if (
        (ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent)) &&
        parent.name === node
      )
        return;
      const list = uses.get(node.text) ?? [];
      list.push(node);
      uses.set(node.text, list);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return (id: ts.Identifier) => {
    const all = uses.get(id.text);
    return unsafe || !all || all.length > 64 ? [] : all;
  };
}

type References = ReturnType<typeof references>;
function exported(node: ts.Node) {
  return (
    ts.canHaveModifiers(node) &&
    ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );
}

function constant(id: ts.Identifier, refs: References) {
  // Reject shadowed names, even in unrelated scopes.
  const names = refs(id).filter(
    (n) => 'name' in n.parent && n.parent.name === n && !ts.isShorthandPropertyAssignment(n.parent),
  );
  const decl = names.length === 1 ? names[0]!.parent : undefined;
  if (
    !decl ||
    !ts.isVariableDeclaration(decl) ||
    !ts.isVariableDeclarationList(decl.parent) ||
    !(decl.parent.flags & ts.NodeFlags.Const) ||
    !ts.isVariableStatement(decl.parent.parent) ||
    exported(decl.parent.parent)
  )
    return;
  const scope = decl.parent.parent.parent;
  if ((ts.isSourceFile(scope) || ts.isBlock(scope)) && ts.findAncestor(id, (n) => n === scope))
    return decl.initializer;
}

function ignoresServerResult(call: ts.CallExpression, refs: References) {
  const fn = call.parent;
  if (ts.isExpressionStatement(fn)) return true;
  if (!ts.isArrowFunction(fn) || fn.body !== call) return false;
  const enclosing = fn.parent;
  if (!ts.isNewExpression(enclosing) || enclosing.arguments?.[0] !== fn) return false;
  const ctor = enclosing.expression;
  if (!ts.isIdentifier(ctor) || ctor.text !== 'Promise') return false;
  const uses = refs(ctor);
  return (
    uses.length > 0 && uses.every((n) => ts.isNewExpression(n.parent) && n.parent.expression === n)
  );
}

function serverPort(expr: ts.PropertyAccessExpression, refs: References) {
  if (expr.name.text !== 'port' || expr.questionDotToken) return false;
  const receiver = ts.isNonNullExpression(expr.expression)
    ? expr.expression.expression
    : expr.expression;
  const initAddress = ts.isIdentifier(receiver) ? constant(receiver, refs) : receiver;
  const address =
    initAddress && ts.isNonNullExpression(initAddress) ? initAddress.expression : initAddress;
  if (
    !address ||
    !ts.isCallExpression(address) ||
    address.arguments.length ||
    !ts.isPropertyAccessExpression(address.expression) ||
    address.expression.name.text !== 'address'
  )
    return false;
  if (
    ts.isIdentifier(receiver) &&
    !refs(receiver).every(
      (n) =>
        n === receiver ||
        (ts.isVariableDeclaration(n.parent) && n.parent.name === n) ||
        ts.isTypeOfExpression(n.parent) ||
        (ts.isPrefixUnaryExpression(n.parent) &&
          n.parent.operator === ts.SyntaxKind.ExclamationToken),
    )
  )
    return false;
  const server = address.expression.expression;
  if (!ts.isIdentifier(server)) return false;
  const init = constant(server, refs);
  if (!init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression)) return false;
  if (
    !refs(server).every((n) => {
      const access = n.parent;
      return (
        (ts.isVariableDeclaration(access) && access.name === n) ||
        (ts.isPropertyAccessExpression(access) &&
          ['listen', 'close', 'address'].includes(access.name.text) &&
          ts.isCallExpression(access.parent) &&
          access.parent.expression === access &&
          (access.name.text === 'address' || ignoresServerResult(access.parent, refs)))
      );
    })
  )
    return false;
  const factory = refs(init.expression).filter(
    (n) => !ts.isCallExpression(n.parent) || n.parent.expression !== n,
  );
  const spec = factory.length === 1 ? factory[0]!.parent : undefined;
  if (
    !spec ||
    !ts.isImportSpecifier(spec) ||
    spec.name !== factory[0] ||
    spec.isTypeOnly ||
    spec.parent.parent.isTypeOnly
  )
    return false;
  const module = spec.parent.parent.parent.moduleSpecifier;
  return (
    ts.isStringLiteral(module) &&
    /^node:(?:https?|net)$/.test(module.text) &&
    (spec.propertyName ?? spec.name).text === 'createServer'
  );
}

type Bindings = Map<string, ts.Expression>;
function helperCalls(fetch: ts.CallExpression, refs: References) {
  const fn = ts.findAncestor(fetch, ts.isFunctionLike);
  if (
    !fn ||
    !(ts.isFunctionDeclaration(fn) || ts.isArrowFunction(fn)) ||
    fn.parameters.length > limit
  )
    return;
  const source = fn.getSourceFile();
  if (!ts.isExternalModule(source) && !/\.m[jt]s$/.test(source.fileName)) return;
  const decl = ts.isFunctionDeclaration(fn) ? fn : fn.parent;
  if (
    !(ts.isFunctionDeclaration(decl) || ts.isVariableDeclaration(decl)) ||
    !decl.name ||
    !ts.isIdentifier(decl.name)
  )
    return;
  if (ts.isVariableDeclaration(decl) && constant(decl.name, refs) !== fn) return;
  const stmt = ts.isVariableDeclaration(decl) ? decl.parent.parent : decl;
  if (!(ts.isSourceFile(stmt.parent) || ts.isBlock(stmt.parent)) || exported(stmt)) return;
  // Any other reference can escape this file or add an unobserved call.
  const calls: Bindings[] = [];
  for (const use of refs(decl.name)) {
    if (use === decl.name) continue;
    const call = use.parent;
    if (
      !ts.isCallExpression(call) ||
      call.expression !== use ||
      call.arguments.some(ts.isSpreadElement) ||
      ts.findAncestor(call, (n) => n === fn) ||
      calls.length >= limit
    )
      return;
    const bindings: Bindings = new Map();
    for (const [index, param] of fn.parameters.entries()) {
      if (
        !ts.isIdentifier(param.name) ||
        param.name.text === 'this' ||
        param.dotDotDotToken ||
        bindings.has(param.name.text)
      )
        return;
      const argument = call.arguments[index] ?? param.initializer;
      if (!argument) return;
      bindings.set(param.name.text, argument);
    }
    calls.push(bindings);
  }
  return { calls, params: fn.parameters };
}

type Values = string[] | undefined;
function combine(left: Values, right: Values): Values {
  if (!left || !right || left.length * right.length > limit) return;
  const values: string[] = [];
  for (const a of left)
    for (const b of right) {
      if (a.length + b.length > 1024) return;
      values.push(a + b);
    }
  return values;
}

export function requestAnalyzer(source: ts.SourceFile) {
  let index: References | undefined;
  const refs: References = (id) => (index ??= references(source))(id);
  return (fetch: ts.CallExpression): RequestVariant[] | undefined => {
    const [url, options] = fetch.arguments;
    const method = methodExpression(options);
    if (!url || !method) return;
    // Keep existing literal relative calls on client objects. New inferences
    // require the global Fetch API, not a custom method or local replacement.
    const literal =
      ts.isStringLiteralLike(url) &&
      url.text.startsWith('/') &&
      (method === 'GET' || ts.isStringLiteralLike(method));
    if (!literal) {
      const callee = fetch.expression;
      if (!ts.isIdentifier(callee)) return;
      const uses = refs(callee);
      if (
        !uses.length ||
        uses.some((n) => !ts.isCallExpression(n.parent) || n.parent.expression !== n)
      )
        return;
    }
    const used = new Set<ts.Identifier>();
    let budget = 256;
    function values(n: ts.Expression, bindings?: Bindings, depth = 0): Values {
      if (--budget < 0 || depth > 16) return;
      const read = (expr: ts.Expression) => values(expr, bindings, depth + 1);
      if (ts.isStringLiteralLike(n))
        return n.text.length > 1024 || n.text.includes(port) ? undefined : [n.text];
      if (ts.isNumericLiteral(n) && Number.isInteger(+n.text) && +n.text >= 1 && +n.text <= 65535)
        return [port];
      if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n))
        return read(n.expression);
      if (ts.isPropertyAccessExpression(n) && serverPort(n, refs)) return [port];
      if (ts.isIdentifier(n)) {
        const argument = bindings?.get(n.text);
        if (argument) {
          used.add(n);
          return values(argument, undefined, depth + 1);
        }
        const init = constant(n, refs);
        return init && read(init);
      }
      if (ts.isConditionalExpression(n)) {
        const yes = read(n.whenTrue),
          no = read(n.whenFalse);
        return yes && no && yes.length + no.length <= limit ? [...yes, ...no] : undefined;
      }
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken)
        return combine(read(n.left), read(n.right));
      if (ts.isTemplateExpression(n) && !n.head.text.includes(port)) {
        let result: Values = [n.head.text];
        for (const span of n.templateSpans) {
          if (span.literal.text.includes(port)) return;
          result = combine(combine(result, read(span.expression)), [span.literal.text]);
          if (!result) return;
        }
        return result;
      }
    }

    const variants = new Map<string, RequestVariant>();
    const add = (bindings?: Bindings) => {
      const urls = values(url, bindings);
      const methods = method === 'GET' ? ['GET'] : values(method, bindings);
      if (!urls || !methods || urls.length * methods.length > limit) return false;
      for (const value of urls) {
        const target = localPath(value);
        if (!target) return false;
        for (const name of methods) {
          const verb = name.toUpperCase();
          if (!verbs.has(verb)) return false;
          variants.set(verb + ' ' + target, { method: verb, target });
          if (variants.size > limit) return false;
        }
      }
      return true;
    };
    if (!add()) {
      variants.clear();
      const helper = helperCalls(fetch, refs);
      if (!helper?.calls.length || !helper.calls.every(add)) return;
      // Every use must be a read we actually evaluated. This excludes writes,
      // destructuring and shadowing without guessing control flow.
      for (const { name } of helper.params) {
        if (
          !ts.isIdentifier(name) ||
          !refs(name).length ||
          refs(name).some((n) => n !== name && !used.has(n))
        )
          return;
      }
    }
    return [...variants.values()];
  };
}
