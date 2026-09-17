import { describe, it, expect } from "vitest";
import { buildQboItemNameMap } from "../shared/qbo-mapping";

describe("QBO aliases", () => {
  it("preserves commas in product names and ignores inactive items", () => {
    expect(buildQboItemNameMap([
      { name: "New item", isActive: true, qboItemNames: "  Flavor,  2g\nOld flavor" },
      { name: "Inactive", isActive: false, qboItemNames: "Flavor, 2g" },
    ])).toEqual({ "flavor, 2g": "New item", "old flavor": "New item" });
  });
  it("rejects conflicting aliases regardless of capitalization and spaces", () => {
    expect(() => buildQboItemNameMap([
      { name: "A", isActive: true, qboItemNames: "Report Item" },
      { name: "B", isActive: true, qboItemNames: "REPORT  ITEM" },
    ])).toThrow("mapped to both");
  });
});
