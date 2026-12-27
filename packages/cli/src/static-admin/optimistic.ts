// The caller owns the server operation and decides which edits can be previewed.
export function optimistic<T>(
  initial: T,
  render: (value: T, pending: boolean) => void,
  active: () => boolean,
) {
  let confirmed = initial;
  let revision = 0;
  return async (proposed: T, commit: () => Promise<T>) => {
    if (!active()) return false;
    const ticket = ++revision;
    const current = () => ticket === revision && active();
    render(proposed, true);
    try {
      const result = await commit();
      if (!current()) return false;
      confirmed = result;
    } catch (error) {
      if (!current()) return false;
      render(confirmed, false);
      throw error;
    }
    render(confirmed, false);
    return true;
  };
}
