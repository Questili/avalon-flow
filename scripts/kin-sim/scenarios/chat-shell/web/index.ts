import { detailCases } from "../web-detail-cases.ts";
import { feedCases } from "../web-feed-cases.ts";
import { rowCases } from "../web-row-cases.ts";
import { webCases } from "../web-cases.ts";

const all = { ...webCases, ...detailCases, ...rowCases, ...feedCases };

export default [
  all["chat-earlier-available"].scenario,
  all["list-new-person"].scenario,
  all["list-settled-open"].scenario,
  all["list-waiting-open"].scenario,
  all["pin-strip-menu"].scenario,
];
