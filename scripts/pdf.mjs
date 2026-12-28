// Refait les PDF de docs/ à partir des fichiers Markdown, avec Edge ou Chrome.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { marked } from "marked";

const browser = [
  process.env.CHROME_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
].find((file) => file && existsSync(file));
if (!browser) throw new Error("Edge ou Chrome introuvable : indiquez son chemin dans CHROME_PATH.");

const css = `
@page { size: A4; margin: 20mm 18mm }
body { font: 10.5pt/1.5 Arial, sans-serif; color: #17212b; margin: 0 }
h1 { font-size: 23pt; line-height: 1.2; margin: 0 }
header { margin-bottom: 22pt } header p { margin: 4pt 0; color: #536170 }
h2 { font-size: 15pt; margin: 20pt 0 6pt } h3 { font-size: 12pt; margin: 14pt 0 4pt }
h2, h3 { break-after: avoid }
table { border-collapse: collapse; width: 99.5%; margin: 8pt 0; font-size: 9.5pt }
th, td { border: 1px solid #cfd8de; padding: 4pt 7pt; text-align: left; vertical-align: top }
th { background: #eef2f4 }
tr, img, pre { break-inside: avoid }
img { width: 100%; border: 1px solid #cfd8de }
pre { background: #eef2f4; padding: 8pt; font-size: 8.5pt; white-space: pre-wrap; overflow-wrap: anywhere }
a { color: inherit }`;

const docs = path.resolve("docs");
const temp = mkdtempSync(path.join(tmpdir(), "fairpass-pdf-"));
try {
  for (const name of ["presentation-cas-usage", "rapport-technique"]) {
    const source = readFileSync(path.join(docs, `${name}.md`), "utf8").replace(/\r\n/g, "\n");
    const [, head, body] = source.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    const field = (key) => head.match(new RegExp(`^${key}: "(.*)"$`, "m"))[1];
    const html = `<!doctype html><html lang="fr"><meta charset="utf-8"><base href="${pathToFileURL(docs)}/">
<title>${field("title")}</title><style>${css}</style>
<header><h1>${field("title")}</h1><p>${field("subtitle")}</p><p>${field("author")}</p></header>${marked.parse(body)}</html>`;
    const page = path.join(temp, `${name}.html`);
    const pdf = path.join(docs, `${name}.pdf`);
    writeFileSync(page, html);
    rmSync(pdf, { force: true });
    execFileSync(
      browser,
      [
        "--headless",
        "--disable-gpu",
        "--no-pdf-header-footer",
        `--user-data-dir=${path.join(temp, "profil")}`,
        `--print-to-pdf=${pdf}`,
        pathToFileURL(page).href,
      ],
      { stdio: "ignore", timeout: 60_000 },
    );
    if (!existsSync(pdf)) throw new Error(`Le PDF ${name} n'a pas été créé.`);
    console.log(`docs/${name}.pdf`);
  }
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
