/** Протокол обмена между ядром и изолированным worker'ом. */

export interface IsolateRequest {
  kind: "run";
  id: number;
  task: string;
  payload: unknown;
}

export interface IsolateErrorPayload {
  message: string;
  name?: string;
  stack?: string;
}

export type IsolateResponse =
  | { kind: "ready" }
  | { kind: "result"; id: number; ok: true; result: unknown; ms: number }
  | { kind: "result"; id: number; ok: false; error: IsolateErrorPayload; ms: number };

export function isIsolateRequest(value: unknown): value is IsolateRequest {
  if (!value || typeof value !== "object") return false;
  const request = value as Partial<IsolateRequest>;
  return request.kind === "run" && typeof request.task === "string" && typeof request.id === "number";
}
