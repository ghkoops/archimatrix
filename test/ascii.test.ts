import { describe, expect, it } from "vitest";
import { renderAscii } from "../src/index.js";

describe("ASCII art", () => {
  it("draws agents, storages, edges, channels and labels", () => {
    const { text, diagnostics } = renderAscii(
      `diagram fmc-block "Shop"\nlayout {\n  a . s\n  . . .\n  b . .\n}\nagent a "Server"\nstorage s "DB"\nagent b "Client" human\na -> s "write"\nb -R> a "HTTP"\n`,
    );
    expect(diagnostics).toEqual([]);
    const t = text!;
    expect(t).toContain("Shop");
    expect(t).toMatch(/\+-+\+/); // agent outline
    expect(t).toMatch(/\.-+\./); // storage top
    expect(t).toMatch(/'-+'/); // storage bottom
    expect(t).toMatch(/-+>[(|]/); // write access arrow into the storage
    expect(t).toContain("write");
    expect(t).toContain("O"); // channel
    expect(t).toContain("R^"); // request towards a (upwards)
    expect(t).toContain("\\o/"); // human figure, arms raised
  });

  it("leaves out the title block and returns null on errors", () => {
    const { text } = renderAscii(`diagram fmc-block\nagent a\ntitleblock {\n  project: Secret Project\n}\n`);
    expect(text).not.toContain("Secret Project");
    expect(renderAscii(`diagram fmc-block\na -> b\n`).text).toBeNull();
  });

  it("draws tables inside storages", () => {
    const { text } = renderAscii(
      `diagram fmc-block\nstorage s "S" {\n  table {\n    | id | name |\n    |---|--:|\n    | 1 | ab |\n  }\n}\n`,
    );
    expect(text).toContain("| id | name |");
    expect(text).toContain("| 1  |   ab |");
  });

  it("draws a shared channel as (O)", () => {
    const { text, diagnostics } = renderAscii(`diagram fmc-block\nlayout {\n  a ch b\n}\nagent a\nagent b\nchannel ch\na -- ch\nch -- b\n`);
    expect(diagnostics).toEqual([]);
    expect(text).toContain("(O)");
  });
});
