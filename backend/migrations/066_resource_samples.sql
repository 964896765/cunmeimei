-- Aggregate host resources only. One observation per five-minute bucket.
CREATE TABLE platform_resource_samples (
 bucket timestamptz PRIMARY KEY,
 sampled_at timestamptz NOT NULL,
 cpu_percent smallint CHECK (cpu_percent BETWEEN 0 AND 100),
 memory_percent smallint CHECK (memory_percent BETWEEN 0 AND 100),
 disk_percent smallint CHECK (disk_percent BETWEEN 0 AND 100)
);
