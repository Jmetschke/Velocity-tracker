import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";

const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function calendarDate(label: string) {
  const [month, day, year] = label.replace(",", "").split(/\s+/);
  const monthIndex = MONTHS.findIndex(value => value.toLowerCase() === month.toLowerCase());
  const date = new Date(Date.UTC(Number(year), monthIndex, Number(day)));
  if (monthIndex === -1 || date.getUTCMonth() !== monthIndex || date.getUTCDate() !== Number(day)) {
    throw new Error("The Distru report contains an invalid date.");
  }
  return date.getTime();
}

export const distruNameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

export async function parseDistruReport(buffer: Buffer) {
  if (buffer.subarray(0, 5).toString() !== "%PDF-") {
    throw new Error("Choose a Distru Sales by Product PDF.");
  }
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const packagePath = createRequire(import.meta.url).resolve("pdfjs-dist/package.json");
  const task = getDocument({
    data: new Uint8Array(buffer),
    stopAtErrors: true,
    standardFontDataUrl: join(dirname(packagePath), "standard_fonts") + sep,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 200) throw new Error("Distru reports must have 200 pages or fewer.");

    let range: { startDate: string; endDate: string; days: number } | undefined;
    const rows: Array<{ name: string; code: string; quantity: number }> = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const { items } = await page.getTextContent();
      const lines = new Map<number, Array<{ x: number; text: string }>>();
      for (const item of items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const y = Math.round(item.transform[5]);
        const line = lines.get(y) ?? [];
        line.push({ x: item.transform[4], text: item.str.trim() });
        lines.set(y, line);
      }
      const pageLines = Array.from(lines.entries()).sort(([a], [b]) => b - a)
        .map(([, line]) => line.sort((a, b) => a.x - b.x).map(cell => cell.text).join(" "));
      const header = pageLines.findIndex(line => /^Name SKU (?:Quantity|Qty) Sold Total Sales$/i.test(line));
      if (header < 0) throw new Error(`Could not find the Quantity Sold table on page ${pageNumber}.`);

      if (pageNumber === 1) {
        const heading = pageLines.slice(0, header);
        const dates = heading.map(line => line.match(/^([A-Za-z]{3} \d{1,2}, \d{4})\s+to\s+([A-Za-z]{3} \d{1,2}, \d{4})$/i)).find(Boolean);
        if (!heading.some(line => /^Sales By Product Report$/i.test(line)) || !dates) {
          throw new Error("Could not find the date range in a Distru Sales by Product report.");
        }
        const [, startDate, endDate] = dates;
        const days = (calendarDate(endDate) - calendarDate(startDate)) / DAY_MS + 1;
        if (days < 1) throw new Error("The Distru date range ends before it starts.");
        range = { startDate, endDate, days };
      }

      for (const line of pageLines.slice(header + 1)) {
        if (/^Page \d+ of \d+$/i.test(line) || /^Total\s+\$/i.test(line)) continue;
        const row = line.match(/^(.+?)\s+(\S+)\s+(-?[\d,]+(?:\.\d+)?)\s+\(?-?\$[\d,.]+\)?$/);
        if (!row) throw new Error(`Could not read a product row on page ${pageNumber}.`);
        const [, name, code, rawQuantity] = row;
        const quantity = Number(rawQuantity.replace(/,/g, ""));
        if (!Number.isFinite(quantity)) throw new Error(`Invalid quantity sold for "${name}".`);
        rows.push({ name, code, quantity });
      }
      page.cleanup();
    }
    if (!range || rows.length === 0) throw new Error("The Distru report has no product sales rows.");
    return { ...range, rows };
  } finally {
    await task.destroy();
  }
}
