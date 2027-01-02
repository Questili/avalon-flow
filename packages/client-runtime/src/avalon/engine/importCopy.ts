import { msg } from "gt-i18n";

/** What the web and the phone say alike here; each renders it with its own `useMessages`. */
export const AVALON_ENGINE_IMPORT_COPY = {
  offline: msg("You're not connected to Avalon Flow. Importing needs a connection."),
  paused: msg("This Space is paused. An owner can turn it back on."),
  undoThisImport: msg("Undo this import"),
  addsWhenReady: msg("Nothing is added until every row fits or is skipped."),
  undoAsk: (label: string) => msg`Undo the import of ${{ label }}?`,
  undoDetail: msg(
    "This removes the records it added. Any that someone changed since, or that another record links to, stay.",
  ),
  wrongPassword: (file: string) =>
    msg`That password didn't open ${{ file }}. Check it and type it once more.`,
  needsPassword: (file: string) =>
    msg`${{ file }} opens with a password. It is used once and not kept.`,
  chooseAnotherFile: msg("Choose another file"),
  checkSheetAgain: msg("Check this sheet again before importing."),
  checkChangesAgain: msg("Check your changes again before importing."),
  firstRow: (count: string) => msg`First row names the columns. Up to ${{ count }} rows.`,
  chooseAFile: msg("Choose a file"),
  bringThemBack: msg("Bring them back"),
  noColumnFor: (field: string) => msg`No column for ${{ field }}`,
  everyRow: msg("Use for every row"),
  noCurrency: msg("Some amounts don't say their currency. They are read as this one."),
  moreLater: (count: number) => msg`And ${{ count }} more. They show here as you settle these.`,
  moreMatches: (count: number) =>
    msg`${{ count }} more match and aren't listed. If yours is one of them, write its full name in the file.`,
  mayBeHere: msg("These may be here already"),
  leaveItEmpty: msg("Leave it empty"),
  fileKinds: (count: string) =>
    msg`Excel, CSV, or a bank statement as a PDF. First row names the columns. Up to ${{ count }} rows.`,
  goesOn: msg("You can leave this page. The import goes on, and shows here when it's done."),
  stillAdding: (file: string | null) =>
    file === null ? msg("Adding pasted rows…") : msg`Adding ${{ file }}…`,
  notAdded: (file: string) => msg`Not added: ${{ file }}`,
  tryAgainNamed: (file: string) => msg`Try ${{ file }} again`,
  undoNamed: (label: string) => msg`Undo the import of ${{ label }}`,
};
