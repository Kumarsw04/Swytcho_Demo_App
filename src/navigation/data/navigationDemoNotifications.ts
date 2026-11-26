/**
 * Temporary local notification data for navigation UI testing.
 * Replace with the connected incident feed when available.
 * needsAttention reflects an active alert, NOT simply whether a panel was opened.
 */
export type DemoNotification = {
  id: string;
  title: string;
  detail: string;
  kind: 'fault' | 'resolved' | 'info';
  needsAttention: boolean;
};

export const DEMO_NOTIFICATIONS: DemoNotification[] = [
  {
    id: 'demo-house-p208',
    title: 'House P-208',
    detail: 'Simulated residential power outage',
    kind: 'fault',
    needsAttention: true,
  },
  {
    id: 'demo-feeder-resolved',
    title: 'Feeder incident',
    detail: 'Simulated restoration completed',
    kind: 'resolved',
    needsAttention: false,
  },
];

export const activeAlertCount = DEMO_NOTIFICATIONS.filter(
  item => item.needsAttention,
).length;
