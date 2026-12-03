

const crypto = require("crypto");

const fs = require("fs");

const path = require("path");

const { BrowserWindow, ipcMain, shell } = require("electron");

const core = require("../skillsCore.cjs");

const store = require("../skillsStore.cjs");

const installer = require("../skillsInstall.cjs");

const catalog = require("../catalog.cjs");

module.exports = { crypto, fs, path, BrowserWindow, ipcMain, shell, core, store, installer, catalog };
