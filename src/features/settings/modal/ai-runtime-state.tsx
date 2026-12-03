import { ProviderConfig, TokenCountingMode, ParallelSearchMode, WebSearchConfig, WebSearchTestResult, GlobalMemorySettings, GlobalMemoryStats } from "../../../types";


type AiRuntimeState = NonNullable<ProviderConfig["aiRuntime"]>;


type RuntimeRow = { key: string; label: string; value: string; provider: string; inherit: boolean };
export type { AiRuntimeState, RuntimeRow };
