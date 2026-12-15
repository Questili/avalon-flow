const { withAndroidManifest, withInfoPlist } = require("expo/config-plugins");

// Schemes that never name an app: web, files and content handed over by the system.
const SYSTEM_SCHEMES = new Set(["http", "https", "content", "file"]);

/** Info.plist URL types keeping only `allowed` schemes; a type left with none goes. */
function onlyIosSchemes(infoPlist, allowed) {
  const types = (infoPlist.CFBundleURLTypes ?? [])
    .map((type) => ({
      ...type,
      CFBundleURLSchemes: (type.CFBundleURLSchemes ?? []).filter((scheme) =>
        allowed.includes(scheme),
      ),
    }))
    .filter((type) => type.CFBundleURLSchemes.length > 0);
  return { ...infoPlist, CFBundleURLTypes: types };
}

/** Main activity intent filters without `<data>` for an app scheme outside `allowed`. */
function onlyAndroidSchemes(manifest, allowed) {
  for (const activity of manifest.manifest.application?.[0]?.activity ?? []) {
    activity["intent-filter"] = (activity["intent-filter"] ?? []).flatMap((filter) => {
      const data = filter.data ?? [];
      const kept = data.filter((one) => {
        const scheme = one.$?.["android:scheme"];
        return scheme === undefined || SYSTEM_SCHEMES.has(scheme) || allowed.includes(scheme);
      });
      if (kept.length === data.length) return [filter];
      return kept.length > 0 ? [{ ...filter, data: kept }] : [];
    });
  }
  return manifest;
}

/**
 * Avalon Flow's phone app answers only to its own scheme. Prebuild also registers the bundle id
 * (iOS), the dev client's `exp+<slug>` and Clerk's hosted sign-in callback (Android, unused: the
 * Kin-only app has no T3 Connect sign-in). Any app can claim those too, so they go. Listed first
 * in `plugins` so it runs after every mod that adds a scheme.
 */
function withKinUrlSchemes(config) {
  const allowed = [config.scheme].flat().filter(Boolean);
  const withIos = withInfoPlist(config, (next) => {
    next.modResults = onlyIosSchemes(next.modResults, allowed);
    return next;
  });
  return withAndroidManifest(withIos, (next) => {
    next.modResults = onlyAndroidSchemes(next.modResults, allowed);
    return next;
  });
}

module.exports = withKinUrlSchemes;
module.exports.onlyIosSchemes = onlyIosSchemes;
module.exports.onlyAndroidSchemes = onlyAndroidSchemes;
