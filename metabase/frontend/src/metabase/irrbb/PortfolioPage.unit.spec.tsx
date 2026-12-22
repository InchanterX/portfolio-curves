import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { setupIrrbbEndpoints } from "__support__/server-mocks/irrbb";
import { RouterProviderMemory } from "metabase/router";
import { type IrrbbView, irrbbUrl } from "metabase/urls/irrbb";

import { irrbbRoutes } from "./routes";

type SetupOpts = { view: IrrbbView };
function setup({ view }: SetupOpts) {
  setupIrrbbEndpoints();
  render(
    <RouterProviderMemory
      loadingFallback={<div />}
      initialRoute={irrbbUrl(view)}
      routes={irrbbRoutes}
    />,
  );
}

describe("Portfolio pages", () => {
  it("opens the generated portfolio report", async () => {
    setup({ view: "calculate" });
    expect(
      await screen.findByRole("img", { name: /Годовая доходность/ }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: /Запустить расчёт/ }),
    );
    expect(await screen.findByText("Стоимость портфеля")).toBeInTheDocument();
  });
  it("links history to tables and a specific deal in the report", async () => {
    setup({ view: "history" });
    await userEvent.click(await screen.findByRole("link", { name: "Таблицы" }));
    await userEvent.click(
      await screen.findByRole("link", { name: /42 · В отчёт/ }),
    );
    expect(await screen.findByPlaceholderText("Все")).toHaveValue("42");
    expect(screen.getByRole("link", { name: "К таблицам" })).toHaveAttribute(
      "href",
      "/irrbb/tables?run=abc",
    );
  });
});
