import { handle } from "../_lib/router";
import type { Env } from "../_lib/auth";

export const onRequest: PagesFunction<Env> = (ctx) => handle(ctx.request, ctx.env, (p) => ctx.waitUntil(p));
