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
