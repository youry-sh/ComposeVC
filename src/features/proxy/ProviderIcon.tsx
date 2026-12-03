/** Provider brand icons (OmniRoute assets + Grok/X + Antigravity) */
const PROVIDER_ICONS: Record<string, string> = {
  openai: "./logo/providers/openai.png",
  openrouter: "./logo/providers/openrouter.svg",
  zai: "./logo/providers/zai.svg",
  deepseek: "./logo/providers/deepseek.svg",
  grok: "./logo/providers/grok.svg",
  antigravity: "./logo/providers/antigravity.svg",
  "gemini-cli": "./logo/providers/gemini-cli.svg",
  "google-ai-studio": "./logo/providers/google-ai-studio.svg",
  "claude-code": "./logo/providers/claude-code.svg",
  anthropic: "./logo/providers/anthropic.svg",
  perplexity: "./logo/providers/perplexity.svg",
  nous: "./logo/providers/nous.svg",
  kiro: "./logo/providers/kiro.svg",
  "github-copilot": "./logo/providers/github-copilot.svg",
  windsurf: "./logo/providers/windsurf.svg",
  cursor: "./logo/providers/cursor.svg",
  codebuddy: "./logo/providers/codebuddy.svg",
  "codebuddy-cn": "./logo/providers/codebuddy-cn.svg",
  qoder: "./logo/providers/qoder.svg",
  qauth: "./logo/providers/cline.svg",
  puter: "./logo/providers/puter.svg",
  "opencode-go": "./logo/providers/opencode-go.svg",
  opencode: "./logo/providers/opencode.svg",
  // Curated API pack (electron/proxy/providers/apiPack.cjs)
  mistral: "./logo/providers/mistral.svg",
  groq: "./logo/providers/groq.svg",
  together: "./logo/providers/together.svg",
  fireworks: "./logo/providers/fireworks.svg",
  deepinfra: "./logo/providers/deepinfra.svg",
  cerebras: "./logo/providers/cerebras.svg",
  sambanova: "./logo/providers/sambanova.svg",
  ai21: "./logo/providers/ai21.svg",
  cohere: "./logo/providers/cohere.svg",
  nebius: "./logo/providers/nebius.svg",
  novita: "./logo/providers/novita.svg",
  hyperbolic: "./logo/providers/hyperbolic.svg",
  lambda: "./logo/providers/lambda.svg",
  anyscale: "./logo/providers/anyscale.svg",
  "github-models": "./logo/providers/github-models.svg",
  huggingface: "./logo/providers/huggingface.svg",
  nvidia: "./logo/providers/nvidia.svg",
  arcee: "./logo/providers/arcee.svg",
  reka: "./logo/providers/reka.svg",
  inception: "./logo/providers/inception.svg",
  poe: "./logo/providers/poe.svg",
  aimlapi: "./logo/providers/aimlapi.svg",
  friendli: "./logo/providers/friendli.svg",
  kluster: "./logo/providers/kluster.svg",
  targon: "./logo/providers/targon.svg",
  chutes: "./logo/providers/chutes.svg",
  featherless: "./logo/providers/featherless.svg",
  pollinations: "./logo/providers/pollinations.svg",
  moonshot: "./logo/providers/moonshot.svg",
  minimax: "./logo/providers/minimax.svg",
  yi: "./logo/providers/yi.svg",
  baichuan: "./logo/providers/baichuan.svg",
  stepfun: "./logo/providers/stepfun.svg",
  upstage: "./logo/providers/upstage.svg",
  sensenova: "./logo/providers/sensenova.svg",
  siliconflow: "./logo/providers/siliconflow.svg",
  ppio: "./logo/providers/ppio.svg",
  qwen: "./logo/providers/qwen.svg",
  wenxin: "./logo/providers/wenxin.svg",
  hunyuan: "./logo/providers/hunyuan.svg",
  doubao: "./logo/providers/doubao.svg",
  spark: "./logo/providers/spark.svg",
  chatglm: "./logo/providers/chatglm.svg",
  ollama: "./logo/providers/ollama.svg",
  lmstudio: "./logo/providers/lmstudio.svg",
  vllm: "./logo/providers/vllm.svg",
};

export function ProviderIcon({
  id,
  name,
  size = 28,
  className = "",
  custom = false,
}: {
  id: string;
  name?: string;
  size?: number;
  className?: string;
  custom?: boolean;
}) {
  const brandTone = ["kiro", "perplexity", "antigravity", "gemini-cli"].includes(id)
    ? `proxy-brand-${id}`
    : "";

  // User-defined providers always use the shared "Custom" badge (name shown next to it)
  if (custom) {
    return (
      <div
        className={`proxy-provider-icon proxy-provider-icon-custom text-ink-800 ${className}`}
        style={{
          width: size,
          height: size,
        }}
        title={name || "Custom"}
      >
        <svg width={Math.max(16, size * 0.52)} height={Math.max(16, size * 0.52)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M8.5 8.5h7v7h-7z" stroke="currentColor" strokeWidth="1.7" />
          <path d="M5 5h3.5M15.5 5H19M5 19h3.5M15.5 19H19M5 5v3.5M19 5v3.5M5 15.5V19M19 15.5V19" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      </div>
    );
  }
  if (id === "opencode" || id === "opencode-go") {
    return (
      <div
        className={`proxy-provider-icon text-ink-800 ${className}`}
        style={{ width: size, height: size }}
        title={name || id}
      >
        <svg width={Math.max(18, size * 0.62)} height={Math.max(18, size * 0.62)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          {id === "opencode" ? (
            <path d="M8.4 17.4h10.8V21H4.8v-7.2h3.6v3.6Zm7.2-7.2v3.6H8.4v-3.6h7.2Zm3.6 0h-3.6V6.6H4.8V3h14.4v7.2Z" fill="currentColor" />
          ) : (
            <path d="M19.4 21H5V3h14.4v3.6H8.6v10.8h7.2v-3.6h-3.6v-3.6h7.2V21Z" fill="currentColor" />
          )}
        </svg>
      </div>
    );
  }
  const src = PROVIDER_ICONS[id];
  if (src) {
    return (
      <img
        src={src}
        alt={name || id}
        width={size}
        height={size}
        className={`proxy-provider-logo rounded-md object-contain flex-shrink-0 ${brandTone} ${className}`}
        draggable={false}
      />
    );
  }
  const letter = (name || id || "?").slice(0, 2).toUpperCase();
  return (
    <div
      className={`rounded-md bg-ink-100 text-ink-700 grid place-items-center font-medium flex-shrink-0 ${className}`}
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.36) }}
    >
      {letter}
    </div>
  );
}
