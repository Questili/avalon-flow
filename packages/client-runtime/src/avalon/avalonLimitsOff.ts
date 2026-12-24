/** Whether a view's limits hold any work. A host that doesn't say is older and still applies them. */
export const avalonLimitsOn = (
  view: { readonly limitsOn?: boolean | undefined } | null | undefined,
) => view?.limitsOn !== false;
