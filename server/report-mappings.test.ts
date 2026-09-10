import { describe, expect, it } from "vitest";
import { getReportMappings } from "./report-mappings";
import { QB_TO_SKU } from "./quickbooks-parser";
import { METRC_TO_SKU, BATCH_KEYWORD_MAP } from "./metrc-parser";

describe("report mapping visibility", () => {
  it("includes every default mapping and batch rule without requiring catalog items", () => {
    const rows = getReportMappings([]);
    for (const [report, mappings] of [["QBO", QB_TO_SKU], ["Metrc", METRC_TO_SKU], ["Metrc", BATCH_KEYWORD_MAP]] as const) {
      for (const [from, to] of Object.entries(mappings)) {
        expect(rows).toContainEqual(expect.objectContaining({ report, from, to }));
      }
    }
  });

  it("shows overrides and inactive aliases without treating them as enabled", () => {
    const name = Object.keys(METRC_TO_SKU)[0];
    const rows = getReportMappings([
      { name: "Custom item", isActive: true, metrcItemNames: name.toUpperCase() },
      { name: "Inactive item", isActive: false, metrcItemNames: "Old alias" },
    ]);
    expect(rows).toContainEqual(expect.objectContaining({ from: name, status: "Overridden by Custom item" }));
    expect(rows).toContainEqual(expect.objectContaining({ from: name.toUpperCase(), to: "Custom item", status: "Enabled" }));
    expect(rows).toContainEqual(expect.objectContaining({ from: "Old alias", status: "Inactive — alias disabled" }));
    expect(rows).toContainEqual(expect.objectContaining({ report: "QBO", from: "Inactive item", status: "Inactive — fallback disabled" }));
  });
});
