type Preference = { activity: string; startsAt: string; endsAt: string };
const minute = 60_000;

export function lightningPrefill(intents: Preference[], now: number) {
  const current = intents.filter((intent) => Date.parse(intent.endsAt) > now);
  const planned = [...new Set(current.map(({ activity }) => activity).filter((activity) => activity !== 'meet'))];
  const start = Math.ceil(Math.max(now + 20 * minute, ...current.map(({ startsAt }) => Date.parse(startsAt))) / minute) * minute;
  const end = Math.min(...current.map(({ endsAt }) => Date.parse(endsAt)));
  return {
    activity: planned.length === 1 ? planned[0] : undefined,
    conflictingActivities: planned.length > 1,
    startsAt: current.length > 0 && start < end && start <= now + 7 * 24 * 60 * minute ? new Date(start) : undefined,
    conflictingTimes: current.length > 1 && !(start < end),
  };
}
