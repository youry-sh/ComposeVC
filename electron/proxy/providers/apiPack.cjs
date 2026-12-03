/**
 * Curated OpenAI-compatible API providers (46 endpoints).
 *
 * Every entry is a first-class provider module: API-key accounts, key rotation,
 * failover, live /models discovery and chat completions work exactly like the
 * hand-written providers in this folder. Icons live in
 * public/logo/providers/<id>.svg and are mapped in ProxyWorkspace.
 *
 * Endpoints are the official OpenAI-compatible API roots. `chatAtBase` marks
 * providers whose POST target IS the base URL (Pollinations), `noModels`
 * marks providers without an OpenAI /models endpoint (catalog only), and
 * `keyless` marks local / anonymous servers where Authorization is optional.
 */

const PLACEHOLDER_KEYS = /^(local|none|no-key|nokey|anonymous|public)$/i;

function model(id, kind = "chat", name) {
  return { id, name: name || id, kind, owned_by: null };
}

const SPECS = [
  // ── Global inference clouds ───────────────────────────────────────────────
  {
    id: "mistral",
    name: "Mistral AI",
    base: "https://api.mistral.ai/v1",
    console: "https://console.mistral.ai/api-keys/",
    tags: ["mistralai"],
    models: [
      model("mistral-large-latest", "chat", "Mistral Large"),
      model("mistral-medium-latest", "chat", "Mistral Medium"),
      model("mistral-small-latest", "chat", "Mistral Small"),
      model("magistral-medium-latest", "reasoning", "Magistral Medium"),
      model("codestral-latest", "chat", "Codestral"),
      model("devstral-medium-latest", "chat", "Devstral Medium"),
    ],
  },
  {
    id: "groq",
    name: "Groq",
    base: "https://api.groq.com/openai/v1",
    console: "https://console.groq.com/keys",
    tags: ["groqai"],
    models: [
      model("llama-3.3-70b-versatile", "chat", "Llama 3.3 70B"),
      model("llama-3.1-8b-instant", "chat", "Llama 3.1 8B"),
      model("openai/gpt-oss-120b", "reasoning", "GPT-OSS 120B"),
      model("openai/gpt-oss-20b", "reasoning", "GPT-OSS 20B"),
      model("qwen/qwen3-32b", "reasoning", "Qwen3 32B"),
      model("moonshotai/kimi-k2-instruct", "chat", "Kimi K2 Instruct"),
    ],
  },
  {
    id: "together",
    name: "Together AI",
    base: "https://api.together.xyz/v1",
    console: "https://api.together.ai/settings/api-keys",
    tags: ["togetherai"],
    models: [
      model("meta-llama/Llama-3.3-70B-Instruct-Turbo", "chat", "Llama 3.3 70B Turbo"),
      model("Qwen/Qwen3-235B-A22B", "reasoning", "Qwen3 235B A22B"),
      model("deepseek-ai/DeepSeek-V3", "chat", "DeepSeek V3"),
      model("deepseek-ai/DeepSeek-R1", "reasoning", "DeepSeek R1"),
    ],
  },
  {
    id: "fireworks",
    name: "Fireworks AI",
    base: "https://api.fireworks.ai/inference/v1",
    console: "https://fireworks.ai/account/api-keys",
    tags: ["fireworksai"],
    models: [
      model("accounts/fireworks/models/llama-v3p3-70b-instruct", "chat", "Llama 3.3 70B"),
      model("accounts/fireworks/models/deepseek-v3", "chat", "DeepSeek V3"),
      model("accounts/fireworks/models/qwen3-235b-a22b", "reasoning", "Qwen3 235B A22B"),
    ],
  },
  {
    id: "deepinfra",
    name: "DeepInfra",
    base: "https://api.deepinfra.com/v1/openai",
    console: "https://deepinfra.com/dash/api_keys",
    tags: ["deepinfra"],
    models: [
      model("meta-llama/Llama-3.3-70B-Instruct", "chat", "Llama 3.3 70B"),
      model("deepseek-ai/DeepSeek-V3", "chat", "DeepSeek V3"),
      model("Qwen/Qwen3-235B-A22B", "reasoning", "Qwen3 235B A22B"),
    ],
  },
  {
    id: "cerebras",
    name: "Cerebras",
    base: "https://api.cerebras.ai/v1",
    console: "https://cloud.cerebras.ai/",
    tags: ["cerebrasai"],
    models: [
      model("llama-3.3-70b", "chat", "Llama 3.3 70B"),
      model("llama3.1-8b", "chat", "Llama 3.1 8B"),
      model("qwen-3-32b", "reasoning", "Qwen3 32B"),
      model("gpt-oss-120b", "reasoning", "GPT-OSS 120B"),
    ],
  },
  {
    id: "sambanova",
    name: "SambaNova",
    base: "https://api.sambanova.ai/v1",
    console: "https://cloud.sambanova.ai/apis",
    tags: ["sambanovaai"],
    models: [
      model("Meta-Llama-3.3-70B-Instruct", "chat", "Llama 3.3 70B"),
      model("DeepSeek-V3-0324", "chat", "DeepSeek V3"),
      model("Qwen3-32B", "reasoning", "Qwen3 32B"),
    ],
  },
  {
    id: "ai21",
    name: "AI21 Labs",
    base: "https://api.ai21.com/studio/v1",
    console: "https://studio.ai21.com/account/api-key",
    tags: ["ai21labs", "jamba"],
    models: [
      model("jamba-large-1.7", "chat", "Jamba Large 1.7"),
      model("jamba-mini-1.7", "chat", "Jamba Mini 1.7"),
    ],
  },
  {
    id: "cohere",
    name: "Cohere",
    base: "https://api.cohere.ai/compatibility/v1",
    console: "https://dashboard.cohere.com/api-keys",
    tags: ["cohereai", "command"],
    models: [
      model("command-a-03-2025", "chat", "Command A"),
      model("command-r-plus-08-2024", "chat", "Command R+"),
      model("command-r7b-12-2024", "chat", "Command R7B"),
    ],
  },
  {
    id: "nebius",
    name: "Nebius AI Studio",
    base: "https://api.studio.nebius.com/v1",
    console: "https://studio.nebius.ai/",
    tags: ["nebiusai", "studio"],
    models: [
      model("Qwen/Qwen3-235B-A22B", "reasoning", "Qwen3 235B A22B"),
      model("deepseek-ai/DeepSeek-V3", "chat", "DeepSeek V3"),
      model("meta-llama/Llama-3.3-70B-Instruct", "chat", "Llama 3.3 70B"),
    ],
  },
  {
    id: "novita",
    name: "Novita AI",
    base: "https://api.novita.ai/v3/openai",
    console: "https://novita.ai/settings/key-management",
    tags: ["novitaai"],
    models: [
      model("deepseek/deepseek-v3", "chat", "DeepSeek V3"),
      model("meta-llama/llama-3.3-70b-instruct", "chat", "Llama 3.3 70B"),
      model("qwen/qwen3-235b-a22b", "reasoning", "Qwen3 235B A22B"),
    ],
  },
  {
    id: "hyperbolic",
    name: "Hyperbolic",
    base: "https://api.hyperbolic.xyz/v1",
    console: "https://app.hyperbolic.xyz/settings",
    tags: ["hyperbolicai"],
    models: [
      model("meta-llama/Llama-3.3-70B-Instruct", "chat", "Llama 3.3 70B"),
      model("deepseek-ai/DeepSeek-V3", "chat", "DeepSeek V3"),
      model("Qwen/Qwen3-235B-A22B", "reasoning", "Qwen3 235B A22B"),
    ],
  },
  {
    id: "lambda",
    name: "Lambda",
    base: "https://api.lambda.ai/v1",
    console: "https://cloud.lambda.ai/api-keys",
    tags: ["lambdalabs", "lambdaai"],
    models: [
      model("llama3.3-70b-instruct-fp8", "chat", "Llama 3.3 70B FP8"),
      model("deepseek-v3-0324", "chat", "DeepSeek V3"),
      model("qwen3-32b", "reasoning", "Qwen3 32B"),
    ],
  },
  {
    id: "anyscale",
    name: "Anyscale",
    base: "https://api.endpoints.anyscale.com/v1",
    console: "https://app.endpoints.anyscale.com/",
    tags: ["anyscaleai", "endpoints"],
    models: [
      model("meta-llama/Llama-3.3-70B-Instruct", "chat", "Llama 3.3 70B"),
      model("deepseek-ai/DeepSeek-R1", "reasoning", "DeepSeek R1"),
      model("mistralai/Mistral-Large-Instruct-2411", "chat", "Mistral Large"),
    ],
  },
  {
    id: "github-models",
    name: "GitHub Models",
    base: "https://models.github.ai/inference",
    console: "https://github.com/settings/tokens",
    tags: ["githubmodels", "ghmodels"],
    noModels: true,
    models: [
      model("gpt-4o", "chat", "GPT-4o"),
      model("gpt-4o-mini", "chat", "GPT-4o mini"),
      model("o3-mini", "reasoning", "o3-mini"),
      model("Llama-3.3-70B-Instruct", "chat", "Llama 3.3 70B"),
      model("DeepSeek-R1", "reasoning", "DeepSeek R1"),
    ],
  },
  {
    id: "huggingface",
    name: "Hugging Face",
    base: "https://router.huggingface.co/v1",
    console: "https://huggingface.co/settings/tokens",
    tags: ["hf", "huggingfacehub"],
    models: [
      model("meta-llama/Llama-3.3-70B-Instruct", "chat", "Llama 3.3 70B"),
      model("Qwen/Qwen3-235B-A22B", "reasoning", "Qwen3 235B A22B"),
      model("deepseek-ai/DeepSeek-V3-0324", "chat", "DeepSeek V3"),
    ],
  },
  {
    id: "nvidia",
    name: "NVIDIA NIM",
    base: "https://integrate.api.nvidia.com/v1",
    console: "https://build.nvidia.com/",
    tags: ["nim", "nvidiaai"],
    models: [
      model("meta/llama-3.3-70b-instruct", "chat", "Llama 3.3 70B"),
      model("deepseek-ai/deepseek-v3.1", "chat", "DeepSeek V3.1"),
      model("qwen/qwen3-235b-a22b", "reasoning", "Qwen3 235B A22B"),
    ],
  },
  {
    id: "arcee",
    name: "Arcee AI",
    base: "https://api.arcee.ai/api/v1",
    console: "https://app.arcee.ai/",
    tags: ["arceeai", "trinity"],
    models: [
      model("Trinity-Large-Thinking", "reasoning", "Trinity Large Thinking"),
      model("Trinity-Mini", "chat", "Trinity Mini"),
      model("Trinity-Large", "chat", "Trinity Large"),
    ],
  },
  {
    id: "reka",
    name: "Reka AI",
    base: "https://api.reka.ai/v1",
    console: "https://platform.reka.ai/",
    tags: ["rekaai"],
    models: [
      model("reka-core", "reasoning", "Reka Core"),
      model("reka-flash", "chat", "Reka Flash"),
      model("reka-edge", "chat", "Reka Edge"),
    ],
  },
  {
    id: "inception",
    name: "Inception Labs",
    base: "https://api.inceptionlabs.ai/v1",
    console: "https://platform.inceptionlabs.ai/",
    tags: ["inceptionlabs", "mercury"],
    models: [
      model("mercury-2", "chat", "Mercury 2"),
      model("mercury-coder-small", "chat", "Mercury Coder Small"),
      model("mercury-1", "chat", "Mercury 1"),
    ],
  },
  {
    id: "poe",
    name: "Poe",
    base: "https://api.poe.com/v1",
    console: "https://poe.com/api_key",
    tags: ["poeai"],
    emptyCatalog: true,
    models: [],
  },
  {
    id: "aimlapi",
    name: "AI/ML API",
    base: "https://api.aimlapi.com/v1",
    console: "https://aimlapi.com/app/keys",
    tags: ["aiml", "aimlapi"],
    emptyCatalog: true,
    models: [],
  },
  {
    id: "friendli",
    name: "FriendliAI",
    base: "https://api.friendli.ai/serverless/v1",
    console: "https://suite.friendli.ai/",
    tags: ["friendliai"],
    models: [
      model("meta-llama-3.3-70b-instruct", "chat", "Llama 3.3 70B"),
      model("deepseek-v3", "chat", "DeepSeek V3"),
      model("Qwen3-235B-A22B", "reasoning", "Qwen3 235B A22B"),
    ],
  },
  {
    id: "kluster",
    name: "Kluster.ai",
    base: "https://api.kluster.ai/v1",
    console: "https://platform.kluster.ai/",
    tags: ["klusterai"],
    models: [
      model("deepseek-ai/DeepSeek-V3", "chat", "DeepSeek V3"),
      model("meta-llama/Llama-3.3-70B-Instruct", "chat", "Llama 3.3 70B"),
    ],
  },
  {
    id: "targon",
    name: "Targon",
    base: "https://api.targon.com/v1",
    console: "https://targon.com/",
    tags: ["targonai"],
    models: [
      model("deepseek-ai/DeepSeek-V3", "chat", "DeepSeek V3"),
      model("meta-llama/Llama-3.3-70B-Instruct", "chat", "Llama 3.3 70B"),
    ],
  },
  {
    id: "chutes",
    name: "Chutes",
    base: "https://llm.chutes.ai/v1",
    console: "https://chutes.ai/app",
    tags: ["chutesai"],
    models: [
      model("deepseek-ai/DeepSeek-V3", "chat", "DeepSeek V3"),
      model("Qwen/Qwen3-235B-A22B", "reasoning", "Qwen3 235B A22B"),
    ],
  },
  {
    id: "featherless",
    name: "Featherless AI",
    base: "https://api.featherless.ai/v1",
    console: "https://featherless.ai/account/api-keys",
    tags: ["featherlessai"],
    models: [
      model("Qwen/Qwen3-32B", "reasoning", "Qwen3 32B"),
      model("meta-llama/Meta-Llama-3.1-8B-Instruct", "chat", "Llama 3.1 8B"),
    ],
  },
  {
    id: "pollinations",
    name: "Pollinations",
    base: "https://text.pollinations.ai/openai",
    console: "https://pollinations.ai/",
    tags: ["pollinationsai"],
    chatAtBase: true,
    noModels: true,
    keyless: true,
    models: [
      model("openai", "chat", "OpenAI"),
      model("openai-large", "chat", "OpenAI Large"),
      model("mistral", "chat", "Mistral"),
      model("deepseek", "reasoning", "DeepSeek"),
      model("qwen-coder", "chat", "Qwen Coder"),
    ],
  },

  // ── Asia / China ─────────────────────────────────────────────────────────
  {
    id: "moonshot",
    name: "Moonshot (Kimi)",
    base: "https://api.moonshot.ai/v1",
    console: "https://platform.moonshot.ai/console/api-keys",
    tags: ["kimi", "moonshotai"],
    models: [
      model("kimi-k2-0905-preview", "chat", "Kimi K2"),
      model("kimi-k2-turbo-preview", "chat", "Kimi K2 Turbo"),
      model("moonshot-v1-128k", "chat", "Moonshot v1 128K"),
    ],
  },
  {
    id: "minimax",
    name: "MiniMax",
    base: "https://api.minimax.io/v1",
    console: "https://platform.minimax.io/user-center/basic-information/interface-key",
    tags: ["minimaxai", "abab"],
    models: [
      model("MiniMax-M2", "reasoning", "MiniMax M2"),
      model("MiniMax-Text-01", "chat", "MiniMax Text 01"),
      model("abab6.5s-chat", "chat", "abab6.5s"),
    ],
  },
  {
    id: "yi",
    name: "01.AI (Yi)",
    base: "https://api.lingyiwanwu.com/v1",
    console: "https://platform.lingyiwanwu.com/apikeys",
    tags: ["01ai", "lingyiwanwu"],
    models: [
      model("yi-lightning", "chat", "Yi Lightning"),
      model("yi-large", "chat", "Yi Large"),
      model("yi-medium", "chat", "Yi Medium"),
    ],
  },
  {
    id: "baichuan",
    name: "Baichuan",
    base: "https://api.baichuan-ai.com/v1",
    console: "https://platform.baichuan-ai.com/console/apikey",
    tags: ["baichuanai"],
    models: [
      model("Baichuan4-Turbo", "chat", "Baichuan4 Turbo"),
      model("Baichuan4-Air", "chat", "Baichuan4 Air"),
    ],
  },
  {
    id: "stepfun",
    name: "StepFun",
    base: "https://api.stepfun.com/v1",
    console: "https://platform.stepfun.com/interface-key",
    tags: ["step"],
    models: [
      model("step-2-16k", "chat", "Step-2 16K"),
      model("step-1-8k", "chat", "Step-1 8K"),
      model("step-1v-8k", "chat", "Step-1V 8K"),
    ],
  },
  {
    id: "upstage",
    name: "Upstage (Solar)",
    base: "https://api.upstage.ai/v1",
    console: "https://console.upstage.ai/api-keys",
    tags: ["solar"],
    models: [
      model("solar-pro2", "reasoning", "Solar Pro 2"),
      model("solar-mini", "chat", "Solar Mini"),
      model("solar-pro", "chat", "Solar Pro"),
    ],
  },
  {
    id: "sensenova",
    name: "SenseNova",
    base: "https://api.sensenova.cn/compatible-mode/v1",
    console: "https://console.sensecore.cn/",
    tags: ["sensetime"],
    models: [
      model("SenseChat-5", "chat", "SenseChat 5"),
      model("SenseChat-Turbo", "chat", "SenseChat Turbo"),
      model("SenseChat-5-Cantonese", "chat", "SenseChat 5 Cantonese"),
    ],
  },
  {
    id: "siliconflow",
    name: "SiliconFlow",
    base: "https://api.siliconflow.com/v1",
    console: "https://cloud.siliconflow.com/account/ak",
    tags: ["siliconcloud", "silicon"],
    models: [
      model("deepseek-ai/DeepSeek-V3", "chat", "DeepSeek V3"),
      model("Qwen/Qwen3-235B-A22B", "reasoning", "Qwen3 235B A22B"),
      model("meta-llama/Llama-3.3-70B-Instruct", "chat", "Llama 3.3 70B"),
    ],
  },
  {
    id: "ppio",
    name: "PPIO",
    base: "https://api.ppinfra.com/v3/openai",
    console: "https://ppio.com/console",
    tags: ["ppinfra"],
    models: [
      model("deepseek/deepseek-v3", "chat", "DeepSeek V3"),
      model("meta-llama/llama-3.3-70b-instruct", "chat", "Llama 3.3 70B"),
    ],
  },
  {
    id: "qwen",
    name: "Qwen (DashScope)",
    base: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    console: "https://bailian.console.alibabacloud.com/",
    tags: ["dashscope", "alibaba", "tongyi"],
    models: [
      model("qwen3-max", "chat", "Qwen3 Max"),
      model("qwen-plus", "chat", "Qwen Plus"),
      model("qwen-turbo", "chat", "Qwen Turbo"),
      model("qwen3-coder-plus", "chat", "Qwen3 Coder Plus"),
      model("qwen-vl-max", "chat", "Qwen VL Max"),
    ],
    description:
      "Alibaba DashScope · OpenAI-compatible · CN: dashscope.aliyuncs.com/compatible-mode/v1 · qwen/…",
  },
  {
    id: "wenxin",
    name: "Baidu Qianfan (ERNIE)",
    base: "https://qianfan.baidubce.com/v2",
    console: "https://console.bce.baidu.com/qianfan/",
    tags: ["baidu", "ernie", "qianfan"],
    models: [
      model("ernie-4.5-turbo-128k", "chat", "ERNIE 4.5 Turbo"),
      model("ernie-x1-turbo-32k", "reasoning", "ERNIE X1 Turbo"),
      model("ernie-speed-128k", "chat", "ERNIE Speed"),
    ],
  },
  {
    id: "hunyuan",
    name: "Tencent Hunyuan",
    base: "https://api.hunyuan.cloud.tencent.com/v1",
    console: "https://console.cloud.tencent.com/hunyuan/api-key",
    tags: ["tencent", "hunyuanai"],
    models: [
      model("hunyuan-turbos-latest", "chat", "Hunyuan TurboS"),
      model("hunyuan-t1-latest", "reasoning", "Hunyuan T1"),
      model("hunyuan-large", "chat", "Hunyuan Large"),
    ],
  },
  {
    id: "doubao",
    name: "ByteDance Doubao",
    base: "https://ark.cn-beijing.volces.com/api/v3",
    console: "https://console.volcengine.com/ark",
    tags: ["volcengine", "ark", "bytedance"],
    models: [
      model("doubao-seed-1-6-250615", "chat", "Doubao Seed 1.6"),
      model("doubao-1-5-pro-32k-250115", "chat", "Doubao 1.5 Pro 32K"),
    ],
  },
  {
    id: "spark",
    name: "iFlytek Spark",
    base: "https://spark-api-open.xf-yun.com/v1",
    console: "https://console.xfyun.cn/",
    tags: ["iflytek", "xfyun"],
    models: [
      model("4.0Ultra", "chat", "Spark 4.0 Ultra"),
      model("generalv3.5", "chat", "Spark 3.5"),
      model("lite", "chat", "Spark Lite"),
    ],
  },
  {
    id: "chatglm",
    name: "Zhipu ChatGLM (CN)",
    base: "https://open.bigmodel.cn/api/paas/v4",
    console: "https://bigmodel.cn/usercenter/apikeys",
    tags: ["bigmodel", "zhipu"],
    models: [
      model("glm-4.6", "reasoning", "GLM-4.6"),
      model("glm-4.5", "reasoning", "GLM-4.5"),
      model("glm-4-flash", "chat", "GLM-4 Flash"),
    ],
  },

  // ── Local runtimes (no cloud key) ────────────────────────────────────────
  {
    id: "ollama",
    name: "Ollama (local)",
    base: "http://localhost:11434/v1",
    console: "https://ollama.com/download",
    tags: ["ollama-local"],
    keyless: true,
    models: [
      model("llama3.2", "chat", "Llama 3.2"),
      model("qwen3", "reasoning", "Qwen3"),
      model("deepseek-r1", "reasoning", "DeepSeek R1"),
      model("mistral", "chat", "Mistral"),
    ],
    description: "Local Ollama server · OpenAI-compatible · key optional · ollama/…",
  },
  {
    id: "lmstudio",
    name: "LM Studio (local)",
    base: "http://localhost:1234/v1",
    console: "https://lmstudio.ai/",
    tags: ["lmstudio-local"],
    keyless: true,
    emptyCatalog: true,
    models: [],
    description: "Local LM Studio server · OpenAI-compatible · live /v1/models · lmstudio/…",
  },
  {
    id: "vllm",
    name: "vLLM (local)",
    base: "http://localhost:8000/v1",
    console: "https://docs.vllm.ai/",
    tags: ["vllm-local"],
    keyless: true,
    emptyCatalog: true,
    models: [],
    description: "Local vLLM OpenAI server · live /v1/models · vllm/…",
  },
];

