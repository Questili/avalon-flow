export type AgentSaveTarget =
  | { readonly parentId: string; readonly name: string }
  | { readonly id: string; readonly revision: string };

export const saveMimeType = (name: string) => {
  const dot = name.lastIndexOf(".");
  if (dot === -1) return undefined;
  switch (name.slice(dot + 1).toLowerCase()) {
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
