export type Ticket = { tabId: string; receiptId: string };
export interface Row extends Ticket {
  mealId: string;
  preparation: string;
  state: string;
  quantity: number;
  tabCents: number;
  receiptCents: number;
  delta: number;
}
export interface Meal {
  id: string;
  stock: number;
  price_cents: number;
}
