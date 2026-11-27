/**
 * Where the town's files live. The page preloads these URLs from the server
 * and the scene fetches the same ones, so the browser reuses the download.
 */
export const TOWN_MANIFEST_URL = "/assets/riverbend/v1/manifest.json";
export const RESIDENT_MANIFEST_URL = "/assets/riverbend/residents-v2/manifest.json";

type FileRef = { url: string; sha256: string };
export type TownManifest = { asset: FileRef; navigation: FileRef; delivery?: FileRef & { identitySha256?: string } };
export type ResidentManifest = { asset: FileRef };

// ?v= is the file's own hash, so next.config can let the browser keep it for a year.
export const versioned = (file: FileRef) => `${file.url}?v=${file.sha256.slice(0, 16)}`;

/** The lossless meshopt copy when one is published; asset.sha256 stays the identity notebooks record. */
export const townDelivery = (manifest: TownManifest): FileRef =>
  manifest.delivery?.identitySha256 === manifest.asset.sha256 ? manifest.delivery : manifest.asset;

export function townAssetUrls(manifest: TownManifest, residents: ResidentManifest) {
  return { navigation: versioned(manifest.navigation), model: versioned(townDelivery(manifest)), residents: versioned(residents.asset) };
}
