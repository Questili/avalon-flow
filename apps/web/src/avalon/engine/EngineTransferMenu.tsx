import {
  avalonImportKinds,
  type AvalonExportList,
} from "@t3tools/client-runtime/avalon/engine/transfer";
import { AVALON_COLUMN_COPY } from "@t3tools/client-runtime/avalon/engine/column";
import { AVALON_MANY_COPY } from "@t3tools/client-runtime/avalon/engine/many";
import type { AvalonEngineColumn } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  DownloadIcon,
  EllipsisIcon,
  ListChecksIcon,
  TextCursorInputIcon,
  UploadIcon,
} from "lucide-react";
import { useRef, useState, type RefObject } from "react";

import { Button } from "../../components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../../components/ui/menu";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../../components/ui/sheet";
import type { EngineManagePartProps } from "./engineHost";
import { EngineExportPanel } from "./EngineExport";
import { EngineImportPanel } from "./EngineImport";

export type EngineTransferSheet = "import" | "export";

/** Import, for who may add here, and Export, for everyone who can open it. */
export function EngineTransferItems(
  props: Pick<EngineManagePartProps, "space" | "online" | "may"> & {
    /** Only this kind can be brought in here. */
    readonly kind?: string | undefined;
    /** Nothing can be brought in from here. */
    readonly exportOnly?: boolean;
    readonly onOpen: (sheet: EngineTransferSheet) => void;
  },
) {
  const gt = useGT();
  const { kind, space } = props;
  const blocked = !props.online || !props.may;
  const kinds = avalonImportKinds(space);
  const adds =
    props.exportOnly !== true &&
    (kind === undefined ? kinds.length > 0 : kinds.some((one) => one.kind === kind));
  return (
    <>
      {adds ? (
        <MenuItem disabled={blocked || space.paused} onClick={() => props.onOpen("import")}>
          <UploadIcon />
          {gt`Import`}
        </MenuItem>
      ) : null}
      <MenuItem disabled={blocked} onClick={() => props.onOpen("export")}>
        <DownloadIcon />
        {gt`Export`}
      </MenuItem>
    </>
  );
}

/** The sheets those items open, beside the menu so they stay when it closes. */
export function EngineTransferSheets(
  props: Omit<EngineManagePartProps, "may"> & {
    readonly kind?: string | undefined;
    readonly list?: AvalonExportList | undefined;
    readonly open: EngineTransferSheet | null;
    readonly onClose: () => void;
    readonly trigger: RefObject<HTMLElement | null>;
  },
) {
  const gt = useGT();
  const { list, online, space, target, trigger } = props;
  const onOpenChange = (open: boolean) => {
    if (!open) props.onClose();
  };
  const into = space.kinds.find((one) => one.kind === props.kind)?.many ?? space.name;
  return (
    <>
      <Sheet open={props.open === "import"} onOpenChange={onOpenChange}>
        <SheetPopup side="right" className="sm:max-w-2xl" finalFocus={trigger}>
          <SheetHeader>
            <SheetTitle className="me-8 wrap-anywhere">
              {gt`Import into ${{ name: into }}`}
            </SheetTitle>
            <SheetDescription>{gt`From an Excel or CSV file, a bank statement or cells you copied.`}</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-8">
            <EngineImportPanel
              target={target}
              space={space}
              kind={props.kind}
              online={online}
              zone={props.zone}
            />
          </div>
        </SheetPopup>
      </Sheet>
      <Sheet open={props.open === "export"} onOpenChange={onOpenChange}>
        <SheetPopup side="right" finalFocus={trigger}>
          <SheetHeader>
            <SheetTitle className="me-8 wrap-anywhere">
              {gt`Export ${{ name: list?.label ?? space.name }}`}
            </SheetTitle>
            <SheetDescription>{gt`As a file any spreadsheet app opens.`}</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-8">
            <EngineExportPanel target={target} space={space} list={list} online={online} />
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}

/** A list's own menu: rows come into it, or it goes out as its reader has it now. */
export function EngineListMenu(
  props: EngineManagePartProps & {
    readonly kind: string;
    readonly list: AvalonExportList;
    /** On a record's page a new row wouldn't belong to that record, so nothing comes in there. */
    readonly exportOnly: boolean;
    /** Chooses several of its records, to change them together. */
    readonly onSelect: (() => void) | undefined;
    /** What of it this reader can type down the list, a value on each record. */
    readonly fields: ReadonlyArray<AvalonEngineColumn>;
    readonly onFill: (field: string) => void;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState<EngineTransferSheet | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              ref={trigger}
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`More for ${{ list: props.list.label }}`}
            >
              <EllipsisIcon />
            </Button>
          }
        />
        <MenuPopup align="end">
          {props.onSelect === undefined ? null : (
            <MenuItem disabled={!props.online || !props.may} onClick={props.onSelect}>
              <ListChecksIcon />
              {m(AVALON_MANY_COPY.selectSeveral)}
            </MenuItem>
          )}
          <FillItems {...props} />
          <EngineTransferItems {...props} onOpen={setOpen} />
        </MenuPopup>
      </Menu>
      <EngineTransferSheets
        {...props}
        open={open}
        onClose={() => setOpen(null)}
        trigger={trigger}
      />
    </>
  );
}

/** One field is named right in the menu; several wait behind one item. */
function FillItems(props: {
  readonly fields: ReadonlyArray<AvalonEngineColumn>;
  readonly online: boolean;
  readonly may: boolean;
  readonly onFill: (field: string) => void;
}) {
  const m = useMessages();
  const { fields, onFill } = props;
  const [only, another] = fields;
  const disabled = !props.online || !props.may;
  if (only === undefined) return null;
  if (another === undefined)
    return (
      <MenuItem disabled={disabled} onClick={() => onFill(only.name)}>
        <TextCursorInputIcon />
        {m(AVALON_COLUMN_COPY.fillInOne(only.label))}
      </MenuItem>
    );
  return (
    <MenuSub>
      <MenuSubTrigger disabled={disabled}>
        <TextCursorInputIcon />
        {m(AVALON_COLUMN_COPY.fillIn)}
      </MenuSubTrigger>
      <MenuSubPopup>
        {fields.map((one) => (
          <MenuItem key={one.name} onClick={() => onFill(one.name)}>
            {one.label}
          </MenuItem>
        ))}
      </MenuSubPopup>
    </MenuSub>
  );
}
