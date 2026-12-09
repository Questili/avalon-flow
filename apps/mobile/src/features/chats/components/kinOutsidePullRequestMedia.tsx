import { kinFromOutside } from "../kinFromOutside";
import { KinOutsideRefused } from "./KinOutsideRefused";

/**
 * A pull request's picture or video from outside, or `null` for one of its own. Outside media
 * loads only in a chat message, so here it is its address with that line, and nothing is fetched.
 */
export function kinOutsidePullRequestMedia(
  pullRequest: object | null,
  props: { readonly url: string; readonly caption?: string | undefined },
) {
  if (!kinFromOutside(props.url, pullRequest !== null)) return null;
  return (
    <KinOutsideRefused address={props.url} label={props.caption || props.url} problem="notHere" />
  );
}
