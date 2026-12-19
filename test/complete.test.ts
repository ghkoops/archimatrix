import { describe, expect, it } from "vitest";
import { complete, filter } from "../web/src/complete.js";

/** Proposals (filtered by what is typed) at the `|` in `text`. */
function at(text: string) {
  const pos = text.indexOf("|");
  const r = complete(text.replace("|", ""), pos);
  return r && { ...r, labels: filter(r.items, r.query).map((i) => i.label) };
}

const BLOCK = `diagram fmc-block "T"
layout {
  web  db
}
agent web "Web"
storage db "DB"
`;

describe("live editor autocompletion", () => {
  it("proposes the diagram types after `diagram`", () => {
    expect(at("diagram |")?.labels).toEqual(["fmc-block", "fmc-state", "fmc-er", "fmc-petri"]);
  });

  it("proposes only the node kinds of the diagram type", () => {
    const labels = at(BLOCK + "|")!.labels;
    expect(labels).toContain("agent");
    expect(labels).not.toContain("place");
    expect(labels).not.toContain("diagram"); // the header exists
  });

  it("filters by what is typed", () => {
    expect(at(BLOCK + "sto|")!.labels[0]).toBe("storage");
  });

  it("proposes operators, then targets, then ports", () => {
    expect(at(BLOCK + "web |")!.labels).toEqual(["->", "<-", "<->", "-o-", "-R>", "<R-", "--"]);
    expect(at(BLOCK + "web -> |")!.labels).toEqual(["web", "db"]);
    expect(at(BLOCK + "web -> db.|")!.labels).toEqual(["top", "bottom", "left", "right"]);
  });

  it("proposes attributes that fit the target, and their values", () => {
    expect(at(BLOCK + "web -> db { |")!.labels).toContain("channel-at");
    expect(at(BLOCK + "storage x { |")!.labels).not.toContain("channel-at");
    expect(at(BLOCK + "web -> db { channel-at: |")!.labels).toContain("bend");
  });

  it("proposes the ids of the scope in a layout", () => {
    expect(at(BLOCK.replace("web  db", "web  |")))
      .toMatchObject({ labels: ["web", "db", ".", "..."] });
  });

  it("proposes nothing in strings, comments and new names", () => {
    expect(at(BLOCK + 'agent x "We|')).toBeNull();
    expect(at(BLOCK + "// web -> |")).toBeNull();
    expect(at(BLOCK + "agent |")).toBeNull();
  });

  it("finds proposals by their description", () => {
    const r = complete(BLOCK + "storage x ", (BLOCK + "storage x ").length)!;
    expect(filter(r.items, "dashed").map((i) => i.label)).toEqual(["variant"]);
    // Agents are never variant (structure variance lives in storages).
    const a = complete(BLOCK + "agent x ", (BLOCK + "agent x ").length)!;
    expect(filter(a.items, "dashed")).toEqual([]);
  });
});

describe("icon search", () => {
  it("finds icons by keyword after the name matches, and shows the keyword", async () => {
    const { setIconTags } = await import("../web/src/icontags.js");
    const { filter, iconItems, matchedKeyword } = await import("../web/src/complete.js");
    setIconTags({ "cloud-rain": ["weather", "shower"], "umbrella": ["rain", "weather"], "arrow-down-0-1": ["sort", "numerical"] });
    const items = iconItems();
    const weather = filter(items, "weather").map((c) => c.label);
    expect(weather.slice(0, 2).sort()).toEqual(["cloud-rain", "umbrella"]);
    // A name match ranks above a keyword match.
    const rain = filter(items, "rain").map((c) => c.label);
    expect(rain.indexOf("cloud-rain")).toBeLessThan(rain.indexOf("umbrella"));
    expect(matchedKeyword(items.find((c) => c.label === "umbrella")!, "rai")).toBe("rain");
    // Lucide's own spelling of digits maps onto the derived name.
    expect(items.find((c) => c.label === "arrow-down-01")?.keywords).toEqual(["sort", "numerical"]);
    expect(items[0]!.icon).toBe(items[0]!.label);
    setIconTags(null);
  });
});
