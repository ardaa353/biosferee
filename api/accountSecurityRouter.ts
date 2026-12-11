import { z } from "zod";
import {
  accountChangesSchema,
  confirmationSchema,
  resetPasswordSchema,
} from "../contracts/accountSecurity";
import { authedQuery, createRouter, publicQuery } from "./middleware";
import {
  findRecoveryUser,
  finishAccountChanges,
  finishRecovery,
  issueChallenge,
  limitSecurityRequest,
  requestAccountChanges,
  resendAccountChanges,
  verifyRecoveryCode,
} from "./lib/accountSecurity";
const language = z.enum(["tr", "en"]).default("tr");
export const confirmSettingsProcedure = authedQuery
  .input(confirmationSchema.safeExtend({ language }))
  .mutation(async ({ ctx, input }) => {
    await limitSecurityRequest(ctx.req);
    return finishAccountChanges(
      ctx.user.id,
      input.challengeId,
      input.code,
      ctx.req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""),
      input.language,
    );
  });
export const accountSecurityRouter = createRouter({
  requestReset: publicQuery
    .input(
      z.object({ identifier: z.string().trim().min(1).max(320), language }),
    )
    .mutation(async ({ ctx, input }) => {
      await limitSecurityRequest(ctx.req);
      const user = await findRecoveryUser(input.identifier);
      return issueChallenge(user, "reset", {}, input.language);
    }),
  verifyReset: publicQuery
    .input(confirmationSchema)
    .mutation(async ({ ctx, input }) => {
      await limitSecurityRequest(ctx.req);
      return verifyRecoveryCode(input.challengeId, input.code);
    }),
  resetPassword: publicQuery
    .input(resetPasswordSchema.safeExtend({ language }))
    .mutation(async ({ ctx, input }) => {
      await limitSecurityRequest(ctx.req);
      return finishRecovery(
        input.challengeId,
        input.token,
        input.password,
        input.language,
      );
    }),
  requestSettings: authedQuery
    .input(accountChangesSchema.safeExtend({ language }))
    .mutation(async ({ ctx, input }) => {
      await limitSecurityRequest(ctx.req);
      return requestAccountChanges(ctx.user.id, input, input.language);
    }),
  resendSettings: authedQuery
    .input(z.object({ challengeId: z.string().uuid(), language }))
    .mutation(async ({ ctx, input }) => {
      await limitSecurityRequest(ctx.req);
      return resendAccountChanges(
        ctx.user.id,
        input.challengeId,
        input.language,
      );
    }),
  confirmSettings: confirmSettingsProcedure,
});
