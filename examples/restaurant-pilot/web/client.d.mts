// Narrow surface used by the staff UI. The server supplies the generated client.mjs.
export type Meal = { id: string; title: string; stock: number; price_cents: number };
type Input = { request_key: string; meal_id: string; quantity: number };
type Link = { tab_id: string };
export type Tab = Input & { id: string; state: 'placed' | 'ready' | 'paid'; total_cents: number };
export type Receipt = Link & { id: string; total_cents: number };
type Create<T, R> = { create(args: { input: T }): Promise<{ data: R }> };
export interface List<T> {
  list(args: {
    query: { limit: number; offset: number };
  }): Promise<{ data: T[]; page: { hasMore: boolean } }>;
}
export function createClient(options: { baseUrl: string }): {
  meals: List<Meal>;
  tabs: List<Tab> & Create<Input, Tab>;
  preparations: Create<Link, Link>;
  receipts: List<Receipt> & Create<Link, Receipt>;
};
