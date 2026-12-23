import { LegendList, type LegendListProps } from "@legendapp/list/react";
import { Fragment, type ReactElement, type ReactNode } from "react";

/** A pane virtualizes its rows. A block shares the Space's scroll and pages via Show more. */
export function AvalonPagedList<T>({
  inline,
  ...props
}: Pick<
  LegendListProps<T>,
  "getItemType" | "extraData" | "onEndReached" | "className" | "estimatedItemSize"
> & {
  readonly inline: boolean;
  readonly data: ReadonlyArray<T>;
  readonly keyExtractor: (item: T) => string;
  readonly ListHeaderComponent: ReactElement | null;
  readonly ListEmptyComponent: ReactElement | null;
  readonly ListFooterComponent: ReactElement | null;
  readonly renderItem: (row: { item: T; index: number; data: ReadonlyArray<T> }) => ReactNode;
}) {
  if (!inline)
    return (
      <LegendList<T>
        {...props}
        recycleItems
        onEndReachedThreshold={0.5}
        estimatedItemSize={props.estimatedItemSize ?? 60}
        drawDistance={640}
      />
    );
  const { data } = props;
  return (
    <div className={props.className}>
      {props.ListHeaderComponent}
      {data.length === 0 ? props.ListEmptyComponent : null}
      {data.map((item, index) => (
        <Fragment key={props.keyExtractor(item)}>
          {props.renderItem({ item, index, data })}
        </Fragment>
      ))}
      {props.ListFooterComponent}
    </div>
  );
}
