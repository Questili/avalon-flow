import { writeFileAtomically } from "../../../lib/atomic-file";

/** One payload kept in this phone's app files. */
export function avalonDeviceFile(name: string) {
  const open = async () => {
    const { File, Paths } = await import("expo-file-system");
    return new File(Paths.document, name);
  };
  return {
    load: async (): Promise<string | null> => {
      const file = await open();
      return file.exists ? await file.text() : null;
    },
    save: async (payload: string): Promise<void> => writeFileAtomically(await open(), payload),
  };
}
