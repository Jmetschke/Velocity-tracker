export const DEFAULT_METRC_ROOMS = [
  "Product Ready For Sale",
  "EO Curing Room",
  "EO Vault",
  "EO Production Stop Curing Room",
  "EO Production Stop Vault",
];

export function metrcRoomKey(name: string) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}
