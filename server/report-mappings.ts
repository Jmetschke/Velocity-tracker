import { QB_TO_SKU } from "./quickbooks-parser";
import { METRC_TO_SKU, BATCH_KEYWORD_MAP } from "./metrc-parser";

type MappingSku = { name: string; isActive?: boolean | null; qboItemNames?: string | null; metrcItemNames?: string | null };

export function getReportMappings(skus: MappingSku[]) {
  const rows: Array<{ report: string; from: string; to: string; rule: string; status: string }> = [];
  const add = (report: string, from: string, to: string, rule: string, status = "Enabled") =>
    rows.push({ report, from, to, rule, status });
  const normalize = (name: string) => name.toLowerCase().trim().replace(/\s+/g, " ");
  const overrides = new Map<string, string>();
  const qboOverrides = new Map<string, string>();
  for (const sku of skus) if (sku.isActive) for (const name of (sku.qboItemNames ?? "").split(/\r?\n/).filter(name => name.trim())) qboOverrides.set(normalize(name), sku.name);
  for (const sku of skus) {
    if (sku.isActive) for (const name of (sku.metrcItemNames ?? "").split(/[\n,]+/).filter(name => name.trim())) {
      overrides.set(normalize(name), sku.name);
    }
  }
  for (const [from, to] of Object.entries(QB_TO_SKU)) add("QBO", from, to, "Default product name", qboOverrides.has(normalize(from)) ? `Overridden by ${qboOverrides.get(normalize(from))}` : "Enabled");
  for (const [from, to] of Object.entries(METRC_TO_SKU)) {
    add("Metrc", from, to, "Default item name", overrides.has(normalize(from)) ? `Overridden by ${overrides.get(normalize(from))}` : "Enabled");
  }
  for (const [from, to] of Object.entries(BATCH_KEYWORD_MAP)) add("Metrc", from, to, "Production Batch Number / Source Processing Job(s) contains (first matching keyword wins)");
  for (const sku of skus) {
    for (const name of (sku.qboItemNames ?? "").split(/\r?\n/).map(name => name.trim()).filter(Boolean)) add("QBO", name, sku.name, "Saved product/service name (highest priority)", sku.isActive ? "Enabled" : "Inactive — alias disabled");
    add("QBO", sku.name, sku.name, "Fallback: normalized name, then report words contained in production item name (first match)", sku.isActive ? "Enabled" : "Inactive — fallback disabled");
    for (const name of (sku.metrcItemNames ?? "").split(/[\n,]+/).map(name => name.trim()).filter(Boolean)) {
      add("Metrc", name, sku.name, "Saved item name (highest priority)", !sku.isActive ? "Inactive — alias disabled" : overrides.get(normalize(name)) !== sku.name ? `Overridden by ${overrides.get(normalize(name))}` : "Enabled");
    }
  }
  add("Metrc", "Item contains sampler medley bag", "Hijnx Sampler Medley Bag", "Pattern after exact item names");
  add("Metrc", "Snackbar vape pen 1g/2g - <flavor>", "Snackbar Vape - <Title Case Flavor> <size>; Magic Mango becomes Mango Magic", "Pattern after exact item names, before batch keywords");
  add("Metrc", "Any other item name", "Original report item name", "Fallback after item names, patterns and batch keywords; new items require import confirmation");
  return rows;
}
