import { format, isValid, parseISO, subDays, subMonths, subYears } from "date-fns";

export type TimePeriod = "weekly" | "monthly" | "quarterly" | "annually" | "custom";

const DATE_FORMAT = "yyyy-MM-dd";

export function localReportDate(date: Date) {
  return format(date, DATE_FORMAT);
}

export function isReportDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && isValid(parseISO(value));
}

export function presetStartDate(period: Exclude<TimePeriod, "custom">, endDate: string) {
  if (!isReportDate(endDate)) return "";
  const end = parseISO(endDate);
  switch (period) {
    case "weekly": return localReportDate(subDays(end, 7));
    case "monthly": return localReportDate(subMonths(end, 1));
    case "quarterly": return localReportDate(subMonths(end, 3));
    case "annually": return localReportDate(subYears(end, 1));
  }
}

export function displayReportDate(value: string) {
  return parseISO(value).toLocaleDateString();
}

export async function fetchReportPages<T>(
  queryPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const pageSize = 500;
  const rows: T[] = [];
  // Advance by the rows actually returned: a server cap may be below pageSize.
  for (;;) {
    const { data, error } = await queryPage(rows.length, rows.length + pageSize - 1);
    if (error) throw error;
    if (!data?.length) return rows;
    rows.push(...data);
  }
}
