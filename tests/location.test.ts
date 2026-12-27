import { describe, expect, it } from "vitest";
import { createLocalNavigation, eventPath, newEventPath, screenAt } from "../src/ui/location.js";

const id = "0b0f4c1e-5a55-4b0e-9d0a-3f1f5f0c9a11";

describe("addresses", () => {
  it.each([
    ["", { kind: "month" }],
    ["events", { kind: "events" }],
    [eventPath(id), { date: undefined, id, isNew: false, kind: "event" }],
    [eventPath(id, "2027-01-06"), { date: "2027-01-06", id, isNew: false, kind: "event" }],
    [newEventPath(id), { date: undefined, id, isNew: true, kind: "event" }],
    [newEventPath(id, "2027-01-06"), { date: "2027-01-06", id, isNew: true, kind: "event" }],
  ])("reads %s", (path, screen) => expect(screenAt(path)).toEqual(screen));

  it.each([
    "events/new",
    "events/x",
    `events/${id}/soon`,
    `events/${id}/2027-01-06/x`,
    "events/",
  ])("shows the list for %s, which names nothing", (path) =>
    expect(screenAt(path)).toEqual({ kind: "events" }));
});

describe("a host without addresses", () => {
  it("still moves between Calendar's pages", () => {
    const navigation = createLocalNavigation();
    const seen: string[] = [];
    const stop = navigation.subscribe(() => seen.push(navigation.location().path));
    expect(navigation.location().path).toBe("");

    navigation.navigate(eventPath(id));
    let isPrevented = false;
    const press = {
      preventDefault: () => {
        isPrevented = true;
      },
    };
    navigation.link("events").onClick(press as never);
    stop();
    navigation.navigate("");
    expect(seen).toEqual([`events/${id}`, "events"]);
    expect(isPrevented).toBe(true);
  });
});
