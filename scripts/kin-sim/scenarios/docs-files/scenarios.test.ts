import * as NodeAssert from "node:assert/strict";
import { describe, it } from "vite-plus/test";
import { listScenarios } from "../../core/scenarios.ts";
import type { SimScenario } from "../../types.ts";
import "./proof.mts";
import changesDiff from "./changes-diff.ts";
import changesFailed from "./changes-failed.ts";
import changesFirst from "./changes-first.ts";
import changesLoading from "./changes-loading.ts";
import changesSame from "./changes-same.ts";
import docFailed from "./doc-failed.ts";
import docGone from "./doc-gone.ts";
import docLoading from "./doc-loading.ts";
import docOldVersion from "./doc-old-version.ts";
import docPrivateNow from "./doc-private-now.ts";
import docRefused from "./doc-refused.ts";
import docRestoreConfirm from "./doc-restore-confirm.ts";
import docRestoreConflict from "./doc-restore-conflict.ts";
import docRestorePending from "./doc-restore-pending.ts";
import docRestored from "./doc-restored.ts";
import fileDisabled from "./file-disabled.ts";
import fileEmpty from "./file-empty.ts";
import fileHuge from "./file-huge.ts";
import fileLoading from "./file-loading.ts";
import fileMenu from "./file-menu.ts";
import fileMovePicker from "./file-move-picker.ts";
import fileNewFolder from "./file-new-folder.ts";
import fileOne from "./file-one.ts";
import fileOpenFailed from "./file-open-failed.ts";
import fileReadonly from "./file-readonly.ts";
import fileRename from "./file-rename.ts";
import fileSearchEmpty from "./file-search-empty.ts";
import fileSearchLoading from "./file-search-loading.ts";
import fileUndo from "./file-undo.ts";
import fileUploadBusy from "./file-upload-busy.ts";
import fileUploadRefused from "./file-upload-refused.ts";
import fileUploaded from "./file-uploaded.ts";
import fileWider from "./file-wider.ts";
import historyBusy from "./history-busy.ts";
import historyChanged from "./history-changed.ts";
import historyCurrent from "./history-current.ts";
import historyGone from "./history-gone.ts";
import historyInvalid from "./history-invalid.ts";
import historyLoading from "./history-loading.ts";
import historyOffline from "./history-offline.ts";
import historyRefusedDevice from "./history-refused-device.ts";
import historyRefused from "./history-refused.ts";
import trashBusy from "./trash-busy.ts";
import trashChanged from "./trash-changed.ts";
import trashConfirm from "./trash-confirm.ts";
import trashEmpty from "./trash-empty.ts";
import trashGone from "./trash-gone.ts";
import trashHuge from "./trash-huge.ts";
import trashInvalid from "./trash-invalid.ts";
import trashOffline from "./trash-offline.ts";
import trashOne from "./trash-one.ts";
import trashRefusedDevice from "./trash-refused-device.ts";
import trashRefused from "./trash-refused.ts";

const scenarios: ReadonlyArray<SimScenario> = [
  changesDiff,
  changesFailed,
  changesFirst,
  changesLoading,
  changesSame,
  docFailed,
  docGone,
  docLoading,
  docOldVersion,
  docPrivateNow,
  docRefused,
  docRestoreConfirm,
  docRestoreConflict,
  docRestorePending,
  docRestored,
  fileDisabled,
  fileEmpty,
  fileHuge,
  fileLoading,
  fileMenu,
  fileMovePicker,
  fileNewFolder,
  fileOne,
  fileOpenFailed,
  fileReadonly,
  fileRename,
  fileSearchEmpty,
  fileSearchLoading,
  fileUndo,
  fileUploadBusy,
  fileUploadRefused,
  fileUploaded,
  fileWider,
  historyBusy,
  historyChanged,
  historyCurrent,
  historyGone,
  historyInvalid,
  historyLoading,
  historyOffline,
  historyRefusedDevice,
  historyRefused,
  trashBusy,
  trashChanged,
  trashConfirm,
  trashEmpty,
  trashGone,
  trashHuge,
  trashInvalid,
  trashOffline,
  trashOne,
  trashRefusedDevice,
  trashRefused,
];

describe("Docs and Files simulator scenarios", () => {
  it("discovers each scenario through the same loader as the simulator CLI", async () => {
    const discovered = await listScenarios(import.meta.dirname);
    NodeAssert.deepEqual(
      discovered.map(({ scenario }) => scenario.id).sort(),
      scenarios.map(({ id }) => id).sort(),
    );
  });

  it("gives every claimed catalogue surface a route", () => {
    for (const scenario of scenarios) {
      NodeAssert.ok(scenario.id.startsWith("docs-files."), scenario.id);
      for (const id of scenario.covers) {
        const surface = id.startsWith("phone.") ? "phone" : "web";
        NodeAssert.ok(scenario.open[surface], scenario.id + " covers " + id);
      }
    }
  });
});
