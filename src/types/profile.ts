/**
 * Единственное объявление типов вкладки «Profile».
 * Дублировать эти типы в global.d.ts или компонентах нельзя — только импорт.
 */

export type ProfileAsset = {
  /** Относительная схема приложения: lopster-asset://<assetId> (без абсолютных путей). */
  url: string | null;
  assetId: string;
  /** false, если файл ассета удалён с диска вручную. */
  available: boolean;
  width: number;
  height: number;
  bytes: number;
  mime: string;
};

export type ProfileFlags = {
  snow: boolean;
  reducedMotionOverride: boolean;
};

export type ProfileRecord = {
  nick: string | null;
  /** Короткая мысль под ником: null — строки нет. Не длиннее 160 символов. */
  quote: string | null;
  avatarAssetId: string | null;
  bannerAssetId: string | null;
  flags: ProfileFlags;
  configured: boolean;
};

export type ProfileSeriesPoint = {
  /** YYYY-MM-DD (день) или YYYY-MM (месяц при глубине > 400 дней). */
  key: string;
  date: string | null;
  value: number;
  /** 0..4 — считается в main, рендерер только рисует. */
  level: number;
};

export type ProfileSeries = {
  id: string;
  kind: "calendar" | "bar";
  label: string;
  unit: string;
  sortIndex: number;
  points: ProfileSeriesPoint[];
};

export type ProfileDay = {
  opens: number;
  toolCalls: number;
  cvc: number;
};

export type ProfileCheckpoint = {
  revisionId: string;
  at: string;
  projectName: string;
  type: "auto" | "manual" | "rollback";
};

export type ProfileTotals = {
  opens: number;
  firstDay: string | null;
  revisions: number;
};

export type ProfileSnapshot = {
  ok: boolean;
  error?: string;
  generatedAt: string;
  today: string;
  range: {
    preset: "90d" | "1y" | "all" | "custom";
    from: string;
    to: string;
    granularity: "day" | "month";
  };
  profile: ProfileRecord & {
    avatar: ProfileAsset | null;
    banner: ProfileAsset | null;
  };
  series: ProfileSeries[];
  days: Record<string, ProfileDay>;
  checkpoints: ProfileCheckpoint[];
  totals: ProfileTotals;
  missing: string[];
  staleCvc: boolean;
};

export type ProfileAssetKind = "avatar" | "banner";

export type ProfileSetAssetResult =
  | { ok: true; asset: ProfileAsset; profile: ProfileRecord }
  | { ok: false; error: string };

export type ProfileFlagsPatch = Partial<ProfileFlags>;

export type ProfileUiState = {
  activeTabId: string;
  migrated: boolean;
};
