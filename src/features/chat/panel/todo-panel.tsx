import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import {
  AgentToolProgress,
  AIModel,
  AIProvider,
  ChatBookmark,
  ChatImageAttachment,
  ChatMessage,
  ChatSessionPage,
  ChatSessionSummary,
  CompactionInfo,
  TodoItem,
  TurnStats,
  ReasoningEffort,
} from "../../../types";


const TodoPanel: React.FC<{
  todos: TodoItem[];
  labels: {
    agentTodo: string;
    agentTodoHint: string;
    agentTodoEmpty: string;
  };
}> = ({ todos, labels }) => {
  if (!todos || todos.length === 0) return null;

  const activeTodos = todos.filter((todo) => todo.status !== "completed");
  const doneCount = todos.length - activeTodos.length;
  const sorted = [...todos].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.status !== b.status) {
      const rank = (s: string) =>
        s === "in_progress" ? 0 : s === "completed" ? 2 : 1;
      return rank(a.status) - rank(b.status);
    }
    return a.createdAt - b.createdAt;
  });

  return (
    <div className="todo-console">
      <div className="todo-console-head">
        <span className="tool-prompt" aria-hidden>
          $
        </span>
        <span className="todo-console-title">todo</span>
        <span className="todo-console-meta" title={labels.agentTodoHint || labels.agentTodo}>
          {doneCount}/{todos.length}
          {activeTodos.length > 0 ? ` · ${activeTodos.length} open` : ""}
        </span>
      </div>
      <div className="todo-console-list">
        {sorted.map((todo) => {
          const done = todo.status === "completed";
          const running = todo.status === "in_progress";
          const mark = done ? "x" : running ? "~" : " ";
          return (
            <div
              key={todo.id}
              className={`todo-console-row ${
                done ? "is-done" : running ? "is-running" : "is-pending"
              }${todo.pinned && !done ? " is-pinned" : ""}`}
            >
              <span className="todo-console-mark" aria-hidden>
                [{mark}]
              </span>
              <span className="todo-console-text">{todo.content}</span>
              {todo.pinned && !done && (
                <span className="todo-console-pin" title="pinned">
                  *
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};


const DEFAULT_CTL_BODY = `{
  "kind": "pipeline"
}`;
export { TodoPanel, DEFAULT_CTL_BODY };
