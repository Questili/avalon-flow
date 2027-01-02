import { Link } from "@tanstack/react-router";
import { T } from "gt-react";

import { Button } from "../components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "../components/ui/empty";

/** An address under /avalon that names no page. */
export function AvalonNoSuchPage() {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>
          <T>Page not found</T>
        </EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" render={<Link to="/avalon" replace />}>
          <T>Go home</T>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
