// Nœud IPFS du projet (Helia), avec une petite interface HTTP réservée à cet ordinateur.
//   POST /add        ajoute le corps de la requête et renvoie { cid }
//   GET  /ipfs/<cid> relit un fichier (local, puis réseau IPFS)
//   GET  /health     indique que le nœud est prêt
import { createServer } from "node:http";
import { createHelia } from "helia";
import { unixfs } from "@helia/unixfs";
import { FsBlockstore } from "blockstore-fs";
import { FsDatastore } from "datastore-fs";
import { CID } from "multiformats/cid";

const PORT = Number(process.env.IPFS_PORT ?? 5055);
const MAX_SIZE = 2 * 1024 * 1024;
const ORIGINS = new Set(["http://localhost:5173", "http://127.0.0.1:5173"]);

const node = await createHelia({
  blockstore: new FsBlockstore(".ipfs-data/blocks"),
  datastore: new FsDatastore(".ipfs-data/data"),
}).start();
const files = unixfs(node);

/** Annonce le fichier au réseau IPFS. Sans connexion, il reste disponible localement. */
function announce(cid) {
  Promise.resolve(node.routing.provide(cid, { signal: AbortSignal.timeout(60_000) })).catch(() => {});
}

/** Copie facultative chez Pinata. Le CID obtenu doit être identique au nôtre. */
async function pinToPinata(bytes, cid) {
  const form = new FormData();
  form.append("network", "public");
  form.append("file", new Blob([bytes]), "fairpass");
  const response = await fetch("https://uploads.pinata.cloud/v3/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.PINATA_JWT}` },
    body: form,
  });
  if (!response.ok) throw new Error(`Pinata a répondu ${response.status}`);
  const { data } = await response.json();
  if (data.cid !== cid.toString()) throw new Error(`CID différent chez Pinata : ${data.cid}`);
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_SIZE) throw Object.assign(new Error("Fichier trop volumineux (2 Mo maximum)"), { status: 413 });
    chunks.push(chunk);
  }
  if (size === 0) throw Object.assign(new Error("Fichier vide"), { status: 400 });
  return Buffer.concat(chunks);
}

function contentType(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  const start = bytes.subarray(0, 200).toString("utf8").trimStart();
  if (start.startsWith("<svg")) return "image/svg+xml";
  if (start.startsWith("{")) return "application/json; charset=utf-8";
  return "application/octet-stream";
}

async function handle(request, response) {
  const { origin } = request.headers;
  const json = (status, body) => {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(body));
  };
  if (ORIGINS.has(origin)) response.setHeader("Access-Control-Allow-Origin", origin);
  if (request.method === "OPTIONS") {
    response.writeHead(204, { "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "*" });
    return response.end();
  }
  const { pathname } = new URL(request.url, "http://localhost");

  if (request.method === "GET" && pathname === "/health") return json(200, { ready: true });

  if (request.method === "POST" && pathname === "/add") {
    // Un site tiers ouvert dans le navigateur ne doit pas pouvoir écrire dans le nœud.
    if (origin && !ORIGINS.has(origin)) return json(403, { error: "Origine refusée" });
    const bytes = await readBody(request);
    const cid = await files.addBytes(bytes);
    announce(cid);
    if (process.env.PINATA_JWT) await pinToPinata(bytes, cid);
    return json(200, { cid: cid.toString() });
  }

  if (request.method === "GET" && pathname.startsWith("/ipfs/")) {
    let cid;
    try {
      cid = CID.parse(pathname.slice("/ipfs/".length));
    } catch {
      return json(400, { error: "CID invalide" });
    }
    const chunks = [];
    for await (const chunk of files.cat(cid, { signal: AbortSignal.timeout(20_000) })) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    response.writeHead(200, {
      "Content-Type": contentType(bytes),
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      "X-Content-Type-Options": "nosniff",
    });
    return response.end(bytes);
  }
  return json(404, { error: "Adresse inconnue" });
}

const server = createServer((request, response) => {
  handle(request, response).catch((error) => {
    if (!response.headersSent) response.writeHead(error.status ?? 502, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ error: error.message }));
  });
});
server.listen(PORT, "127.0.0.1", () => console.log(`Nœud IPFS prêt : http://127.0.0.1:${PORT}`));

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    server.close();
    await node.stop();
    process.exit(0);
  });
}
