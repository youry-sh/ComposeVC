

const { app, BrowserWindow, clipboard, dialog, ipcMain, shell, nativeImage, protocol, session, webContents } = require("electron");

const { spawn } = require("child_process");

const fs = require("fs");

const path = require("path");

const crypto = require("crypto");

const net = require("net");

const http = require("http");

const { pathToFileURL } = require("url");

const {
  buildSystemPrompt,
  buildSystemPromptWithCatalogs,
  invalidateContextCache,
} = require("../agent/context.cjs");

const { runAgentLoop } = require("../agent/agentLoop.cjs");

const {
  normalizeReasoningEffort,
  supportsReasoningEffort: providerSupportsReasoningEffort,
} = require("../agent/reasoningEffort.cjs");

const { trackExternalUsage } = require("../system/externalUsage.cjs");

const { countTokens } = require("../agent/tokenCount.cjs");

const { compactMessages, isRealUserMessage } = require("../agent/compact.cjs");

const { contentToText: contentPartsToText } = require("../adapters/contentParts.cjs");

const memory = require("../agent/memory.cjs");

const gitService = require("../system/gitService.cjs");

const webEngineStore = require("../storage/webEngineStore.cjs");

const omniscoutStore = require("../storage/omniscoutStore.cjs");

const torClient = require("../tor/client.cjs");

const multiIdeStore = require("../storage/multiIdeStore.cjs");

const workTimerStore = require("../storage/workTimerStore.cjs");

const backgroundTasks = require("../agent/backgroundTasks.cjs");

const userDataBackup = require("../storage/userDataBackup.cjs");

const mcpManager = require("../mcp/mcpManager.cjs");

const instructions = require("../agent/instructions.cjs");

const agentPrompts = require("../agent/agentPrompts.cjs");

const { THINKING_MAX_PROMPT } = require("../agent/thinkingMaxPrompt.cjs");

const autoInsert = require("../agent/autoInsert.cjs");

const toolLevers = require("../agent/toolLevers.cjs");



const workClock = require("../system/workClock.cjs");

const inlineHint = require("../agent/inlineHint.cjs");

const promptsStore = require("../storage/promptsStore.cjs");

const webSearchConfig = require("../storage/webSearchConfig.cjs");

const { createSkillsService } = require("../skills/index.cjs");

const skillScout = require("../skills/skillScout.cjs");

const globalMemory = require("../globalMemory/index.cjs");

const { TOOLS, getToolSchemas, getToolSchemasAsync } = require("../tools/registry.cjs");

const visionBridge = require("../vision/index.cjs");

const { getAdapter: getProviderAdapter } = require("../adapters/index.cjs");

const { modelSupportsImages } = require("../adapters/contentParts.cjs");

const { resolveUserAnswer, answerPendingForSession, rejectAllPending } = require("../agent/askUserBridge.cjs");

const { registerProxyHandlers } = require("../proxy/index.cjs");

const { registerLocalAgentHandlers } = require("../localAgentMcp.cjs");

const { registerDevInspector } = require("../devInspector/index.cjs");

const runnerEngine = require("../runners/runnerEngine.cjs");

// M17/D2: единственная реализация действий раннера (create/update/run/stop/delete/restore/hide).
const runnerActions = require("../runners/runnerActions.cjs");

const { showAgentToast } = require("../agent/agentToast.cjs");

const { runtime: sizeworkout } = require("../system/sizeworkout.cjs");

const workerPool = require("../workerPool.cjs");

const cliFast = require("../cliFast/ipc.cjs");

const usageStore = require("../storage/usageStore.cjs");

const setup = require("../setup/index.cjs");

const screenshot = require("../system/screenshot.cjs");

// Per-session abort controllers — multiple chats can run in parallel; switching
// sessions must NOT kill background agents. Stop only aborts the given sessionId
// (or all if omitted). Hard cap: MAX_PARALLEL_CHAT_SESSIONS (see chatSessionRegistry).
const chatSessions = require("../agent/chatSessionRegistry.cjs");

module.exports = { app, BrowserWindow, clipboard, dialog, ipcMain, shell, nativeImage, protocol, session, webContents, spawn, fs, path, crypto, net, http, pathToFileURL, buildSystemPrompt, buildSystemPromptWithCatalogs, invalidateContextCache, runAgentLoop, normalizeReasoningEffort, providerSupportsReasoningEffort, trackExternalUsage, countTokens, compactMessages, isRealUserMessage, contentPartsToText, memory, gitService, webEngineStore, omniscoutStore, torClient, multiIdeStore, workTimerStore, backgroundTasks, userDataBackup, mcpManager, instructions, agentPrompts, THINKING_MAX_PROMPT, autoInsert, toolLevers, workClock, inlineHint, promptsStore, webSearchConfig, createSkillsService, skillScout, globalMemory, TOOLS, getToolSchemas, getToolSchemasAsync, visionBridge, getProviderAdapter, modelSupportsImages, resolveUserAnswer, answerPendingForSession, rejectAllPending, registerProxyHandlers, registerLocalAgentHandlers, registerDevInspector, runnerEngine, runnerActions, showAgentToast, sizeworkout, workerPool, cliFast, usageStore, setup, screenshot, chatSessions };
