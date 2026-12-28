import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveDateRange, resolveDayInfo } from "./calendar.ts";

describe("Chinese workday calendar", () => {
  it("resolves normal weekday as workday", () => {
    const day = resolveDayInfo("2026-12-28"); // Monday
    assert.equal(day.is_workday, true);
    assert.equal(day.day_type, "workday");
    assert.equal(day.weekday_label, "周一");
    assert.equal(day.label, "工作日");
    assert.equal(day.is_overridden, false);
  });

  it("resolves weekend as non-workday", () => {
    const day = resolveDayInfo("2026-12-27"); // Sunday
    assert.equal(day.is_workday, false);
    assert.equal(day.day_type, "weekend");
    assert.equal(day.label, "周末");
  });

  it("resolves 2027-01-01 as statutory holiday", () => {
    const day = resolveDayInfo("2027-01-01");
    assert.equal(day.is_workday, false);
    assert.equal(day.day_type, "holiday");
    assert.equal(day.label, "元旦");
  });

  it("resolves adjusted workday correctly", () => {
    const day = resolveDayInfo("2026-10-10"); // Saturday adjusted
    assert.equal(day.is_workday, true);
    assert.equal(day.day_type, "adjusted_workday");
    assert.match(day.label, /调休/);
  });

  it("applies manual leave override", () => {
    const day = resolveDayInfo("2026-12-30", {
      date: "2026-12-30",
      day_type: "leave",
      note: "考试请假",
      updated_by: "human",
      updated_at: "2026-12-27T11:00:00Z",
    });
    assert.equal(day.is_workday, false);
    assert.equal(day.day_type, "leave");
    assert.equal(day.is_overridden, true);
    assert.equal(day.label, "请假（考试请假）");
  });

  it("resolves a date range with overrides applied", () => {
    const days = resolveDateRange("2026-12-28", "2027-01-03", [
      {
        date: "2026-12-30",
        day_type: "leave",
        note: "考试请假",
        updated_by: "human",
        updated_at: "2026-12-27T11:00:00Z",
      },
      {
        date: "2026-12-31",
        day_type: "leave",
        note: "考试请假",
        updated_by: "human",
        updated_at: "2026-12-27T11:00:00Z",
      },
    ]);
    assert.equal(days.length, 7);
    assert.equal(days[0].is_workday, true);
    assert.equal(days[2].day_type, "leave");
    assert.equal(days[3].day_type, "leave");
    assert.equal(days[4].day_type, "holiday");
  });

  it("ignores adjusted workdays when followAdjustedWorkdays is false", () => {
    const day = resolveDayInfo("2026-10-10", null, {
      country: "CN",
      followAdjustedWorkdays: false,
    });
    assert.equal(day.is_workday, false);
    assert.equal(day.day_type, "weekend");
  });

  it("honors custom synced holidays when provided", () => {
    const day = resolveDayInfo("2026-12-25", null, {
      country: "US",
      customHolidays: { "2026-12-25": "Christmas Day" },
    });
    assert.equal(day.is_workday, false);
    assert.equal(day.day_type, "holiday");
    assert.equal(day.label, "Christmas Day");
  });
});
