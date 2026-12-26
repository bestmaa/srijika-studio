export function billingEstimate(needsAttention: boolean, cents: number) {
  return { cents, needsAttention, currency: 'USD' };
}
