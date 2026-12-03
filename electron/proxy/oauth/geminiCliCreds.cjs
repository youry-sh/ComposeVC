/**
 * Gemini CLI / Code Assist OAuth client (public Google installed-app credentials).
 * Source: OmniRoute open-sse/utils/publicCreds.ts (gemini_id / gemini_alt).
 * Public client identifiers for native OAuth + PKCE/secret exchange — not app secrets.
 */

// Values live outside the public repo — see ./oauthClients.cjs.
const { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET } = require("./oauthClients.cjs").getOAuthClient("gemini");

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://www.googleapis.com/oauth2/v1/userinfo";

const SCOPES = [
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
];

const BASE_URLS = [
  "https://cloudcode-pa.googleapis.com",
  "https://daily-cloudcode-pa.googleapis.com",
  "https://daily-cloudcode-pa.sandbox.googleapis.com",
];

function geminiCliUserAgent() {
  const plat =
    process.platform === "win32"
      ? "windows; x64"
      : process.platform === "darwin"
        ? "darwin; arm64"
        : "linux; x64";
  return `GeminiCLI/0.1.0 (${plat})`;
}

/** Official Gemini CLI Code Assist metadata (Google gemini-cli). */
function loadCodeAssistMetadata() {
  return {
    ideType: "IDE_UNSPECIFIED",
    platform: "PLATFORM_UNSPECIFIED",
    pluginType: "GEMINI",
  };
}

function headers(profile, accessToken) {
  const h = {
    "Content-Type": "application/json",
    "User-Agent": geminiCliUserAgent(),
  };
  if (accessToken) h.Authorization = `Bearer ${accessToken}`;
  return h;
}

function endpoint(path) {
  return BASE_URLS.map((b) => `${b}${path}`);
}

module.exports = {
  CLIENT_ID,
  CLIENT_SECRET,
  AUTHORIZE_URL,
  TOKEN_URL,
  USERINFO_URL,
  SCOPES,
  BASE_URLS,
  geminiCliUserAgent,
  loadCodeAssistMetadata,
  headers,
  endpoint,
  loadCodeAssistUrls: () => endpoint("/v1internal:loadCodeAssist"),
  onboardUserUrls: () => endpoint("/v1internal:onboardUser"),
  fetchAvailableModelsUrls: () => endpoint("/v1internal:fetchAvailableModels"),
  streamGenerateContentPath: "/v1internal:streamGenerateContent?alt=sse",
};
