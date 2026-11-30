// Which engine build recorded a decision (Railway sets RAILWAY_DEPLOYMENT_ID): the daily summary lists only the
// current build's actions, so superseded decisions of an earlier build never show up as "done".
export const currentBuild = (env: NodeJS.ProcessEnv = process.env): string | null => env.RAILWAY_DEPLOYMENT_ID || env.RAILWAY_GIT_COMMIT_SHA || null;
