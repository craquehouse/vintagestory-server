// ---- Harness glue (not RiftLauncher code). Mirrors the IMPORT_MODPACK handler
// (modsHandlers.ts:350-355: size check, readFile utf-8, JSON.parse, parse) and the
// EXPORT_MODPACK handler (modsHandlers.ts:259-296 + collectModConfigs per-file rules
// modConfigs.ts:297-322), without electron or the file system.
export { parseModpackManifestWithReport }
export function importModpackFile(bytes: Buffer): unknown {
  if (bytes.length > MAX_MODPACK_BYTES) throw new Error("Modpack file is too large")
  const raw = bytes.toString("utf-8")
  const parsedManifest: unknown = JSON.parse(raw)
  return parseModpackManifestWithReport(parsedManifest)
}
export function exportModpack(manifest: ModpackManifestType, configs?: { name: string; raw: Buffer }[]): { success: boolean; reason?: string; name?: string; text?: string } {
  const safeManifest = parseModpackManifest(manifest)
  if (configs !== undefined) {
    const settings: Record<string, ModConfigEntry> = {}
    const folded = new Set<string>()
    for (const file of configs) {
      try { assertModConfigKey(file.name) } catch { return { success: false, reason: "bad-name", name: file.name } }
      const lower = file.name.toLowerCase()
      if (folded.has(lower)) return { success: false, reason: "collides", name: file.name }
      folded.add(lower)
      const raw = file.raw
      if (!raw || !isUtf8(raw) || raw.includes(0)) return { success: false, reason: "not-utf8", name: file.name }
      settings[file.name] = { sha256: digestOf(raw), text: raw.toString("utf8") }
    }
    if (safeManifest.mods.length + (safeManifest.servers?.length ?? 0) + Object.keys(settings).length > MAX_MODPACK_ENTRIES) return { success: false, reason: "too-many" }
    if (Object.keys(settings).length > 0) safeManifest.settings = settings
  }
  const text = JSON.stringify(safeManifest, undefined, 2)
  if (Buffer.byteLength(text, "utf8") > MAX_MODPACK_BYTES) return { success: false, reason: "too-large" }
  return { success: true, text }
}
