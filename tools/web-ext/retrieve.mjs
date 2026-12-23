// Download only an already approved, unlisted release from the same Mozilla account.
// Use the authentication implementation of the pinned web-ext CLI.
import { JwtApiAuth } from "./node_modules/web-ext/lib/util/submit-addon.js";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw Error("Invalid release tag");
const id = "usable-multi-account-containers@goldrobot";
const auth = new JwtApiAuth({ apiKey: process.env.WEB_EXT_API_KEY, apiSecret: process.env.WEB_EXT_API_SECRET });
async function get(url, redirect = "error") {
  if (new URL(url).origin !== "https://addons.mozilla.org") throw Error("Unexpected Mozilla API origin");
  const response = await fetch(url, {
    headers: { Authorization: await auth.getAuthHeader(), "User-Agent": "UMAC-release/1.0" },
    redirect, signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw Error("Mozilla download returned HTTP " + response.status);
  if (!response.url.startsWith("https://")) throw Error("Expected an HTTPS response");
  return response;
}
const version = tag.slice(1);
const record = await get(`https://addons.mozilla.org/api/v5/addons/addon/${id}/versions/${version}/`);
const info = await record.json();
if (info.channel !== "unlisted" || info.version !== version || info.file?.status !== "public")
  throw Error("No matching approved unlisted version");
const response = await get(info.file.url, "follow");
const bytes = Buffer.from(await response.arrayBuffer());
const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
if (info.file.hash !== digest) throw Error("Downloaded package differs from the AMO checksum");
await mkdir("dist/signed", { recursive: true });
await writeFile(`dist/signed/umac-${version}.xpi`, bytes, { flag: "wx" });
console.log("Fetched existing Mozilla-signed version", version, digest);
