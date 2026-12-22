export const PROBE_LIMITS = {
  minIntervalSec: 60,
  maxIntervalSec: 86400,
  minTokens: 50,
  maxTokens: 2000,
  minTimeoutSec: 10,
  maxTimeoutSec: 180,
  maxTasks: 50,
  maxPromptLength: 4000,
};

export const PROBE_DEFAULTS = {
  prompt: "Write a detailed essay about the history of container shipping.",
  maxTokens: 300,
  intervalSec: 900,
  timeoutSec: 45,
};

export const MAX_NAME_LENGTH = 80;
export const MAX_MODEL_LENGTH = 200;
export const MAX_CONCURRENT_TASK_RUNS = 4;
