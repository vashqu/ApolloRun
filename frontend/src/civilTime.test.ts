import { expect, it } from "vitest";
import { clockChoices, departureTime } from "./civilTime";
it("resolves the repeated Athens hour and flags the skipped spring hour", () => {
  expect(clockChoices("2026-03-29", "03:15")).toHaveLength(0);
  expect(clockChoices("2026-10-25", "03:15").map((c) => c.offset)).toEqual([
    "+03:00",
    "+02:00",
  ]);
  expect(departureTime({ date: "2026-10-25", time: "03:15", fold: 1 })).toBe(
    "2026-10-25T03:15+02:00",
  );
  expect(clockChoices("2026-06-21", "09:00")).toHaveLength(1);
});
