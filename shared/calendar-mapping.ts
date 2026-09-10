export function normalizeCalendarName(value: string) {
  return value.toLowerCase().replace(/['']/g, "").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
export function calendarNames(sku: { name: string; calendarItemNames?: string | null }) {
  if (sku.calendarItemNames != null) return sku.calendarItemNames;
  return normalizeCalendarName(sku.name) === "pheotera stick 2oz 100mg 100mg the pain stick" ? "pheotera 2oz stick" : "";
}
