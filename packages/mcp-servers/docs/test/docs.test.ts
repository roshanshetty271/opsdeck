import { insurance } from "@opsdeck/verticals";
import { describe, expect, it } from "vitest";
import { DocStore } from "../src";

describe("docs ranking", () => {
  it("ranks the claims handbook first for a claims question", () => {
    expect(new DocStore(insurance).rank("collision claim approve")[0]!.doc.id).toBe("D-3");
  });
  it("scopes to a customer plus shared documents", () => {
    const ids = new DocStore(insurance).rank("declarations premium", "CU-1001").map((r) => r.doc.id);
    expect(ids).toContain("D-1");
    expect(ids).not.toContain("D-2");
  });
});
