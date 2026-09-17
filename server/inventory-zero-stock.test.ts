import { describe, it, expect, vi } from "vitest";
import { inventoryRouter } from "./routers/inventory";
import type { TrpcContext } from "./_core/context";

vi.mock("./db", () => ({
  getLatestSnapshot: vi.fn(async () => ({ id: 1 })),
  getSnapshotItems: vi.fn(async () => [{ id: 10, skuId: 1, skuName: "In stock", qtyInInventory: 12, qtyOnHold: 3, totalQty: 15 }]),
  getAllSkus: vi.fn(async () => [
    { id: 1, name: "In stock", isActive: true },
    { id: 2, name: "Sold out", isActive: true },
    { id: 3, name: "Inactive", isActive: false },
  ]),
}));

describe("current inventory", () => {
  it("includes active sold-out items without duplicating stock or adding inactive items", async () => {
    const caller = inventoryRouter.createCaller({ user: { id: 1 }, req: {}, res: {} } as TrpcContext);
    const result = await caller.latestSnapshot();
    expect(result?.items).toHaveLength(2);
    expect(result?.items.find(item => item.skuId === 1)?.qtyInInventory).toBe(12);
    expect(result?.items.find(item => item.skuId === 2)).toMatchObject({ qtyInInventory: 0, qtyOnHold: 0, totalQty: 0 });
  });
});
