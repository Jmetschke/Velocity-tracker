import { protectedProcedure, router } from "../_core/trpc";
import { z } from "zod";
import { metrcRoomKey } from "../../shared/metrc-rooms";
import * as db from "../db";
import { parseInventoryReport, findBestSkuMatch } from "../parsers";
import { parseMetrcExport } from "../metrc-parser";
import { validateInventory, validateMetrc } from "../data-validation";
import {
  ensureDefaultSkus,
  ensureInventorySkus,
  seedDefaultCatalog,
} from "../default-catalog";

const MAX_FILE = 10_000_000;
const FILE_TOO_LARGE = "File too large (max ~7.5 MB)";

function normalizeSkuName(name: string) {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s*-\s*/g, " - ")
    .replace(/(\d+)\s*-?\s*pack/g, "$1pk")
    .replace(/\s+/g, " ");
}

function hasExactSkuName(
  skuName: string,
  skus: Array<{ id: number; name: string }>
) {
  const normalized = normalizeSkuName(skuName);
  return skus.some(sku => normalizeSkuName(sku.name) === normalized);
}

function splitMetrcItemNames(value: string | null | undefined) {
  return (value ?? "")
    .split(/[\n,]+/)
    .map(name => name.trim())
    .filter(Boolean);
}

function buildMetrcSkuMapping(
  skus: Array<{ name: string; metrcItemNames?: string | null; isActive?: boolean | null }>
) {
  const itemNameMap: Record<string, string> = {};
  const includeExcludedItemNames: string[] = [];

  for (const sku of skus) {
    if (!sku.isActive) continue;
    includeExcludedItemNames.push(sku.name);
    for (const metrcName of splitMetrcItemNames(sku.metrcItemNames)) {
      itemNameMap[metrcName] = sku.name;
      includeExcludedItemNames.push(metrcName);
    }
  }

  return { itemNameMap, includeExcludedItemNames };
}

