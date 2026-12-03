/** UI-local account usage shapes; not backend or shared API contracts. */
export type QuotaWindow = {
  name?: string;
  usedPercent: number;
  remainingPercent: number;
  resetAt?: string | null;
  used?: number;
  total?: number;
};

export type AccountUsage = {
  plan?: string;
  limitReached?: boolean;
  quotas?: Record<string, QuotaWindow>;
  note?: string;
  balance?: number;
  remaining?: number;
  unit?: string;
  balanceOnly?: boolean;
  detail?: {
    email?: string | null;
    usageRecords?: number;
    totalTokens?: number;
    costUsdMicros?: number;
    userId?: string;
    /** Puter monthly allowance, already scaled to `unit`. */
    used?: number | null;
    allowance?: number | null;
    remaining?: number | null;
    unit?: string | null;
    resetAt?: string | null;
    balances?: Array<{
      currency?: string;
      remaining?: number;
    }>;
  };
};
