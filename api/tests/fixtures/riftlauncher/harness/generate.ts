// Builds the Story 34.1 fixtures from RiftLauncher 0938cdb7's own code (rift.ts holds verbatim
// excerpts). Run: node generate.ts <out-dir>. Not RiftLauncher code; not part of the repo.
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { importModpackFile, exportModpack, toModpackManifest, parseModpackManifestWithReport } from "./rift.ts"
import { isValidModConfigKey } from "./domainModConfigs.ts"
import { normalizeServerBookmarks } from "./bookmarks.ts"

const out = process.argv[2]
for (const dir of ["packs", "expected", "cases", "export"]) mkdirSync(join(out, dir), { recursive: true })

const H = "tests/ipc/modsHandlers.test.ts"
const C = "tests/ipc/modConfigs.test.ts"
const validManifest = () => ({ name: "My Modpack", gameVersion: "1.20.0", mods: [{ modid: "a", version: "1.0.0" }] })
const server = { id: "s-1", name: "Stratum", host: "play.example.com", port: 42_420, lastLaunched: -1 }
const entry = (text: string) => ({ text, sha256: createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex") })

type Pack = { name: string; source: string; test: string; wrapped?: string; raw: string; code?: string }
const packs: Pack[] = []
const doc = (name: string, source: string, test: string, document: unknown, wrapped?: string, code?: string) =>
  packs.push({ name, source, test, wrapped, raw: JSON.stringify(document), code })

// tests/ipc/modsHandlers.test.ts, IMPORT_MODPACK and "modpack server lists (#460)"
doc("valid-manifest", `${H}:771`, "imports a valid modpack manifest", validManifest())
doc("named-mods", `${H}:726`, "imports a manifest that carries a display name per mod (#379)", { name: "My Modpack", gameVersion: "1.20.0", mods: [{ modid: "tradie", version: "1.4.0", name: "Traders Expansion" }] })
doc("mod-name-at-cap", `${H}:755`, "imports a manifest whose mod name sits at the 256-character cap the export clamp emits", { name: "Long Name Pack", gameVersion: "1.20.0", mods: [{ modid: "a", version: "1.0.0", name: "A".repeat(256) }] })
doc("mod-name-over-cap", `${H}:529`, "still refuses a mod name one character over that cap, so raising it silently could not go unnoticed", { name: "Pack", gameVersion: "1.20.0", mods: [{ modid: "a", version: "1.0.0", name: "A".repeat(257) }] }, undefined, "MODPACK_INVALID")
doc("mod-name-not-string", `${H}:740`, "refuses a manifest whose mod name is not a string", { name: "Pack", gameVersion: "1.20.0", mods: [{ modid: "tradie", version: "1.4.0", name: 7 }] }, undefined, "MODPACK_INVALID")
doc("mod-entry-not-object", `${H}:700`, "returns success: false when a mod entry inside an otherwise well-shaped manifest is not an object", { name: "Pack", gameVersion: "1.20.0", mods: [123] }, undefined, "MODPACK_INVALID")
doc("not-a-modpack", `${H}:687`, "returns success: false with a generic error when the picked file is not a valid modpack manifest", { hello: "world" }, undefined, "MODPACK_INVALID")
packs.push({ name: "not-json", source: `${H}:713`, test: "returns success: false with a generic error when the picked file is not even valid JSON", raw: "{ not json", code: "MODPACK_INVALID" })
doc("empty-pack-name", `${H}:243`, "returns success: false when the manifest itself is invalid, before ever opening the dialog (the export runs the reader first)", { name: "", mods: [] }, undefined, "MODPACK_INVALID")
doc("refused-configs", `${H}:661`, "imports the Mods of a pack whose mod configs cannot be read, and says so rather than dropping it", { name: "Pack", gameVersion: "1.20.0", mods: [{ modid: "a", version: "1.0.0" }], settings: { "../clientsettings.json": { text: "{}", sha256: "0".repeat(64) } } })
doc("with-servers", `${H}:582`, "reads a pack's server list back", { ...validManifest(), servers: [server] })
doc("mixed-servers", `${H}:592`, "drops a malformed server entry without failing the pack, so one bad row costs one row", { ...validManifest(), servers: [{ id: "s-2", name: "Broken", host: "not a host", port: 1 }, server, "a string"] })
doc("junk-servers", `${H}:602`, "refuses nothing and carries no field when the servers value is junk outright", { ...validManifest(), servers: "play.example.com" })
doc("many-servers", `${H}:621`, "caps what one pack can contribute, so a hostile file cannot fill the list", { ...validManifest(), servers: Array.from({ length: 60 }, (_, index) => ({ ...server, id: `s-${index}`, host: `h${index}.example.com` })) })

// tests/ipc/modConfigs.test.ts, parseModpackSettings: the blocks, each wrapped in validManifest()
const W = "the settings block from the test, wrapped in the test file's validManifest() (tests/ipc/modsHandlers.test.ts:97-99)"
for (const [index, bad] of [null, [], 7, "settings"].entries()) doc(`settings-not-a-block-${index + 1}`, `${C}:242`, "refuses a settings value that is not a block of records instead of throwing", { ...validManifest(), settings: bad }, W)
doc("settings-bad-key", `${C}:257`, "refuses a bad key and names it, and a bad value without dropping the whole pack's mods", { ...validManifest(), settings: { "notjson.txt": entry("{}") } }, W)
doc("settings-bad-value", `${C}:257`, "refuses a bad key and names it, and a bad value without dropping the whole pack's mods", { ...validManifest(), settings: { "a.json": { text: "{}", sha256: "NOTHEX" } } }, W)
doc("settings-good", `${C}:257`, "refuses a bad key and names it, and a bad value without dropping the whole pack's mods", { ...validManifest(), settings: { "a.json": entry("{}") } }, W)
doc("settings-bidi-key", `${C}:273`, "refuses a pack carrying bidi controls or zero-width characters in a key and names it", { ...validManifest(), settings: { "safe\u202egnp.json": entry("{}") } }, W)
doc("settings-zero-width-key", `${C}:273`, "refuses a pack carrying bidi controls or zero-width characters in a key and names it", { ...validManifest(), settings: { "zero\u200bwidth.json": entry("{}") } }, W)
doc("settings-case-collision", `${C}:285`, "refuses two keys that are one file on a case-insensitive filesystem", { ...validManifest(), settings: { "Config.json": entry("{}"), "config.json": entry("{}") } }, W)

// Generated for Story 34.1 (not from RiftLauncher's tests): edges RiftLauncher's tests do not
// pin, written as raw JSON text so JSON-only spellings (1e400, 42420.0, duplicate keys) survive.
const G = "generated (Story 34.1)"
const gen = (name: string, test: string, raw: string, code?: string) => packs.push({ name, source: G, test, raw, code })
gen("numbers", "integral float port, huge and fractional lastLaunched, an int past 2^53, 1e400", `{"name":"N","gameVersion":"1.22.7","mods":[],"servers":[
{"id":"a","name":"A","host":"a.example.com","port":42420.0,"lastLaunched":1e400},
{"id":"b","name":"B","host":"b.example.com","port":1,"lastLaunched":1734430000000.0},
{"id":"c","name":"C","host":"c.example.com","port":2,"lastLaunched":12345678901234567890},
{"id":"d","name":"D","host":"d.example.com","port":3,"lastLaunched":-0},
{"id":"e","name":"E","host":"e.example.com","port":1e400},
{"id":"f","name":"F","host":"f.example.com","port":true},
{"id":"g","name":"G","host":"g.example.com","port":"42420"},
{"id":"h","name":"H","host":"h.example.com","port":65535.5},
{"id":"i","name":"I","host":"i.example.com","port":4,"lastLaunched":true},
{"id":"j","name":"J","host":"j.example.com","port":5,"lastLaunched":1e300}
]}`)
gen("duplicate-json-keys", "a key written twice keeps the last value, as JSON.parse does", `{"name":"First","name":"Second","gameVersion":"1.22.7","mods":[{"modid":"a","version":"1","version":"2"}]}`)
gen("nan-literal", "NaN is not JSON", `{"name":"N","gameVersion":"1","mods":[],"servers":[{"id":"a","name":"A","host":"a.b","port":NaN}]}`, "MODPACK_INVALID")
gen("byte-order-mark", "a UTF-8 byte order mark: JSON.parse refuses it", "\ufeff" + JSON.stringify(validManifest()), "MODPACK_INVALID")
gen("mod-name-null", "a null mod name is a wrong type, not a missing one", `{"name":"N","gameVersion":"1","mods":[{"modid":"a","version":"1","name":null}]}`, "MODPACK_INVALID")
gen("mods-missing", "no mods list", `{"name":"N","gameVersion":"1"}`, "MODPACK_INVALID")
gen("emoji-lengths", "lengths count UTF-16 code units: 128 emoji are 256 units", JSON.stringify({ name: "\u{1F600}".repeat(128), gameVersion: "\u{1F600}".repeat(64), mods: [{ modid: "\u{1F600}".repeat(128), version: "v".repeat(128), name: "\u{1F600}".repeat(128) }] }))
gen("emoji-over", "129 emoji are 258 units, over 256", JSON.stringify({ name: "\u{1F600}".repeat(129), gameVersion: "1", mods: [] }), "MODPACK_INVALID")
gen("nul-in-name", "a NUL in a required string", JSON.stringify({ name: "a\u0000b", gameVersion: "1", mods: [] }), "MODPACK_INVALID")
gen("unknown-fields", "fields the reader does not know are ignored", JSON.stringify({ name: "N", gameVersion: "1", author: "x", mods: [{ modid: "a", version: "1", side: "Server", extra: [1] }], servers: [{ id: "a", name: "A", host: "a.example.com", port: 1, password: "p" }], settings: { "a.json": { ...entry("{}"), mode: 420 } } }))
gen("settings-empty-block", "an empty settings block is no block", JSON.stringify({ ...validManifest(), settings: {} }))
gen("settings-empty-text", "an empty text is a file", JSON.stringify({ ...validManifest(), settings: { "a.json": entry("") } }))
gen("settings-nul-text", "a NUL in a text drops the block", JSON.stringify({ ...validManifest(), settings: { "a.json": entry("a\u0000b") } }))
gen("settings-upper-digest", "an upper-case digest drops the block", JSON.stringify({ ...validManifest(), settings: { "a.json": { text: "{}", sha256: entry("{}").sha256.toUpperCase() } } }))
gen("settings-wrong-digest", "a digest of the wrong text still reads (checked at the apply)", JSON.stringify({ ...validManifest(), settings: { "a.json": entry("other") } }))
gen("settings-entry-not-object", "an entry that is not an object drops the block", JSON.stringify({ ...validManifest(), settings: { "a.json": "{}" } }))
gen("settings-key-order", "the block keeps the file's key order, and the first bad key is named", JSON.stringify({ ...validManifest(), settings: { "b.json": entry("1"), "A/c.json": entry("2"), "bad.txt": entry("3"), "con.json": entry("4") } }))
gen("settings-lone-surrogate", "a lone surrogate in a text reads; its digest is over U+FFFD's bytes", `{"name":"N","gameVersion":"1","mods":[],"settings":{"a.json":{"sha256":"${createHash("sha256").update(Buffer.from("\uD800", "utf8")).digest("hex")}","text":"\\ud800"}}}`)
gen("servers-null", "servers: null is ignored", `{"name":"N","gameVersion":"1","mods":[],"servers":null}`)
gen("servers-empty", "an empty servers list is no list", `{"name":"N","gameVersion":"1","mods":[],"servers":[]}`)
gen("invalid-utf8", "invalid UTF-8 bytes are replaced, as Node reads them", "")

const index: unknown[] = []
for (const pack of packs) {
  let bytes = Buffer.from(pack.raw, "utf8")
  if (pack.name === "invalid-utf8") bytes = Buffer.concat([Buffer.from('{"name":"Caf'), Buffer.from([0xe9]), Buffer.from('","gameVersion":"1","mods":[{"modid":"a","version":"1","name":"x'), Buffer.from([0xff, 0xfe]), Buffer.from('"}]}')])
  writeFileSync(join(out, "packs", `${pack.name}.json`), bytes)
  let expected: unknown
  try {
    const result = importModpackFile(bytes) as { manifest: unknown; settingsRefused?: unknown }
    expected = { accepted: true, ...result }
  } catch (error) {
    expected = { accepted: false, error: String((error as Error).message) }
  }
  writeFileSync(join(out, "expected", `${pack.name}.json`), JSON.stringify(expected, undefined, 2) + "\n")
  index.push({ name: pack.name, source: pack.source, test: pack.test, ...(pack.wrapped ? { wrapped: pack.wrapped } : {}), ...(pack.code ? { code: pack.code } : {}) })
}
writeFileSync(join(out, "packs.json"), JSON.stringify(index, undefined, 2) + "\n")

// Setting keys: tests/domain/mods/modConfigs.test.ts and generated edges, with isValidModConfigKey's answer
const D = "tests/domain/mods/modConfigs.test.ts"
const keys: { key: string; source: string }[] = []
for (const key of ["RoomSize.json", "ConfigureEverything/Client/RoomSize.json", "ROOM.JSON", "a-b_c.1.json", ".json"]) keys.push({ key, source: `${D}:8` })
keys.push({ key: "config.txt", source: `${D}:16` })
for (const key of ["what?.json", "a*b.json", "a:b.json", "a<b.json", "a|b.json", 'a"b.json', "nul.json", "NUL.json", "Client/nul/room.json", "com1.json", "COM\u00b9.json", "CLOCK$.json", "aux.txt.json", "trailing .json", "trailing..json", "ConfigureEverything/Client/RoomSize.json\u0000"]) keys.push({ key, source: `${D}:21` })
for (const key of ["..\\clientsettings.json", `${"a".repeat(251)}.json`, `${"a".repeat(255)}/${"b".repeat(251)}/.json`, "a\u0001Ab.json", "a\u007fb.json"]) keys.push({ key, source: `${D}:46` })
for (const key of ["safe\u202egnp.json", "\u202eevil.json", "folder\u202a/config.json", "bidi\u061c.json", "isolate\u2066.json", "zero\u200bwidth.json", "non\u200cjoiner.json", "joiner\u200d.json", "word\u2060joiner.json", "bom\ufeff.json", "mongolian\u180espace.json"]) keys.push({ key, source: `${D}:55` })
for (const hidden of ["\u034f", "\u115f", "\u17b4", "\u180b", "\u180f", "\u2065", "\u3164", "\ufe0f", "\uffa0", "\ufff0", "\u{E0000}", "\u{E0080}", "\u{E0100}", "\u{E0FFF}"]) {
  keys.push({ key: `Client/config${hidden}.json`, source: `${D}:76` })
  keys.push({ key: `Client/Sub${hidden}/config.json`, source: `${D}:76` })
}
for (const key of [
  `${"a".repeat(250)}.json`, `${"a".repeat(255)}/${"b".repeat(250)}/.json`, `${"a".repeat(255)}/${"b".repeat(251)}.json`,
  `${"\u{1F600}".repeat(125)}.json`, `${"\u{1F600}".repeat(126)}.json`, `${"\u{1F600}".repeat(127)}/${"\u{1F600}".repeat(127)}/${"b".repeat(1)}.json`,
  "/a.json", "a//b.json", "a/.json", "./a.json", "../a.json", "a/../b.json", "a.json/", "A.Json", "a.JSON", "dir.json/x.txt",
  "Client/con.d/a.json", "Client/conx/a.json", "lpt\u00b9.json", "lpt0.json", "com.json", "con", "cloc\u212a$.json", "a\u212a.json", "con.\u2028.json",
  "x.json ", "x .json", "x/ y/a.json", "x/y./a.json", "a\u0085b.json", "a\u00adb.json", "a\u0600b.json", "a\u{110BD}b.json", "a\u{13430}b.json", "a\u{1D173}b.json",
  "\uD800.json", "a\uDC00/b.json", "\u00e9/\u00fc.json", "\u65e5\u672c/\u8a2d\u5b9a.json", "a b/c d.json", "a\tb.json", "a#b.json", "a%b.json", "a'b.json",
]) keys.push({ key, source: G })
writeFileSync(join(out, "cases", "setting-keys.json"), JSON.stringify(keys.map((k) => ({ ...k, riftlauncherAccepts: isValidModConfigKey(k.key) })), undefined, 2) + "\n")

// Server lists: tests/domain/servers/bookmarks.test.ts and generated edges, with normalizeServerBookmarks' answer
const B = "tests/domain/servers/bookmarks.test.ts"
const bm = (over: Record<string, unknown> = {}) => ({ id: "s-1", name: "Home", host: "play.example.com", port: 42420, lastLaunched: -1, ...over })
const lists: { servers: unknown; source: string }[] = []
for (const host of ["play.example.com", "nas", "192.168.1.20", "[2001:db8::1]", "2001:db8::1", "play.example.com:42420", "192.168.1.20:42420", "abcd:42420", "play example.com", "play.example.com/join", "user@play.example.com", "--connect", "play.example.com?a=b", '"play.example.com"', "", "play..example.com", ".example.com", "example.com.", "-example.com", "example.com-", "a".repeat(254), "  play.example.com  "]) lists.push({ servers: [bm({ host })], source: `${B}:27-73` })
for (const port of [1, 443, 65535, 0, -1, 65536, 42420.5]) lists.push({ servers: [bm({ port })], source: `${B}:77-89` })
for (const name of ["", "   ", "n".repeat(64), "n".repeat(65), "Ho\u0007me", "Ho\nme", "Home\u001b[2J", "  Home  "]) lists.push({ servers: [bm({ name })], source: `${B}:91-110` })
lists.push({ servers: [bm({ id: "s-9", host: "Play.Example.com" }), bm({ id: "s-1", name: "Another name", host: "play.example.com" })], source: `${B}:114` })
lists.push({ servers: [bm({ id: "s-9", port: 42421 }), bm()], source: `${B}:119` })
lists.push({ servers: [bm({ id: "s-1", lastLaunched: 5 }), bm({ id: "s-2", host: "other.example.com" })], source: `${B}:211` })
lists.push({ servers: [null, "a string", { id: "s-1", name: "Home", host: "play.example.com", port: 42420 }, { id: "", name: "No id", host: "a.example.com", port: 1 }, { id: "s-3", name: "", host: "b.example.com", port: 1 }, { id: "s-4", name: "Bad host", host: "not a host", port: 1 }, { id: "s-5", name: "Bad port", host: "c.example.com", port: 0 }, { id: "s-6", name: "Same address", host: "play.example.com", port: 42420 }], source: `${B}:220` })
lists.push({ servers: [{ id: "s-1", name: "Home", host: "a.example.com", port: 1 }, { id: "s-2", name: "Away", host: "b.example.com", port: 1, lastLaunched: "yesterday" }], source: `${B}:238` })
lists.push({ servers: Array.from({ length: 60 }, (_, index) => bm({ id: `s-${index}`, host: `h${index}.example.com` })), source: `${B}:250` })
lists.push({ servers: [{ id: "same", name: "One", host: "a.example.com", port: 42420 }, { id: "same", name: "Two", host: "b.example.com", port: 42420 }, { id: "other", name: "Three", host: "c.example.com", port: 42420 }], source: `${B}:260` })
for (const servers of [
  [bm({ name: "\ufeffHome\u3000" })], [bm({ name: "\u001cHome" })], [bm({ name: "Home\u0085" })], [bm({ name: "Home\u2028" })], [bm({ name: "\u00a0" })],
  [bm({ name: "\u{1F600}".repeat(32) })], [bm({ name: "\u{1F600}".repeat(33) })], [bm({ name: "a\u009fb" })], [bm({ name: "a\u00a0b" })],
  [bm({ id: "x".repeat(128) })], [bm({ id: "x".repeat(129) })], [bm({ id: "\u{1F600}".repeat(64) })], [bm({ id: "\u{1F600}".repeat(65) })], [bm({ id: 7 })], [bm({ id: "a\u0000b" })],
  [bm({ host: "[play.example.com]" })], [bm({ host: "[::1" })], [bm({ host: "::1" })], [bm({ host: "1:2" })], [bm({ host: ":::" })], [bm({ host: "0".repeat(46) + ":" })], [bm({ host: "a".repeat(253) })],
  [bm({ host: "a-b.c-d" })], [bm({ host: "a.-b" })], [bm({ host: "\u00e9.example" })], [bm({ host: "play.example.com\n" })], [bm({ host: "\tplay.example.com" })],
  [bm({ name: 5 })], [bm({ host: null })], [bm({ port: null })], [["s-1", "Home"]], [bm({ lastLaunched: null })], [bm({ lastLaunched: 1.5 })],
  [bm(), bm({ id: "s-2", host: "PLAY.example.com", port: 42420 })], [bm(), bm({ id: "s-1", host: "other.example.com" })],
]) lists.push({ servers, source: G })
writeFileSync(join(out, "cases", "server-lists.json"), JSON.stringify(lists.map((l) => ({ ...l, riftlauncherKeeps: normalizeServerBookmarks(l.servers) })), undefined, 2) + "\n")

// The export: RiftLauncher v1.7.0-beta.16's writer (toModpackManifest, then EXPORT_MODPACK's
// read, settings append, entry and size checks and JSON.stringify(manifest, undefined, 2)).
const inputs = {
  installation: {
    name: "Craquehouse Survival", version: "1.22.7",
    servers: [{ id: "6f1d2c1e-55a4-4c8b-9a0e-2b1f3c4d5e6f", name: "Craquehouse", host: "play.example.org", port: 42420, lastLaunched: 1734430000000 }, { id: "b2", name: "LAN box", host: "[fd00::12]", port: 42421, lastLaunched: -1 }],
  },
  installedMods: [
    { name: "Carry On", modid: "carryon", version: "2.0.0-rc.1", enabled: true, side: "Both" },
    { name: "Better Ruins", modid: "betterruins", version: "0.4.11", enabled: true, side: "Server" },
    { name: "Auto Map Markers", modid: "egocaribautomapmarkers", version: "4.0.3", enabled: true, side: "Client" },
    { name: "Player Corpse", modid: "playercorpse", version: "1.12.0", enabled: false, side: "Both" },
    { name: "Caf\u00e9 \u{1F600} \u201cQuoted\u201d \\ Back\tslash", modid: "cafe", version: "1.0.0", enabled: true },
    { name: "L".repeat(255) + "\u{1F600}" + "tail", modid: "longname", version: "3.1.4", enabled: true, side: "client-only" },
    { name: "Instruments", modid: "instruments", version: "2.0.0", enabled: true, side: "server" },
  ],
  configs: [
    { name: "carryon.json", text: '{\n  "AllowSprintWhileCarrying": false,\n  "InteractSpeedMultiplier": 1.0\n}\n' },
    { name: "ConfigureEverything/Client/RoomSize.json", text: "\ufeff// JSON5, BOM and CRLF kept\r\n{ blocksize: 8, note: 'tab\there', esc: \"\u001b\", ls: \"\u2028\" }\r\n" },
    { name: "Empty.json", text: "" },
  ],
}
const enabledMods = inputs.installedMods.filter((mod) => mod.enabled)
const isServerMod = (side: string | undefined) => !side || !side.toLowerCase().startsWith("client")
const configs = inputs.configs.map((c) => ({ name: c.name, raw: Buffer.from(c.text, "utf8") }))
const exports = {
  "export-all": exportModpack(toModpackManifest(inputs.installation as never, enabledMods as never, true), configs),
  "export-server": exportModpack(toModpackManifest({ ...inputs.installation, name: `${inputs.installation.name} (Server)` } as never, enabledMods.filter((m) => isServerMod(m.side)) as never, false)),
}
writeFileSync(join(out, "export", "inputs.json"), JSON.stringify(inputs, undefined, 2) + "\n")
for (const [name, result] of Object.entries(exports)) {
  if (!result.success || !result.text) throw new Error(`${name}: ${JSON.stringify(result)}`)
  writeFileSync(join(out, "export", `${name}.json`), result.text)
  // RiftLauncher reads its own export back unchanged.
  const reread = parseModpackManifestWithReport(JSON.parse(result.text))
  if (!isDeepStrictEqual(reread.manifest, JSON.parse(result.text))) throw new Error(`${name} does not round trip in RiftLauncher`)
}
console.log(`packs ${packs.length}, keys ${keys.length}, server lists ${lists.length}`)
