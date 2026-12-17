  CREATE TABLE IF NOT EXISTS sleep_goals (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    target_bedtime VARCHAR(5) NOT NULL,
    target_wakeup_time VARCHAR(5) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS sleep_logs (
    id BIGSERIAL PRIMARY KEY,
    sleep_date DATE NOT NULL UNIQUE,
    is_time_unknown BOOLEAN NOT NULL DEFAULT FALSE,
    bedtime VARCHAR(5) NULL,
    wakeup_time VARCHAR(5) NULL,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 1 AND 1439),
    nap_minutes INTEGER NOT NULL DEFAULT 0 CHECK (nap_minutes BETWEEN 0 AND 360),
    satisfaction SMALLINT NOT NULL CHECK (satisfaction BETWEEN 1 AND 5),
    memo VARCHAR(200) NOT NULL DEFAULT '',
    is_achieved BOOLEAN NULL,
    habit_tags TEXT NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_sleep_logs_sleep_date
    ON sleep_logs (sleep_date DESC);

  CREATE TABLE IF NOT EXISTS sleep_ai_advices (
    id BIGSERIAL PRIMARY KEY,
    summary_period VARCHAR(50) NOT NULL,
    advice_text TEXT NOT NULL,
    status VARCHAR(20) NOT NULL CHECK (status IN ('SUCCESS', 'DEMO')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );