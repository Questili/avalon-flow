import PeopleInvites from "./migrations/K038_PeopleInvites.ts";
import LeadHandoffs from "./migrations/K039_LeadHandoffs.ts";
import MessageAttachments from "./migrations/K040_MessageAttachments.ts";
import GroupLead from "./migrations/K041_GroupLead.ts";
import ReactionWakes from "./migrations/K042_ReactionWakes.ts";
import WakeupAudience from "./migrations/K043_WakeupAudience.ts";
import WakeupSharedSince from "./migrations/K044_WakeupSharedSince.ts";
import WakeupAudienceAbort from "./migrations/K045_WakeupAudienceAbort.ts";
import ChatCleared from "./migrations/K046_ChatCleared.ts";
import SilentMessages from "./migrations/K047_SilentMessages.ts";
import LeadAccess from "./migrations/K050_LeadAccess.ts";
import ChatSharing from "./migrations/K051_ChatSharing.ts";
import MemoryLabels from "./migrations/K052_MemoryLabels.ts";
import MemorySharing from "./migrations/K053_MemorySharing.ts";
import SharedProjection from "./migrations/K054_SharedProjection.ts";
import ChatGrantsLapse from "./migrations/K055_ChatGrantsLapse.ts";
import SuggestionsByVersion from "./migrations/K056_SuggestionsByVersion.ts";
import Schedules from "./migrations/K057_Schedules.ts";
import Work from "./migrations/K058_Work.ts";
import WorkerWithdrawals from "./migrations/K059_WorkerWithdrawals.ts";
import WorkClients from "./migrations/K060_WorkClients.ts";
import WorkerAttempts from "./migrations/K061_WorkerAttempts.ts";
import WorkerPublishApproval from "./migrations/K062_WorkerPublishApproval.ts";
import LegacyWorkerAttempts from "./migrations/K063_LegacyWorkerAttempts.ts";
import AgentRetirement from "./migrations/K064_AgentRetirement.ts";
import WakeupRetired from "./migrations/K065_WakeupRetired.ts";
import WakeupsUnretiredIndex from "./migrations/K066_WakeupsUnretiredIndex.ts";
import Docs from "./migrations/K067_Docs.ts";
import WorkMoney from "./migrations/K068_WorkMoney.ts";
import WorkerNetwork from "./migrations/K069_WorkerNetwork.ts";
import VisualHosts from "./migrations/K070_VisualHosts.ts";
import OwnerAnswerCards from "./migrations/K071_OwnerAnswerCards.ts";
import GeneratedDocuments from "./migrations/K072_GeneratedDocuments.ts";
import KeyPushes from "./migrations/K073_KeyPushes.ts";
import DocJobCleanup from "./migrations/K074_DocJobCleanup.ts";
import ServerRenderedDocuments from "./migrations/K075_ServerRenderedDocuments.ts";
import DocFiles from "./migrations/K076_DocFiles.ts";
import DocumentLabels from "./migrations/K077_DocumentLabels.ts";
import RecipeLabelBaselines from "./migrations/K078_RecipeLabelBaselines.ts";
import ImportRuns from "./migrations/K079_ImportRuns.ts";
import RecordRequestHash from "./migrations/K080_RecordRequestHash.ts";
import RecipeJobPasses from "./migrations/K081_RecipeJobPasses.ts";
import BankStatements from "./migrations/K082_BankStatements.ts";
import StatementSafety from "./migrations/K083_StatementSafety.ts";
import RecipeDefaults from "./migrations/K084_RecipeDefaults.ts";
import StatementReading from "./migrations/K085_StatementReading.ts";
import StatementChatPasswords from "./migrations/K086_StatementChatPasswords.ts";
import TeamWork from "./migrations/K087_TeamWork.ts";
import MoneyRecords from "./migrations/K088_MoneyRecords.ts";
import ChatThreads from "./migrations/K106_ChatThreads.ts";
import Connections from "./migrations/K107_Connections.ts";
import BudgetNotices from "./migrations/K110_BudgetNotices.ts";
import ConnectionPause from "./migrations/K130_ConnectionPause.ts";
import ReceiptProposalsPasswordBudget from "./migrations/K131_ReceiptProposalsPasswordBudget.ts";
import PeopleProfiles from "./migrations/K132_PeopleProfiles.ts";
import MoneyBudgets from "./migrations/K133_MoneyBudgets.ts";
import ConnectionSignIn from "./migrations/K134_ConnectionSignIn.ts";
import PulseFacts from "./migrations/K135_PulseFacts.ts";
import ConnectionAsks from "./migrations/K136_ConnectionAsks.ts";
import PersonAccess from "./migrations/K137_PersonAccess.ts";
import PulseCheckIns from "./migrations/K138_PulseCheckIns.ts";
import ClientTouches from "./migrations/K139_ClientTouches.ts";
import AssignedByAgent from "./migrations/K140_AssignedByAgent.ts";
import ConnectionAccounts from "./migrations/K141_ConnectionAccounts.ts";
import MicrosoftConnections from "./migrations/K142_MicrosoftConnections.ts";
import PersonPlaces from "./migrations/K143_PersonPlaces.ts";
import PullRequestCare from "./migrations/K144_PullRequestCare.ts";
import RetireRoutines from "./migrations/K145_RetireRoutines.ts";
import SendDecidedBy from "./migrations/K146_SendDecidedBy.ts";
import SendOwesCard from "./migrations/K147_SendOwesCard.ts";
import EventReplied from "./migrations/K148_EventReplied.ts";
import SendAccount from "./migrations/K149_SendAccount.ts";
import PersonRemoved from "./migrations/K150_PersonRemoved.ts";
import ToldAndHeld from "./migrations/K151_ToldAndHeld.ts";
import MessageForm from "./migrations/K152_MessageForm.ts";
import HeldRelays from "./migrations/K153_HeldRelays.ts";
import TeamDiscussions from "./migrations/K154_TeamDiscussions.ts";
import TalkStyle from "./migrations/K155_TalkStyle.ts";
import NamedKeys from "./migrations/K156_NamedKeys.ts";
import AgentSettings from "./migrations/K157_AgentSettings.ts";
import PrivateBy from "./migrations/K158_PrivateBy.ts";
import OpenQuestions from "./migrations/K159_OpenQuestions.ts";
import GitHubWatch from "./migrations/K160_GitHubWatch.ts";
import Social from "./migrations/K161_Social.ts";
import PersonHours from "./migrations/K162_PersonHours.ts";
import OneModel from "./migrations/K163_OneModel.ts";
import WorkersRetired from "./migrations/K164_WorkersRetired.ts";
import HandedBack from "./migrations/K165_HandedBack.ts";
import GitHubAppRetired from "./migrations/K166_GitHubAppRetired.ts";
import TeamMemorySetting from "./migrations/K167_TeamMemorySetting.ts";
import GitHubOwnerUses from "./migrations/K168_GitHubOwnerUses.ts";
import AwayAndWhen from "./migrations/K169_AwayAndWhen.ts";
import OneSocialProfile from "./migrations/K170_OneSocialProfile.ts";
import GitHubBranchGuards from "./migrations/K171_GitHubBranchGuards.ts";
import CalendarCursor from "./migrations/K172_CalendarCursor.ts";
import NoMemoryReviewPulls from "./migrations/K173_NoMemoryReviewPulls.ts";
import AnswerPages from "./migrations/K174_AnswerPages.ts";
import HandoffWantsAnswer from "./migrations/K175_HandoffWantsAnswer.ts";
import RecordComments from "./migrations/K176_RecordComments.ts";
import RecordChangesByWakeup from "./migrations/K177_RecordChangesByWakeup.ts";
import AskOutsideAndDispatch from "./migrations/K178_AskOutsideAndDispatch.ts";
import DeviceLinks from "./migrations/K179_DeviceLinks.ts";
import CardPlans from "./migrations/K180_CardPlans.ts";
import TasksKeys from "./migrations/K181_TasksKeys.ts";
import HandoffRoutes from "./migrations/K182_HandoffRoutes.ts";
import TasksKeyMakers from "./migrations/K183_TasksKeyMakers.ts";
import Recommendations from "./migrations/K184_Recommendations.ts";
import AskedFor from "./migrations/K185_AskedFor.ts";
import TasksKeysWithoutMaker from "./migrations/K186_TasksKeysWithoutMaker.ts";
import Holds from "./migrations/K187_Holds.ts";
import ReachLimits from "./migrations/K188_ReachLimits.ts";
import MorningPages from "./migrations/K189_MorningPages.ts";
import RecordTitleIndex from "./migrations/K190_RecordTitleIndex.ts";
import HistoryIndexes from "./migrations/K191_HistoryIndexes.ts";
import RecordOwnerListIndex from "./migrations/K192_RecordOwnerListIndex.ts";
import ScheduleOwnerTime from "./migrations/K193_ScheduleOwnerTime.ts";
import DropWebhookSources from "./migrations/K194_DropWebhookSources.ts";
import DreamCharges from "./migrations/K195_DreamCharges.ts";
import GitHubReviewReceipts from "./migrations/K196_GitHubReviewReceipts.ts";
import InvitePlaces from "./migrations/K197_InvitePlaces.ts";
import ChatPins from "./migrations/K198_ChatPins.ts";
import TaskStepsAndUrgent from "./migrations/K199_TaskStepsAndUrgent.ts";
import SentUpDrafts from "./migrations/K200_SentUpDrafts.ts";
import SearchDocKinds from "./migrations/K201_SearchDocKinds.ts";
import AndroidPushDevices from "./migrations/K202_AndroidPushDevices.ts";
import Watches from "./migrations/K203_Watches.ts";
import BankAlerts from "./migrations/K204_BankAlerts.ts";
import Arrivals from "./migrations/K205_Arrivals.ts";
import CompanyShell from "./migrations/K206_CompanyShell.ts";
import HostTroubles from "./migrations/K207_HostTroubles.ts";
import QuietDelivery from "./migrations/K208_QuietDelivery.ts";
import Pictures from "./migrations/K209_Pictures.ts";
import PartnerReimbursements from "./migrations/K210_PartnerReimbursements.ts";
import PersonMailbox from "./migrations/K211_PersonMailbox.ts";
import NumberValues from "./migrations/K212_NumberValues.ts";
import PushSent from "./migrations/K213_PushSent.ts";
import MessageWithdrawn from "./migrations/K214_MessageWithdrawn.ts";
import OfflineCatchUp from "./migrations/K215_OfflineCatchUp.ts";
import OfflineSkips from "./migrations/K216_OfflineSkips.ts";
import BillReads from "./migrations/K217_BillReads.ts";
import AnsweredSeq from "./migrations/K218_AnsweredSeq.ts";
import SeveralOwnMailboxes from "./migrations/K219_SeveralOwnMailboxes.ts";
import PaymentReceived from "./migrations/K220_PaymentReceived.ts";
import TaxByCustomer from "./migrations/K221_TaxByCustomer.ts";
import QuietRuns from "./migrations/K222_QuietRuns.ts";
import SearchDraftFor from "./migrations/K223_SearchDraftFor.ts";
import SessionCarry from "./migrations/K224_SessionCarry.ts";
import WakeupEnding from "./migrations/K225_WakeupEnding.ts";
import LapsedTextQuestions from "./migrations/K226_LapsedTextQuestions.ts";
import DeclinedNudges from "./migrations/K227_DeclinedNudges.ts";
import ChatsSettleAfter from "./migrations/K228_ChatsSettleAfter.ts";
import BankSenders from "./migrations/K229_BankSenders.ts";
import WaitingMessageIndex from "./migrations/K230_WaitingMessageIndex.ts";
import MailRules from "./migrations/K231_MailRules.ts";
import ConversationMessageIndex from "./migrations/K232_ConversationMessageIndex.ts";
import Looks from "./migrations/K233_Looks.ts";
import Pins from "./migrations/K234_Pins.ts";
import MailRuleRuns from "./migrations/K235_MailRuleRuns.ts";
import BillCrops from "./migrations/K236_BillCrops.ts";
import CardTapDeliveries from "./migrations/K237_CardTapDeliveries.ts";
import BillSenders from "./migrations/K238_BillSenders.ts";
import BillMail from "./migrations/K239_BillMail.ts";
import RemovedRuleCards from "./migrations/K240_RemovedRuleCards.ts";
import BillPreviewIds from "./migrations/K241_BillPreviewIds.ts";
import RemovedRuleLimits from "./migrations/K242_RemovedRuleLimits.ts";
import BillCorrections from "./migrations/K243_BillCorrections.ts";
import CarryClocks from "./migrations/K244_CarryClocks.ts";
import CacheParts from "./migrations/K245_CacheParts.ts";
import SessionSeen from "./migrations/K246_SessionSeen.ts";
import ClientBuilds from "./migrations/K247_ClientBuilds.ts";
import ReferenceRates from "./migrations/K248_ReferenceRates.ts";
import ClientBuildLevel from "./migrations/K249_ClientBuildLevel.ts";
import Asks from "./migrations/K250_Asks.ts";
import BankRegister from "./migrations/K251_BankRegister.ts";
import Files from "./migrations/K252_Files.ts";
import TriggerOutcomes from "./migrations/K253_TriggerOutcomes.ts";
import ProviderPlanNotices from "./migrations/K254_ProviderPlanNotices.ts";
import FileDevice from "./migrations/K255_FileDevice.ts";
import GateHits from "./migrations/K256_GateHits.ts";
import CompanySettings from "./migrations/K257_CompanySettings.ts";
import OutsideReads from "./migrations/K258_OutsideReads.ts";
import Scheduled from "./migrations/K259_Scheduled.ts";
import GithubLoginConfirmed from "./migrations/K260_GithubLoginConfirmed.ts";
import PushOutcomes from "./migrations/K261_PushOutcomes.ts";
import GateHitDetail from "./migrations/K262_GateHitDetail.ts";
import HostStatus from "./migrations/K263_HostStatus.ts";
import ReactionSource from "./migrations/K265_ReactionSource.ts";
import PersonalScheduleBackfill from "./migrations/K264_PersonalScheduleBackfill.ts";
import ChatOpensIn from "./migrations/K266_ChatOpensIn.ts";
import GroupDefaultAnswerer from "./migrations/K267_GroupDefaultAnswerer.ts";
import RunningWakeupScopes from "./migrations/K269_RunningWakeupScopes.ts";
import TaskDiscussChats from "./migrations/K270_TaskDiscussChats.ts";
import RunningChatKey from "./migrations/K271_RunningChatKey.ts";
import MessageGroupManager from "./migrations/K272_MessageGroupManager.ts";
import MailRuleEditedBy from "./migrations/K273_MailRuleEditedBy.ts";
import SpaceShapes from "./migrations/K274_SpaceShapes.ts";
import SoloTaskCommentsToChats from "./migrations/K275_SoloTaskCommentsToChats.ts";
import BackfillConnectionCalls from "./migrations/K276_BackfillConnectionCalls.ts";
import MessagePostingTurn from "./migrations/K277_MessagePostingTurn.ts";
import OutsideSourceLabels from "./migrations/K278_OutsideSourceLabels.ts";
import MessageOutsideMedia from "./migrations/K281_MessageOutsideMedia.ts";
import ConnectionTeammates from "./migrations/K282_ConnectionTeammates.ts";
import GroupMadeByTeammate from "./migrations/K289_GroupMadeByTeammate.ts";
import FileChains from "./migrations/K291_FileChains.ts";
import KeptOutSince from "./migrations/K292_KeptOutSince.ts";
import AccessScopes from "./migrations/K293_AccessScopes.ts";
import UnifiedStorage from "./migrations/K294_UnifiedStorage.ts";
import MoneyLedger from "./migrations/K295_MoneyLedger.ts";
import SpaceBars from "./migrations/K296_SpaceBars.ts";
import PulseSnoozes from "./migrations/K297_PulseSnoozes.ts";
import SpaceEditors from "./migrations/K298_SpaceEditors.ts";
import ChatPromises from "./migrations/K299_ChatPromises.ts";
import SpaceProcesses from "./migrations/K300_SpaceProcesses.ts";
import DealWorkflowVisibility from "./migrations/K301_DealWorkflowVisibility.ts";
import WorkflowDates from "./migrations/K302_WorkflowDates.ts";
import RecoveryCodes from "./migrations/K303_RecoveryCodes.ts";
import OpenQuestionsWidgetIndexes from "./migrations/K304_OpenQuestionsWidgetIndexes.ts";
import PairingLinkMakers from "./migrations/K305_PairingLinkMakers.ts";
import SenderCheckReason from "./migrations/K306_SenderCheckReason.ts";
import AgentInstructions from "./migrations/K307_AgentInstructions.ts";
import ResearchHelpers from "./migrations/K308_ResearchHelpers.ts";
import Handovers from "./migrations/K309_Handovers.ts";
import PrivateSchedules from "./migrations/K310_PrivateSchedules.ts";
import ConnectionInsideHost from "./migrations/K311_ConnectionInsideHost.ts";
import HelperAsker from "./migrations/K312_HelperAsker.ts";
import WorkflowAudience from "./migrations/K313_WorkflowAudience.ts";
import CheckInNativeEdit from "./migrations/K314_CheckInNativeEdit.ts";
import GitHubRepoRouting from "./migrations/K315_GitHubRepoRouting.ts";
import QualityCounters from "./migrations/K316_QualityCounters.ts";
import ArchiveTeamRoom from "./migrations/K317_ArchiveTeamRoom.ts";
import RepayableFunding from "./migrations/K318_RepayableFunding.ts";
import SpaceEngine from "./migrations/K319_SpaceEngine.ts";
import AvalonDocs from "./migrations/K320_AvalonDocs.ts";
import RecordScopes from "./migrations/K321_RecordScopes.ts";
import DropUnread from "./migrations/K322_DropUnread.ts";
import Bell from "./migrations/K323_Bell.ts";
import RecordChatNames from "./migrations/K324_RecordChatNames.ts";
import AwayFrom from "./migrations/K325_AwayFrom.ts";
import TurnsPerChat from "./migrations/K326_TurnsPerChat.ts";
import CompanyProfilePast from "./migrations/K327_CompanyProfilePast.ts";
import OpenedDocSight from "./migrations/K328_OpenedDocSight.ts";
import ColumnsOfVersions from "./migrations/K329_ColumnsOfVersions.ts";
import BillMailVerdicts from "./migrations/K330_BillMailVerdicts.ts";
import FilesShaIndex from "./migrations/K331_FilesShaIndex.ts";
import PushFreshness from "./migrations/K332_PushFreshness.ts";
import RepeatSource from "./migrations/K333_RepeatSource.ts";
import HotEngineIndexes from "./migrations/K334_HotEngineIndexes.ts";
import MessageDeletedAt from "./migrations/K335_MessageDeletedAt.ts";

import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import { renameKinTables } from "./kinRename.ts";

import ChatCore from "./migrations/K001_ChatCore.ts";
import Lead from "./migrations/K002_Lead.ts";
import Triggers from "./migrations/K003_Triggers.ts";
import MemoryReads from "./migrations/K004_MemoryReads.ts";
import OneChatOwner from "./migrations/K005_OneChatOwner.ts";
import Pings from "./migrations/K006_Pings.ts";
import Budget from "./migrations/K007_Budget.ts";
import Floor from "./migrations/K008_Floor.ts";
import JudgeLog from "./migrations/K009_JudgeLog.ts";
import ChatChanges from "./migrations/K010_ChatChanges.ts";
import MemoryHeads from "./migrations/K011_MemoryHeads.ts";
import SecretAllow from "./migrations/K012_SecretAllow.ts";
import Routines from "./migrations/K013_Routines.ts";
import LeadToolCalls from "./migrations/K014_LeadToolCalls.ts";
import AuthSessionKeys from "./migrations/K015_AuthSessionKeys.ts";
import DeferralRuns from "./migrations/K016_DeferralRuns.ts";
import Workers from "./migrations/K017_Workers.ts";
import Dreams from "./migrations/K018_Dreams.ts";
import WebhookSecretHash from "./migrations/K019_WebhookSecretHash.ts";
import Approvals from "./migrations/K020_Approvals.ts";
import PushDevices from "./migrations/K021_PushDevices.ts";
import ChatLevels from "./migrations/K022_ChatLevels.ts";
import ExecutionWriteStarted from "./migrations/K023_ExecutionWriteStarted.ts";
import MemoryReviewPulls from "./migrations/K024_MemoryReviewPulls.ts";
import FloorGrantWakeup from "./migrations/K025_FloorGrantWakeup.ts";
import Reactions from "./migrations/K026_Reactions.ts";
import AuthorityBinding from "./migrations/K027_AuthorityBinding.ts";
import WakeupTimings from "./migrations/K028_WakeupTimings.ts";
import DropJudgeLog from "./migrations/K029_DropJudgeLog.ts";
import ManyLeads from "./migrations/K030_ManyLeads.ts";
import LeadDeliveries from "./migrations/K031_LeadDeliveries.ts";
import WorkerEnvironment from "./migrations/K032_WorkerEnvironment.ts";
import ApproverKeyConfirmations from "./migrations/K033_ApproverKeyConfirmations.ts";
import PerLeadWakeups from "./migrations/K034_PerLeadWakeups.ts";
import RetireLevelCards from "./migrations/K035_RetireLevelCards.ts";
import Operations from "./migrations/K268_Operations.ts";
import TaskChatFloorPastOwnerOnlyTurns from "./migrations/K279_TaskChatFloorPastOwnerOnlyTurns.ts";
import RegisterChangeHeads from "./migrations/K280_RegisterChangeHeads.ts";
import OutsideMediaFollowsWords from "./migrations/K283_OutsideMediaFollowsWords.ts";
import HotPathIndexes from "./migrations/K284_HotPathIndexes.ts";
import DreamMessageSeqs from "./migrations/K285_DreamMessageSeqs.ts";
import ContactEmailIndexes from "./migrations/K286_ContactEmailIndexes.ts";
import VisualSeal from "./migrations/K287_VisualSeal.ts";
import AskMailKeys from "./migrations/K288_AskMailKeys.ts";
import KeptFiles from "./migrations/K290_KeptFiles.ts";
import SharedHistory from "./migrations/K336_SharedHistory.ts";
import ScheduleResumedAt from "./migrations/K337_ScheduleResumedAt.ts";
import OwnQuietHours from "./migrations/K338_OwnQuietHours.ts";
import CompanyHistory from "./migrations/K339_CompanyHistory.ts";
import DropUnusedPromises from "./migrations/K340_DropUnusedPromises.ts";
import PrivateScheduleWords from "./migrations/K341_PrivateScheduleWords.ts";
import ServiceOpenToPerson from "./migrations/K342_ServiceOpenToPerson.ts";
import MailWishes from "./migrations/K343_MailWishes.ts";
import SpaceSyncs from "./migrations/K344_SpaceSyncs.ts";
import PrintedPages from "./migrations/K345_PrintedPages.ts";

