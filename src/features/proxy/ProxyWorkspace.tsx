import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Copy,
  Play,
  Square,
  Plus,
  Trash2,
  Radio,
  RefreshCw,
  Settings2,
  ExternalLink,
  Loader2,
  ChevronLeft,
  Star,
  Search,
  Unlock,
  Lock,
  Activity,
  X,
} from "lucide-react";
import type { Translation } from "../../app/i18n";
import ChatMonoScroll from "../chat/ui/ChatMonoScroll";
import "./proxyDashboard.css";
import LocalAgentMcpPanel from "../mcp/LocalAgentMcpPanel";
import { ProviderIcon } from "./ProviderIcon";
import { BalanceCell, QuotaCell } from "./AccountUsageCells";
import ProxyUsagePanels, { type ProxyUsageStats } from "./UsagePanels";
import ProxySettingsPanels from "./ProxySettingsPanels";
import {
  formatBigCount,
  formatReset,
  formatUsageTime,
  pickUsageQuota,
  pickWeeklyQuota,
} from "./usageFormatters";
import type { AccountUsage } from "./usageTypes";
import { ProxyWorkspace } from "./workspace/proxy-workspace";
export default ProxyWorkspace;
