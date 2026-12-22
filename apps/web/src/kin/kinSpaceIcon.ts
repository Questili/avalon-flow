import { kinEngineIcon, kinSpaceIcon, type KinSpaceIcon } from "@t3tools/contracts";
import {
  BanknoteIcon,
  BriefcaseBusinessIcon,
  BriefcaseIcon,
  CalendarDaysIcon,
  ChartColumnIcon,
  ClipboardListIcon,
  FlagIcon,
  FolderKanbanIcon,
  HandshakeIcon,
  HeartIcon,
  LandmarkIcon,
  LayersIcon,
  ListChecksIcon,
  type LucideIcon,
  PackageIcon,
  ReceiptTextIcon,
  StampIcon,
  WalletIcon,
  WrenchIcon,
} from "lucide-react";

const KIN_SPACE_LUCIDE: Readonly<Record<KinSpaceIcon, LucideIcon>> = {
  tasks: ListChecksIcon,
  money: BanknoteIcon,
  clients: BriefcaseBusinessIcon,
  projects: FolderKanbanIcon,
  prospects: HandshakeIcon,
  stamp: StampIcon,
  wrench: WrenchIcon,
  calendar: CalendarDaysIcon,
  clipboard: ClipboardListIcon,
  layers: LayersIcon,
  briefcase: BriefcaseIcon,
  heart: HeartIcon,
  package: PackageIcon,
  flag: FlagIcon,
  bank: LandmarkIcon,
  invoice: ReceiptTextIcon,
  wallet: WalletIcon,
  chart: ChartColumnIcon,
};

/** A Space's icon on the web: the starters' own, otherwise the one its definition picked. */
export const kinSpaceLucide = (id: string, icon?: KinSpaceIcon): LucideIcon =>
  KIN_SPACE_LUCIDE[kinSpaceIcon(id, icon)];

/** The same for a Space made from a definition: the icon that names comes first. */
export const kinEngineLucide = (space: Parameters<typeof kinEngineIcon>[0]): LucideIcon =>
  KIN_SPACE_LUCIDE[kinEngineIcon(space)];
