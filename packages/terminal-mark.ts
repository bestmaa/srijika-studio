// Keep pipes, structured output and non-interactive installs free of decoration.
export function terminalMark(interactive: boolean, env: NodeJS.ProcessEnv, columns: number) {
  if (!interactive || env['CI'] || env['TERM'] === 'dumb' || columns < 28) return '';
  const ink = (rgb: string, shape: string) =>
    env['NO_COLOR'] !== undefined ? shape : '\x1b[38;2;' + rgb + 'm' + shape + '\x1b[0m';
  return [
    '  ' + ink('117;115;255', '◢██████◤'),
    '  ' + ink('123;216;255', '▀██▄▄') + '      Srijika Studio',
    '     ' + ink('123;216;255', '▀▀██▄'),
    '  ' + ink('0;226;203', '◢██████◤'),
    '',
  ].join('\n');
}

export function showInstallMark() {
  const { stdin, stdout, env } = process;
  const mark = terminalMark(!!stdin.isTTY && !!stdout.isTTY, env, stdout.columns);
  if (mark) stdout.write(mark);
}
