

const http = require("http");

const https = require("https");

const net = require("net");

const zlib = require("zlib");

const path = require("path");

const fs = require("fs");

const os = require("os");

const { spawn, spawnSync } = require("child_process");

const { readHtml } = require("../../content/readable.cjs");

module.exports = { http, https, net, zlib, path, fs, os, spawn, spawnSync, readHtml };
