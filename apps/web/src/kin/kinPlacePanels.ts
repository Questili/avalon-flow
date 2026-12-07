import { lazy } from "react";

export const KinDocsMap = lazy(() =>
  import("./canvas/KinDocsMap").then((module) => ({ default: module.KinDocsMap })),
);

export const KinDocPage = lazy(() =>
  import("./KinDocPage").then((module) => ({ default: module.KinDocPage })),
);

export const KinDocsList = lazy(() =>
  import("./KinDocsList").then((module) => ({ default: module.KinDocsList })),
);

export const KinSubscriptionsPage = lazy(() =>
  import("./KinSubscriptions").then((module) => ({ default: module.KinSubscriptionsPage })),
);

export const KinBillsPage = lazy(() =>
  import("./KinBills").then((module) => ({ default: module.KinBillsPage })),
);

export const KinSearchDialog = lazy(() =>
  import("./KinSearchDialog").then((module) => ({ default: module.KinSearchDialog })),
);

export const KinWorkClientPage = lazy(() =>
  import("./KinWorkClients").then((module) => ({ default: module.KinWorkClientPage })),
);

export const KinWorkClientsList = lazy(() =>
  import("./KinWorkClients").then((module) => ({ default: module.KinWorkClientsList })),
);

export const KinWorkProjectsTab = lazy(() =>
  import("./KinWorkClients").then((module) => ({ default: module.KinWorkProjectsTab })),
);

export const KinDealNewDialog = lazy(() =>
  import("./KinDeals").then((module) => ({ default: module.KinDealNewDialog })),
);

export const KinDealsTab = lazy(() =>
  import("./KinDeals").then((module) => ({ default: module.KinDealsTab })),
);

export const KinDealPage = lazy(() =>
  import("./KinDealPage").then((module) => ({ default: module.KinDealPage })),
);

export const KinImportView = lazy(() =>
  import("./KinImport").then((module) => ({ default: module.KinImportView })),
);

export const KinWorkDates = lazy(() =>
  import("./KinWorkDates").then((module) => ({ default: module.KinWorkDates })),
);

export const KinClientDialog = lazy(() =>
  import("./KinWorkForms").then((module) => ({ default: module.KinClientDialog })),
);

export const KinProjectDialog = lazy(() =>
  import("./KinWorkForms").then((module) => ({ default: module.KinProjectDialog })),
);

export const KinWorkItemSheet = lazy(() =>
  import("./KinWorkItemSheet").then((module) => ({ default: module.KinWorkItemSheet })),
);

export const KinWorkListPage = lazy(() =>
  import("./KinWorkLists").then((module) => ({ default: module.KinWorkListPage })),
);

export const KinMoneyPage = lazy(() =>
  import("./KinMoneyPages").then((module) => ({ default: module.KinMoneyPage })),
);

export const KinSendStatementButton = lazy(() =>
  import("./KinMoneyPages").then((module) => ({ default: module.KinSendStatementButton })),
);

export const KinMoneyActions = lazy(() =>
  import("./KinWorkMoney").then((module) => ({ default: module.KinMoneyActions })),
);

export const KinWorkMoney = lazy(() =>
  import("./KinWorkMoney").then((module) => ({ default: module.KinWorkMoney })),
);

export const KinWorkNewDialog = lazy(() =>
  import("./KinWorkNewDialog").then((module) => ({ default: module.KinWorkNewDialog })),
);

export const KinWorkProjectPage = lazy(() =>
  import("./KinWorkProjects").then((module) => ({ default: module.KinWorkProjectPage })),
);
