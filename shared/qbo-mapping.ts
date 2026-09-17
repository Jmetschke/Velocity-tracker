export function buildQboItemNameMap(skus: Array<{ name: string; isActive?: boolean | null; qboItemNames?: string | null }>) {
  const mappings: Record<string, string> = Object.create(null);
  for (const sku of skus.filter(sku => sku.isActive)) {
    for (const alias of (sku.qboItemNames ?? "").split(/\r?\n/).map(name => name.trim()).filter(Boolean)) {
      const key = alias.toLowerCase().replace(/\s+/g, " ");
      if (mappings[key] && mappings[key] !== sku.name) {
        throw new Error(`QBO name "${alias}" is mapped to both "${mappings[key]}" and "${sku.name}". Assign it to only one production item.`);
      }
      mappings[key] = sku.name;
    }
  }
  return mappings;
}