const table = "avalon_sql_migrations";
const run = Migrator.make({});
const migrations = {
  "1_ChatCore": ChatCore,
  "2_Lead": Lead,
  "3_Triggers": Triggers,
  "4_MemoryReads": MemoryReads,
  "5_OneChatOwner": OneChatOwner,
  "6_Pings": Pings,
  "7_Budget": Budget,
  "8_Floor": Floor,
  "9_JudgeLog": JudgeLog,
  "10_ChatChanges": ChatChanges,
  "11_MemoryHeads": MemoryHeads,
  "12_SecretAllow": SecretAllow,
  "13_Routines": Routines,
  "14_LeadToolCalls": LeadToolCalls,
  "15_AuthSessionKeys": AuthSessionKeys,
  "16_DeferralRuns": DeferralRuns,
  "17_Workers": Workers,
  "18_Dreams": Dreams,
  "19_WebhookSecretHash": WebhookSecretHash,
  "20_Approvals": Approvals,
  "21_PushDevices": PushDevices,
  "22_ChatLevels": ChatLevels,
  "23_ExecutionWriteStarted": ExecutionWriteStarted,
  "24_MemoryReviewPulls": MemoryReviewPulls,
  "25_FloorGrantWakeup": FloorGrantWakeup,
  "26_Reactions": Reactions,
  "27_AuthorityBinding": AuthorityBinding,
  "28_WakeupTimings": WakeupTimings,
  "29_DropJudgeLog": DropJudgeLog,
  "30_ManyLeads": ManyLeads,
  "31_LeadDeliveries": LeadDeliveries,
  "32_WorkerEnvironment": WorkerEnvironment,
  "33_ApproverKeyConfirmations": ApproverKeyConfirmations,
  "34_PerLeadWakeups": PerLeadWakeups,
  "35_RetireLevelCards": RetireLevelCards,
  "38_PeopleInvites": PeopleInvites,
  "39_LeadHandoffs": LeadHandoffs,
  "40_MessageAttachments": MessageAttachments,
  "41_GroupLead": GroupLead,
  "42_ReactionWakes": ReactionWakes,
  "43_WakeupAudience": WakeupAudience,
  "44_WakeupSharedSince": WakeupSharedSince,
  "45_WakeupAudienceAbort": WakeupAudienceAbort,
  "46_ChatCleared": ChatCleared,
  "47_SilentMessages": SilentMessages,
  "50_LeadAccess": LeadAccess,
  "51_ChatSharing": ChatSharing,
  "52_MemoryLabels": MemoryLabels,
  "53_MemorySharing": MemorySharing,
  "54_SharedProjection": SharedProjection,
  "55_ChatGrantsLapse": ChatGrantsLapse,
  "56_SuggestionsByVersion": SuggestionsByVersion,
  "57_Schedules": Schedules,
  "58_Work": Work,
  "59_WorkerWithdrawals": WorkerWithdrawals,
  "60_WorkClients": WorkClients,
  "61_WorkerAttempts": WorkerAttempts,
  "62_WorkerPublishApproval": WorkerPublishApproval,
  "63_LegacyWorkerAttempts": LegacyWorkerAttempts,
  "64_AgentRetirement": AgentRetirement,
  "65_WakeupRetired": WakeupRetired,
  "66_WakeupsUnretiredIndex": WakeupsUnretiredIndex,
  "67_Docs": Docs,
  "68_WorkMoney": WorkMoney,
  "69_WorkerNetwork": WorkerNetwork,
  "70_VisualHosts": VisualHosts,
  "71_OwnerAnswerCards": OwnerAnswerCards,
  "72_GeneratedDocuments": GeneratedDocuments,
  "73_KeyPushes": KeyPushes,
  "74_DocJobCleanup": DocJobCleanup,
  "75_ServerRenderedDocuments": ServerRenderedDocuments,
  "76_DocFiles": DocFiles,
  "77_DocumentLabels": DocumentLabels,
  "78_RecipeLabelBaselines": RecipeLabelBaselines,
  "79_ImportRuns": ImportRuns,
  "80_RecordRequestHash": RecordRequestHash,
  "81_RecipeJobPasses": RecipeJobPasses,
  "82_BankStatements": BankStatements,
  "83_StatementSafety": StatementSafety,
  "84_RecipeDefaults": RecipeDefaults,
  "85_StatementReading": StatementReading,
  "86_StatementChatPasswords": StatementChatPasswords,
  "87_TeamWork": TeamWork,
  "88_MoneyRecords": MoneyRecords,
  "106_ChatThreads": ChatThreads,
  "107_Connections": Connections,
  "110_BudgetNotices": BudgetNotices,
  "130_ConnectionPause": ConnectionPause,
  "131_ReceiptProposalsPasswordBudget": ReceiptProposalsPasswordBudget,
  "132_PeopleProfiles": PeopleProfiles,
  "133_MoneyBudgets": MoneyBudgets,
  "134_ConnectionSignIn": ConnectionSignIn,
  "135_PulseFacts": PulseFacts,
  "136_ConnectionAsks": ConnectionAsks,
  "137_PersonAccess": PersonAccess,
  "138_PulseCheckIns": PulseCheckIns,
  "139_ClientTouches": ClientTouches,
  "140_AssignedByAgent": AssignedByAgent,
  "141_ConnectionAccounts": ConnectionAccounts,
  "142_MicrosoftConnections": MicrosoftConnections,
  "143_PersonPlaces": PersonPlaces,
  "144_PullRequestCare": PullRequestCare,
  "145_RetireRoutines": RetireRoutines,
  "146_SendDecidedBy": SendDecidedBy,
  "147_SendOwesCard": SendOwesCard,
  "148_EventReplied": EventReplied,
  "149_SendAccount": SendAccount,
  "150_PersonRemoved": PersonRemoved,
  "151_ToldAndHeld": ToldAndHeld,
  "152_MessageForm": MessageForm,
  "153_HeldRelays": HeldRelays,
  "154_TeamDiscussions": TeamDiscussions,
  "155_TalkStyle": TalkStyle,
  "156_NamedKeys": NamedKeys,
  "157_AgentSettings": AgentSettings,
  "158_PrivateBy": PrivateBy,
  "159_OpenQuestions": OpenQuestions,
  "160_GitHubWatch": GitHubWatch,
  "161_Social": Social,
  "162_PersonHours": PersonHours,
  "163_OneModel": OneModel,
  "164_WorkersRetired": WorkersRetired,
  "165_HandedBack": HandedBack,
  "166_GitHubAppRetired": GitHubAppRetired,
  "167_TeamMemorySetting": TeamMemorySetting,
  "168_GitHubOwnerUses": GitHubOwnerUses,
  "169_AwayAndWhen": AwayAndWhen,
  "170_OneSocialProfile": OneSocialProfile,
  "171_GitHubBranchGuards": GitHubBranchGuards,
  "172_CalendarCursor": CalendarCursor,
  "173_NoMemoryReviewPulls": NoMemoryReviewPulls,
  "174_AnswerPages": AnswerPages,
  "175_HandoffWantsAnswer": HandoffWantsAnswer,
  "176_RecordComments": RecordComments,
  "177_RecordChangesByWakeup": RecordChangesByWakeup,
  "178_AskOutsideAndDispatch": AskOutsideAndDispatch,
  "179_DeviceLinks": DeviceLinks,
  "180_CardPlans": CardPlans,
  "181_TasksKeys": TasksKeys,
  "182_HandoffRoutes": HandoffRoutes,
  "183_TasksKeyMakers": TasksKeyMakers,
  "184_Recommendations": Recommendations,
  "185_AskedFor": AskedFor,
  "186_TasksKeysWithoutMaker": TasksKeysWithoutMaker,
  "187_Holds": Holds,
  "188_ReachLimits": ReachLimits,
  "189_MorningPages": MorningPages,
  "190_RecordTitleIndex": RecordTitleIndex,
  "191_HistoryIndexes": HistoryIndexes,
  "192_RecordOwnerListIndex": RecordOwnerListIndex,
  "193_ScheduleOwnerTime": ScheduleOwnerTime,
  "194_DropWebhookSources": DropWebhookSources,
  "195_DreamCharges": DreamCharges,
  "196_GitHubReviewReceipts": GitHubReviewReceipts,
  "197_InvitePlaces": InvitePlaces,
  "198_ChatPins": ChatPins,
  "199_TaskStepsAndUrgent": TaskStepsAndUrgent,
  "200_SentUpDrafts": SentUpDrafts,
  "201_SearchDocKinds": SearchDocKinds,
  "202_AndroidPushDevices": AndroidPushDevices,
  "203_Watches": Watches,
  "204_BankAlerts": BankAlerts,
  "205_Arrivals": Arrivals,
  "206_CompanyShell": CompanyShell,
  "207_HostTroubles": HostTroubles,
  "208_QuietDelivery": QuietDelivery,
  "209_Pictures": Pictures,
  "210_PartnerReimbursements": PartnerReimbursements,
  "211_PersonMailbox": PersonMailbox,
  "212_NumberValues": NumberValues,
  "213_PushSent": PushSent,
  "214_MessageWithdrawn": MessageWithdrawn,
  "215_OfflineCatchUp": OfflineCatchUp,
  "216_OfflineSkips": OfflineSkips,
  "217_BillReads": BillReads,
  "218_AnsweredSeq": AnsweredSeq,
  "219_SeveralOwnMailboxes": SeveralOwnMailboxes,
  "220_PaymentReceived": PaymentReceived,
  "221_TaxByCustomer": TaxByCustomer,
  "222_QuietRuns": QuietRuns,
  "223_SearchDraftFor": SearchDraftFor,
  "224_SessionCarry": SessionCarry,
  "225_WakeupEnding": WakeupEnding,
  "226_LapsedTextQuestions": LapsedTextQuestions,
  "227_DeclinedNudges": DeclinedNudges,
  "228_ChatsSettleAfter": ChatsSettleAfter,
  "229_BankSenders": BankSenders,
  "230_WaitingMessageIndex": WaitingMessageIndex,
  "231_MailRules": MailRules,
  "232_ConversationMessageIndex": ConversationMessageIndex,
  "233_Looks": Looks,
  "234_Pins": Pins,
  "235_MailRuleRuns": MailRuleRuns,
  "236_BillCrops": BillCrops,
  "237_CardTapDeliveries": CardTapDeliveries,
  "238_BillSenders": BillSenders,
  "239_BillMail": BillMail,
  "240_RemovedRuleCards": RemovedRuleCards,
  "241_BillPreviewIds": BillPreviewIds,
  "242_RemovedRuleLimits": RemovedRuleLimits,
  "243_BillCorrections": BillCorrections,
  "244_CarryClocks": CarryClocks,
  "245_CacheParts": CacheParts,
  "246_SessionSeen": SessionSeen,
  "247_ClientBuilds": ClientBuilds,
  "248_ReferenceRates": ReferenceRates,
  "249_ClientBuildLevel": ClientBuildLevel,
  "250_Asks": Asks,
  "251_BankRegister": BankRegister,
  "252_Files": Files,
  "253_TriggerOutcomes": TriggerOutcomes,
  "254_ProviderPlanNotices": ProviderPlanNotices,
  "255_FileDevice": FileDevice,
  "256_GateHits": GateHits,
  "257_CompanySettings": CompanySettings,
  "258_OutsideReads": OutsideReads,
  "259_Scheduled": Scheduled,
  "260_GithubLoginConfirmed": GithubLoginConfirmed,
  "261_PushOutcomes": PushOutcomes,
  "262_GateHitDetail": GateHitDetail,
  "263_HostStatus": HostStatus,
  "264_PersonalScheduleBackfill": PersonalScheduleBackfill,
  "265_ReactionSource": ReactionSource,
  "266_ChatOpensIn": ChatOpensIn,
  "267_GroupDefaultAnswerer": GroupDefaultAnswerer,
  "268_Operations": Operations,
  "269_RunningWakeupScopes": RunningWakeupScopes,
  "270_TaskDiscussChats": TaskDiscussChats,
  "271_RunningChatKey": RunningChatKey,
  "272_MessageGroupManager": MessageGroupManager,
  "273_MailRuleEditedBy": MailRuleEditedBy,
  "274_SpaceShapes": SpaceShapes,
  "275_SoloTaskCommentsToChats": SoloTaskCommentsToChats,
  "276_BackfillConnectionCalls": BackfillConnectionCalls,
  "277_MessagePostingTurn": MessagePostingTurn,
  "278_OutsideSourceLabels": OutsideSourceLabels,
  "279_TaskChatFloorPastOwnerOnlyTurns": TaskChatFloorPastOwnerOnlyTurns,
  "280_RegisterChangeHeads": RegisterChangeHeads,
  "281_MessageOutsideMedia": MessageOutsideMedia,
  "282_ConnectionTeammates": ConnectionTeammates,
  "283_OutsideMediaFollowsWords": OutsideMediaFollowsWords,
  "284_HotPathIndexes": HotPathIndexes,
  "285_DreamMessageSeqs": DreamMessageSeqs,
  "286_ContactEmailIndexes": ContactEmailIndexes,
  "287_VisualSeal": VisualSeal,
  "288_AskMailKeys": AskMailKeys,
  "289_GroupMadeByTeammate": GroupMadeByTeammate,
  "290_KeptFiles": KeptFiles,
  "291_FileChains": FileChains,
  "292_KeptOutSince": KeptOutSince,
  "293_AccessScopes": AccessScopes,
  "294_UnifiedStorage": UnifiedStorage,
  "295_MoneyLedger": MoneyLedger,
  "296_SpaceBars": SpaceBars,
  "297_PulseSnoozes": PulseSnoozes,
  "298_SpaceEditors": SpaceEditors,
  "299_ChatPromises": ChatPromises,
  "300_SpaceProcesses": SpaceProcesses,
  "301_DealWorkflowVisibility": DealWorkflowVisibility,
  "302_WorkflowDates": WorkflowDates,
  "303_RecoveryCodes": RecoveryCodes,
  "304_OpenQuestionsWidgetIndexes": OpenQuestionsWidgetIndexes,
  "305_PairingLinkMakers": PairingLinkMakers,
  "306_SenderCheckReason": SenderCheckReason,
  "307_AgentInstructions": AgentInstructions,
  "308_ResearchHelpers": ResearchHelpers,
  "309_Handovers": Handovers,
  "310_PrivateSchedules": PrivateSchedules,
  "311_ConnectionInsideHost": ConnectionInsideHost,
  "312_HelperAsker": HelperAsker,
  "313_WorkflowAudience": WorkflowAudience,
  "314_CheckInNativeEdit": CheckInNativeEdit,
  "315_GitHubRepoRouting": GitHubRepoRouting,
  "316_QualityCounters": QualityCounters,
  "317_ArchiveTeamRoom": ArchiveTeamRoom,
  "318_RepayableFunding": RepayableFunding,
  "319_SpaceEngine": SpaceEngine,
  "320_AvalonDocs": AvalonDocs,
  "321_RecordScopes": RecordScopes,
  "322_DropUnread": DropUnread,
  "323_Bell": Bell,
  "324_RecordChatNames": RecordChatNames,
  "325_AwayFrom": AwayFrom,
  "326_TurnsPerChat": TurnsPerChat,
  "327_CompanyProfilePast": CompanyProfilePast,
  "328_OpenedDocSight": OpenedDocSight,
  "329_ColumnsOfVersions": ColumnsOfVersions,
  "330_BillMailVerdicts": BillMailVerdicts,
  "331_FilesShaIndex": FilesShaIndex,
  "332_PushFreshness": PushFreshness,
  "333_RepeatSource": RepeatSource,
  "334_HotEngineIndexes": HotEngineIndexes,
  "335_MessageDeletedAt": MessageDeletedAt,
  "336_SharedHistory": SharedHistory,
  "337_ScheduleResumedAt": ScheduleResumedAt,
  "338_OwnQuietHours": OwnQuietHours,
  "339_CompanyHistory": CompanyHistory,
  "340_DropUnusedPromises": DropUnusedPromises,
  "341_PrivateScheduleWords": PrivateScheduleWords,
  "342_ServiceOpenToPerson": ServiceOpenToPerson,
  "343_MailWishes": MailWishes,
  "344_SpaceSyncs": SpaceSyncs,
  "345_PrintedPages": PrintedPages,
};
export const avalonMigrationLoader = Migrator.fromRecord(migrations);

