import { describe, expect, it } from "vitest";
import { routineScheduleErrors } from "./agent-details";

const form = (change: Partial<Parameters<typeof routineScheduleErrors>[0]>) => ({ frequency: "daily", minute: "0", expression: "0 9 * * *", timezone: "America/New_York", ...change });

describe("routineScheduleErrors", () => {
  it("passes a schedule that can be saved, and never checks a manual one", () => {
    expect(routineScheduleErrors(form({}))).toEqual([]);
    expect(routineScheduleErrors(form({ frequency: "hourly", minute: 59 }))).toEqual([]);
    expect(routineScheduleErrors(form({ frequency: "custom", expression: "*/15 9-17 * * 1-5" }))).toEqual([]);
    expect(routineScheduleErrors(form({ frequency: "manual", minute: "99", timezone: "" }))).toEqual([]);
  });

  it("names each field that fails, in the form's order", () => {
    expect(routineScheduleErrors(form({ frequency: "hourly", minute: "75", timezone: "Mars/Olympus" })).map((error) => error.field)).toEqual(["minute", "timezone"]);
    expect(routineScheduleErrors(form({ frequency: "hourly", minute: "" }))[0]?.message).toBe("Enter a minute from 0 to 59.");
  });

  it("asks for the platform's five plain cron fields", () => {
    for (const expression of ["0 9 * *", "0 0 9 * * *", "@daily", "0 9 L * *"]) {
      expect(routineScheduleErrors(form({ frequency: "custom", expression })).map((error) => error.field), expression).toEqual(["expression"]);
    }
  });
});
