import React, { useEffect, useState } from "react";
import { formatBigCount } from "../proxy/usageFormatters";

/**
 * Overview tiles: all-time tokens and requests (the usage store every model call
 * is recorded in, local proxy and external providers alike), plus the chats of
 * this workspace and how many of them are working right now.
 */

type Totals = { totalTokens?: string; requests?: string };

const AsideOverview: React.FC<{ chatCount: number; runningPanels: number; action?: React.ReactNode }> = ({
  chatCount,
  runningPanels,
  action,
}) => {
  const [totals, setTotals] = useState<Totals | null>(null);

  useEffect(() => {
    let alive = true;
    void window.lopster?.proxyGetUsageStats?.().then((res) => {
      if (alive && res?.ok && res.usage) setTotals((res.usage as { totals?: Totals }).totals || {});
    });
    const off = window.lopster?.onProxyUsage?.((payload: unknown) => {
      const next = (payload as { totals?: Totals } | null)?.totals;
      if (next) setTotals(next);
    });
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  const tokens = formatBigCount(totals?.totalTokens);
  const requests = formatBigCount(totals?.requests);

  return (
    <section className="aside-block">
      <header className="aside-head">
        <span className="aside-title">Overview</span>
        {action ? <span className="aside-head-right">{action}</span> : null}
      </header>
      <div className="aside-stats">
        {/* Full-width rows: all-time counters reach billions and stay on one line. */}
        <div className="aside-stat is-wide">
          <span className="aside-stat-label">Tokens</span>
          <span className="aside-stat-value" title={tokens}>
            {totals ? tokens : "…"}
          </span>
        </div>
        <div className="aside-stat is-wide">
          <span className="aside-stat-label">Requests</span>
          <span className="aside-stat-value" title={requests}>
            {totals ? requests : "…"}
          </span>
        </div>
        <div className="aside-stat">
          <span className="aside-stat-label">Chats</span>
          <span className="aside-stat-value">{chatCount}</span>
        </div>
        <div className="aside-stat">
          <span className="aside-stat-label">Working</span>
          <span className="aside-stat-value">{runningPanels}</span>
        </div>
      </div>
    </section>
  );
};

export default AsideOverview;
