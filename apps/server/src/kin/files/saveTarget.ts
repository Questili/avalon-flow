export type AgentSaveTarget =
  | { readonly parentId: string; readonly name: string }
  | { readonly id: string; readonly revision: string };

export const saveMimeType = (name: string) => {
  switch (name.split(".").at(-1)?.toLowerCase()) {
    case "txt":
      return "text/plain" as const;
    case "md":
      return "text/markdown" as const;
    case "pdf":
      return "application/pdf" as const;
    default:
      return undefined;
  }
};
