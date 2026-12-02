import { beforeEach, expect, it, vi } from "vitest";
import { salesRouter } from "./routers/sales";
import * as db from "./db";
import { parseQuickBooksExport } from "./quickbooks-parser";
import { calculateQuickBooksVelocity } from "./velocity-calculator";
import type { TrpcContext } from "./_core/context";

vi.mock("./db", () => ({ getAllSkus: vi.fn(), updateSku: vi.fn(), createSalesUpload: vi.fn(), updateSalesUpload: vi.fn(), applyVelocityReport: vi.fn() }));
vi.mock("./quickbooks-parser", () => ({ parseQuickBooksExport: vi.fn() }));
vi.mock("./velocity-calculator", () => ({ calculateQuickBooksVelocity: vi.fn() }));
vi.mock("./default-catalog", () => ({ ensureDefaultSkus: vi.fn() }));
const caller = salesRouter.createCaller({ user: { id: 1 } } as TrpcContext);
const input = { fileBase64: "YQ==", fileName: "sales.xlsx" };
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(db.applyVelocityReport).mockResolvedValue(true);
  vi.mocked(db.getAllSkus).mockResolvedValue([{ id: 1, name: "Item", isActive: true, qboItemNames: "Old alias" }] as Awaited<ReturnType<typeof db.getAllSkus>>);
  vi.mocked(parseQuickBooksExport).mockResolvedValue({ items: [], unmatchedRows: [{ name: "New alias", reason: "No SKU mapping found" }], excludedRows: [], months: ["Jan 2026"], partialMonths: [], totalRows: 1, csvForAI: "" });
});
it("pauses unmatched uploads before making any persistent changes", async () => {
  expect((await caller.uploadQuickBooks(input)).status).toBe("needs_mapping");
  expect(db.createSalesUpload).not.toHaveBeenCalled();
  expect(db.updateSku).not.toHaveBeenCalled();
  expect(calculateQuickBooksVelocity).not.toHaveBeenCalled();
});
it("saves selected aliases and processes the same upload", async () => {
  const result = await caller.uploadQuickBooks({ ...input, skipUnmapped: true, mappings: [{ name: "New alias", skuId: 1 }] });
  expect(result.status).toBe("completed");
  expect(parseQuickBooksExport).toHaveBeenCalledWith(expect.any(Buffer), expect.objectContaining({ itemNameMap: { "old alias": "Item", "new alias": "Item" } }));
  expect(db.updateSku).toHaveBeenCalledWith(1, { qboItemNames: "Old alias\nNew alias" });
  expect(calculateQuickBooksVelocity).toHaveBeenCalledOnce();
});
it("allows explicitly skipping unmatched items without saving aliases", async () => {
  expect((await caller.uploadQuickBooks({ ...input, skipUnmapped: true })).status).toBe("completed");
  expect(db.updateSku).not.toHaveBeenCalled();
});
it("rejects mappings to unavailable SKUs before processing", async () => {
  await expect(caller.uploadQuickBooks({ ...input, mappings: [{ name: "New alias", skuId: 999 }] })).rejects.toThrow("active SKU");
  expect(db.createSalesUpload).not.toHaveBeenCalled();
});
