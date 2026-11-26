/**
 * Simulated records for the rolling 30-day incident timeline.
 * daysAgo=0 is today in Puri (Asia/Kolkata).
 * This file does not represent live utility records.
 */
export type TimelineIncident = {
  id: string;
  asset: string;
  title: string;
  description: string;
  startedAt: string; // local IST clock time, e.g. '14:20'
  resolvedAt?: string; // local IST clock time, when resolved
  status: 'unresolved' | 'resolved';
};

export const TIMELINE_DEMO_INCIDENTS: Record<number, TimelineIncident[]> = {
  0: [
    {
      id: 'demo-0-house-208',
      asset: 'House P-208',
      title: 'Supply interruption',
      description: 'Meter-side power interruption under investigation.',
      startedAt: '14:20',
      status: 'unresolved',
    },
  ],
  1: [
    {
      id: 'demo-1-lift',
      asset: 'Building A · Lift',
      title: 'Lift protection trip',
      description: 'Protection was reset and operation was restored.',
      startedAt: '10:15',
      resolvedAt: '10:42',
      status: 'resolved',
    },
  ],
  4: [
    {
      id: 'demo-4-feeder',
      asset: 'Feeder F-01',
      title: 'Feeder interruption',
      description: 'The feeder was restored after field inspection.',
      startedAt: '08:05',
      resolvedAt: '09:18',
      status: 'resolved',
    },
  ],
  7: [
    {
      id: 'demo-7-pump',
      asset: 'Pump P-01',
      title: 'Pump power issue',
      description: 'Follow-up is still pending for the pump branch.',
      startedAt: '11:06',
      status: 'unresolved',
    },
    {
      id: 'demo-7-transformer',
      asset: 'Transformer TR-01',
      title: 'Temporary voltage issue',
      description: 'Supply returned to normal after inspection.',
      startedAt: '09:30',
      resolvedAt: '10:04',
      status: 'resolved',
    },
  ],
  11: [
    {
      id: 'demo-11-ev',
      asset: 'EV Station',
      title: 'Charger offline',
      description: 'Communication and charging were restored.',
      startedAt: '16:10',
      resolvedAt: '16:55',
      status: 'resolved',
    },
  ],
  16: [
    {
      id: 'demo-16-house',
      asset: 'House P-102',
      title: 'Residential supply loss',
      description: 'Demo record marked unresolved for testing.',
      startedAt: '19:20',
      status: 'unresolved',
    },
  ],
  22: [
    {
      id: 'demo-22-dg',
      asset: 'DG Generator',
      title: 'Generator start failure',
      description: 'Starter connection repaired and retested.',
      startedAt: '07:40',
      resolvedAt: '08:32',
      status: 'resolved',
    },
  ],
  28: [
    {
      id: 'demo-28-solar',
      asset: 'Solar PV',
      title: 'Inverter warning',
      description: 'Normal output resumed after inverter reset.',
      startedAt: '12:30',
      resolvedAt: '13:05',
      status: 'resolved',
    },
  ],
};
