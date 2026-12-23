export const destinations = ['Today', 'Inbox', 'Settings'] as const;
export type Destination = typeof destinations[number];

export function backDestination(page: Destination): Destination | null {
  return page === 'Today' ? null : 'Today';
}

export function shouldWelcome(dismissed: boolean, hasData: boolean, hasConnection: boolean) {
  return !dismissed && !hasData && !hasConnection;
}
