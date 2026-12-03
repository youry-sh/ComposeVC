import type { ChatExecutionRequest, ChatExecutionResponse, RunnerJob, RunnerReport, RunnerReportSummary, RunnerProgressPayload } from "../";

export {};

declare global {
interface WindowLopsterPart03 {
runRunner: (id: string, opts?: {
        message?: string;
      }) => Promise<{
        ok: boolean;
        queued?: boolean;
        status?: string;
        report?: RunnerReport;
        error?: string;
      }>;

stopRunner: (id: string) => Promise<{ ok: boolean; error?: string }>;

listRunnerReports: (opts?: {
        limit?: number;
        runnerId?: string | null;
      }) => Promise<{ ok: boolean; reports?: RunnerReportSummary[]; error?: string }>;

getRunnerReport: (runnerId: string, reportId: string) => Promise<{
        ok: boolean;
        report?: RunnerReport;
        error?: string;
      }>;

deleteRunnerReport: (runnerId: string, reportId: string) => Promise<{
        ok: boolean;
        error?: string;
      }>;

onRunnersChanged: (callback: (payload: {
        runners?: RunnerJob[];
        deleted?: boolean;
        /** main restored a runner from the trash (`{restored:true, id}`). */
        restored?: boolean;
        id?: string;
      }) => void) => () => void;

onRunnerReportChanged: (
        callback: (payload: { report?: RunnerReport; deleted?: boolean; id?: string }) => void
      ) => () => void;

onRunnerStatus: (
        callback: (payload: {
          runnerId?: string;
          reportId?: string;
          status?: string;
          nextRunAt?: number | null;
          trigger?: string;
        }) => void
      ) => () => void;

onRunnerProgress: (callback: (payload: RunnerProgressPayload) => void) => () => void;

onRunnerOpenSendModal: (callback: (payload: Record<string, unknown>) => void) => () => void;

openProxySubview: (view: "usage" | "settings") => Promise<{ ok: boolean; error?: string }>;

sendChatRequest: (request: ChatExecutionRequest) => Promise<ChatExecutionResponse>;

updateIdeRuntimeContext: (context: { rootPath: string | null; projectName: string }) => Promise<boolean>;

runMiniAgent: (request: import("../").MiniAgentExecutionRequest) => Promise<ChatExecutionResponse>;
}
}
