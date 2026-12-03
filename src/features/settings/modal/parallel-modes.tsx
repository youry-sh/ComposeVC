import { ProviderConfig, TokenCountingMode, ParallelSearchMode, WebSearchConfig, WebSearchTestResult, GlobalMemorySettings, GlobalMemoryStats } from "../../../types";


const PARALLEL_MODES: { value: ParallelSearchMode; title: string; hint: string }[] = [
  { value: "turbo", title: "Turbo", hint: "самый быстрый, короткие выдержки" },
  { value: "fast", title: "Fast", hint: "быстро и дёшево — по умолчанию" },
  { value: "basic", title: "Basic", hint: "баланс качества и скорости" },
  { value: "advanced", title: "Advanced", hint: "максимум качества, медленнее" },
];
export { PARALLEL_MODES };
