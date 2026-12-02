import { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { parseDistruReport } from "./distru-parser";

function makeReport(range: string) {
  const pdf = new jsPDF();
  function addProduct(name: string, code: string, quantity: string) {
    pdf.text("Name", 10, 40);
    pdf.text("SKU", 115, 40);
    pdf.text("Quantity Sold", 145, 40);
    pdf.text("Total Sales", 180, 40);
    pdf.text(name, 10, 50);
    pdf.text(code, 115, 50);
    pdf.text(quantity, 145, 50);
    pdf.text("$9,999.99", 180, 50);
  }

  pdf.text("Sales By Product Report", 10, 15);
  pdf.text(range, 10, 25);
  addProduct("Example 2 pack", "SKU-101", "1,420.00");
  pdf.text("Page 1 of 2", 10, 270);
  pdf.addPage();
  addProduct("Second product", "SKU-102", "31.00");
  pdf.text("Total $19,999.98", 140, 60);
  pdf.text("Page 2 of 2", 10, 270);
  return Buffer.from(pdf.output("arraybuffer"));
}

describe("Distru Sales by Product PDFs", () => {
  it("reads the inclusive date range and quantity column across all pages", async () => {
    const report = await parseDistruReport(makeReport("Nov 2, 2026 to Dec 2, 2026"));
    expect(report).toEqual({
      startDate: "Nov 2, 2026",
      endDate: "Dec 2, 2026",
      days: 31,
      rows: [
        { name: "Example 2 pack", code: "SKU-101", quantity: 1420 },
        { name: "Second product", code: "SKU-102", quantity: 31 },
      ],
    });
  });

  it("counts a same-day report as one calendar day", async () => {
    const report = await parseDistruReport(makeReport("Feb 29, 2024 to Feb 29, 2024"));
    expect(report.days).toBe(1);
  });

  it("rejects invalid or reversed dates", async () => {
    await expect(parseDistruReport(makeReport("Feb 29, 2026 to Mar 2, 2026"))).rejects.toThrow("invalid date");
    await expect(parseDistruReport(makeReport("Mar 2, 2026 to Mar 1, 2026"))).rejects.toThrow("ends before it starts");
  });
});
