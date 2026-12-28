import type { CalendarOverride, ResolvedDayType } from "./schemas.js";

/**
 * Chinese statutory holidays (China mainland) for 2026 & 2027.
 * Values are display labels.
 */
export const CN_STATUTORY_HOLIDAYS: Readonly<Record<string, string>> = {
  // 2026 元旦
  "2026-01-01": "元旦",
  "2026-01-02": "元旦",
  "2026-01-03": "元旦",
  // 2026 春节
  "2026-02-15": "春节",
  "2026-02-16": "除夕",
  "2026-02-17": "春节",
  "2026-02-18": "春节",
  "2026-02-19": "春节",
  "2026-02-20": "春节",
  "2026-02-21": "春节",
  "2026-02-22": "春节",
  "2026-02-23": "春节",
  // 2026 清明
  "2026-04-04": "清明节",
  "2026-04-05": "清明节",
  "2026-04-06": "清明节",
  // 2026 劳动节
  "2026-05-01": "劳动节",
  "2026-05-02": "劳动节",
  "2026-05-03": "劳动节",
  "2026-05-04": "劳动节",
  "2026-05-05": "劳动节",
  // 2026 端午节
  "2026-06-19": "端午节",
  "2026-06-20": "端午节",
  "2026-06-21": "端午节",
  // 2026 中秋节
  "2026-09-25": "中秋节",
  "2026-09-26": "中秋节",
  "2026-09-27": "中秋节",
  // 2026 国庆节
  "2026-10-01": "国庆节",
  "2026-10-02": "国庆节",
  "2026-10-03": "国庆节",
  "2026-10-04": "国庆节",
  "2026-10-05": "国庆节",
  "2026-10-06": "国庆节",
  "2026-10-07": "国庆节",
  // 2027 元旦
  "2027-01-01": "元旦",
  "2027-01-02": "元旦",
  "2027-01-03": "元旦",
};

/**
 * Chinese adjusted workdays (调休补班) for 2026 & 2027.
 */
export const CN_ADJUSTED_WORKDAYS: Readonly<Record<string, string>> = {
  "2026-01-04": "元旦调休上班",
  "2026-02-14": "春节调休上班",
  "2026-02-28": "春节调休上班",
  "2026-05-09": "劳动节调休上班",
  "2026-09-20": "国庆调休上班",
  "2026-10-10": "国庆调休上班",
};

export interface DayInfo {
  date: string;
  weekday: number; // 0 = Sun ... 6 = Sat
  weekday_label: string;
  is_workday: boolean;
  day_type: ResolvedDayType;
  label: string;
  is_overridden: boolean;
  override_note: string;
}

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

function parseDateUtc(dateStr: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid date string: ${dateStr}. Expected YYYY-MM-DD.`);
  }
  const [, y, m, d] = match;
  return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
}

export function formatDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export interface CalendarHolidayOptions {
  country?: string;
  followAdjustedWorkdays?: boolean;
  customHolidays?: Readonly<Record<string, string>>;
  customAdjustedWorkdays?: Readonly<Record<string, string>>;
}

export function resolveDayInfo(
  dateStr: string,
  override?: CalendarOverride | null,
  options?: CalendarHolidayOptions
): DayInfo {
  const dt = parseDateUtc(dateStr);
  const weekday = dt.getUTCDay();
  const weekdayLabel = WEEKDAY_LABELS[weekday] ?? "周?";

  if (override) {
    if (override.day_type === "leave") {
      return {
        date: dateStr,
        weekday,
        weekday_label: weekdayLabel,
        is_workday: false,
        day_type: "leave",
        label: override.note ? `请假（${override.note}）` : "请假",
        is_overridden: true,
        override_note: override.note,
      };
    }
    if (override.day_type === "workday") {
      return {
        date: dateStr,
        weekday,
        weekday_label: weekdayLabel,
        is_workday: true,
        day_type: "workday",
        label: override.note ? `工作日（${override.note}）` : "工作日",
        is_overridden: true,
        override_note: override.note,
      };
    }
    if (override.day_type === "holiday") {
      return {
        date: dateStr,
        weekday,
        weekday_label: weekdayLabel,
        is_workday: false,
        day_type: "holiday",
        label: override.note || "节假日",
        is_overridden: true,
        override_note: override.note,
      };
    }
    return {
      date: dateStr,
      weekday,
      weekday_label: weekdayLabel,
      is_workday: false,
      day_type: "rest",
      label: override.note ? `休息（${override.note}）` : "休息",
      is_overridden: true,
      override_note: override.note,
    };
  }

  const country = (options?.country ?? "CN").trim().toUpperCase();
  const followAdjusted = options?.followAdjustedWorkdays ?? true;

  if (country !== "NONE") {
    const holidayLabel =
      options?.customHolidays?.[dateStr] ??
      (country === "CN" ? CN_STATUTORY_HOLIDAYS[dateStr] : undefined);
    if (holidayLabel) {
      return {
        date: dateStr,
        weekday,
        weekday_label: weekdayLabel,
        is_workday: false,
        day_type: "holiday",
        label: holidayLabel,
        is_overridden: false,
        override_note: "",
      };
    }

    if (followAdjusted) {
      const adjustedLabel =
        options?.customAdjustedWorkdays?.[dateStr] ??
        (country === "CN" ? CN_ADJUSTED_WORKDAYS[dateStr] : undefined);
      if (adjustedLabel) {
        return {
          date: dateStr,
          weekday,
          weekday_label: weekdayLabel,
          is_workday: true,
          day_type: "adjusted_workday",
          label: adjustedLabel,
          is_overridden: false,
          override_note: "",
        };
      }
    }
  }

  if (weekday === 0 || weekday === 6) {
    return {
      date: dateStr,
      weekday,
      weekday_label: weekdayLabel,
      is_workday: false,
      day_type: "weekend",
      label: "周末",
      is_overridden: false,
      override_note: "",
    };
  }

  return {
    date: dateStr,
    weekday,
    weekday_label: weekdayLabel,
    is_workday: true,
    day_type: "workday",
    label: "工作日",
    is_overridden: false,
    override_note: "",
  };
}

export function resolveDateRange(
  startDate: string,
  endDate: string,
  overrides: readonly CalendarOverride[] = [],
  options?: CalendarHolidayOptions
): DayInfo[] {
  const start = parseDateUtc(startDate);
  const end = parseDateUtc(endDate);
  if (end.getTime() < start.getTime()) {
    return [];
  }

  const overrideMap = new Map<string, CalendarOverride>();
  for (const ov of overrides) {
    overrideMap.set(ov.date, ov);
  }

  const results: DayInfo[] = [];
  const cursor = new Date(start.getTime());
  let guard = 0;
  while (cursor.getTime() <= end.getTime() && guard < 370) {
    const key = formatDateUtc(cursor);
    results.push(resolveDayInfo(key, overrideMap.get(key) ?? null, options));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }
  return results;
}
