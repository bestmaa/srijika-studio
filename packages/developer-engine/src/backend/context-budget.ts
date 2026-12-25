/** Messages in this class contain no project or selector data. */
export class ContextRequestError extends Error {}

interface SizedResult {
  budget?: { tokens: number; estimatedTokens: number; bytesPerToken: 3 };
}

function measure(page: SizedResult) {
  let bytes = Buffer.byteLength(JSON.stringify(page));
  const { budget } = page;
  if (budget) {
    // The estimate is part of the payload. A decimal width change can add a byte.
    while (budget.estimatedTokens !== Math.ceil(bytes / budget.bytesPerToken)) {
      budget.estimatedTokens = Math.ceil(bytes / budget.bytesPerToken);
      bytes = Buffer.byteLength(JSON.stringify(page));
    }
  }
  return { bytes, estimatedTokens: Math.ceil(bytes / 3) };
}

export function fits(page: SizedResult, bytes: number) {
  const size = measure(page);
  return size.bytes <= bytes && (!page.budget || size.estimatedTokens <= page.budget.tokens);
}

export function contextBudgetError(page: SizedResult, bytes: number) {
  const actual = measure(page);
  const tokens = page.budget?.tokens;
  const tokenBound = tokens !== undefined && actual.estimatedTokens > tokens;
  let minimum = actual;
  if (page.budget && tokenBound) {
    // Solving for the cap must also account for the cap's own serialized width.
    const candidate = { ...page, budget: { ...page.budget } };
    while (candidate.budget.tokens < minimum.estimatedTokens) {
      candidate.budget.tokens = minimum.estimatedTokens;
      minimum = measure(candidate);
    }
  }
  const byteBound = minimum.bytes > bytes;
  const limits = [tokenBound && '--tokens', byteBound && '--bytes'].filter(Boolean).join(' and ');
  const prefix =
    'Minimum ' + minimum.estimatedTokens + ' estimated tokens, ' + minimum.bytes + ' UTF-8 bytes.';
  if (minimum.bytes > 98304)
    return new ContextRequestError(
      'No supported page fits this result. Exceeds ' +
        limits +
        '. ' +
        prefix +
        ' Maximum 98304 bytes. Use a smaller format or a closer selector.',
    );
  const recommended = [];
  let needed = minimum.bytes;
  if (tokenBound && page.budget) {
    const rounded = Math.ceil(minimum.estimatedTokens / 100) * 100;
    const retry = measure({ ...page, budget: { ...page.budget, tokens: rounded } });
    // Rounding to a practical token cap may itself widen the metadata.
    if (retry.bytes <= (byteBound ? 98304 : bytes) && retry.estimatedTokens <= rounded) {
      recommended.push('--tokens ' + rounded);
      needed = retry.bytes;
    } else recommended.push('--tokens ' + minimum.estimatedTokens);
  }
  if (needed > bytes) recommended.push('--bytes ' + Math.ceil(needed / 1024) * 1024);
  return new ContextRequestError(
    'Increase ' +
      limits +
      ' to fit the next context result. ' +
      prefix +
      ' Recommended ' +
      recommended.join(' ') +
      '.',
  );
}

export function workspaceBudgetError(page: object) {
  // Workspace graph includes the CLI newline in its existing token budget.
  const bytes = Buffer.byteLength(JSON.stringify(page)) + 1;
  const estimatedTokens = Math.ceil(bytes / 3);
  const minimum = 'Minimum ' + estimatedTokens + ' estimated tokens, ' + bytes + ' UTF-8 bytes.';
  return new ContextRequestError(
    estimatedTokens > 24000
      ? 'No supported page fits this result. ' +
          minimum +
          ' Maximum 24000 tokens. Select a closer node.'
      : 'Increase --tokens to fit the next context result. ' +
          minimum +
          ' Recommended --tokens ' +
          Math.ceil(estimatedTokens / 100) * 100 +
          '.',
  );
}
