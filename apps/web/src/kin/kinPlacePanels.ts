import { kinLazy } from "./KinLazy";

export const KinDocPage = kinLazy(() =>
  import("./KinDocPage").then((module) => ({ default: module.KinDocPage })),
);

export const KinFilesPage = kinLazy(() =>
  import("./KinFilesPage").then((module) => ({ default: module.KinFilesPage })),
);

export const KinFileViewer = kinLazy(() =>
  import("./KinFileViewer").then((module) => ({ default: module.KinFileViewer })),
);

export const KinSubscriptionsPage = kinLazy(() =>
  import("./KinSubscriptions").then((module) => ({ default: module.KinSubscriptionsPage })),
);

export const KinBillsPage = kinLazy(() =>
  import("./KinBills").then((module) => ({ default: module.KinBillsPage })),
);

export const KinSearchDialog = kinLazy(() =>
  import("./KinSearchDialog").then((module) => ({ default: module.KinSearchDialog })),
);

export const KinWorkClientPage = kinLazy(() =>
  import("./KinWorkClients").then((module) => ({ default: module.KinWorkClientPage })),
);

export const KinWorkClientsList = kinLazy(() =>
  import("./KinWorkClients").then((module) => ({ default: module.KinWorkClientsList })),
);

export const KinWorkProjectsTab = kinLazy(() =>
  import("./KinWorkClients").then((module) => ({ default: module.KinWorkProjectsTab })),
);

export const KinDealNewDialog = kinLazy(() =>
  import("./KinDeals").then((module) => ({ default: module.KinDealNewDialog })),
);

export const KinDealPage = kinLazy(() =>
  import("./KinDealPage").then((module) => ({ default: module.KinDealPage })),
);

export const KinImportView = kinLazy(() =>
  import("./KinImport").then((module) => ({ default: module.KinImportView })),
);

export const KinWorkDates = kinLazy(() =>
  import("./KinWorkDates").then((module) => ({ default: module.KinWorkDates })),
);

export const KinClientDialog = kinLazy(() =>
  import("./KinWorkForms").then((module) => ({ default: module.KinClientDialog })),
);

export const KinProjectDialog = kinLazy(() =>
  import("./KinWorkForms").then((module) => ({ default: module.KinProjectDialog })),
);

export const KinWorkItemSheet = kinLazy(() =>
  import("./KinWorkItemSheet").then((module) => ({ default: module.KinWorkItemSheet })),
);

export const KinWorkListPage = kinLazy(() =>
  import("./KinWorkLists").then((module) => ({ default: module.KinWorkListPage })),
);

export const KinMoneyPage = kinLazy(() =>
  import("./KinMoneyPages").then((module) => ({ default: module.KinMoneyPage })),
);

export const KinSendStatementButton = kinLazy(() =>
  import("./KinMoneyPages").then((module) => ({ default: module.KinSendStatementButton })),
);

export const KinMoneyActions = kinLazy(() =>
  import("./KinWorkMoney").then((module) => ({ default: module.KinMoneyActions })),
);

export const KinWorkMoney = kinLazy(() =>
  import("./KinWorkMoney").then((module) => ({ default: module.KinWorkMoney })),
);

export const KinWorkNewDialog = kinLazy(() =>
  import("./KinWorkNewDialog").then((module) => ({ default: module.KinWorkNewDialog })),
);

export const KinWorkProjectPage = kinLazy(() =>
  import("./KinWorkProjects").then((module) => ({ default: module.KinWorkProjectPage })),
);

export const KinSpacePage = kinLazy(() =>
  import("./KinSpacePage").then((module) => ({ default: module.KinSpacePage })),
);
