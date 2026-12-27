import { el } from './dom.js';
import { optimistic } from './optimistic.js';

export function notePreview(previous: string) {
  const enabled = el('input');
  enabled.type = 'checkbox';
  const label = el('label', 'choice', enabled, 'Preview note while saving');
  const status = el('p', 'note-preview');
  status.setAttribute('role', 'status');
  const node = el('div', 'stack', label, status);
  const submit = optimistic<string | undefined>(
    previous,
    (value, pending) => {
      const caption = pending ? 'Saving note…' : 'Last confirmed note';
      status.replaceChildren(el('strong', '', caption), el('span', '', value));
    },
    () => node.isConnected,
  );
  return {
    node,
    async save(
      changes: Record<string, unknown>,
      request: () => Promise<{ data?: Record<string, unknown> } | undefined>,
    ) {
      const note = changes['note'];
      if (!enabled.checked || Object.keys(changes).length !== 1 || typeof note !== 'string') {
        await request();
        return true;
      }
      return submit(note, async () => {
        const result = await request();
        const saved = result?.data?.['note'];
        return typeof saved === 'string' ? saved : undefined;
      });
    },
  };
}
