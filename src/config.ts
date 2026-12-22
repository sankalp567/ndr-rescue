const env = process.env;
const num = (name: string, fallback: number) => {
  const v = Number(env[name]);
  return env[name] !== undefined && Number.isFinite(v) ? v : fallback;
};

/** All settings in one place. Secrets come only from the environment. */
export const config = {
  port: num('PORT', 3000),
  databaseUrl: env.DATABASE_URL ?? '',
  dataDir: env.DATA_DIR ?? '.data/pg',
  tmsBaseUrl: env.TMS_BASE_URL ?? 'https://d2fx6o52qv8n2b.cloudfront.net',
  tmsApiKey: env.TMS_API_KEY ?? '',
  /** Used to encrypt TMS keys at rest. */
  appSecret: env.APP_SECRET ?? '',
  /** Where the TMS can reach us. Render sets RENDER_EXTERNAL_URL itself. */
  publicUrl: (env.PUBLIC_URL ?? env.RENDER_EXTERNAL_URL ?? '').replace(/\/$/, ''),
  evalHooks: env.EVAL_HOOKS_ENABLED === 'true',
  intakeEnabled: env.INTAKE_ENABLED === 'true',
  llmModel: env.LLM_MODEL ?? 'claude-haiku-5-5',
  llmEnabled: Boolean(env.ANTHROPIC_API_KEY) && env.LLM_ENABLED !== 'false',
  llmTimeoutMs: num('LLM_TIMEOUT_MS', 6000),
  llmDailyUsdCap: num('LLM_DAILY_USD_CAP', 2),
  llmInputUsdPerMTok: num('LLM_INPUT_USD_PER_MTOK', 0.1),
  llmOutputUsdPerMTok: num('LLM_OUTPUT_USD_PER_MTOK', 0.5),
  /** The TMS allows 30 a minute; stay just below. */
  tmsPerMinute: num('TMS_PER_MINUTE', 28),
  reminderMinutes: num('REMINDER_MINUTES', 30),
  handoffMinutes: num('HANDOFF_MINUTES', 60),
  sweepMinutes: num('SWEEP_MINUTES', 5),
  /** The console stays off until this is set. */
  opsPassword: env.OPS_PASSWORD ?? '',
  /** Assumptions for the cost card, shown as such in the console. */
  usdInr: num('USD_INR', 90),
  messageFeeInr: num('MESSAGE_FEE_INR', 0.15),
  opsContact: env.OPS_CONTACT ?? 'support@dellivery.example',
};
export type Config = typeof config;
