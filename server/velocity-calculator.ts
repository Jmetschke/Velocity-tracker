import * as db from "./db";
import { findBestSkuMatch } from "./parsers";
import type { QBParseResult } from "./quickbooks-parser";
import type { VelocityAnalysis } from "./velocity-ai";

const MONTH_DAYS: Record<string, number> = {
  Jan: 31,
  Feb: 28,
  Mar: 31,
  Apr: 30,
  May: 31,
  Jun: 30,
  Jul: 31,
  Aug: 31,
  Sep: 30,
  Oct: 31,
  Nov: 30,
  Dec: 31,
};

function daysInMonthLabel(month: string) {
  const match = month.match(/^([A-Z][a-z]{2})\s+(\d{4})$/);
  if (!match) return 0;
  const baseDays = MONTH_DAYS[match[1]] ?? 0;
  const year = Number(match[2]);
  if (match[1] === "Feb" && year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) {
    return 29;
  }
  return baseDays;
}

function selectAnalysisMonths(result: QBParseResult) {
  const fullMonths = result.months.filter((month) => !result.partialMonths.includes(month));
  return fullMonths.slice(-6);
}

function selectItemAnalysisMonths(
  itemMonths: Array<{ month: string; quantity: number }>,
  analysisMonths: string[],
) {
  const firstMonthWithSales = analysisMonths.findIndex((month) => {
    const data = itemMonths.find((itemMonth) => itemMonth.month === month);
    return data ? data.quantity > 0 : false;
  });

  if (firstMonthWithSales === -1) return analysisMonths;
  return analysisMonths.slice(firstMonthWithSales);
}

export async function calculateQuickBooksVelocity(
  result: QBParseResult,
  allSkus: Awaited<ReturnType<typeof db.getAllSkus>>,
  recordVelocity: (id: number, rate: number, source: "calculated") => void | Promise<void> = db.updateSkuVelocity,
): Promise<VelocityAnalysis> {
  const analysisMonths = selectAnalysisMonths(result);

  const groupedItems = new Map<string, typeof result.items[number]>();
  for (const item of result.items) {
    const existing = groupedItems.get(item.skuName);
    if (!existing) {
      groupedItems.set(item.skuName, { ...item, monthlyData: item.monthlyData.map(month => ({ ...month })) });
      continue;
    }
    for (const month of item.monthlyData) {
      const existingMonth = existing.monthlyData.find(entry => entry.month === month.month);
      if (existingMonth) existingMonth.quantity += month.quantity;
      else existing.monthlyData.push({ ...month });
    }
  }
  const velocities = Array.from(groupedItems.values()).map((item) => {
    const itemAnalysisMonths = selectItemAnalysisMonths(item.monthlyData, analysisMonths);
    const analysisDays = itemAnalysisMonths.reduce((sum, month) => sum + daysInMonthLabel(month), 0);
    const totalUnits = item.monthlyData
      .filter((month) => itemAnalysisMonths.includes(month.month))
      .reduce((sum, month) => sum + month.quantity, 0);
    const dailyVelocity = analysisDays > 0 ? Number((totalUnits / analysisDays).toFixed(2)) : 0;
    return {
      skuName: item.skuName,
      dailyVelocity,
      monthsAnalyzed: itemAnalysisMonths.length,
      totalUnits,
      notes:
        itemAnalysisMonths.length > 0
          ? `Calculated from ${itemAnalysisMonths.join(", ")}.`
          : "No full months available in QuickBooks report.",
    };
  });

  for (const velocity of velocities) {
    const matchedSku = allSkus.find(sku => sku.name === velocity.skuName && sku.isActive !== false) ?? findBestSkuMatch(velocity.skuName, allSkus.filter(sku => sku.isActive !== false));
    if (matchedSku && velocity.monthsAnalyzed > 0 && groupedItems.get(velocity.skuName)?.monthlyData.some(month => analysisMonths.includes(month.month))) {
      await recordVelocity(matchedSku.id, velocity.dailyVelocity, "calculated");
    }
  }

  return {
    velocities,
    summary:
      analysisMonths.length > 0
        ? `Calculated daily velocity from the most recent ${analysisMonths.length} full month(s): ${analysisMonths.join(", ")}.`
        : "No full months were available for velocity calculation.",
  };
}
