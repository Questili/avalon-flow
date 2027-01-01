import {
  AVALON_WORDS_ASK_COPY,
  avalonWordsAskSays,
} from "@t3tools/client-runtime/avalon/engine/wordsAsk";
import type { AvalonEngineAdjustWords } from "@t3tools/contracts/avalonEngineAdjust";
import { useMessages } from "gt-react";
import { ArrowRightIcon } from "lucide-react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";

/** Old and new words side by side, before they change on everybody's records. */
export function EngineWordsAsk(props: {
  readonly words: AvalonEngineAdjustWords | null;
  readonly busy: boolean;
  readonly blocked: boolean;
  readonly onGoOn: () => void;
  readonly onCancel: () => void;
}) {
  const { words, busy } = props;
  return (
    <AlertDialog
      open={words !== null}
      onOpenChange={(open) => {
        if (!open && !busy) props.onCancel();
      }}
    >
      <AlertDialogPopup data-engine-words-ask>
        {words === null ? null : <Question {...props} words={words} />}
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function Question(props: {
  readonly words: AvalonEngineAdjustWords;
  readonly busy: boolean;
  readonly blocked: boolean;
  readonly onGoOn: () => void;
}) {
  const m = useMessages();
  const says = avalonWordsAskSays(m, props.words);
  return (
    <>
      <AlertDialogHeader className="text-left">
        <AlertDialogTitle>{says.title}</AlertDialogTitle>
      </AlertDialogHeader>
      <div className="flex max-h-[min(28rem,55dvh)] min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-6 pb-5">
        {says.moved.map((line) => (
          <Alert key={line} variant="warning">
            <AlertDescription className="wrap-anywhere">{line}</AlertDescription>
          </Alert>
        ))}
        <ul className="flex flex-col gap-4">
          {says.rows.map((row) => (
            <li key={row.id} className="flex flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">{row.what}</span>
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2.5">
                <Word label={m(AVALON_WORDS_ASK_COPY.now)} word={row.from} />
                <ArrowRightIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100"
                />
                <Word label={m(AVALON_WORDS_ASK_COPY.next)} word={row.to} />
              </div>
              {row.says === null ? null : (
                <p className="text-sm wrap-anywhere text-foreground">{row.says}</p>
              )}
            </li>
          ))}
        </ul>
      </div>
      <AlertDialogFooter>
        <AlertDialogClose disabled={props.busy} render={<Button variant="outline" />}>
          {m(AVALON_WORDS_ASK_COPY.cancel)}
        </AlertDialogClose>
        <Button
          disabled={props.blocked || props.busy}
          aria-busy={props.busy}
          onClick={props.onGoOn}
        >
          {m(AVALON_WORDS_ASK_COPY.goOn)}
        </Button>
      </AlertDialogFooter>
    </>
  );
}

function Word(props: { readonly label: string; readonly word: string }) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-border px-3 py-2">
      <span className="text-xs text-muted-foreground">{props.label}</span>
      <span className="text-sm font-medium wrap-anywhere text-foreground">{props.word}</span>
    </div>
  );
}
