import { describe, expect, it } from "vitest";
import { buildExcelBuffer } from "./test-helpers";
import ExcelJS from "exceljs";
import {
  buildProductionItemKeyTemplate,
  parseProductionItemKey,
  PRODUCTION_ITEM_KEY_HEADERS,
} from "./production-item-key-parser";

describe("parseProductionItemKey", () => {
  it("builds an Excel template with the importer's expected columns", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      (await buildProductionItemKeyTemplate()) as unknown as import("exceljs").Buffer,
    );

    const sheet = workbook.getWorksheet("Production Item Key");
    expect(sheet).toBeDefined();
    expect(sheet!.getRow(1).values).toEqual([
      undefined,
      ...PRODUCTION_ITEM_KEY_HEADERS,
    ]);
    expect(sheet!.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
  });

  it("finds a displaced header and combines current and alternate METRC names", async () => {
    const workbook = await buildExcelBuffer("Item Key", [
      ["Production item reference"],
      [],
      [],
      [
        "Item Common Name",
        "Item Distru Name",
        "Item Metrc Name",
        "Alternate or old metrc names",
        "Batch Size",
        "Whole Sale Cost",
      ],
      [
        "Alpha 1pk",
        "Distru Alpha",
        "Current Alpha",
        "Old Alpha\nOlder Alpha",
        7500,
        null,
      ],
    ]);

    await expect(parseProductionItemKey(workbook)).resolves.toEqual([
      {
        commonName: "Alpha 1pk",
        metrcItemNames: ["Current Alpha", "Old Alpha", "Older Alpha"],
        batchSize: 7500,
        sourceRow: 5,
      },
    ]);
  });

  it("requires the correctly spelled alternate-name column", async () => {
    const workbook = await buildExcelBuffer("Item Key", [
      ["Item Common Name", "Item Metrc Name", "Alternate or olld metrc names"],
      ["Alpha 1pk", "Current Alpha", "Old Alpha"],
    ]);

    await expect(parseProductionItemKey(workbook)).rejects.toThrow(
      "Alternate or old metrc names",
    );
  });
});
