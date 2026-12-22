import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { Button } from "../../components/ui/button";
import { AvalonSettingsRow } from "./AvalonSettingsLayout";
import "~/index.css";

const DETAIL = "Creates a refund for a charge and sends the money back to the customer's card.";

/** A row in a settings card as wide as the settings page allows, with two 10rem controls. */
const row = (stack: true | "wide") => (
  <div style={{ width: 592 }}>
    <AvalonSettingsRow
      title="refund_payment"
      wrap
      stack={stack}
      detail={<span data-testid="detail">{DETAIL}</span>}
      control={
        <div data-testid="controls" className="flex gap-2">
          <span className="block w-40">A</span>
          <span className="block w-40">B</span>
        </div>
      }
    />
  </div>
);

describe("a settings row with several controls", () => {
  it("keeps a sentence-long detail wide and drops the controls below it when the row is tight", async () => {
    await using screen = await render(row("wide"));
    const detail = screen.getByTestId("detail").element().getBoundingClientRect();
    const controls = screen.getByTestId("controls").element().getBoundingClientRect();
    expect(controls.top).toBeGreaterThanOrEqual(detail.bottom);
    expect(detail.width).toBeGreaterThan(400);
  });

  it("keeps a plain stacked row's controls beside its text while both fit", async () => {
    await using screen = await render(row(true));
    const detail = screen.getByTestId("detail").element().getBoundingClientRect();
    const controls = screen.getByTestId("controls").element().getBoundingClientRect();
    expect(controls.top).toBeLessThan(detail.bottom);
  });

  it("drops a plain row's control below its title rather than crushing it (large text)", async () => {
    await using screen = await render(
      <div style={{ width: 240 }}>
        <AvalonSettingsRow
          title={<span data-testid="title">Morning check-in</span>}
          control={<span data-testid="controls" className="block w-40" />}
        />
      </div>,
    );
    const title = screen.getByTestId("title").element().getBoundingClientRect();
    const controls = screen.getByTestId("controls").element().getBoundingClientRect();
    expect(controls.top).toBeGreaterThanOrEqual(title.bottom);
  });

  it("wraps a control's label inside the row when it is wider than the row (large text)", async () => {
    await using screen = await render(
      <div data-testid="row" style={{ width: 160 }}>
        <AvalonSettingsRow
          title="Your recovery code"
          control={
            <Button size="xs-multiline" className="max-w-full" data-testid="control">
              Make a recovery code for this account
            </Button>
          }
        />
      </div>,
    );
    const row = screen.getByTestId("row").element().getBoundingClientRect();
    const control = screen.getByTestId("control").element().getBoundingClientRect();
    expect(control.left).toBeGreaterThanOrEqual(row.left);
    expect(control.right).toBeLessThanOrEqual(row.right);
  });
});
