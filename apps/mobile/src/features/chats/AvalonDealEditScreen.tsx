import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_DEALS,
  avalonDealEditDraft,
  avalonDealEditRequest,
  avalonDealQuoteChoices,
  avalonDealValueRead,
  type AvalonDealEditDraft,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AvalonRecordKey, type AvalonDealPage } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { EmptyState } from "../../components/ui/EmptyState";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { useNowMinuteMs } from "../../lib/clock";
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonDealQuoteRow } from "./components/AvalonDealPicks";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import {
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkTextField,
  AvalonWorkToggleRow,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { FormMessage, FormShell, NO_LINK, targetOf } from "./AvalonWorkFormScreens";
import { useAvalonIsOwnerLevel } from "./state/avalonChatOnly";
import { useAvalonDealPage, useAvalonDealSend } from "./state/useAvalonDeals";
import { useAvalonHomeCurrency } from "./state/useAvalonMoney";
import { useAvalonSectionNamed } from "./state/useAvalonShell";
import {
  useAvalonWorkDirectory,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";

export type AvalonDealEditParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly deal: string;
};

const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

/** Edit a deal: what, how much, when, where it came from and its quote, as the web's Edit. */
export function AvalonDealEditScreen({ route }: StaticScreenProps<AvalonDealEditParams>) {
  const target = targetOf(route.params);
  const key = Option.getOrNull(decodeKey(route.params.deal));
  if (target === null || key === null)
    return <FormMessage title={AVALON_DEALS.edit}>{NO_LINK}</FormMessage>;
  return <AvalonDealEditLoad {...target} dealKey={key} />;
}

function AvalonDealEditLoad(props: AvalonWorkTarget & { readonly dealKey: AvalonRecordKey }) {
  const navigation = useNavigation();
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const { state, refresh } = useAvalonDealPage(target, props.dealKey);
  const directory = useAvalonWorkDirectory(target, true);
  if (state._tag === "ready")
    return <AvalonDealEditForm {...target} page={state.value} directory={directory} />;
  return (
    <AvalonWorkFrame
      title={AVALON_DEALS.editTitle(props.dealKey)}
      onClose={() => navigation.goBack()}
    >
      {state._tag === "loading" ? (
        <AvalonWorkLoading label="Loading deal" />
      ) : state._tag === "failed" ? (
        <AvalonLoadFailed title={AVALON_DEALS.loadFailed} cause={state.cause} onRetry={refresh} />
      ) : (
        <EmptyState variant="plain" title={AVALON_DEALS.title} detail={AVALON_DEALS.gone} />
      )}
    </AvalonWorkFrame>
  );
}

function AvalonDealEditForm(
  props: AvalonWorkTarget & {
    readonly page: AvalonDealPage;
    readonly directory: AvalonWorkDirectory;
  },
) {
  const navigation = useNavigation();
  const { page } = props;
  const { deal } = page;
  const { names } = props.directory;
  const now = new Date(useNowMinuteMs());
  const send = useAvalonDealSend(props);
  const home = useAvalonHomeCurrency(props) ?? null;
  const ownerLevel = useAvalonIsOwnerLevel(props.environmentId);
  const named = useAvalonSectionNamed(props.environmentId);
  const [opened] = useState(() => avalonDealEditDraft({ ...deal, notes: page.notes }, names));
  const [draft, setDraft] = useState(opened);
  const quotes = avalonDealQuoteChoices(page, draft.quote);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const request = avalonDealEditRequest({ ...deal, notes: page.notes }, draft, names, home);
  const read = avalonDealValueRead(draft.value, deal.value?.currency ?? home, useMessages());
  const set = (change: Partial<AvalonDealEditDraft>) =>
    setDraft((held) => ({ ...held, ...change }));
  const leave = useAvalonAskBeforeDiscard(avalonFormTyped(opened, draft));

  const save = async () => {
    if (!request.ok || saving) return;
    setSaving(true);
    setProblem(null);
    const outcome = await send.update(request.input);
    setSaving(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    leave();
    navigation.goBack();
  };

  return (
    <FormShell
      title={AVALON_DEALS.editTitle(deal.key)}
      submit={AVALON_DEALS.save}
      saving={saving}
      canSave={request.ok}
      problem={problem === null ? null : { kind: "invalid", text: problem }}
      onSave={() => void save()}
    >
      <ListSection footer={named(AVALON_DEALS.clientStays)}>
        <ListRowLayout label={named(AVALON_DEALS.clientField)} detail={deal.party.title} />
      </ListSection>
      <ListSection>
        <AvalonWorkTextField
          label={AVALON_DEALS.what}
          value={draft.title}
          placeholder={AVALON_DEALS.whatPlaceholder}
          wraps
          maxLength={280}
          disabled={saving}
          onChangeText={(title) => set({ title })}
        />
        <AvalonWorkTextField
          label={AVALON_DEALS.value}
          value={draft.value}
          placeholder={AVALON_DEALS.valuePlaceholder}
          keyboard="numbers"
          disabled={saving}
          hint={read.hint}
          onChangeText={(value) => set({ value })}
        />
        <AvalonWorkTextField
          label={AVALON_DEALS.notes}
          value={draft.notes}
          placeholder={AVALON_DEALS.notesPlaceholder}
          multiline
          maxLength={4_000}
          disabled={saving}
          hint={AVALON_DEALS.notesHint}
          onChangeText={(notes) => set({ notes })}
        />
        <AvalonDayField
          label={AVALON_DEALS.expected}
          day={draft.expected}
          zone={names.zone}
          now={now}
          disabled={saving}
          onPick={(expected) => set({ expected })}
        />
      </ListSection>
      <ListSection>
        <AvalonWorkTextField
          label={AVALON_DEALS.cameFrom}
          value={draft.source}
          placeholder={AVALON_DEALS.cameFromPlaceholder}
          maxLength={120}
          disabled={saving}
          onChangeText={(source) => set({ source })}
        />
        {quotes === null ? null : (
          <AvalonDealQuoteRow
            quotes={quotes}
            disabled={saving}
            onPick={(quote) => set({ quote })}
          />
        )}
      </ListSection>
      {!ownerLevel ? null : (
        <ListSection>
          <AvalonWorkToggleRow
            icon="lock"
            label={AVALON_DEALS.privateLabel}
            description={named(draft.private ? AVALON_DEALS.privateOn : AVALON_DEALS.privateOff)}
            value={draft.private}
            disabled={saving}
            onValueChange={(on) => set({ private: on })}
          />
        </ListSection>
      )}
    </FormShell>
  );
}
