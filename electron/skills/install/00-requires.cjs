

const { execFile, spawn } = require("child_process");

const crypto = require("crypto");

const fs = require("fs");

const os = require("os");

const path = require("path");

const store = require("../skillsStore.cjs");

module.exports = { execFile, spawn, crypto, fs, os, path, store };
