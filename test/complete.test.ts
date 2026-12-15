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
    const r = complete(BLOCK + "agent x ", (BLOCK + "agent x ").length)!;
    expect(filter(r.items, "dashed").map((i) => i.label)).toEqual(["variant"]);
  });
});
