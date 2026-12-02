import { beforeEach, describe, expect, it, vi } from "vitest";
import { calculateQuickBooksVelocity } from "./velocity-calculator";
import * as db from "./db";
import type { QBParseResult } from "./quickbooks-parser";

vi.mock("./db", () => ({
  updateSkuVelocity: vi.fn(),
}));

beforeEach(() => vi.clearAllMocks());

describe("calculateQuickBooksVelocity", () => {
  it("uses the most recent 6 full QuickBooks months and excludes partial months", async () => {
    const result: QBParseResult = {
      items: [{
        qbName: "OG alpha - 2pk",
        skuName: "Alpha Chunk - 2pk",
        monthlyData: [
          { month: "Jan 2026", quantity: 310, amount: 0, avgPrice: 0, cogs: 0, grossMargin: 0 },
          { month: "Feb 2026", quantity: 280, amount: 0, avgPrice: 0, cogs: 0, grossMargin: 0 },
          { month: "Mar 2026", quantity: 310, amount: 0, avgPrice: 0, cogs: 0, grossMargin: 0 },
          { month: "Apr 2026", quantity: 300, amount: 0, avgPrice: 0, cogs: 0, grossMargin: 0 },
          { month: "May 2026", quantity: 310, amount: 0, avgPrice: 0, cogs: 0, grossMargin: 0 },
          { month: "Jun 2026", quantity: 300, amount: 0, avgPrice: 0, cogs: 0, grossMargin: 0 },
          { month: "Jul 1-10 2026", quantity: 999, amount: 0, avgPrice: 0, cogs: 0, grossMargin: 0 },
        ],
        totalQuantity: 2809,
        totalAmount: 0,
      }],
      unmatchedRows: [],
      excludedRows: [],
      months: ["Jan 2026", "Feb 2026", "Mar 2026", "Apr 2026", "May 2026", "Jun 2026", "Jul 1-10 2026"],
      partialMonths: ["Jul 1-10 2026"],
      totalRows: 7,
      csvForAI: "",
    };

    const analysis = await calculateQuickBooksVelocity(result, [{ id: 1, name: "Alpha Chunk - 2pk" }]);

    expect(analysis.velocities[0]).toMatchObject({
      skuName: "Alpha Chunk - 2pk",
      monthsAnalyzed: 6,
      totalUnits: 1810,
      dailyVelocity: 10,
    });
    expect(analysis.summary).toContain("most recent 6 full month");
    expect(analysis.summary).toContain("Jan 2026");
    expect(analysis.summary).not.toContain("Jul 1-10 2026");
  });

  it("starts a SKU's denominator at its first full month with sales", async () => {
    const result: QBParseResult = {
      items: [{
        qbName: "Peach Passionfruit 2g Vape",
        skuName: "Snackbar Vape - Peach Passion Fruit 2g",
        monthlyData: [
          { month: "Apr 2026", quantity: 600, amount: 0, avgPrice: 0, cogs: 0, grossMargin: 0 },
          { month: "May 1-10 2026", quantity: 250, amount: 0, avgPrice: 0, cogs: 0, grossMargin: 0 },
        ],
        totalQuantity: 850,
        totalAmount: 0,
      }],
      unmatchedRows: [],
      excludedRows: [],
      months: ["Jan 2026", "Feb 2026", "Mar 2026", "Apr 2026", "May 1-10 2026"],
      partialMonths: ["May 1-10 2026"],
      totalRows: 2,
      csvForAI: "",
    };

    const analysis = await calculateQuickBooksVelocity(result, [{ id: 1, name: "Snackbar Vape - Peach Passion Fruit 2g" }]);

    expect(analysis.velocities[0]).toMatchObject({
      skuName: "Snackbar Vape - Peach Passion Fruit 2g",
      monthsAnalyzed: 1,
      totalUnits: 600,
      dailyVelocity: 20,
    });
    expect(analysis.velocities[0].notes).toBe("Calculated from Apr 2026.");
  });
});

it("combines sales from multiple QBO aliases before updating velocity", async () => {
  const result: QBParseResult = {
    items: ["Old name", "New name"].map(qbName => ({
      qbName, skuName: "New item", totalQuantity: 31, totalAmount: 0,
      monthlyData: [{ month: "Jan 2026", quantity: 31, amount: 0, avgPrice: 0, cogs: 0, grossMargin: 0 }],
    })),
    months: ["Jan 2026"], partialMonths: [], unmatchedRows: [], excludedRows: [], totalRows: 2, csvForAI: "",
  };
  const analysis = await calculateQuickBooksVelocity(result, []);
  expect(analysis.velocities).toHaveLength(1);
  expect(analysis.velocities[0]).toMatchObject({ totalUnits: 62, dailyVelocity: 2 });
});

const manualSku = {
  id: 100, name: "Manual item", dailyVelocity: 8, velocitySource: "manual", bufferDays: 21,
} as Awaited<ReturnType<typeof db.getAllSkus>>[number];

function uploadForManualItem(month: string, quantity: number, partial = false): QBParseResult {
  return {
    items: [{ qbName: "Manual item", skuName: "Manual item", totalQuantity: quantity, totalAmount: 0,
      monthlyData: [{ month, quantity, amount: 0, avgPrice: 0, cogs: 0, grossMargin: 0 }],
    }],
    months: [month], partialMonths: partial ? [month] : [],
    unmatchedRows: [], excludedRows: [], totalRows: 1, csvForAI: "",
  };
}

it("replaces a manual velocity when full-month QBO data arrives and preserves the item's buffer", async () => {
  await calculateQuickBooksVelocity(uploadForManualItem("Jan 2026", 310), [manualSku]);
  expect(db.updateSkuVelocity).toHaveBeenCalledWith(100, 10, "calculated");
});

it("keeps manual velocities for items absent from an upload", async () => {
  const upload = uploadForManualItem("Jan 2026", 310);
  upload.items = [];
  await calculateQuickBooksVelocity(upload, [manualSku]);
  expect(db.updateSkuVelocity).not.toHaveBeenCalled();
});

it("keeps a manual velocity when only partial-month data is uploaded", async () => {
  await calculateQuickBooksVelocity(uploadForManualItem("Jan 1-10 2026", 100, true), [manualSku]);
  expect(db.updateSkuVelocity).not.toHaveBeenCalled();
});

it("keeps a manual velocity when full report months have no data for that item", async () => {
  const upload = uploadForManualItem("Feb 1-10 2026", 100, true);
  upload.months.unshift("Jan 2026");
  await calculateQuickBooksVelocity(upload, [manualSku]);
  expect(db.updateSkuVelocity).not.toHaveBeenCalled();
});

it("replaces a manual velocity with zero when full-month data reports zero sales", async () => {
  await calculateQuickBooksVelocity(uploadForManualItem("Jan 2026", 0), [manualSku]);
  expect(db.updateSkuVelocity).toHaveBeenCalledWith(100, 0, "calculated");
});
