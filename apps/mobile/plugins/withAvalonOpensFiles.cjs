const {
  AndroidConfig,
  withAndroidManifest,
  withInfoPlist,
  withStringsXml,
} = require("expo/config-plugins");

// The types avalonSharedFile.ts offers an import screen; "Open with" lists Avalon for these only.
const MIME_TYPES = [
  "application/pdf",
  "image/*",
  "text/csv",
  "text/comma-separated-values",
  "application/csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];
// Any file can be saved to Files or sent to a chat, so Share and "Open in" list Avalon for all.
const IOS_TYPES = [
  "public.data",
  "com.adobe.pdf",
  "public.image",
  "public.comma-separated-values-text",
  "org.openxmlformats.spreadsheetml.sheet",
];

const filter = (action, data) => ({
  action: [{ $: { "android:name": `android.intent.action.${action}` } }],
  category: [{ $: { "android:name": "android.intent.category.DEFAULT" } }],
  data: data.map((one) => ({ $: one })),
});

/**
 * Lists Avalon under "Open in" (iOS, which hands over a copy, not the file in place) and under
 * Share (Android: SEND, read through expo-sharing's payloads) for any file, and Open with
 * (VIEW) for the files Avalon's import screens read. No share extension.
 */
module.exports = function withAvalonOpensFiles(config) {
  const withIos = withInfoPlist(config, (next) => {
    next.modResults.CFBundleDocumentTypes = [
      // A second prebuild over the same Info.plist replaces Avalon's entry, not repeats it.
      ...(next.modResults.CFBundleDocumentTypes ?? []).filter(
        (type) => type.CFBundleTypeName !== "Files Avalon imports",
      ),
      {
        CFBundleTypeName: "Files Avalon imports",
        CFBundleTypeRole: "Viewer",
        LSHandlerRank: "Alternate",
        LSItemContentTypes: IOS_TYPES,
      },
    ];
    next.modResults.LSSupportsOpeningDocumentsInPlace = false;
    return next;
  });
  // expo-sharing reports a SEND to JS as `<scheme>://expo-sharing` only when this string exists;
  // without it a share into the running app arrives silently.
  const scheme = [config.scheme].flat()[0] ?? config.android?.package;
  const withScheme = withStringsXml(withIos, (next) => {
    next.modResults = AndroidConfig.Strings.setStringItem(
      [
        AndroidConfig.Resources.buildResourceItem({
          name: "share_into_scheme",
          value: scheme,
          translatable: false,
        }),
      ],
      next.modResults,
    );
    return next;
  });
  return withAndroidManifest(withScheme, (next) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(next.modResults);
    activity["intent-filter"] = [
      ...(activity["intent-filter"] ?? []),
      filter("SEND", [{ "android:mimeType": "*/*" }]),
      filter(
        "VIEW",
        MIME_TYPES.map((mimeType) => ({
          "android:scheme": "content",
          "android:mimeType": mimeType,
        })),
      ),
    ];
    return next;
  });
};
