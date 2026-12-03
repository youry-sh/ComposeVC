import type { AIProvider } from "../../../types";

/**
 * Catalog of AI providers that can be added to routing directly (no proxy needed).
 * Line format: `Name|baseUrl|category|format`. Empty baseUrl = the endpoint is
 * account- or deployment-specific; the user fills it in. Format defaults to openai-compat.
 */
export type CatalogCategory =
  | "frontier"
  | "router"
  | "inference"
  | "cloud"
  | "china"
  | "regional"
  | "local"
  | "gateway"
  | "specialized";

export interface CatalogProvider {
  id: string;
  name: string;
  baseUrl: string;
  category: CatalogCategory;
  type: AIProvider["type"];
}

export const CATEGORY_LABELS: Record<CatalogCategory, string> = {
  frontier: "Лаборатории",
  router: "Агрегаторы",
  inference: "Инференс",
  cloud: "Облака",
  china: "Китай",
  regional: "Региональные",
  local: "Локальные",
  gateway: "Шлюзы",
  specialized: "Специальные",
};

const RAW = `
OpenAI|https://api.openai.com/v1|frontier|openai
Anthropic|https://api.anthropic.com|frontier|anthropic
Google Gemini|https://generativelanguage.googleapis.com/v1beta|frontier|gemini
Google Gemini (OpenAI API)|https://generativelanguage.googleapis.com/v1beta/openai|frontier
xAI Grok|https://api.x.ai/v1|frontier
Mistral AI|https://api.mistral.ai/v1|frontier
DeepSeek|https://api.deepseek.com/v1|frontier
Cohere|https://api.cohere.ai/compatibility/v1|frontier
Meta Llama API|https://api.llama.com/compat/v1|frontier
AI21 Labs|https://api.ai21.com/studio/v1|frontier
Reka|https://api.reka.ai/v1|frontier
Perplexity|https://api.perplexity.ai|frontier
Moonshot AI (Kimi)|https://api.moonshot.ai/v1|frontier
MiniMax|https://api.minimax.io/v1|frontier
Z.ai (GLM)|https://api.z.ai/api/paas/v4|frontier
Writer|https://api.writer.com/v1|frontier
Nous Research|https://inference-api.nousresearch.com/v1|frontier
Inception Labs (Mercury)|https://api.inceptionlabs.ai/v1|frontier
Inflection AI||frontier
Liquid AI||frontier
Arcee AI||frontier
Zyphra||frontier
Deep Cogito||frontier
Reflection AI||frontier
Contextual AI|https://api.contextual.ai/v1|frontier
Upstage Solar|https://api.upstage.ai/v1|frontier
Stability AI||frontier
IBM Granite||frontier
Microsoft Phi (Azure)||frontier
Amazon Nova||frontier
Character.AI||frontier
Hume AI||frontier
OpenRouter|https://openrouter.ai/api/v1|router
Requesty|https://router.requesty.ai/v1|router
Unify|https://api.unify.ai/v0|router
AIML API|https://api.aimlapi.com/v1|router
Poe|https://api.poe.com/v1|router
GitHub Models|https://models.github.ai/inference|router
Glama|https://glama.ai/api/gateway/openai/v1|router
NanoGPT|https://nano-gpt.com/api/v1|router
ZenMux|https://zenmux.ai/api/v1|router
AiHubMix|https://aihubmix.com/v1|router
OhMyGPT|https://api.ohmygpt.com/v1|router
302.AI|https://api.302.ai/v1|router
CometAPI|https://api.cometapi.com/v1|router
APIpie|https://apipie.ai/v1|router
Pollinations|https://text.pollinations.ai/openai|router
Chutes|https://llm.chutes.ai/v1|router
Abacus RouteLLM|https://routellm.abacus.ai/v1|router
Eden AI||router
Not Diamond||router
Martian|https://withmartian.com/api/openai/v1|router
Kilo Gateway||router
Hugging Face Inference Providers|https://router.huggingface.co/v1|router
AI Horde||router
Venice AI|https://api.venice.ai/api/v1|router
Akash Chat|https://chatapi.akash.network/api/v1|router
Targon|https://api.targon.com/v1|router
Kindo||router
You.com||router
Monica||router
Mammouth AI||router
TypingMind||router
Straico||router
Together AI|https://api.together.xyz/v1|inference
Fireworks AI|https://api.fireworks.ai/inference/v1|inference
Groq|https://api.groq.com/openai/v1|inference
Cerebras|https://api.cerebras.ai/v1|inference
SambaNova|https://api.sambanova.ai/v1|inference
DeepInfra|https://api.deepinfra.com/v1/openai|inference
Hyperbolic|https://api.hyperbolic.xyz/v1|inference
NovitaAI|https://api.novita.ai/v3/openai|inference
Featherless|https://api.featherless.ai/v1|inference
ArliAI|https://api.arliai.com/v1|inference
Infermatic|https://api.totalgpt.ai/v1|inference
Kluster.ai|https://api.kluster.ai/v1|inference
Inference.net|https://api.inference.net/v1|inference
Parasail|https://api.parasail.io/v1|inference
Baseten|https://inference.baseten.co/v1|inference
Lambda Inference|https://api.lambda.ai/v1|inference
Nebius AI Studio|https://api.studio.nebius.com/v1|inference
Nscale|https://inference.api.nscale.com/v1|inference
Friendli|https://api.friendli.ai/serverless/v1|inference
Avian|https://api.avian.io/v1|inference
GMI Cloud|https://api.gmi-serving.com/v1|inference
Atlas Cloud|https://api.atlascloud.ai/v1|inference
Mancer|https://neuro.mancer.tech/oai/v1|inference
NVIDIA NIM|https://integrate.api.nvidia.com/v1|inference
Anyscale Endpoints|https://api.endpoints.anyscale.com/v1|inference
Morph|https://api.morphllm.com/v1|inference
Lepton AI||inference
Replicate||inference
OctoAI||inference
Modal||inference
RunPod Serverless||inference
Vast.ai||inference
fal.ai||inference
Lightning AI||inference
Predibase||inference
Crusoe Cloud||inference
Cirrascale||inference
Inferless||inference
Beam||inference
Banana||inference
Mystic AI||inference
Salad Cloud||inference
TensorDock||inference
Fluidstack||inference
CoreWeave||inference
Hyperstack||inference
Genesis Cloud||inference
Paperspace||inference
Phala Network||inference
Bytez||inference
Galadriel||inference
NextBit||inference
Ubicloud||inference
Enfer||inference
Relace||inference
DataCrunch||inference
Voltage Park||inference
Jarvislabs||inference
Koyeb||inference
Replit AI||inference
Cloudrift||inference
Inferium||inference
Gradient AI||inference
Empower||inference
Clarifai|https://api.clarifai.com/v2/ext/openai/v1|inference
Databricks Model Serving||cloud
Snowflake Cortex||cloud
Azure OpenAI||cloud
Azure AI Foundry||cloud
AWS Bedrock (us-east-1)|https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1|cloud
AWS Bedrock (us-west-2)|https://bedrock-runtime.us-west-2.amazonaws.com/openai/v1|cloud
AWS Bedrock (eu-central-1)|https://bedrock-runtime.eu-central-1.amazonaws.com/openai/v1|cloud
AWS SageMaker||cloud
Google Vertex AI||cloud
Oracle OCI Generative AI||cloud
IBM watsonx.ai||cloud
Cloudflare Workers AI||cloud
Cloudflare AI Gateway||cloud
Vercel AI Gateway|https://ai-gateway.vercel.sh/v1|cloud
Vercel v0|https://api.v0.dev/v1|cloud
Heroku Inference||cloud
DigitalOcean Gradient|https://inference.do-ai.run/v1|cloud
Weights & Biases Inference|https://api.inference.wandb.ai/v1|cloud
DataRobot||cloud
Scaleway Generative APIs|https://api.scaleway.ai/v1|cloud
OVHcloud AI Endpoints|https://oai.endpoints.kepler.ai.cloud.ovh.net/v1|cloud
IONOS AI Model Hub|https://openai.inference.de-txl.ionos.com/v1|cloud
Gcore Everywhere Inference||cloud
STACKIT AI Model Serving||cloud
Telekom AI Foundation Services||cloud
Infomaniak AI||cloud
Exoscale||cloud
Regolo.ai|https://api.regolo.ai/v1|cloud
Alibaba Cloud Model Studio|https://dashscope-intl.aliyuncs.com/compatible-mode/v1|cloud
Tencent Cloud International||cloud
Huawei Cloud ModelArts||cloud
BytePlus ModelArk|https://ark.ap-southeast.bytepluses.com/api/v3|cloud
Yandex Cloud AI Studio|https://llm.api.cloud.yandex.net/v1|cloud
Sber GigaChat||cloud
Akamai Cloud Inference||cloud
Linode||cloud
Rackspace AI||cloud
Hetzner (self-host)||cloud
Civo||cloud
Vultr Serverless Inference|https://api.vultrinference.com/v1|cloud
Lambda Cloud||cloud
SAP AI Core||cloud
Salesforce Einstein||cloud
ServiceNow Now Assist||cloud
DashScope (China)|https://dashscope.aliyuncs.com/compatible-mode/v1|china
Qwen (Alibaba)|https://dashscope.aliyuncs.com/compatible-mode/v1|china
Moonshot (China)|https://api.moonshot.cn/v1|china
Zhipu BigModel|https://open.bigmodel.cn/api/paas/v4|china
MiniMax (China)|https://api.minimaxi.com/v1|china
Tencent Hunyuan|https://api.hunyuan.cloud.tencent.com/v1|china
Baidu Qianfan (ERNIE)|https://qianfan.baidubce.com/v2|china
Volcengine Ark (Doubao)|https://ark.cn-beijing.volces.com/api/v3|china
SiliconFlow|https://api.siliconflow.cn/v1|china
SiliconFlow International|https://api.siliconflow.com/v1|china
StepFun|https://api.stepfun.com/v1|china
Baichuan|https://api.baichuan-ai.com/v1|china
01.AI Yi|https://api.lingyiwanwu.com/v1|china
iFlytek Spark|https://spark-api-open.xf-yun.com/v1|china
Infini-AI|https://cloud.infini-ai.com/maas/v1|china
PPIO|https://api.ppinfra.com/v3/openai|china
ModelScope|https://api-inference.modelscope.cn/v1|china
Gitee AI|https://ai.gitee.com/v1|china
Qiniu AI|https://api.qnaigc.com/v1|china
Meituan LongCat|https://api.longcat.chat/openai/v1|china
360 Zhinao|https://api.360.cn/v1|china
SenseNova||china
Xiaomi MiMo||china
Ant Ling||china
JD Cloud||china
UCloud||china
Kuaishou KAT||china
Huawei Pangu||china
Tencent Yuanbao||china
DeepSeek (China)|https://api.deepseek.com|china
Sarvam AI|https://api.sarvam.ai/v1|regional
Krutrim|https://cloud.olakrutrim.com/v1|regional
Naver HyperCLOVA X||regional
Kakao Kanana||regional
LG EXAONE||regional
Upstage (Korea)|https://api.upstage.ai/v1|regional
ELYZA||regional
PLaMo (Preferred Networks)||regional
Rakuten AI||regional
SB Intuitions||regional
Aleph Alpha||regional
TII Falcon||regional
G42 Jais||regional
Mistral (EU)|https://api.mistral.ai/v1|regional
Swiss AI Apertus||regional
Silo AI (Poro)||regional
AI Sweden (GPT-SW3)||regional
LightOn||regional
Velvet (Almawave)||regional
Fastweb MIA||regional
SEA-LION||regional
Typhoon (SCB 10X)|https://api.opentyphoon.ai/v1|regional
VinAI||regional
Zalo AI||regional
YandexGPT|https://llm.api.cloud.yandex.net/v1|regional
T-Bank T-Pro||regional
MTS AI||regional
Cotype (MTS)||regional
Vikhr||regional
Jais (Inception)||regional
Allam (SDAIA)||regional
Cohere Aya|https://api.cohere.ai/compatibility/v1|regional
Ollama|http://localhost:11434/v1|local
LM Studio|http://localhost:1234/v1|local
llama.cpp server|http://localhost:8080/v1|local
vLLM|http://localhost:8000/v1|local
SGLang|http://localhost:30000/v1|local
LocalAI|http://localhost:8080/v1|local
Jan|http://localhost:1337/v1|local
KoboldCpp|http://localhost:5001/v1|local
text-generation-webui|http://localhost:5000/v1|local
TabbyAPI|http://localhost:5000/v1|local
Hugging Face TGI|http://localhost:8080/v1|local
GPT4All|http://localhost:4891/v1|local
Llamafile|http://localhost:8080/v1|local
Msty|http://localhost:10000/v1|local
Lemonade Server|http://localhost:8000/api/v1|local
MLX LM server|http://localhost:8080/v1|local
Xinference|http://localhost:9997/v1|local
OpenLLM (BentoML)|http://localhost:3000/v1|local
Aphrodite Engine|http://localhost:2242/v1|local
LMDeploy|http://localhost:23333/v1|local
FastChat|http://localhost:8000/v1|local
TensorRT-LLM (Triton)|http://localhost:8000/v1|local
NVIDIA NIM (local)|http://localhost:8000/v1|local
AnythingLLM|http://localhost:3001/api/v1/openai|local
Open WebUI|http://localhost:3000/api|local
Exo|http://localhost:52415/v1|local
Mistral.rs|http://localhost:1234/v1|local
ExLlamaV2 (TabbyAPI)|http://localhost:5000/v1|local
Nexa SDK|http://localhost:8000/v1|local
Ramalama|http://localhost:8080/v1|local
Docker Model Runner|http://localhost:12434/engines/v1|local
Podman AI Lab||local
Foundry Local (Microsoft)||local
Ollama (LAN)|http://192.168.1.10:11434/v1|local
llama-swap|http://localhost:8080/v1|local
Koboldcpp ROCm|http://localhost:5001/v1|local
Intel IPEX-LLM|http://localhost:11434/v1|local
OpenVINO Model Server|http://localhost:8000/v3|local
CTranslate2 server||local
Petals||local
LiteLLM Proxy|http://localhost:4000/v1|gateway
Portkey|https://api.portkey.ai/v1|gateway
Helicone|https://oai.helicone.ai/v1|gateway
Kong AI Gateway||gateway
Apache APISIX AI||gateway
Envoy AI Gateway||gateway
Gloo AI Gateway||gateway
MLflow AI Gateway||gateway
TrueFoundry AI Gateway||gateway
Bifrost (Maxim)|http://localhost:8080/v1|gateway
Langfuse||gateway
Keywords AI|https://api.keywordsai.co/api|gateway
OpenPipe|https://api.openpipe.ai/api/v1|gateway
Javelin||gateway
Arch Gateway||gateway
Pomerium||gateway
Cloudflare AI Gateway (OpenAI)||gateway
Azure API Management||gateway
AWS API Gateway||gateway
One API|http://localhost:3000/v1|gateway
New API|http://localhost:3000/v1|gateway
Veloera|http://localhost:3000/v1|gateway
Done Hub|http://localhost:3000/v1|gateway
Uni API|http://localhost:8000/v1|gateway
Claude Code Router|http://localhost:3456/v1|gateway
CLIProxyAPI|http://localhost:8317/v1|gateway
Gemini CLI Proxy||gateway
Copilot API Proxy|http://localhost:4141/v1|gateway
Codestral|https://codestral.mistral.ai/v1|specialized
Mistral Codestral Embed|https://api.mistral.ai/v1|specialized
Jina AI|https://api.jina.ai/v1|specialized
Voyage AI|https://api.voyageai.com/v1|specialized
Nomic Atlas||specialized
Mixedbread|https://api.mixedbread.com/v1|specialized
Cohere Embed|https://api.cohere.ai/compatibility/v1|specialized
Exa|https://api.exa.ai|specialized
Perplexity Sonar|https://api.perplexity.ai|specialized
Tavily||specialized
Brave Search AI||specialized
Kagi FastGPT||specialized
Deepgram||specialized
AssemblyAI||specialized
ElevenLabs||specialized
OpenAI Realtime|https://api.openai.com/v1|specialized
Whisper (local)|http://localhost:9000/v1|specialized
Speaches|http://localhost:8000/v1|specialized
Kokoro FastAPI|http://localhost:8880/v1|specialized
Stability Image||specialized
Black Forest Labs||specialized
Ideogram||specialized
Recraft||specialized
Leonardo AI||specialized
Runway||specialized
Luma AI||specialized
Pika||specialized
Suno||specialized
Udio||specialized
Cartesia||specialized
PlayHT||specialized
Rime||specialized
Gladia||specialized
Speechmatics||specialized
Rev AI||specialized
Azure Speech||specialized
Google Speech||specialized
Amazon Transcribe||specialized
Infinity Embeddings|http://localhost:7997|specialized
Text Embeddings Inference|http://localhost:8080/v1|specialized
Unstructured||specialized
LlamaParse||specialized
Reducto||specialized
Firecrawl||specialized
Jina Reader|https://r.jina.ai|specialized
Bria||specialized
Hive AI||specialized
Writer Palmyra Med|https://api.writer.com/v1|specialized
Harvey||specialized
Hippocratic AI||specialized
Bloomberg GPT||specialized
FinGPT||specialized
Mathstral|https://api.mistral.ai/v1|specialized
Qwen Coder (DashScope)|https://dashscope-intl.aliyuncs.com/compatible-mode/v1|specialized
DeepSeek Coder|https://api.deepseek.com/v1|specialized
Tabnine||specialized
Codeium||specialized
Sourcegraph Cody||specialized
Supermaven||specialized
Poolside||specialized
Magic.dev||specialized
Augment Code||specialized
GitHub Copilot||specialized
Amazon Q Developer||specialized
JetBrains AI||specialized
Cursor||specialized
Windsurf||specialized
Kiro||specialized
Gemini Code Assist||specialized
Claude Code||specialized
OpenAI Codex|https://api.openai.com/v1|specialized
Grok Code|https://api.x.ai/v1|specialized
Devstral|https://api.mistral.ai/v1|specialized
Kimi K2 (Coding)|https://api.moonshot.ai/v1|specialized
GLM Coding Plan|https://api.z.ai/api/coding/paas/v4|specialized
MiniMax M2 (Coding)|https://api.minimax.io/v1|specialized
`;

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const PROVIDER_CATALOG: CatalogProvider[] = (() => {
  const seen = new Set<string>();
  const out: CatalogProvider[] = [];
  for (const line of RAW.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [name, baseUrl = "", category = "inference", format = ""] = trimmed.split("|");
    let id = slug(name) || `provider-${out.length}`;
    while (seen.has(id)) id = `${id}-x`;
    seen.add(id);
    out.push({
      id,
      name,
      baseUrl,
      category: category as CatalogCategory,
      type: (format || "openai-compat") as AIProvider["type"],
    });
  }
  return out;
})();
