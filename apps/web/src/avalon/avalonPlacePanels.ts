import { avalonLazy } from "./AvalonLazy";

export const AvalonDocPage = avalonLazy(() =>
  import("./AvalonDocPage").then((module) => ({ default: module.AvalonDocPage })),
);

export const AvalonFilesPage = avalonLazy(() =>
  import("./AvalonFilesPage").then((module) => ({ default: module.AvalonFilesPage })),
);

export const AvalonFileViewer = avalonLazy(() =>
  import("./AvalonFileViewer").then((module) => ({ default: module.AvalonFileViewer })),
);

export const AvalonSubscriptionsPage = avalonLazy(() =>
  import("./AvalonSubscriptions").then((module) => ({ default: module.AvalonSubscriptionsPage })),
);

export const AvalonBillsPage = avalonLazy(() =>
  import("./AvalonBills").then((module) => ({ default: module.AvalonBillsPage })),
);

export const AvalonSearchDialog = avalonLazy(() =>
  import("./AvalonSearchDialog").then((module) => ({ default: module.AvalonSearchDialog })),
);

export const AvalonWorkClientPage = avalonLazy(() =>
  import("./AvalonWorkClients").then((module) => ({ default: module.AvalonWorkClientPage })),
);

export const AvalonWorkClientsList = avalonLazy(() =>
  import("./AvalonWorkClients").then((module) => ({ default: module.AvalonWorkClientsList })),
);

export const AvalonWorkProjectsTab = avalonLazy(() =>
  import("./AvalonWorkClients").then((module) => ({ default: module.AvalonWorkProjectsTab })),
);

export const AvalonDealNewDialog = avalonLazy(() =>
  import("./AvalonDeals").then((module) => ({ default: module.AvalonDealNewDialog })),
);

export const AvalonDealPage = avalonLazy(() =>
  import("./AvalonDealPage").then((module) => ({ default: module.AvalonDealPage })),
);

export const AvalonImportView = avalonLazy(() =>
  import("./AvalonImport").then((module) => ({ default: module.AvalonImportView })),
);

export const AvalonWorkDates = avalonLazy(() =>
  import("./AvalonWorkDates").then((module) => ({ default: module.AvalonWorkDates })),
);

export const AvalonClientDialog = avalonLazy(() =>
  import("./AvalonWorkForms").then((module) => ({ default: module.AvalonClientDialog })),
);

export const AvalonProjectDialog = avalonLazy(() =>
  import("./AvalonWorkForms").then((module) => ({ default: module.AvalonProjectDialog })),
);

export const AvalonWorkItemSheet = avalonLazy(() =>
  import("./AvalonWorkItemSheet").then((module) => ({ default: module.AvalonWorkItemSheet })),
);

export const AvalonWorkListPage = avalonLazy(() =>
  import("./AvalonWorkLists").then((module) => ({ default: module.AvalonWorkListPage })),
);

export const AvalonMoneyPage = avalonLazy(() =>
  import("./AvalonMoneyPages").then((module) => ({ default: module.AvalonMoneyPage })),
);

export const AvalonSendStatementButton = avalonLazy(() =>
  import("./AvalonMoneyPages").then((module) => ({ default: module.AvalonSendStatementButton })),
);

export const AvalonMoneyActions = avalonLazy(() =>
  import("./AvalonWorkMoney").then((module) => ({ default: module.AvalonMoneyActions })),
);

export const AvalonWorkMoney = avalonLazy(() =>
  import("./AvalonWorkMoney").then((module) => ({ default: module.AvalonWorkMoney })),
);

export const AvalonWorkNewDialog = avalonLazy(() =>
  import("./AvalonWorkNewDialog").then((module) => ({ default: module.AvalonWorkNewDialog })),
);

export const AvalonWorkProjectPage = avalonLazy(() =>
  import("./AvalonWorkProjects").then((module) => ({ default: module.AvalonWorkProjectPage })),
);

export const AvalonSpacePage = avalonLazy(() =>
  import("./AvalonSpacePage").then((module) => ({ default: module.AvalonSpacePage })),
);
