export const destinations = ['Today', 'Inbox', 'Settings'] as const;
export type Destination = typeof destinations[number];

export type PlannerScreen = Destination | 'Archived';

export function backDestination(page: PlannerScreen): Destination | null {
  if (page === 'Archived') return 'Inbox';
  return page === 'Today' ? null : 'Today';
}

export function shouldWelcome(dismissed: boolean, hasData: boolean, hasConnection: boolean) {
  return !dismissed && !hasData && !hasConnection;
}
