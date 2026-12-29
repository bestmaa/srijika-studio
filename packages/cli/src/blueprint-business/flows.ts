import type { ProductBlueprintPlan } from '@srijika/developer-engine';

interface Flow {
  title: string;
  record: string;
  detail: string;
  detailLabel: string;
  action: string;
  actionLabel: string;
  state: string;
  example: readonly [label: string, detail: string];
}

export interface BusinessFlow extends Flow {
  owner: string;
  resource: string;
  component: string;
}

const presets = {
  restaurant: {
    title: 'Kitchen tickets',
    record: 'order',
    detail: 'table_name',
    detailLabel: 'Table',
    action: 'serve',
    actionLabel: 'Mark served',
    state: 'served',
    example: ['Margherita pizza', 'Table 7'],
  },
  commerce: {
    title: 'Checkout review',
    record: 'checkout',
    detail: 'customer',
    detailLabel: 'Customer',
    action: 'confirm',
    actionLabel: 'Confirm checkout',
    state: 'confirmed',
    example: ['Desk lamp', 'Sample customer'],
  },
  crm: {
    title: 'Lead qualification',
    record: 'lead',
    detail: 'company',
    detailLabel: 'Company',
    action: 'qualify',
    actionLabel: 'Qualify lead',
    state: 'qualified',
    example: ['Inbound inquiry', 'Sample company'],
  },
  saas: {
    title: 'Subscription onboarding',
    record: 'subscription',
    detail: 'plan_name',
    detailLabel: 'Plan',
    action: 'activate',
    actionLabel: 'Activate subscription',
    state: 'active',
    example: ['Example workspace', 'Starter'],
  },
} as const satisfies Record<string, Flow>;

export function businessFlows(plan: ProductBlueprintPlan): BusinessFlow[] {
  const { id } = plan.blueprint;
  if (id === 'game' || id === 'custom') throw new Error('Choose a business product blueprint.');
  return plan.ownerOrder.map((owner) => {
    const words = owner.split('-');
    const component = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('');
    const extra: Flow = {
      title: owner.replaceAll('-', ' '),
      record: 'record',
      detail: 'note',
      detailLabel: 'Note',
      action: 'archive',
      actionLabel: 'Archive record',
      state: 'archived',
      example: ['Sample record', 'Follow up'],
    };
    return {
      owner,
      resource: owner.replaceAll('-', '_'),
      component,
      ...(owner === plan.primaryOwner ? presets[id] : extra),
    };
  });
}
