import type { SrijikaProjectConfig } from '@srijika/architecture-rules';
import type { CompileSrijikaTsxOptions, CompileSrijikaTsxResult } from '@srijika/tsx-compiler';

export type PreviewOptions = Pick<
  CompileSrijikaTsxOptions,
  'projectComponents' | 'libraries' | 'libraryAliases'
>;

export function previewOptions(
  config: SrijikaProjectConfig,
  aliases: Readonly<Record<string, string>>,
): PreviewOptions {
  return {
    ...(config.framework ? { projectComponents: config.framework.components } : {}),
    ...(config.libraries ? { libraries: config.libraries } : {}),
    libraryAliases: aliases,
  };
}

export interface LibraryHint {
  start: number;
  end: number;
  message: string;
}

/** Only annotate the opening tag. Never include JSX values or callbacks in the hover. */
export function libraryHints(result: CompileSrijikaTsxResult, source: string): LibraryHint[] {
  const hints = new Map<number, LibraryHint>();
  for (const use of result.framework.primitives) {
    if (use.adapterId !== 'srijika.react-library') continue;
    for (const nodeId of use.nodeIds) {
      const span = result.sourceMap.nodes[nodeId];
      if (!span || source[span.start] !== '<') continue;
      let start = span.start + 1;
      while (start < span.end && /\s/u.test(source.charAt(start))) start++;
      if (!source.startsWith(use.localName, start)) continue;
      hints.set(start, {
        start,
        end: start + use.localName.length,
        message: `Srijika previews ${use.localName} from ${use.moduleSpecifier} as a read-only placeholder. Run the app for live behavior. Pass callbacks through props and keep SDK methods in the owning hook.`,
      });
    }
  }
  return [...hints.values()];
}
