
export type IncidentStatus = 'resolved' | 'unresolved';

export type DayStatus = 'normal' | IncidentStatus;

export type IncidentRecord = {
  id: string;
  title: string;
  location: string;
  reportedAt: string;
  status: IncidentStatus;
  resolvedAt?: string;
  resolution?: string;
};

// Key = number of days before today.
// 1 = yesterday, 4 = four days ago, etc.
const demoIncidents: Record<number, IncidentRecord[]> = {
  1: [
    {
      id: 'INC-001',
      title: 'House power outage',
      location: 'Puri - House P-208',
      reportedAt: '6:30 PM',
      status: 'unresolved',
    },
  ],

  4: [
    {
      id: 'INC-002',
      title: 'Feeder circuit tripped',
      location: 'Puri - Feeder F-02',
      reportedAt: '9:15 AM',
      status: 'resolved',
      resolvedAt: '10:42 AM',
      resolution: 'Breaker reset after inspection.',
    },
  ],

  7: [
    {
      id: 'INC-003',
      title: 'Smart meter offline',
      location: 'Puri - House P-104',
      reportedAt: '11:20 AM',
      status: 'unresolved',
    },
    {
      id: 'INC-004',
      title: 'Voltage fluctuation',
      location: 'Puri - House P-105',
      reportedAt: '8:10 AM',
      status: 'resolved',
      resolvedAt: '9:00 AM',
      resolution: 'Loose terminal connection repaired.',
    },
  ],

  10: [
    {
      id: 'INC-005',
      title: 'Transformer voltage warning',
      location: 'Puri - Transformer TR-02',
      reportedAt: '2:00 PM',
      status: 'resolved',
      resolvedAt: '3:25 PM',
      resolution: 'Load balancing completed.',
    },
  ],
};

export function getIncidentsForDay(
  daysAgo: number,
): IncidentRecord[] {
  return demoIncidents[daysAgo] ?? [];
}

export function getDayStatus(
  daysAgo: number,
): DayStatus {
  const incidents = getIncidentsForDay(daysAgo);

  if (incidents.length === 0) {
    return 'normal';
  }

  return incidents.some(
    incident => incident.status === 'unresolved',
  )
    ? 'unresolved'
    : 'resolved';
}
