import { useNavigate } from "@tanstack/react-router";
import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_FIELD_FILES_MAX, KIN_LISTS } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_SPACE_COPY as copy } from "@t3tools/client-runtime/kin/kinSpace";
import type { SpaceOption } from "@t3tools/client-runtime/kin/kinSpaceFields";
import { kinSpaceLinkBlock, kinSpaceRowOpen } from "@t3tools/client-runtime/kin/kinSpaceRowOpen";
import { KIN_PICKER_COPY } from "@t3tools/client-runtime/kin/kinWorkList";
import type { KinSpaceField, KinSpaceValue } from "@t3tools/contracts";
import { ExternalLinkIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { kinRecordPlace } from "../kinPlaces";
import { useKinSpaceOptions } from "../useKinSpace";
import { useKinOpensClients } from "../useKinOwnerLevel";
import type { FieldKit } from "./kit";

export function SpaceLink({
  kit,
  field,
  value,
}: {
  kit: FieldKit;
  field: KinSpaceField;
  value: KinSpaceValue | undefined;
}) {
  const navigate = useNavigate();
  const clients = useKinOpensClients(kit.target.environmentId);
  const { openLink } = kit;
  if (openLink && value && typeof value === "object" && "key" in value && value.key !== "")
    return (
      <Button
        variant="link"
        size="sm-multiline"
        className="-ms-2.5 min-w-0 max-w-full shrink"
        onClick={(event) => {
          event.stopPropagation();
          openLink(value.key);
        }}
      >
        <span className="text-start whitespace-normal wrap-anywhere">{value.title}</span>
      </Button>
    );
  if (!value || typeof value !== "object" || !("key" in value) || !field.to)
    return <span className="wrap-anywhere">{kit.text(field, value)}</span>;
  const to = kinSpaceRowOpen(
    kit.open ? kinSpaceLinkBlock(kit.view.body, field.to) : { source: { list: field.to } },
    value.key,
    { clients, money: false, deals: false },
  );
  if (!to) return <span className="wrap-anywhere">{value.title}</span>;
  return (
    <Button
      variant="link"
      size="sm-multiline"
      className="min-w-0 max-w-full shrink"
      onClick={(event) => {
        event.stopPropagation();
        if (to._tag === "page") return kit.open?.(to.page, to.key);
        void navigate({
          ...kinRecordPlace({ kind: to.kind === "deal" ? "task" : to.kind, key: to.key }),
          params: kit.target,
          state: { kinRecordPushed: true },
        });
      }}
    >
      <span className="text-start whitespace-normal wrap-anywhere">{value.title}</span>
      <ExternalLinkIcon />
    </Button>
  );
}

type Props = {
  kit: FieldKit;
  field: KinSpaceField;
  held: readonly SpaceOption[];
  disabled: boolean;
  linked?: KinSpaceValue | undefined;
  onChange: (options: readonly SpaceOption[]) => void;
  /** The choices, when they aren't read from today's lists; `many` keeps what is held. */
  options?: readonly SpaceOption[];
  many?: boolean;
  /** The search and what it finds, when the choices come from somewhere else. */
  renderFind?: (props: {
    held: readonly SpaceOption[];
    onChange: (options: readonly SpaceOption[]) => void;
  }) => React.ReactNode;
};
export function SpacePicker(props: Props) {
  const { kit, field, held, disabled, onChange } = props;
  const [open, setOpen] = useState(false);
  const Choices = props.options === undefined ? Options : GivenOptions;
  const pick = (next: readonly SpaceOption[]) => {
    setOpen(false);
    onChange(next);
  };
  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-1">
      {held.map((one) => (
        <div className="flex w-full min-w-0 items-center" key={one.id}>
          {props.linked ? (
            <SpaceLink kit={kit} field={field} value={props.linked} />
          ) : (
            <span className="truncate">{one.name}</span>
          )}
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-sm"
            disabled={disabled}
            aria-label={kit.m(copy.remove) + ": " + one.name}
            onClick={() => onChange(held.filter((item) => item.id !== one.id))}
          >
            <XIcon />
          </Button>
        </div>
      ))}
      {held.length < KIN_FIELD_FILES_MAX && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => setOpen(!open)}
        >
          {open
            ? kit.m(copy.cancel)
            : field.attachment
              ? KIN_LISTS.entry.addFile
              : kit.m(copy.search)}
        </Button>
      )}
      {!open || disabled ? null : props.renderFind === undefined ? (
        <Choices {...props} onChange={pick} />
      ) : (
        props.renderFind({ held, onChange: pick })
      )}
    </div>
  );
}
function Options(props: Props) {
  return (
    <OptionList
      {...props}
      result={useKinSpaceOptions(props.kit.target, props.kit.view, props.field)}
    />
  );
}

function GivenOptions(props: Props) {
  const [text, setText] = useState("");
  const words = text.trim().toLocaleLowerCase();
  return (
    <OptionList
      {...props}
      onChange={(next) => props.onChange(props.many ? [...props.held, ...next] : next)}
      result={{
        text,
        setText,
        options: (props.options ?? []).filter((one) =>
          one.name.toLocaleLowerCase().includes(words),
        ),
        more: false,
        retry: () => undefined,
      }}
    />
  );
}

/** The search box and what it finds. */
export function OptionList({
  kit,
  field,
  held,
  onChange,
  result,
}: Pick<Props, "field" | "held" | "onChange"> & {
  readonly kit: Pick<FieldKit, "m">;
  readonly result: Pick<
    ReturnType<typeof useKinSpaceOptions>,
    "text" | "setText" | "options" | "more" | "retry"
  >;
}) {
  const choices = result.options?.filter((option) => !held.some((one) => one.id === option.id));
  return (
    <div className="flex w-full min-w-0 flex-col gap-1">
      <Input
        autoFocus
        aria-label={field.label}
        value={result.text}
        maxLength={200}
        onChange={(e) => result.setText(e.target.value)}
      />
      <div className="flex max-h-52 flex-col overflow-y-auto">
        {result.options === null ? (
          <Button type="button" variant="outline" onClick={result.retry}>
            {kit.m(KIN_RETRY)}
          </Button>
        ) : choices === undefined ? (
          kit.m(copy.loading)
        ) : choices.length === 0 ? (
          kit.m(copy.noMatches)
        ) : (
          choices.map((option) => (
            <Button
              type="button"
              variant="ghost"
              className="h-auto min-h-10 justify-start"
              key={option.id}
              onClick={() => onChange(field.attachment ? [...held, option] : [option])}
            >
              <span className="text-start whitespace-normal wrap-anywhere">{option.name}</span>
            </Button>
          ))
        )}
        {result.more && (
          <span className="text-xs text-muted-foreground">{KIN_PICKER_COPY.narrow}</span>
        )}
      </div>
    </div>
  );
}
