import type { TownCaseSeriesView, TownCaseView, TownClosedCaseView, TownFinaleCaseView, TownFinaleView } from "@/lib/town-play-contract";

/** Build the end-of-days projection without exposing private case truth. */
export function projectTownFinale(
  series: TownCaseSeriesView,
  closedCases: TownClosedCaseView[],
  current?: Pick<TownCaseView, "ordinal" | "solved" | "resolution" | "lastTheory"> | null,
): TownFinaleView {
  if (series.minutesLeft > 0) return { visible: false };
  const people = new Map(closedCases.map(c => [c.ordinal, c.person]));
  if (current?.solved && current.resolution) people.set(current.ordinal, current.resolution.person);
  const cases = series.cases.map<TownFinaleCaseView>(item => {
    const closed = item.state === "closed";
    const person = closed ? people.get(item.ordinal) : undefined;
    return {
      ordinal: item.ordinal,
      day: item.day,
      status: closed ? "closed" : "unfinished",
      verdict: closed ? "accepted" : item.ordinal === current?.ordinal && current.lastTheory ? "rejected" : "unsubmitted",
      ...(item.title ? { title: item.title } : {}),
      ...(person ? { person } : {}),
    };
  });
  const days = [...new Set(cases.map(item => item.day))].sort((a, b) => a - b);
  return {
    visible: true,
    completed: cases.filter(item => item.status === "closed").length,
    total: cases.length,
    endsAt: series.endsAt,
    cases,
    daily: days.map(day => {
      const onDay = cases.filter(item => item.day === day);
      return { day, total: onDay.length, completed: onDay.filter(item => item.status === "closed").length };
    }),
  };
}
