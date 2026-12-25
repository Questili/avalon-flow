type StackRoute = { readonly name: string; readonly params?: object | undefined };

/** The folder a Files page shows, or null for Trash, Recent and pages handing over to a file. */
function folderOf(params: object | undefined): string | undefined | null {
  if (params === undefined) return undefined;
  const other = ["trash", "view", "file", "doc"].some(
    (key) => key in params && params[key as keyof typeof params] !== undefined,
  );
  if (other) return null;
  return "folder" in params && typeof params.folder === "string" ? params.folder : undefined;
}

/**
 * The page under the top one that shows this company's folder (the top of Files when unset), or -1.
 * Every company's top folder is unnamed in its address, so the company is matched as well.
 */
export function avalonFilesRouteBelow(
  routes: ReadonlyArray<StackRoute>,
  page: { readonly environmentId: string; readonly orgId: string; readonly folder?: string },
): number {
  return routes.findLastIndex(
    ({ name, params }, at) =>
      at < routes.length - 1 &&
      name === "AvalonFiles" &&
      params !== undefined &&
      "environmentId" in params &&
      params.environmentId === page.environmentId &&
      "orgId" in params &&
      params.orgId === page.orgId &&
      folderOf(params) === page.folder,
  );
}
