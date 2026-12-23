import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_DEALS,
  avalonDealStepHint,
  avalonDealValueRead,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import {
  AVALON_SHORT_FORMS,
  avalonShortFormFold,
  type AvalonShortFormField,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  AVALON_WORK_NEW_COPY,
  avalonWorkOnlyOwner,
  type AvalonWorkRef,
} from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonPersonId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { useNowMinuteMs } from "../../lib/clock";
import { uuidv4 } from "../../lib/uuid";
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonPageFold } from "./components/AvalonPageFold";
import { AvalonWorkPlacePicker } from "./components/AvalonWorkPlacePicker";
import {
  AvalonGateView,
  AvalonWorkTextField,
  AvalonWorkToggleRow,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { FormMessage, FormShell, NO_LINK, targetOf } from "./AvalonWorkFormScreens";
import { avalonWorkRefParam } from "./state/avalonWorkParams";
import { useAvalonIsOwnerLevel } from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import { useAvalonDealSend, useAvalonDealStages } from "./state/useAvalonDeals";
import { useAvalonGate } from "./state/useAvalonHost";
import { useAvalonHomeCurrency } from "./state/useAvalonMoney";
import { useAvalonSectionNamed } from "./state/useAvalonShell";
import {
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";

export type AvalonDealNewParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The client it is for, fixed when it starts from the client's page. */
  readonly party?: string;
  readonly partyName?: string;
};

/** New deal: for whom, what, how much and its first next step or "None yet"; the rest under More. */
export function AvalonDealNewScreen({ route }: StaticScreenProps<AvalonDealNewParams>) {
  const target = targetOf(route.params);
  if (target === null) return <FormMessage title={AVALON_DEALS.newDeal}>{NO_LINK}</FormMessage>;
  return (
    <AvalonDealNewGate
      {...target}
      party={avalonWorkRefParam(route.params.party, route.params.partyName)}
    />
  );
}

function AvalonDealNewGate(props: AvalonWorkTarget & { readonly party: AvalonWorkRef | null }) {
  const gate = useAvalonGate(
    avalonClient.workDealCreate.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  if (gate !== null)
    return (
      <FormMessage title={AVALON_DEALS.newDeal}>
        <AvalonGateView
          gate={gate}
          refused={avalonWorkOnlyOwner("clients")}
          label={AVALON_DEALS.newDeal}
        />
      </FormMessage>
    );
  return <AvalonDealNewForm {...props} />;
}

const ME = "me";

function AvalonDealNewForm(props: AvalonWorkTarget & { readonly party: AvalonWorkRef | null }) {
  const navigation = useNavigation();
  const { environmentId, orgId } = props;
  const target = { environmentId, orgId };
  const { names } = useAvalonWorkDirectory(target, true);
  const choices = useAvalonWorkChoices(target, props.party === null);
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const named = useAvalonSectionNamed(environmentId);
  const home = useAvalonHomeCurrency(target);
  const stagesRead = useAvalonDealStages(target).state;
  const stages = stagesRead._tag === "ready" ? stagesRead.value.stages : [];
  const send = useAvalonDealSend(target);
  const now = new Date(useNowMinuteMs());
  // One id for the form's life: trying again after a dropped answer never adds a second deal.
  const [requestId] = useState(uuidv4);
  const [party, setParty] = useState<AvalonWorkRef | null>(props.party);
  const [title, setTitle] = useState("");
  const [value, setValue] = useState("");
  const [notes, setNotes] = useState("");
  const [expected, setExpected] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const stage = picked ?? stages[0]?.id ?? null;
  const [owner, setOwner] = useState<string>(ME);
  const [source, setSource] = useState("");
  const [step, setStep] = useState("");
  const [stepDay, setStepDay] = useState<string | null>(null);
  const [noneYet, setNoneYet] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const read = avalonDealValueRead(value, home, useMessages());
  const { money } = read;
  const moneyBad = read.bad;
  const stepHint = avalonDealStepHint(step, noneYet);
  const canSave = party !== null && title.trim() !== "" && !moneyBad && stepHint === undefined;
  const people = [...names.people.entries()].filter(([id]) => id !== names.me);
  const partyKey = party === null ? null : party.key;
  const startKey = props.party === null ? null : props.party.key;
  const leave = useAvalonAskBeforeDiscard(
    partyKey !== startKey ||
      [title, value, notes, source, step].some((typed) => typed.trim() !== "") ||
      expected !== null ||
      picked !== null ||
      owner !== ME ||
      stepDay !== null ||
      noneYet,
  );

  const fold = avalonShortFormFold("deal", {
    absent: [
      ...(stages.length === 0 ? (["stage"] as const) : []),
      ...(!ownerLevel || people.length === 0 ? (["keeper"] as const) : []),
    ],
  });
  const field = (which: AvalonShortFormField<"deal">) => {
    switch (which) {
      case "client":
      case "what":
      case "value":
      case "next":
        return null;
      case "expected":
        return (
          <ListSection key={which}>
            <AvalonDayField
              label={AVALON_DEALS.expected}
              day={expected}
              zone={names.zone}
              now={now}
              disabled={saving}
              onPick={setExpected}
            />
          </ListSection>
        );
      case "stage":
        return (
          <View key={which} className="gap-2">
            <Text className="px-2 text-sm text-foreground-muted">{AVALON_DEALS.stage}</Text>
            <View className="flex-row flex-wrap gap-2">
              {stages.map((held) => (
                <Chip
                  key={held.id}
                  label={held.name}
                  selected={held.id === stage}
                  disabled={saving}
                  onPress={() => setPicked(held.id)}
                />
              ))}
            </View>
          </View>
        );
      case "keeper":
        return (
          <View key={which} className="gap-2">
            <Text className="px-2 text-sm text-foreground-muted">{AVALON_DEALS.lookedAfterBy}</Text>
            <View className="flex-row flex-wrap gap-2">
              <Chip
                label="You"
                selected={owner === ME}
                disabled={saving}
                onPress={() => setOwner(ME)}
              />
              {people.map(([id, name]) => (
                <Chip
                  key={id}
                  label={name}
                  selected={owner === id}
                  disabled={saving}
                  onPress={() => setOwner(id)}
                />
              ))}
            </View>
          </View>
        );
      case "source":
        return (
          <ListSection key={which}>
            <AvalonWorkTextField
              label={AVALON_DEALS.cameFrom}
              value={source}
              placeholder={AVALON_DEALS.cameFromPlaceholder}
              maxLength={120}
              disabled={saving}
              onChangeText={setSource}
            />
          </ListSection>
        );
    }
  };

  const save = async () => {
    if (!canSave || party === null || saving) return;
    setSaving(true);
    setProblem(null);
    const outcome = await send.create({
      party: party.key,
      title: title.trim(),
      ...(stage === null ? {} : { stage }),
      ...(money === null ? {} : { value: money }),
      ...(expected === null ? {} : { expectedOn: expected }),
      ...(source.trim() === "" ? {} : { source: source.trim() }),
      ...(notes.trim() === "" ? {} : { notes: notes.trim() }),
      ...(owner === ME || !ownerLevel
        ? {}
        : { owner: { _tag: "person", personId: owner as AvalonPersonId } }),
      ...(noneYet || step.trim() === ""
        ? {}
        : {
            next: {
              title: step.trim(),
              ...(stepDay === null ? {} : { dueAt: stepDay, dueAllDay: true }),
            },
          }),
      clientRequestId: requestId,
    });
    setSaving(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    leave();
    navigation.goBack();
    navigation.navigate("AvalonDeal", { environmentId, orgId, deal: outcome.value.deal.key });
  };

  return (
    <FormShell
      title={AVALON_DEALS.newDeal}
      submit={AVALON_DEALS.add}
      saving={saving}
      canSave={canSave}
      problem={problem === null ? null : { kind: "invalid", text: problem }}
      onSave={() => void save()}
    >
      <ListSection>
        {props.party !== null ? (
          <ListRowLayout label={named(AVALON_DEALS.clientField)} detail={props.party.title} />
        ) : (
          <AvalonWorkPlacePicker
            target={target}
            noun="client"
            icon="person.2"
            label={named(AVALON_DEALS.clientField)}
            held={party}
            choices={choices.clients}
            clearable={false}
            disabled={saving}
            onPick={setParty}
          />
        )}
        <AvalonWorkTextField
          label={AVALON_DEALS.what}
          value={title}
          placeholder={AVALON_DEALS.whatPlaceholder}
          wraps
          autoFocus={props.party !== null}
          maxLength={280}
          disabled={saving}
          onChangeText={setTitle}
        />
        <AvalonWorkTextField
          label={AVALON_DEALS.value}
          value={value}
          placeholder={AVALON_DEALS.valuePlaceholder}
          keyboard="numbers"
          disabled={saving}
          hint={read.hint}
          onChangeText={setValue}
        />
        <AvalonWorkTextField
          label={AVALON_DEALS.notes}
          value={notes}
          placeholder={AVALON_DEALS.notesPlaceholder}
          multiline
          maxLength={4_000}
          disabled={saving}
          hint={AVALON_DEALS.notesHint}
          onChangeText={setNotes}
        />
      </ListSection>
      <ListSection>
        <AvalonWorkTextField
          label={AVALON_DEALS.nextStep}
          value={step}
          placeholder={AVALON_DEALS.stepPlaceholder}
          wraps
          maxLength={280}
          disabled={saving || noneYet}
          hint={stepHint}
          onChangeText={setStep}
        />
        {noneYet ? null : (
          <AvalonDayField
            label={AVALON_WORK_NEW_COPY.dueLabel}
            day={stepDay}
            zone={names.zone}
            now={now}
            disabled={saving}
            onPick={setStepDay}
          />
        )}
        <AvalonWorkToggleRow
          label={AVALON_DEALS.noneYet}
          value={noneYet}
          disabled={saving}
          onValueChange={setNoneYet}
        />
      </ListSection>
      {fold.moreLine === null ? null : (
        <AvalonPageFold title={AVALON_SHORT_FORMS.more} summary={fold.moreLine}>
          {fold.more.map(field)}
        </AvalonPageFold>
      )}
    </FormShell>
  );
}
