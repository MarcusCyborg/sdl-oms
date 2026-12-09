export type DemoResetConfig = {
  enabled: boolean;
  allowedProjectRef: string;
  targetMarker: string;
  expectedChecksum: string;
  snapshotVersion: string;
  hasResetDatabaseUrl: boolean;
};

export function getDemoResetConfig(): DemoResetConfig {
  return {
    enabled: process.env.DEMO_RESET_ENABLED === 'true',
    allowedProjectRef: (process.env.DEMO_RESET_ALLOWED_PROJECT_REF ?? '').trim(),
    targetMarker: (process.env.DEMO_RESET_TARGET_MARKER ?? '').trim(),
    expectedChecksum: (process.env.DEMO_RESET_EXPECTED_CHECKSUM ?? '').trim(),
    snapshotVersion: (process.env.DEMO_RESET_SNAPSHOT_VERSION ?? 'demo-12w-catalog12-v2').trim(),
    hasResetDatabaseUrl: Boolean((process.env.DEMO_RESET_DATABASE_URL ?? '').trim()),
  };
}

export function getMissingEnvConditions(config: DemoResetConfig): string[] {
  const missing: string[] = [];
  if (!config.enabled) missing.push('Cờ DEMO_RESET_ENABLED chưa bật (hiện đang tắt)');
  if (!config.allowedProjectRef) missing.push('Thiếu DEMO_RESET_ALLOWED_PROJECT_REF');
  if (!config.targetMarker) missing.push('Thiếu DEMO_RESET_TARGET_MARKER');
  if (!config.expectedChecksum) missing.push('Thiếu DEMO_RESET_EXPECTED_CHECKSUM');
  if (!config.snapshotVersion) missing.push('Thiếu DEMO_RESET_SNAPSHOT_VERSION');
  if (!config.hasResetDatabaseUrl) missing.push('Thiếu DEMO_RESET_DATABASE_URL');
  return missing;
}
