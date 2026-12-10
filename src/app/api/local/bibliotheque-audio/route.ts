import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, join, relative } from "node:path";
import { Readable } from "node:stream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const library = join(homedir(), "Elisee-pilote-documentaire", "Atelier-Elisee", "Bibliothèque", "Audio");
const types: Record<string, string> = { ".mp3": "audio/mpeg", ".m4b": "audio/mp4" };
const common = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" };
type Track = { id: string; album: string; titre: string; file: string; type: string };
const sort = new Intl.Collator("fr", { numeric: true });
const marx = ["Introduction de Friedrich Engels", "Premier manifeste de l’AIT", "Second manifeste de l’AIT", "Partie I", "Partie II", "Partie III", "Partie IV", "Annexe"];
async function tracks() {
  const found: Track[] = [];
  if ((await lstat(library)).isSymbolicLink() || await realpath(library) !== library) return found;
  const albums = (await readdir(library, { withFileTypes: true })).filter(entry => entry.isDirectory() && !entry.name.startsWith("."));
  for (const album of albums.sort((a, b) => sort.compare(a.name, b.name)).slice(0, 80)) {
    const folder = join(library, album.name);
    if (await realpath(folder) !== folder) continue;
    const files = (await readdir(folder, { withFileTypes: true })).filter(entry => entry.isFile() && !entry.name.startsWith("."));
    for (const entry of files.sort((a, b) => sort.compare(a.name, b.name))) {
      const ext = extname(entry.name).toLowerCase();
      if (!Object.hasOwn(types, ext) || found.length >= 500) continue;
      const file = join(folder, entry.name);
      const id = createHash("sha256").update(relative(library, file)).digest("hex");
      const label = entry.name.slice(0, -ext.length);
      const titre = album.name === "La Guerre civile en France - Karl Marx" && /^0[0-7]$/.test(label)
        ? label + " · " + marx[Number(label)] : label;
      found.push({ id, album: album.name, titre, file, type: types[ext] });
    }
  }
  return found;
}
export async function GET(req: Request) {
  if (process.env.NEXT_PUBLIC_ELISEE_MODE !== "local") return new Response(null, { status: 404 });
  const id = new URL(req.url).searchParams.get("piste");
  if (id !== null && !/^[a-f0-9]{64}$/.test(id)) return new Response(null, { status: 404, headers: common });
  try {
    const catalog = await tracks();
    if (id === null) return Response.json({ pistes: catalog.map(({ id, album, titre }) => ({ id, album, titre })) }, { headers: common });
    const piste = catalog.find(t => t.id === id);
    if (!piste || await realpath(piste.file) !== piste.file) return new Response(null, { status: 404, headers: common });
    const fd = await open(piste.file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await fd.stat();
      if (!stat.isFile() || stat.size === 0) { await fd.close(); return new Response(null, { status: 404, headers: common }); }
      const size = stat.size;
      const headers = { ...common, "Accept-Ranges": "bytes", "Content-Type": piste.type };
      let start = 0, end = size - 1;
      const range = req.headers.get("range");
      if (range !== null) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (!match || (!match[1] && !match[2])) {
          await fd.close(); return new Response(null, { status: 416, headers: { ...headers, "Content-Range": "bytes */" + size } });
        }
        if (match[1]) {
          start = Number(match[1]);
          if (match[2]) end = Math.min(end, Number(match[2]));
        } else start = Math.max(0, size - Number(match[2]));
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) {
          await fd.close(); return new Response(null, { status: 416, headers: { ...headers, "Content-Range": "bytes */" + size } });
        }
      }
      const body = Readable.toWeb(fd.createReadStream({ start, end })) as ReadableStream<Uint8Array>;
      return new Response(body, { status: range === null ? 200 : 206, headers: {
        ...headers, "Content-Length": String(end - start + 1),
        ...(range === null ? {} : { "Content-Range": "bytes " + start + "-" + end + "/" + size }),
      } });
    } catch (error) { await fd.close().catch(() => {}); throw error; }
  } catch {
    return Response.json({ erreur: "Bibliothèque audio indisponible." }, { status: 503, headers: common });
  }
}
