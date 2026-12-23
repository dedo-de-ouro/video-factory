import fs from "node:fs";
import { UsageError } from "../core/types.ts";

/** Real objects from the Cleveland Museum of Art, whose open access pictures are in the public domain (CC0). */
export interface Piece { number: string; title: string; date: string; url: string; image: string }

/** Finds one object by its accession number. Null when it doesn't exist or its picture isn't free to use. */
export async function findPiece(number: string): Promise<Piece | null> {
  const r = await fetch(`https://openaccess-api.clevelandart.org/api/artworks/${encodeURIComponent(number)}`, { signal: AbortSignal.timeout(30_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`The museum answered ${r.status}. Try again later.`);
  const { data: d } = await r.json() as { data?: { accession_number: string; title: string; creation_date: string; share_license_status: string; url: string; images?: { web?: { url: string }; print?: { url: string } } } }, image = d?.images?.print?.url ?? d?.images?.web?.url;
  if (!d || d.share_license_status !== "CC0" || !image) return null;
  return { number: d.accession_number, title: d.title, date: d.creation_date ?? "", url: d.url, image };
}

export async function downloadPiece(number: string, output: string): Promise<Piece> {
  const p = await findPiece(number);
  if (!p) throw new UsageError(`The Cleveland Museum of Art has no free picture for the object ${number}.`);
  const host = new URL(p.image).hostname;
  if (!host.endsWith(".clevelandart.org")) throw new Error("The museum pointed to an unexpected address.");
  const r = await fetch(p.image, { signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`The museum answered ${r.status} while sending the picture.`);
  fs.writeFileSync(output, Buffer.from(await r.arrayBuffer()));
  return p;
}
