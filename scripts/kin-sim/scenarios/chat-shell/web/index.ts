import { webCases } from "../web-cases.ts";
import { detailCases } from "../web-detail-cases.ts";
import { feedCases } from "../web-feed-cases.ts";
import { rowCases } from "../web-row-cases.ts";

export default Object.values({ ...webCases, ...detailCases, ...rowCases, ...feedCases }).map(
  ({ scenario }) => scenario,
);
