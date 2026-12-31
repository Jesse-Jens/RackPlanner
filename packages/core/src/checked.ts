/** When somebody has to look at a rack again. A rack that nobody ever checked counts as overdue. */
export function checkIsDue(lastCheckedAt: string | null, everyMonths: number, now: Date): boolean {
  if (!lastCheckedAt) return true;
  const until = new Date(lastCheckedAt);
  until.setMonth(until.getMonth() + everyMonths);
  return until <= now;
}
