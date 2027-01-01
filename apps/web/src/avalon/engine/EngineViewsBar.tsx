import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import type { AvalonEngineSavedView } from "@t3tools/contracts/avalonEngineViews";
import { useGT, useMessages } from "gt-react";
import { BookmarkIcon, ListIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui/menu";
import { Switch } from "../../components/ui/switch";
import { ACTION_ICONS } from "../avalonActionIcons";
import { useAvalonFormDiscard } from "../AvalonFormDiscard";

const DEFAULT_VIEW = "\u0000default";

/**
 * Saved views menu and save dialog: pick a saved view, save one for yourself or (for owners)
 * for everyone, update a changed view, or remove one you own.
 */
export function EngineViewsMenu(props: {
  readonly label: string;
  readonly spaceName?: string | undefined;
  readonly saved: ReadonlyArray<AvalonEngineSavedView>;
  readonly active: AvalonEngineSavedView | null;
  readonly dirty: boolean;
  readonly canShare: boolean;
  readonly disabled: boolean;
  readonly saving: boolean;
  readonly problem: string | null;
  readonly onClearProblem: () => void;
  readonly onPick: (view: AvalonEngineSavedView | null) => void;
  readonly onSave: (params: {
    readonly id?: string | undefined;
    readonly name: string;
    readonly shared: boolean;
  }) => Promise<AvalonEngineSavedView | null>;
  readonly onDelete: (id: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const m = useMessages();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [removing, setRemoving] = useState<AvalonEngineSavedView | null>(null);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);

  const sharedViews = props.saved.filter((one) => one.shared);
  const mineViews = props.saved.filter((one) => !one.shared);

  const openSaveDialog = (target?: AvalonEngineSavedView) => {
    props.onClearProblem();
    setEditingId(target?.id);
    setName(target?.name ?? "");
    setShared(target?.shared ?? false);
    setDialogOpen(true);
  };

  const edited = props.saved.find((one) => one.id === editingId);
  const discard = useAvalonFormDiscard(
    dialogOpen && name.trim() !== (edited?.name ?? "").trim(),
    () => setDialogOpen(false),
    { saving: props.saving },
  );

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (name.trim() === "") return;
    const ok = await props.onSave({
      ...(editingId === undefined ? {} : { id: editingId }),
      name: name.trim(),
      shared: props.canShare && shared,
    });
    if (ok !== null) setDialogOpen(false);
  };

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size={props.active !== null || props.dirty ? "sm" : "icon-sm"}
              variant={props.active !== null ? "secondary" : "ghost"}
              title={gt`Saved views`}
              aria-label={
                props.active !== null
                  ? gt`Saved view: ${props.active.name}`
                  : gt`Saved views for ${props.label}`
              }
            >
              {props.active?.shared ? <UsersIcon aria-hidden /> : <BookmarkIcon aria-hidden />}
              {props.active === null ? null : (
                <span className="max-w-28 truncate">{props.active.name}</span>
              )}
              {props.dirty ? (
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
              ) : null}
            </Button>
          }
        />
        <MenuPopup align="end">
          <MenuRadioGroup
            value={props.active?.id ?? DEFAULT_VIEW}
            onValueChange={(value) => {
              const id = String(value);
              if (id === DEFAULT_VIEW) props.onPick(null);
              else {
                const found = props.saved.find((one) => one.id === id);
                if (found) props.onPick(found);
              }
            }}
          >
            <MenuRadioItem value={DEFAULT_VIEW} closeOnClick>
              <span className="flex min-w-0 items-center gap-2">
                <ListIcon aria-hidden className="text-muted-foreground opacity-80" />
                <span className="truncate">{props.label}</span>
              </span>
            </MenuRadioItem>
            {sharedViews.length > 0 ? (
              <>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>{gt`For everyone`}</MenuGroupLabel>
                  {sharedViews.map((one) => (
                    <MenuRadioItem key={one.id} value={one.id} closeOnClick>
                      <span className="flex min-w-0 items-center gap-2">
                        <UsersIcon aria-hidden className="text-muted-foreground opacity-80" />
                        <span className="truncate">{one.name}</span>
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuGroup>
              </>
            ) : null}
            {mineViews.length > 0 ? (
              <>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>{m(AVALON_ENGINE_PAGE_COPY.justForMe)}</MenuGroupLabel>
                  {mineViews.map((one) => (
                    <MenuRadioItem key={one.id} value={one.id} closeOnClick>
                      <span className="flex min-w-0 items-center gap-2">
                        <BookmarkIcon aria-hidden className="text-muted-foreground opacity-80" />
                        <span className="truncate">{one.name}</span>
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuGroup>
              </>
            ) : null}
          </MenuRadioGroup>
          <MenuSeparator />
          {props.active !== null && props.active.canEdit && props.dirty ? (
            <MenuItem
              disabled={props.disabled || props.saving}
              onClick={() => {
                if (props.active !== null)
                  void props.onSave({
                    id: props.active.id,
                    name: props.active.name,
                    shared: props.active.shared,
                  });
              }}
            >
              <ACTION_ICONS.save aria-hidden />
              {gt`Save changes to "${props.active.name}"`}
            </MenuItem>
          ) : null}
          <MenuItem disabled={props.disabled} onClick={() => openSaveDialog()}>
            <ACTION_ICONS.add aria-hidden />
            {m(AVALON_ENGINE_PAGE_COPY.saveCurrentView)}
          </MenuItem>
          {props.active !== null && props.active.canEdit ? (
            <MenuItem
              disabled={props.disabled || props.saving}
              onClick={() => props.active !== null && openSaveDialog(props.active)}
            >
              <ACTION_ICONS.edit aria-hidden />
              {gt`Edit "${props.active.name}"…`}
            </MenuItem>
          ) : null}
          {props.active !== null && props.active.canEdit ? (
            <MenuItem
              disabled={props.disabled || props.saving}
              variant="destructive"
              onClick={() => {
                if (props.active === null) return;
                if (!props.active.shared) {
                  void props.onDelete(props.active.id);
                  return;
                }
                props.onClearProblem();
                setRemoving(props.active);
              }}
            >
              <ACTION_ICONS.remove aria-hidden />
              {gt`Remove "${props.active.name}"`}
            </MenuItem>
          ) : null}
        </MenuPopup>
      </Menu>

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => (open ? setDialogOpen(true) : discard.close())}
      >
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingId === undefined ? gt`Save view` : gt`Update view`}</DialogTitle>
          </DialogHeader>
          <form className="contents" onSubmit={(event) => void handleSave(event)}>
            <DialogPanel>
              {props.problem === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{props.problem}</AlertDescription>
                </Alert>
              )}
              <div className="flex flex-col gap-2">
                <Label htmlFor="avalon-engine-view-name">{gt`Name`}</Label>
                <Input
                  id="avalon-engine-view-name"
                  autoFocus
                  maxLength={60}
                  placeholder={m(AVALON_ENGINE_PAGE_COPY.viewNameExample)}
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                />
              </div>
              {props.canShare ? (
                <div className="flex items-center justify-between gap-4 pt-1">
                  <div className="flex flex-col">
                    <Label htmlFor="avalon-engine-view-shared">{gt`For everyone`}</Label>
                    <span className="text-xs text-muted-foreground">
                      {m(AVALON_ENGINE_PAGE_COPY.viewForAll)}
                    </span>
                  </div>
                  <Switch
                    id="avalon-engine-view-shared"
                    checked={shared}
                    onCheckedChange={setShared}
                  />
                </div>
              ) : null}
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={discard.close}>
                {gt`Cancel`}
              </Button>
              <Button
                type="submit"
                disabled={props.saving || name.trim() === ""}
                aria-busy={props.saving}
              >
                {gt`Save`}
              </Button>
            </DialogFooter>
          </form>
          {discard.ask}
        </DialogPopup>
      </Dialog>

      <Dialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !props.saving) setRemoving(null);
        }}
      >
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {removing === null ? "" : m(AVALON_ENGINE_PAGE_COPY.removeViewTitle(removing.name))}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {props.problem === null ? null : (
              <Alert variant="error">
                <AlertDescription>{props.problem}</AlertDescription>
              </Alert>
            )}
            <p className="text-sm text-muted-foreground">
              {m(AVALON_ENGINE_PAGE_COPY.removeSharedViewMessage(props.spaceName ?? props.label))}
            </p>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={props.saving}
              onClick={() => setRemoving(null)}
            >
              {gt`Cancel`}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={props.disabled || props.saving}
              aria-busy={props.saving}
              onClick={() => {
                if (removing === null) return;
                void props.onDelete(removing.id).then((ok) => {
                  if (ok) setRemoving(null);
                });
              }}
            >
              {m(AVALON_ENGINE_PAGE_COPY.removeViewConfirm)}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