/** Every Avalon migration as `[id, name]`, in the order they run. */
export const avalonMigrations = Object.keys(migrations)
  .map((key) => {
    const at = key.indexOf("_");
    return [Number(key.slice(0, at)), key.slice(at + 1)] as const;
  })
  .toSorted(([a], [b]) => a - b);

// The Migrator skips every id at or below the latest applied one, so a migration that
// merged out of order would silently never run. Refuse to start instead.
const migrationsCurrent = Effect.fn("AvalonMigrations.current")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const exists = yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ${table}`;
  if (exists.length === 0) return false;
  const history = yield* sql<{
    migration_id: number;
    name: string;
  }>`SELECT migration_id, name FROM ${sql(table)} ORDER BY migration_id`;
  const registered = yield* avalonMigrationLoader;
  // Even a no-op Migrator run takes a write transaction. Only an exact match is read-only.
  if (
    history.length === registered.length &&
    registered.every(
      ([id, name], index) => history[index]!.migration_id === id && history[index]!.name === name,
    )
  )
    return true;
  const applied = new Map(history.map((row) => [row.migration_id, row.name]));
  const latest = Math.max(0, ...applied.keys());
  const newest = registered.at(-1)?.[0] ?? 0;
  if (latest > newest) {
    return yield* new Migrator.MigrationError({
      kind: "BadState",
      message: `This database was last used by a newer Avalon Flow (migration ${latest}). This build knows up to ${newest}. Update Avalon Flow, or restore the backup taken before the update.`,
    });
  }
  const skipped = registered.filter(([id]) => id < latest && !applied.has(id));
  // Two branches can take the same number; the Migrator would treat the second as already run.
  const renamed = registered.filter(([id, name]) => applied.has(id) && applied.get(id) !== name);
  if (skipped.length === 0 && renamed.length === 0) return false;
  const names = (list: typeof registered) => list.map(([id, name]) => `${id}_${name}`).join(", ");
  return yield* new Migrator.MigrationError({
    kind: "BadState",
    message:
      skipped.length > 0
        ? `Avalon Flow migrations ${names(skipped)} are registered below the latest applied migration ${latest} but never ran. They merged out of order; renumber them above ${latest}.`
        : `Avalon Flow migrations ${names(renamed)} share a number with a different migration this database already ran. Renumber them above ${latest}.`,
  });
});

export const runAvalonMigrations = Effect.fn("AvalonMigrations.run")(function* () {
  yield* renameKinTables();
  if (yield* migrationsCurrent()) return [];
  return yield* run({ table, loader: avalonMigrationLoader });
});
