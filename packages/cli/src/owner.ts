import { stdin, stderr } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { Writable, type Readable } from 'node:stream';
import { setBackendOwner } from '@srijika/developer-engine';
import { stringOption, type ParsedArguments } from './arguments.js';

async function terminalPassword() {
  const muted = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const terminal = createInterface({ input: stdin, output: muted, terminal: true, historySize: 0 });
  const controller = new AbortController();
  terminal.once('SIGINT', () => controller.abort());
  terminal.once('close', () => controller.abort());
  const prompt = async (label: string) => {
    stderr.write(label);
    return terminal.question('', { signal: controller.signal });
  };
  try {
    const password = await prompt('New password (hidden): ');
    if (password !== (await prompt('\nConfirm password: ')))
      throw new Error('Passwords do not match.');
    return password;
  } finally {
    terminal.close();
    stderr.write('\n');
  }
}

async function pipedPassword(input: Readable) {
  let password = '';
  for await (const chunk of input.setEncoding('utf8')) {
    if (typeof chunk !== 'string' || password.length + chunk.length > 258)
      throw new Error('Expected a single password line on standard input.');
    password += chunk;
  }
  return password.replace(/\r?\n$/u, '');
}

export async function runOwner(parsed: ParsedArguments, input: Readable = stdin) {
  const [, operation, root = process.cwd(), ...extra] = parsed.positionals;
  const name = stringOption(parsed, 'username');
  if (
    (operation !== 'create' && operation !== 'recover') ||
    extra.length ||
    parsed.options.size !== 1 ||
    !name ||
    !/^[a-z][a-z0-9._-]{0,63}$/iu.test(name)
  )
    throw new Error(
      'Expected backend owner <create|recover> [API directory] --username <name>. Provide the password on standard input.',
    );
  const password =
    input === stdin && stdin.isTTY ? await terminalPassword() : await pipedPassword(input);
  await setBackendOwner(root, operation, name, password);
  console.log(
    operation === 'create'
      ? 'First owner created.'
      : 'Owner password reset. Existing sessions revoked.',
  );
  return 0;
}
