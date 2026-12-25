import { validateGatewayValues, type GatewayContract } from './gateway-contract.js';
import { OperationError } from './operation-types.js';

// JSON.parse validates the syntax first. A fractional source token can round to
// an integer in a double, so check the original decimal digits as well.
function exactInteger(token: string) {
  if (token.length > 128) return false;
  const [mantissa, power = '0'] = token.split(/[eE]/u);
  const exponent = Number(power);
  if (Math.abs(exponent) > 128) return false;
  const [whole, fraction = ''] = mantissa!.split('.');
  const scale = fraction.length - exponent;
  if (scale <= 0) return true;
  const digits = (whole! + fraction).replace(/^-/, '');
  return /^0*$/u.test(digits.slice(-scale));
}

export function gatewayResponse(text: string, id: string, contract: GatewayContract) {
  const value = JSON.parse(text) as Record<string, unknown> | null;
  const fail = () => new OperationError(502, 'Gateway returned an incompatible response.');
  if (
    value?.['version'] !== 1 ||
    value['id'] !== id ||
    Object.keys(value).length !== 3 ||
    !Object.hasOwn(value, 'output')
  )
    throw fail();
  const result = validateGatewayValues(value['output'], contract.output, true);
  // The shape is now exactly three envelope fields plus the scalar output
  // fields. Extra member separators outside strings mean keys were overwritten.
  let members = 0;
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|:|-?\d[\d.eE+-]*/gu)) {
    if (token === ':') members++;
    else if (!token.startsWith('"') && !exactInteger(token)) throw fail();
  }
  if (members !== 3 + Object.keys(result).length) throw fail();
  return result;
}