function trimRoot(value, fallback) {
  const root = String(value || fallback || "").trim().replace(/\/+$/, "");
  return root;
}

function buildUrl(spec, baseUrl) {
  const root = trimRoot(baseUrl, spec.base);
  if (!root) return spec.base;
  if (/\/chat\/completions$/i.test(root)) return root;
  if (spec.chatAtBase) return root;
  return `${root}/chat/completions`;
}

function buildModelsUrl(spec, baseUrl) {
  if (spec.chatAtBase || spec.noModels) return null;
  const root = trimRoot(baseUrl, spec.base).replace(/\/chat\/completions$/i, "");
  if (!root) return null;
  if (
    /\/openai$/i.test(root) ||
    /\/v\d+(?:\.\d+)?$/i.test(root) ||
    /compatibility\/v1$/i.test(root) ||
    /serverless\/v1$/i.test(root)
  ) {
    return `${root}/models`;
  }
  return `${root}/v1/models`;
}

function buildHeaders(spec, apiKey) {
  const key = String(apiKey || "").trim();
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (key && !PLACEHOLDER_KEYS.test(key)) headers.Authorization = `Bearer ${key}`;
  if (spec.headers) Object.assign(headers, spec.headers);
  return headers;
}

function createModule(spec) {
  const catalog = Array.isArray(spec.models) ? spec.models : [];
  const description =
    spec.description ||
    `${spec.name} API · OpenAI-compatible · ${catalog.length ? "live model catalog" : "live /models"} · ${spec.id}/…`;

  return {
    id: spec.id,
    name: spec.name,
    alias: spec.id,
    modelTag: spec.id,
    modelTags: Array.from(new Set([spec.id, ...(spec.tags || [])].filter(Boolean))),
    wireFormat: "openai",
    defaultBaseUrl: spec.base,
    consoleUrl: spec.console || null,
    supportsOauth: false,
    supportsApiKey: true,
    supportsCliImport: false,
    optionalApiKey: Boolean(spec.keyless),
    emptyCatalog: spec.emptyCatalog != null ? Boolean(spec.emptyCatalog) : catalog.length === 0,
    catalogModels: catalog.map((m) => ({
      id: m.id,
      name: m.name,
      kind: m.kind || "chat",
      owned_by: spec.id,
    })),
    description,

    buildUrl(baseUrl) {
      return buildUrl(spec, baseUrl);
    },
    buildModelsUrl(baseUrl) {
      return buildModelsUrl(spec, baseUrl);
    },
    buildHeaders(apiKey) {
      return buildHeaders(spec, apiKey);
    },
    parseStreamData(json) {
      return json;
    },
  };
}

function buildApiPackModules() {
  return SPECS.map(createModule);
}

function apiPackProviderIds() {
  return SPECS.map((spec) => spec.id);
}

module.exports = {
  buildApiPackModules,
  apiPackProviderIds,
  SPECS,
};
