import { IRRBB_PAGES, irrbbUrl } from "metabase/urls/irrbb";

export const irrbbRoutes = IRRBB_PAGES.map(({ view }) => ({
  path: irrbbUrl(view),
  lazy: async () => {
    const { PortfolioPage } = await import("./PortfolioPage");
    return {
      Component: function IrrbbRoute() {
        return <PortfolioPage view={view} />;
      },
    };
  },
}));
