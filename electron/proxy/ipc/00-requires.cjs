

const fs = require("fs");

const { shell, dialog } = require("electron");

const storeApi = require("../store.cjs");

const proxyProcess = require("../processManager.cjs");

const accountsApi = require("../accounts.cjs");

const codexAuth = require("../oauth/codexAuth.cjs");

const modelsApi = require("../models.cjs");

const usageStats = require("../usageStats.cjs");

const {
  listProviders,
  bootstrap,
  registerCustomProvidersFromStore,
  getProvider,
} = require("../providers/registry.cjs");

const {
  createCustomProviderModule,
  normalizeEndpoint,
  slugifyProviderId,
} = require("../providers/customFactory.cjs");

const { listConverters, bootstrap: bootConv } = require("../convert/registry.cjs");

module.exports = { fs, shell, dialog, storeApi, proxyProcess, accountsApi, codexAuth, modelsApi, usageStats, listProviders, bootstrap, registerCustomProvidersFromStore, getProvider, createCustomProviderModule, normalizeEndpoint, slugifyProviderId, listConverters, bootConv };
