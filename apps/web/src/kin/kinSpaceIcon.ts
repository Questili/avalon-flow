import { kinSpaceIcon, type KinSpaceIcon } from "@t3tools/contracts";
import {
  BanknoteIcon,
  BriefcaseBusinessIcon,
  BriefcaseIcon,
  CalendarDaysIcon,
  ClipboardListIcon,
  FlagIcon,
  FolderKanbanIcon,
  HandshakeIcon,
  HeartIcon,
  LayersIcon,
  ListChecksIcon,
  type LucideIcon,
  PackageIcon,
  StampIcon,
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
};

/** A Space's icon on the web: the starters' own, otherwise the one its definition picked. */
export const kinSpaceLucide = (id: string, icon?: KinSpaceIcon): LucideIcon =>
  KIN_SPACE_LUCIDE[kinSpaceIcon(id, icon)];
