import { describe, expect, it } from "vitest";
import { findMatchingSkuId } from "./routers/production";

describe("production calendar SKU matching", () => {
  it("links the short Pheotera stick calendar label to the pain stick SKU", () => {
    const skus = [
      { id: 1, name: "Alpha Chunk - 2pk" },
      { id: 2, name: "Pheotera Stick 2oz 100mg/100mg The Pain Stick" },
    ];

    expect(findMatchingSkuId("pheotera 2oz stick", skus)).toBe(2);
  });
});

describe("editable calendar mappings", () => {
  const skus = [
    { id: 1, name: "Alpha Chunk", calendarItemNames: "Kitchen Alpha\nAC 2pk" },
    { id: 2, name: "Kitchen Alpha" },
  ];
  it("prioritizes configured labels over product names and normalizes punctuation", () => {
    expect(findMatchingSkuId("KITCHEN-ALPHA", skus)).toBe(1);
    expect(findMatchingSkuId("AC 2pk", skus)).toBe(1);
  });
  it("retains automatic matching for other titles", () => {
    expect(findMatchingSkuId("Alpha Chunk batch", skus)).toBe(1);
    expect(findMatchingSkuId("unknown", skus)).toBeNull();
  });
  it("does not assign duplicate explicit labels arbitrarily", () => {
    expect(findMatchingSkuId("Kitchen Alpha", [...skus, { id: 3, name: "Other", calendarItemNames: "Kitchen Alpha" }])).toBeNull();
  });
  it("allows the built-in alias to be removed or reassigned", () => {
    const pain = { id: 1, name: "Pheotera Stick 2oz 100mg/100mg The Pain Stick", calendarItemNames: "" };
    expect(findMatchingSkuId("pheotera 2oz stick", [pain])).toBeNull();
    expect(findMatchingSkuId("pheotera 2oz stick", [pain, { id: 2, name: "Replacement", calendarItemNames: "pheotera 2oz stick" }])).toBe(2);
  });
});
