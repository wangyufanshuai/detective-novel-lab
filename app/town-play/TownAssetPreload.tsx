import fs from "node:fs";
import path from "node:path";
import ReactDOM from "react-dom";
import { RESIDENT_MANIFEST_URL, TOWN_MANIFEST_URL, townAssetUrls } from "./town-assets";

const read = (url: string) => JSON.parse(fs.readFileSync(path.join(process.cwd(), "public", url), "utf8"));

/**
 * Starts the model, navigation and resident downloads while the HTML is
 * still parsing, instead of after three.js has loaded and the scene mounted.
 * crossOrigin "anonymous" matches fetch()'s default same-origin credentials,
 * so the scene's own fetch picks up the preloaded response.
 */
export function TownAssetPreload() {
  try {
    const urls = townAssetUrls(read(TOWN_MANIFEST_URL), read(RESIDENT_MANIFEST_URL));
    // The manifests themselves are not preloaded: they are revalidated on every load, so the scene fetches them again anyway.
    for (const href of [urls.model, urls.navigation, urls.residents]) ReactDOM.preload(href, { as: "fetch", crossOrigin: "anonymous" });
  } catch { /* A missing manifest is reported by the scene itself. */ }
  return null;
}
