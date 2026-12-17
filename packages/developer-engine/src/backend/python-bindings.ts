import type { BindingPlan } from './binding-plan.js';
import type { BackendIR } from './ir.js';
import { pythonActionType } from './python-contracts.js';

const keywords = new Set(
  (
    'False None True and as assert async await break class continue def del elif else except ' +
    'finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'
  ).split(' '),
);

function moduleName(file: string, symbol: string) {
  if (!file.startsWith('src/') || !file.endsWith('.py'))
    throw new Error('Expected a Python binding.');
  const parts = file.slice(4, -3).split('/');
  if (parts.at(-1) === '__init__') parts.pop();
  if (
    !parts.length ||
    [...parts, symbol].some((p) => !/^[_a-zA-Z][_a-zA-Z0-9]*$/u.test(p) || keywords.has(p))
  )
    throw new Error('Choose importable Python module and function names for ' + file + '.');
  return parts.join('.');
}

export function pythonBindings(ir: BackendIR, bindings: BindingPlan) {
  const reg = bindings.registration;
  if (bindings.target !== 'python' || !reg) throw new Error('Supply named Python bindings.');
  if (bindings.routes.some((r) => r.access !== 'managed' || !r.canonical))
    throw new Error('The Python service supports canonical managed routes only.');
  const hooks: string[] = [];
  const checks: string[] = [];
  function bind(group: keyof NonNullable<BindingPlan['registration']>, key: string) {
    const ref = reg?.[group][key];
    if (!ref) throw new Error('Missing Python binding for ' + group + '.' + key + '.');
    const alias = 'hook' + hooks.length;
    hooks.push(
      'from ' + moduleName(ref.file, ref.symbol) + ' import ' + ref.symbol + ' as ' + alias,
    );
    checks.push(
      '_validate(' +
        alias +
        ', ' +
        (group === 'actions' ? '3' : '1') +
        ', ' +
        JSON.stringify(group + '.' + key) +
        ')',
    );
    return alias;
  }
  const auth = bind('providers', 'authenticate');
  const policies = ir.requirements.policies.flatMap((key) => [
    '    if policy == ' + JSON.stringify(key) + ':',
    '        return ' + bind('policies', key) + '(call)',
  ]);
  const actions: string[] = [];
  for (const { id, operations } of ir.resources) {
    for (const [name, op] of Object.entries(operations)) {
      if (!op.action) continue;
      const owner = bind('actions', op.action);
      const type = pythonActionType(id, name);
      actions.push(
        '    if call.resource == ' +
          JSON.stringify(id) +
          ' and call.operation == ' +
          JSON.stringify(name) +
          ':',
        '        result_' + type + ': contracts.Row_' + id + ' = ' + owner + '(',
        '            call, cast(contracts.Row_' + id + ', row),',
        op.input
          ? '            cast(contracts.' + type + ', call.input),'
          : '            call.input,',
        '        )',
        '        return cast(Row, result_' + type + ')',
      );
    }
  }
  return [
    'from collections.abc import Callable',
    'from inspect import isasyncgenfunction, iscoroutinefunction, signature',
    ...(actions.length ? ['from typing import cast', 'from . import contracts'] : []),
    'from .runtime import Call, Failure, Request, Row, Scope',
    ...hooks,
    '',
    'def _validate(function: Callable[..., object], count: int, name: str) -> None:',
    '    if iscoroutinefunction(function) or isasyncgenfunction(function):',
    '        raise TypeError(f"Expected a synchronous binding for {name}.")',
    '    try:',
    '        signature(function).bind(*([None] * count))',
    '    except (TypeError, ValueError) as error:',
    '        raise TypeError(f"Invalid signature for {name}.") from error',
    '',
    ...checks,
    '',
    'def authenticate(request: Request) -> str:',
    '    return ' + auth + '(request)',
    '',
    'def allowed(policy: str, call: Call) -> bool | Scope:',
    ...policies,
    '    return False',
    '',
    'def apply_action(call: Call, row: Row) -> Row:',
    ...actions,
    '    raise Failure(403)',
    '',
  ].join('\n');
}
