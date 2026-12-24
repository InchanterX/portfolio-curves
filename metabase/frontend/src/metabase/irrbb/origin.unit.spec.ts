import { portfolioUrl } from "./origin";

describe("portfolioUrl", () => {
  const bootstrap: unknown = window.MetabaseBootstrap;

  afterEach(() => {
    window.MetabaseBootstrap = bootstrap;
  });

  it.each([undefined, false, true])("uses proxy only for true (%s)", (enabled) => {
    window.MetabaseBootstrap = { "portfolio-proxy-enabled": enabled };
    expect(portfolioUrl("/dashboard/curves")).toBe("/dashboard/curves");
    expect(portfolioUrl("/v1/runs/abc/summary")).toBe(
      `${enabled ? "/api/portfolio" : ""}/v1/runs/abc/summary`,
    );
    expect(portfolioUrl("/api/v1/calculations/import-csv")).toBe(
      `${enabled ? "/api/portfolio" : ""}/api/v1/calculations/import-csv`,
    );
  });
});
