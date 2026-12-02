import { protectedProcedure, router } from "../_core/trpc";
import { z } from "zod";
import * as db from "../db";
import { parseSalesReport } from "../parsers";
import { parseQuickBooksExport } from "../quickbooks-parser";
import { validateQuickBooks } from "../data-validation";
import { analyzeVelocityWithAI } from "../velocity-ai";
import { calculateQuickBooksVelocity } from "../velocity-calculator";
import { ensureDefaultSkus } from "../default-catalog";
import { distruNameKey, parseDistruReport } from "../distru-parser";

import { buildQboItemNameMap } from "../../shared/qbo-mapping";

const MAX_FILE = 10_000_000;
const FILE_TOO_LARGE = "File too large (max ~7.5 MB)";

export const salesRouter = router({
  uploads: protectedProcedure.query(() => db.getAllSalesUploads()),

  upload: protectedProcedure
    .input(
      z.object({
        fileBase64: z.string().max(MAX_FILE, FILE_TOO_LARGE),
        fileName: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const buffer = Buffer.from(input.fileBase64, "base64");

      const uploadId = await db.createSalesUpload({
        uploadedBy: ctx.user?.id ?? null,
        fileName: input.fileName,
        status: "processing",
      });

      const { csvForAI } = await parseSalesReport(buffer);
      const allSkus = await db.getAllSkus();
      const skuNames = allSkus.map(s => s.name).join(", ");

      try {
        const parsed = await analyzeVelocityWithAI(
          csvForAI,
          input.fileName,
          skuNames,
          allSkus
        );
        await db.updateSalesUpload(uploadId, {
          status: "completed",
          aiAnalysis: JSON.stringify(parsed),
        });
        return { uploadId, analysis: parsed, status: "completed" };
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        await db.updateSalesUpload(uploadId, {
          status: "failed",
          aiAnalysis: msg,
        });
        return { uploadId, analysis: null, status: "failed", error: msg };
      }
    }),

  uploadDistru: protectedProcedure
    .input(z.object({
      fileBase64: z.string().max(MAX_FILE, FILE_TOO_LARGE),
      fileName: z.string(),
      mappings: z.array(z.object({
        name: z.string().trim().min(1).max(1000).refine(name => !/[\r\n]/.test(name)),
        skuId: z.number().int().positive(),
      })).max(1000).default([]),
      skipUnmapped: z.boolean().default(false),
    }))
    .mutation(async ({ input, ctx }) => {
      const { startDate, endDate, days, rows } = await parseDistruReport(Buffer.from(input.fileBase64, "base64"));
      const activeSkus = (await db.getAllSkus()).filter(sku => sku.isActive);
      const rowNames = new Map(rows.map(row => [distruNameKey(row.name), row.name]));
      const choices = new Map<string, number>();
      const savedMappings = new Map<number, string[]>();
      for (const { name, skuId } of input.mappings) {
        const key = distruNameKey(name);
        const reportName = rowNames.get(key);
        if (!reportName || !activeSkus.some(sku => sku.id === skuId)) {
          throw new Error("Choose an active SKU for each Distru product in the report.");
        }
        if (choices.has(key)) throw new Error("Choose one SKU per Distru product.");
        choices.set(key, skuId);
        savedMappings.set(skuId, [...(savedMappings.get(skuId) ?? []), reportName]);
      }

      const names = new Map<string, Set<number>>();
      const aliases = new Map<string, Set<number>>();
      for (const sku of activeSkus) {
        const key = distruNameKey(sku.name);
        names.set(key, new Set([...Array.from(names.get(key) ?? []), sku.id]));
        for (const alias of (sku.distruItemNames ?? "").split(/\r?\n/).filter(Boolean)) {
          const aliasKey = distruNameKey(alias);
          aliases.set(aliasKey, new Set([...Array.from(aliases.get(aliasKey) ?? []), sku.id]));
        }
      }

      const unmatchedRows = [];
      const quantities = new Map<number, number>();
      for (const row of rows) {
        const key = distruNameKey(row.name);
        const matches = aliases.get(key) ?? names.get(key);
        const skuId = choices.get(key) ?? (matches?.size === 1 ? Array.from(matches)[0] : undefined);
        if (skuId === undefined) unmatchedRows.push(row);
        else quantities.set(skuId, (quantities.get(skuId) ?? 0) + row.quantity);
      }
      const report = { startDate, endDate, days, unmatchedRows };
      if (unmatchedRows.length && !input.skipUnmapped) {
        return { status: "needs_mapping" as const, report };
      }
      if (!quantities.size) throw new Error("Match at least one Distru product to an active SKU.");

      const rates = new Map<number, number>();
      const velocities = activeSkus.flatMap(sku => {
        const totalUnits = quantities.get(sku.id);
        if (totalUnits === undefined) return [];
        const dailyVelocity = Number((totalUnits / days).toFixed(2));
        rates.set(sku.id, dailyVelocity);
        return [{ skuName: sku.name, totalUnits, dailyVelocity }];
      });
      const analysis = { ...report, velocities };
      const uploadId = await db.createSalesUpload({
        uploadedBy: ctx.user?.id ?? null,
        fileName: `[Distru] ${input.fileName}`,
        status: "processing",
      });
      try {
        const applied = await db.applyVelocityReport(uploadId, analysis, rates, savedMappings);
        if (!applied) return { status: "superseded" as const };
        return { status: "completed" as const, analysis };
      } catch (error) {
        await db.updateSalesUpload(uploadId, {
          status: "failed",
          aiAnalysis: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    }),

  uploadQuickBooks: protectedProcedure
    .input(
      z.object({
        fileBase64: z.string().max(MAX_FILE, FILE_TOO_LARGE),
        fileName: z.string(),
        mappings: z.array(z.object({ name: z.string().trim().min(1).max(1000).refine(name => !/[\r\n]/.test(name)), skuId: z.number().int().positive() })).max(1000).default([]),
        skipUnmapped: z.boolean().default(false),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const buffer = Buffer.from(input.fileBase64, "base64");

      const existingSkus = await db.getAllSkus();
      const proposedSkus = existingSkus.map(sku => ({ ...sku }));
      for (const mapping of input.mappings) {
        const sku = proposedSkus.find(sku => sku.id === mapping.skuId && sku.isActive);
        if (!sku) throw new Error("Choose an active SKU for each mapping.");
        sku.qboItemNames = Array.from(new Set([...(sku.qboItemNames ?? "").split(/\r?\n/).filter(Boolean), mapping.name])).join("\n");
      }
      const qbResult = await parseQuickBooksExport(buffer, {
        itemNameMap: buildQboItemNameMap(proposedSkus),
        includeManualSkuNames: existingSkus
          .filter(sku => sku.isActive)
          .map(sku => sku.name),
      });
      if (qbResult.unmatchedRows.length > 0 && !input.skipUnmapped) {
        return {
          uploadId: null, analysis: null, status: "needs_mapping" as const,
          parseResult: { totalRows: qbResult.totalRows, matchedItems: qbResult.items.length,
            excludedRows: qbResult.excludedRows.length, unmatchedRows: qbResult.unmatchedRows, months: qbResult.months },
        };
      }
      const validation = validateQuickBooks(qbResult);
      if (!validation.valid) {
        return {
          uploadId: null,
          analysis: null,
          status: "validation_failed" as const,
          validation,
          parseResult: {
            totalRows: qbResult.totalRows,
            matchedItems: qbResult.items.length,
            excludedRows: qbResult.excludedRows.length,
            unmatchedRows: qbResult.unmatchedRows,
            months: qbResult.months,
          },
        };
      }

      for (const sku of proposedSkus) {
        if (sku.qboItemNames !== existingSkus.find(existing => existing.id === sku.id)?.qboItemNames) {
          await db.updateSku(sku.id, { qboItemNames: sku.qboItemNames });
        }
      }

      const uploadId = await db.createSalesUpload({
        uploadedBy: ctx.user?.id ?? null,
        fileName: `[QB] ${input.fileName}`,
        status: "processing",
      });

      await ensureDefaultSkus(qbResult.items.map(item => item.skuName));
      const allSkus = await db.getAllSkus();
      const qbParseResult = {
        totalRows: qbResult.totalRows,
        matchedItems: qbResult.items.length,
        excludedRows: qbResult.excludedRows.length,
        unmatchedRows: qbResult.unmatchedRows,
        months: qbResult.months,
      };

      try {
        const rates = new Map<number, number>();
        const parsed = await calculateQuickBooksVelocity(qbResult, allSkus, (id, rate) => {
          rates.set(id, rate);
        });
        const applied = await db.applyVelocityReport(uploadId, parsed, rates);
        if (!applied) throw new Error("A newer sales report was already applied.");
        return {
          uploadId,
          analysis: parsed,
          status: "completed" as const,
          validation,
          parseResult: qbParseResult,
        };
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        await db.updateSalesUpload(uploadId, {
          status: "failed",
          aiAnalysis: msg,
        });
        return {
          uploadId,
          analysis: null,
          status: "failed" as const,
          error: msg,
          validation,
          parseResult: qbParseResult,
        };
      }
    }),

  velocityHistory: protectedProcedure.query(() => db.getAllVelocityHistory()),

  skuVelocityHistory: protectedProcedure
    .input(z.object({ skuId: z.number() }))
    .query(({ input }) => db.getVelocityHistoryForSku(input.skuId)),
});
