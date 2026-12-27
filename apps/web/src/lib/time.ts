export const COMMON_TIMEZONES = [
  { value: "Asia/Shanghai", label: "中国标准时间 (UTC+8)", hint: "Asia/Shanghai" },
  { value: "Asia/Tokyo", label: "日本时间 (UTC+9)", hint: "Asia/Tokyo" },
  { value: "Asia/Singapore", label: "新加坡时间 (UTC+8)", hint: "Asia/Singapore" },
  { value: "America/Los_Angeles", label: "美国西部 (PST/PDT)", hint: "America/Los_Angeles" },
  { value: "America/New_York", label: "美国东部 (EST/EDT)", hint: "America/New_York" },
  { value: "Europe/London", label: "英国伦敦 (GMT/BST)", hint: "Europe/London" },
  { value: "UTC", label: "协调世界时 (UTC+0)", hint: "UTC" },
] as const;

export function formatDateTimeInTz(
  iso: string | null | undefined,
  timeZone: string,
  style: "full" | "short" | "time" = "full"
): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso.replace("T", " ").slice(0, 16);
  }
  try {
    const parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: style === "full" ? "2-digit" : undefined,
      hour12: false,
    }).formatToParts(date);

    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const y = get("year");
    const m = get("month");
    const d = get("day");
    const hh = get("hour") === "24" ? "00" : get("hour");
    const mm = get("minute");
    const ss = get("second");

    if (style === "time") return `${hh}:${mm}`;
    if (style === "short") return `${m}-${d} ${hh}:${mm}`;
    return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
  } catch {
    return iso.replace("T", " ").slice(0, 19);
  }
}

export function todayYmdInTz(timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

export function formatWeekdayZh(ymd: string): string {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return WEEKDAYS_ZH[date.getUTCDay()] ?? "";
}

export function isoToDateTimeLocalInTz(
  iso: string | null | undefined,
  timeZone: string
): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso.slice(0, 16);
  }
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const hh = get("hour") === "24" ? "00" : get("hour");
    return `${get("year")}-${get("month")}-${get("day")}T${hh}:${get("minute")}`;
  } catch {
    return iso.slice(0, 16);
  }
}

export function dateTimeLocalInTzToIso(
  localValue: string,
  timeZone: string
): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) return null;
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) {
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);

  const targetUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  try {
    const approx = new Date(targetUtcMs);
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(approx);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
    const tzHour = get("hour") === 24 ? 0 : get("hour");
    const tzAsUtcMs = Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      tzHour,
      get("minute"),
      get("second")
    );
    const offsetMs = tzAsUtcMs - approx.getTime();
    return new Date(targetUtcMs - offsetMs).toISOString();
  } catch {
    const fallback = new Date(trimmed);
    return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
  }
}
