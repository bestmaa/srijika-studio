export type Refresh = (note: string) => Promise<void>;
export type Station = 'Waiter' | 'Kitchen' | 'Cashier';
export const element = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
export const dollars = (cents: number) => '$' + (cents / 100).toFixed(2);
export const ticket = (id: string) => '#' + id.slice(0, 8).toUpperCase();

export function run(action: () => Promise<void>) {
  if (document.body.inert) return;
  const feedback = element('feedback');
  feedback.textContent = '';
  feedback.className = '';
  document.body.inert = true;
  void action()
    .catch((error: unknown) => {
      feedback.className = 'error';
      const status = error instanceof Error && 'status' in error ? error.status : 0;
      if (status === 403 || status === 401) {
        feedback.textContent = 'Check your sign-in details and station access.';
      } else if (status === 409) {
        feedback.textContent = 'Ticket or stock changed. Refresh before trying again.';
      } else
        feedback.textContent = 'Could not confirm the update. Check your connection and refresh.';
    })
    .finally(() => {
      document.body.inert = false;
    });
}
