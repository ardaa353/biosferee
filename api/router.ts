import { accountSecurityRouter } from "./accountSecurityRouter";
import { speciesInsightsRouter } from "./speciesInsightsRouter";
import { workspaceRouter } from "./workspaceRouter";
import { datasetRouter } from "./datasetRouter";
import { createRouter, publicQuery } from "./middleware";
import { biosfereRouter } from "./biosfereRouter";

export const appRouter = createRouter({
  accountSecurity: accountSecurityRouter,
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  biosfere: biosfereRouter,
  dataset: datasetRouter,
  workspaces: workspaceRouter,
  speciesInsights: speciesInsightsRouter,
});

export type AppRouter = typeof appRouter;