export const inventoryRouter = router({
  latestSnapshot: protectedProcedure.query(async () => {
    const snapshot = await db.getLatestSnapshot();
    if (!snapshot) return null;
    const items = await db.getSnapshotItems(snapshot.id);
    const allSkus = await db.getAllSkus();
    const present = new Set(items.map(item => item.skuId));
    for (const sku of allSkus) {
      if (!sku.isActive || present.has(sku.id)) continue;
      items.push({
        id: -sku.id, skuId: sku.id, skuName: sku.name,
        categoryName: sku.categoryName, qtyInInventory: 0, qtyOnHold: 0, totalQty: 0,
        dailyVelocity: sku.dailyVelocity, parLevel: sku.parLevel,
        netBatchSize: sku.netBatchSize, customBatchSize: sku.customBatchSize,
      });
    }
    items.sort((a, b) => (a.skuName ?? "").localeCompare(b.skuName ?? ""));
    return { snapshot, items };
  }),

  allSnapshots: protectedProcedure.query(() => db.getAllSnapshots()),

  snapshotItems: protectedProcedure
    .input(z.object({ snapshotId: z.number() }))
    .query(({ input }) => db.getSnapshotItems(input.snapshotId)),

  upload: protectedProcedure
    .input(
      z.object({
        fileBase64: z.string().max(MAX_FILE, FILE_TOO_LARGE),
        fileName: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const buffer = Buffer.from(input.fileBase64, "base64");

      const parsedItems = await parseInventoryReport(buffer);
      await seedDefaultCatalog();
      const allSkus = await db.getAllSkus();

      const validation = validateInventory(parsedItems, allSkus);
      if (!validation.valid) {
        return {
          validation,
          snapshotId: null,
          matchedItems: 0,
          totalParsed: parsedItems.length,
          unmatchedNames: [],
        };
      }

      const snapshotId = await db.createInventorySnapshot({
        uploadedBy: ctx.user?.id ?? null,
        fileName: input.fileName,
        snapshotDate: new Date(),
      });

      const items: Array<{
        skuId: number;
        qtyInInventory: number;
        qtyOnHold: number;
        totalQty: number;
      }> = [];
      const unmatchedNames: string[] = [];

      for (const parsed of parsedItems) {
        const match = findBestSkuMatch(parsed.fullName, allSkus);
        if (match) {
          items.push({
            skuId: match.id,
            qtyInInventory: parsed.qtyInInventory,
            qtyOnHold: parsed.qtyOnHold,
            totalQty: parsed.totalQty,
          });
        } else {
          unmatchedNames.push(parsed.fullName);
        }
      }

      if (items.length > 0) {
        await db.createInventoryItems(
          items.map(item => ({ snapshotId, ...item }))
        );
      }

      return {
        snapshotId,
        matchedItems: items.length,
        totalParsed: parsedItems.length,
        unmatchedNames,
        validation,
      };
    }),

  metrcRooms: protectedProcedure.query(() => db.getMetrcRooms()),

  saveMetrcRooms: protectedProcedure
    .input(z.array(z.string().trim().min(1).max(250)).max(500).refine(
      rooms => new Set(rooms.map(metrcRoomKey)).size === rooms.length,
      "Each METRC room can appear only once."
    ))
    .mutation(({ input }) => db.saveMetrcRooms(input)),

  uploadMetrc: protectedProcedure
    .input(
      z.object({
        fileBase64: z.string().max(MAX_FILE, FILE_TOO_LARGE),
        fileName: z.string(),
        allowNewSkus: z.boolean().default(false),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const buffer = Buffer.from(input.fileBase64, "base64");

      const [existingSkus, includedRooms] = await Promise.all([db.getAllSkus(), db.getMetrcRooms()]);
      const metrcMapping = buildMetrcSkuMapping(existingSkus);
      const result = await parseMetrcExport(buffer, {
        includedRooms,
        includeExcludedItemNames: metrcMapping.includeExcludedItemNames,
        itemNameMap: metrcMapping.itemNameMap,
      });
      const validation = validateMetrc(result);
      if (!validation.valid) {
        return {
          validation,
          snapshotId: null,
          matchedItems: 0,
          totalRows: result.totalRows,
          includedRows: result.includedRows,
          excludedRows: result.excludedRows,
          unmatchedNames: [],
          unmatchedRows: result.unmatchedRows,
          parsedItems: [],
        };
      }

      await ensureDefaultSkus(result.items.map(item => item.skuName));
      let allSkus = await db.getAllSkus();
      const newSkuNames = result.items
        .filter(item => !hasExactSkuName(item.skuName, allSkus))
        .map(item => item.skuName);

      if (newSkuNames.length > 0 && !input.allowNewSkus) {
        return {
          status: "needs_confirmation" as const,
          validation,
          snapshotId: null,
          matchedItems: result.items.length - newSkuNames.length,
          totalRows: result.totalRows,
          includedRows: result.includedRows,
          excludedRows: result.excludedRows,
          unmatchedNames: [],
          unmatchedRows: result.unmatchedRows,
          parsedItems: result.items.map(i => ({
            skuName: i.skuName,
            available: i.available,
            wip: i.wip,
          })),
          newSkuNames,
        };
      }

      if (newSkuNames.length > 0) {
        await ensureInventorySkus(newSkuNames);
        allSkus = await db.getAllSkus();
      }

      const snapshotId = await db.createInventorySnapshot({
        uploadedBy: ctx.user?.id ?? null,
        fileName: `[METRC] ${input.fileName}`,
        snapshotDate: new Date(),
      });

      const items: Array<{
        skuId: number;
        qtyInInventory: number;
        qtyOnHold: number;
        totalQty: number;
      }> = [];
      const unmatchedNames: string[] = [];

      for (const parsed of result.items) {
        const match = findBestSkuMatch(parsed.skuName, allSkus);
        if (match) {
          items.push({
            skuId: match.id,
            qtyInInventory: parsed.available,
            qtyOnHold: parsed.wip,
            totalQty: parsed.available + parsed.wip,
          });
        } else {
          unmatchedNames.push(parsed.skuName);
        }
      }

      if (unmatchedNames.length > 0) {
        await ensureInventorySkus(unmatchedNames);
        allSkus = await db.getAllSkus();
        for (let i = unmatchedNames.length - 1; i >= 0; i--) {
          const parsed = result.items.find(
            item => item.skuName === unmatchedNames[i]
          );
          const match = parsed
            ? findBestSkuMatch(parsed.skuName, allSkus)
            : null;
          if (!parsed || !match) continue;
          items.push({
            skuId: match.id,
            qtyInInventory: parsed.available,
            qtyOnHold: parsed.wip,
            totalQty: parsed.available + parsed.wip,
          });
          unmatchedNames.splice(i, 1);
        }
      }

      if (items.length > 0) {
        await db.createInventoryItems(
          items.map(item => ({ snapshotId, ...item }))
        );
      }

      return {
        status: "completed" as const,
        snapshotId,
        matchedItems: items.length,
        totalRows: result.totalRows,
        includedRows: result.includedRows,
        excludedRows: result.excludedRows,
        unmatchedNames,
        unmatchedRows: result.unmatchedRows,
        parsedItems: result.items.map(i => ({
          skuName: i.skuName,
          available: i.available,
          wip: i.wip,
        })),
        newSkuNames,
        validation,
      };
    }),
});
