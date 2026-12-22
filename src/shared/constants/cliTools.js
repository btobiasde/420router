// MITM Tools - IDE tools intercepted via MITM proxy
export const MITM_TOOLS = {
  antigravity: {
    id: "antigravity",
    name: "Antigravity",
    image: "/providers/antigravity.png",
    color: "#4285F4",
    description: "Google Antigravity IDE with MITM",
    configType: "mitm",
    mitmDomain: "daily-cloudcode-pa.googleapis.com",
    modelAliases: ["gemini-3.8-flash-high", "gemini-3.8-flash-medium", "gemini-3.8-flash-low", "gemini-3.7-flash-high", "gemini-3.7-flash-medium", "gemini-3.7-flash-low", "gemini-3.6-flash-high", "gemini-3.6-flash-medium", "gemini-3.6-flash-low", "gemini-3.1-pro-high", "gemini-3.1-pro-low", "gemini-pro-agent", "claude-sonnet-5-5", "claude-sonnet-5-5-low", "claude-sonnet-5-5-medium", "claude-sonnet-5-5-high", "claude-opus-5-5", "claude-opus-5-5-low", "claude-opus-5-5-medium", "claude-opus-5-5-high", "claude-sonnet-4-6", "claude-opus-4-6-thinking", "gpt-oss-120b-medium"],
    defaultModels: [
      { id: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)", alias: "gemini-3.8-flash-high" },
      { id: "gemini-3.8-flash-medium", name: "Gemini 3.8 Flash (Medium) / Default", alias: "gemini-3.8-flash-medium", mandatory: true },
      { id: "gemini-3.8-flash-low", name: "Gemini 3.8 Flash (Low)", alias: "gemini-3.8-flash-low" },
      { id: "gemini-3.7-flash-high", name: "Gemini 3.7 Flash (High)", alias: "gemini-3.7-flash-high" },
      { id: "gemini-3.7-flash-medium", name: "Gemini 3.7 Flash (Medium)", alias: "gemini-3.7-flash-medium" },
      { id: "gemini-3.7-flash-low", name: "Gemini 3.7 Flash (Low)", alias: "gemini-3.7-flash-low" },
      { id: "gemini-3.6-flash-high", name: "Gemini 3.6 Flash (High)", alias: "gemini-3.6-flash-high" },
      { id: "gemini-3.6-flash-medium", name: "Gemini 3.6 Flash (Medium)", alias: "gemini-3.6-flash-medium" },
      { id: "gemini-3.6-flash-low", name: "Gemini 3.6 Flash (Low)", alias: "gemini-3.6-flash-low" },
      { id: "gemini-3.1-pro-high", name: "Gemini 3.1 Pro (High)", alias: "gemini-3.1-pro-high" },
      { id: "gemini-3.1-pro-low", name: "Gemini 3.1 Pro (Low)", alias: "gemini-3.1-pro-low" },
      { id: "gemini-pro-agent", name: "Gemini 3.1 Pro (High) / Legacy", alias: "gemini-pro-agent" },
      { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5 (Thinking)", alias: "claude-sonnet-5-5" },
      { id: "claude-sonnet-5-5-low", name: "Claude Sonnet 5.5 (Low)", alias: "claude-sonnet-5-5-low" },
      { id: "claude-sonnet-5-5-medium", name: "Claude Sonnet 5.5 (Medium)", alias: "claude-sonnet-5-5-medium" },
      { id: "claude-sonnet-5-5-high", name: "Claude Sonnet 5.5 (High)", alias: "claude-sonnet-5-5-high" },
      { id: "claude-opus-5-5", name: "Claude Opus 5.5 (Thinking)", alias: "claude-opus-5-5" },
      { id: "claude-opus-5-5-low", name: "Claude Opus 5.5 (Low)", alias: "claude-opus-5-5-low" },
      { id: "claude-opus-5-5-medium", name: "Claude Opus 5.5 (Medium)", alias: "claude-opus-5-5-medium" },
      { id: "claude-opus-5-5-high", name: "Claude Opus 5.5 (High)", alias: "claude-opus-5-5-high" },
      { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6 (Thinking)", alias: "claude-sonnet-4-6" },
      { id: "claude-opus-4-6-thinking", name: "Claude Opus 4.6 (Thinking)", alias: "claude-opus-4-6-thinking" },
      { id: "gpt-oss-120b-medium", name: "GPT-OSS 120B (Medium)", alias: "gpt-oss-120b-medium" },
    ],
  },
  kiro: {
    id: "kiro",
    name: "Kiro",
    image: "/providers/kiro.png",
    color: "#FF6B00",
    description: "Kiro IDE with MITM",
    configType: "mitm",
    mitmDomain: "runtime.us-east-1.kiro.dev",
    defaultModels: [
      // Kiro's agent/"vibe" mode sends modelId "auto" for the main turn and "simple-task"
      // for background sub-tasks (verified via MITM request dump of generateAssistantResponse).
      // Both need a mappable slot - otherwise getMappedModel returns null and the chat call
      // is passed through to AWS instead of being routed to the chosen provider.
      { id: "auto", name: "Auto (Kiro Agent)", alias: "auto" },
      { id: "claude-sonnet-5", name: "Claude Sonnet 5", alias: "claude-sonnet-5" },
      { id: "claude-sonnet-4.5", name: "Claude Sonnet 4.5", alias: "claude-sonnet-4.5" },
      { id: "claude-sonnet-4", name: "Claude Sonnet 4", alias: "claude-sonnet-4" },
      { id: "claude-haiku-4.5", name: "Claude Haiku 4.5", alias: "claude-haiku-4.5" },
      { id: "deepseek-3.2", name: "DeepSeek 3.2", alias: "deepseek-3.2" },
      { id: "minimax-m2.1", name: "MiniMax M2.1", alias: "minimax-m2.1" },
      { id: "gpt-5.6-sol", name: "GPT 5.6 Sol", alias: "gpt-5.6-sol", contextLength: 272000, rateMultiplier: 2.4 },
      { id: "gpt-5.6-terra", name: "GPT 5.6 Terra", alias: "gpt-5.6-terra", contextLength: 272000, rateMultiplier: 1.2 },
      { id: "gpt-5.6-luna", name: "GPT 5.6 Luna", alias: "gpt-5.6-luna", contextLength: 272000, rateMultiplier: 0.6 },
      { id: "simple-task", name: "Qwen3 Coder Next", alias: "simple-task" },
    ],
  },
  // cursor: {
  //   id: "cursor",
  //   name: "Cursor",
  //   image: "/providers/cursor.png",
  //   color: "#000000",
  //   description: "Cursor IDE with MITM",
  //   configType: "mitm",
  //   mitmDomain: "api2.cursor.sh",
  //   defaultModels: [
  //     { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", alias: "claude-sonnet-4-5" },
  //     { id: "claude-opus-4", name: "Claude Opus 4", alias: "claude-opus-4" },
  //     { id: "gpt-4o", name: "GPT-4o", alias: "gpt-4o" },
  //   ],
  // },
};

// CLI Tools configuration
export const CLI_TOOLS = {
  claude: {
    id: "claude",
    name: "Claude Code",
    image: "/providers/claude.png",
    color: "#D97757",
    description: "Anthropic Claude Code CLI",
    configType: "env",
    docsUrl: "https://docs.anthropic.com/en/docs/claude-code/settings",
    envVars: {
      baseUrl: "ANTHROPIC_BASE_URL",
      model: "ANTHROPIC_MODEL",
      opusModel: "ANTHROPIC_DEFAULT_OPUS_MODEL",
      sonnetModel: "ANTHROPIC_DEFAULT_SONNET_MODEL",
      fableModel: "ANTHROPIC_DEFAULT_FABLE_MODEL",
      haikuModel: "ANTHROPIC_DEFAULT_HAIKU_MODEL",
    },
    modelAliases: ["default", "sonnet", "opus", "fable", "haiku", "opusplan"],
    settingsFile: "~/.claude/settings.json",
    defaultModels: [
      { id: "fable", name: "Claude Fable", alias: "fable", envKey: "ANTHROPIC_DEFAULT_FABLE_MODEL", defaultValue: "cc/claude-fable-5" },
      { id: "opus", name: "Claude Opus", alias: "opus", envKey: "ANTHROPIC_DEFAULT_OPUS_MODEL", defaultValue: "cc/claude-opus-5" },
      { id: "sonnet", name: "Claude Sonnet", alias: "sonnet", envKey: "ANTHROPIC_DEFAULT_SONNET_MODEL", defaultValue: "cc/claude-sonnet-5" },
      { id: "haiku", name: "Claude Haiku", alias: "haiku", envKey: "ANTHROPIC_DEFAULT_HAIKU_MODEL", defaultValue: "cc/claude-sonnet-5" },
    ],
    guide: {
      notes: [
        { type: "info", text: "420router speaks the Anthropic Messages API, so Claude Code can connect directly. Apply writes these variables into ~/.claude/settings.json on this 420router host." },
        { type: "warning", text: "On a remote 420router host, choose Manual Config and paste the settings.json block on the machine that runs Claude Code." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Claude Code",
          desc: "macOS, Linux and WSL:",
          value: "curl -fsSL https://claude.ai/install.sh | bash",
        },
        {
          step: 2,
          title: "Or update through npm",
          desc: "With Node.js 18 or newer installed:",
          value: "npm install -g @anthropic-ai/claude-code",
        },
        {
          step: 3,
          title: "Point Claude Code at 420router",
          desc: "Settings → Show Apply at the end of this card, or set the variables in ~/.claude/settings.json. ANTHROPIC_AUTH_TOKEN is your 420router API key.",
          values: [
            "ANTHROPIC_BASE_URL={{baseUrl}}",
            "ANTHROPIC_AUTH_TOKEN={{apiKey}}",
            "ANTHROPIC_DEFAULT_SONNET_MODEL={{model}}",
          ],
        },
        {
          step: 4,
          title: "Start Claude Code",
          desc: "Run claude -p /status (inside Claude Code) to confirm the API key and endpoint. The 420router session also shows up in Claude Code's /status output.",
          value: "claude",
        },
      ],
      codeBlock: {
        language: "json",
        title: "~/.claude/settings.json",
        code: `{
  "hasCompletedOnboarding": true,
  "env": {
    "ANTHROPIC_BASE_URL": "{{baseUrl}}",
    "ANTHROPIC_AUTH_TOKEN": "{{apiKey}}",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "{{model}}",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL": "{{haikuModel}}"
  }
}`,
      },
      docsUrl: "https://docs.anthropic.com/en/docs/claude-code/settings",
    },
  },
  codex: {
    id: "codex",
    name: "OpenAI Codex CLI / App",
    image: "/providers/codex.png",
    color: "#10A37F",
    description: "OpenAI Codex CLI",
    docsUrl: "https://developers.openai.com/codex/config-reference",
    configType: "custom",
    guide: {
      notes: [
        { type: "info", text: "420router implements the Responses API (/v1/responses) used by Codex, so no extra protocol is needed." },
        { type: "warning", text: "On a remote 420router host, choose Manual Config and paste the block into ~/.codex/config.toml on the machine that runs Codex." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Codex CLI",
          desc: "With Node.js 22 or newer installed:",
          value: "npm install -g @openai/codex",
        },
        {
          step: 2,
          title: "Point Codex at 420router",
          desc: "Press Apply at the end of this card to write ~/.codex/config.toml, or paste the block from Manual Config. The model provider is named 9router for compatibility with existing configs.",
          values: [
            "base_url = {{baseUrl}}",
            "# Authorization: Bearer {{apiKey}}",
          ],
        },
        {
          step: 3,
          title: "Start Codex",
          desc: "Run codex to use the routed model. Sign in with ChatGPT or an OpenAI API key is not needed while model_provider points at 420router.",
          value: "codex",
        },
      ],
      codeBlock: {
        language: "toml",
        title: "~/.codex/config.toml",
        code: `model = "{{model}}"
model_provider = "9router"

[model_providers.9router]
name = "420router"
base_url = "{{baseUrl}}"
wire_api = "responses"

[model_providers.9router.http_headers]
Authorization = "Bearer {{apiKey}}"

[agents]
default_subagent_model = "{{model}}"`,
      },
      docsUrl: "https://developers.openai.com/codex/config-reference",
    },
  },
  openclaw: {
    id: "openclaw",
    name: "Open Claw",
    image: "/providers/openclaw.png",
    color: "#FF6B35",
    description: "Open Claw AI Assistant",
    docsUrl: "https://docs.openclaw.ai",
    configType: "custom",
    guide: {
      notes: [
        { type: "info", text: "Open Claw keeps its providers in ~/.openclaw/openclaw.json under models.providers. 420router adds an OpenAI-compatible provider named 9router." },
        { type: "warning", text: "On a remote 420router host, choose Manual Config and paste the provider block into openclaw.json on the machine that runs Open Claw." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Open Claw",
          desc: "Install the CLI with the official installer:",
          value: "curl -fsSL https://openclaw.ai/install.sh | bash",
        },
        {
          step: 2,
          title: "Point Open Claw at 420router",
          desc: "Press Apply at the end of this card to write the provider, or paste the block from Manual Config and pick a default model.",
          values: [
            "baseUrl: {{baseUrl}}",
            "apiKey: {{apiKey}}",
          ],
        },
        {
          step: 3,
          title: "Start Open Claw",
          desc: "Run openclaw and select a 9router model, or set it as the default with /model.",
          value: "openclaw",
        },
      ],
      codeBlock: {
        language: "json",
        title: "~/.openclaw/openclaw.json",
        code: `{
  "models": {
    "providers": {
      "9router": {
        "baseUrl": "{{baseUrl}}",
        "apiKey": "{{apiKey}}",
        "api": "openai-completions",
        "models": [{ "id": "{{model}}", "name": "{{model}}" }]
      }
    }
  }
}`,
      },
      docsUrl: "https://docs.openclaw.ai",
    },
  },
  grok: {
    id: "grok",
    name: "Grok CLI",
    image: "/providers/xai.png",
    color: "#1DA1F2",
    description: "xAI Grok CLI - OpenAI-compatible via 420router",
    docsUrl: "https://docs.x.ai/docs",
    configType: "custom",
    defaultCommand: "grok",
    settingsFile: "~/.grok/config.toml",
    notes: [
      { type: "info", text: "Writes [model.9router] into ~/.grok/config.toml and sets it as the default model. Grok then talks to 420router instead of api.x.ai." },
      { type: "warning", text: "On a remote 420router host, use Manual Config and paste the block into ~/.grok/config.toml on the machine that runs grok." },
    ],
    defaultModels: [
      { id: "xai/grok-4", name: "Grok 4", alias: "xai/grok-4", defaultValue: "xai/grok-4" },
      { id: "xai/grok-code-fast-1", name: "Grok Code Fast", alias: "xai/grok-code-fast-1", defaultValue: "xai/grok-code-fast-1" },
      { id: "cx/gpt-5.6-sol", name: "Codex GPT 5.6 Sol", alias: "cx/gpt-5.6-sol", defaultValue: "cx/gpt-5.6-sol" },
    ],
    guide: {
      notes: [
        { type: "info", text: "420router writes a [model.9router] block into ~/.grok/config.toml with the base URL, key and model." },
        { type: "warning", text: "Config path: Linux/macOS ~/.grok/config.toml • Windows %USERPROFILE%\\.grok\\config.toml" },
      ],
      steps: [
        {
          step: 1,
          title: "Install Grok CLI",
          desc: "Install the official xAI CLI:",
          value: "curl -fsSL https://x.ai/cli/install.sh | bash",
        },
        {
          step: 2,
          title: "Point Grok at 420router",
          desc: "Press Apply at the end of this card, or paste the block from Manual Config into ~/.grok/config.toml. Then run grok --model 9router, or /model 9router inside a session.",
          values: [
            "base_url = {{baseUrl}}",
            "{{apiKey}}",
          ],
        },
        {
          step: 3,
          title: "Verify",
          desc: "Check that the CLI is installed:",
          value: "grok --version",
        },
      ],
      codeBlock: {
        language: "toml",
        title: "~/.grok/config.toml",
        code: `[model.9router]
model = "{{model}}"
base_url = "{{baseUrl}}"
name = "420router"
description = "Routed via 420router gateway"
api_backend = "chat_completions"
api_key = "{{apiKey}}"`,
      },
      docsUrl: "https://docs.x.ai/docs",
    },
  },
  copilot: {
    id: "copilot",
    name: "GitHub Copilot",
    image: "/providers/copilot.png",
    color: "#1F6FEB",
    description: "GitHub Copilot in VS Code via 420router extension",
    configType: "guide",
    docsUrl: "https://marketplace.visualstudio.com/items?itemName=hotrungnhan.9router-for-github-copilot",
    notes: [
      { type: "info", text: "The 420router extension for VS Code adds 420router models to the Copilot Chat model picker and sends them to this server." },
      { type: "warning", text: "On a remote 420router host, paste the chatLanguageModels.json block from Manual Config on the machine that runs VS Code. Reload VS Code after applying." },
    ],
    guideSteps: [
      {
        step: 1,
        title: "Install the extension",
        desc: "In VS Code open Extensions (Ctrl+Shift+X or Cmd+Shift+X), search for '9Router for Github Copilot' and click Install.",
      },
      {
        step: 2,
        title: "Configure the server",
        desc: "Press Cmd+Shift+P (or Ctrl+Shift+P), run '9Router: Configure Server', then enter the Server URL and API Key:",
        value: "{{baseUrl}}",
        copyable: true,
      },
      {
        step: 3,
        title: "Select models in Copilot Chat",
        desc: "Open Copilot Chat, click the model picker at the bottom → 'Manage Models...' → check the 420router models to use.",
      },
    ],
    guide: {
      notes: [
        { type: "info", text: "Writes chatLanguageModels.json for the 420router extension (name 420router, vendor azure). Reload VS Code after applying for changes to take effect." },
        { type: "warning", text: "This configures the 420router model provider, not the built-in GitHub Copilot provider. Only files from chatLanguageModels.json are written, existing entries stay." },
      ],
      steps: [
        {
          step: 1,
          title: "Install the Copilot extension",
          desc: "Install the 420router extension for GitHub Copilot from the Visual Studio Marketplace:",
          value: "https://marketplace.visualstudio.com/items?itemName=hotrungnhan.9router-for-github-copilot",
          docsUrl: "https://marketplace.visualstudio.com/items?itemName=hotrungnhan.9router-for-github-copilot",
        },
        {
          step: 2,
          title: "Point the extension at 420router",
          desc: "Press Apply at the end of this card, or paste the JSON from Manual Config into chatLanguageModels.json. Paths: macOS ~/Library/Application Support/Code/User/chatLanguageModels.json • Windows %APPDATA%\\Code\\User\\chatLanguageModels.json • Linux ~/.config/Code/User/chatLanguageModels.json",
          values: [
            "{{baseUrl}}",
            "{{apiKey}}",
          ],
        },
        {
          step: 3,
          title: "Select models",
          desc: "Add at least one model, reload VS Code, then pick a 420router model in the Copilot Chat model picker.",
        },
      ],
      codeBlock: {
        language: "json",
        title: "Code/User/chatLanguageModels.json",
        code: `[{
  "name": "420router",
  "vendor": "azure",
  "apiKey": "{{apiKey}}",
  "models": [{
    "id": "{{model}}",
    "name": "{{model}}",
    "url": "{{baseUrl}}/chat/completions#models.ai.azure.com",
    "toolCalling": true,
    "vision": false,
    "maxInputTokens": 128000,
    "maxOutputTokens": 16000
  }]
}]`,
      },
    },
  },
  opencode: {
    id: "opencode",
    name: "OpenCode",
    image: "/providers/opencode.png",
    color: "#E87040",
    description: "OpenCode AI Terminal Assistant",
    docsUrl: "https://opencode.ai/docs/providers/",
    configType: "custom",
    notes: [
      { type: "info", text: "Writes ~/.config/opencode/opencode.json. Model ids with slashes (cc/claude-sonnet-5) are stored as dash keys (cc-claude-sonnet-5); 420router maps them back." },
      { type: "warning", text: "On a remote 420router host, use Manual Config and paste the block into opencode.json on the machine that runs opencode." },
    ],
    guide: {
      notes: [
        { type: "info", text: "OpenCode reads providers from ~/.config/opencode/opencode.json (Windows %USERPROFILE%\\.config\\opencode\\opencode.json). 420router registers as an OpenAI-compatible provider." },
        { type: "warning", text: "On a remote 420router host, choose Manual Config and paste the block into opencode.json on the machine that runs opencode." },
      ],
      steps: [
        {
          step: 1,
          title: "Install OpenCode",
          desc: "With Node.js 18 or newer installed:",
          value: "npm install -g opencode-ai",
        },
        {
          step: 2,
          title: "Point OpenCode at 420router",
          desc: "Press Apply at the end of this card to write ~/.config/opencode/opencode.json, or paste the block from Manual Config. Model ids keep their slash in `id`; OpenCode stores them under a dash key.",
          values: [
            "baseURL: {{baseUrl}}",
            "apiKey: {{apiKey}}",
          ],
        },
        {
          step: 3,
          title: "Start OpenCode",
          desc: "Run opencode and pick a 420router model, or pin it in the config with `model`.",
          value: "opencode",
        },
      ],
      codeBlock: {
        language: "json",
        title: "~/.config/opencode/opencode.json",
        code: `{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "9router": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "420router",
      "options": {
        "baseURL": "{{baseUrl}}",
        "apiKey": "{{apiKey}}"
      },
      "models": {
        "{{model}}": { "id": "{{model}}", "name": "{{model}}" }
      }
    }
  }
}`,
      },
      docsUrl: "https://opencode.ai/docs/providers/",
    },
  },
  cowork: {
    id: "cowork",
    name: "Claude Cowork",
    image: "/providers/claude.png",
    color: "#D97757",
    description: "Claude Desktop Cowork (third-party inference)",
    docsUrl: "https://claude.ai/download",
    configType: "custom",
    guide: {
      notes: [
        { type: "info", text: "Cowork uses a third-party inference gateway on the Claude Desktop machine. Apply writes the gateway settings into the Claude Desktop config on this 420router host." },
        { type: "warning", text: "On a remote 420router host, choose Manual Config and paste the gateway settings on the machine that runs Claude Desktop. The endpoint must be reachable from that machine." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Claude Desktop",
          desc: "Download Claude Desktop for macOS or Windows from claude.ai/download:",
          value: "https://claude.ai/download",
        },
        {
          step: 2,
          title: "Open third-party inference settings",
          desc: "In Claude Desktop open Help → Troubleshooting → Enable Developer mode, then Settings → Developer → Configure third-party inference.",
        },
        {
          step: 3,
          title: "Enter gateway details",
          desc: "Choose Apply at the end of this card (writes the config on this host), or paste the values from Manual Config. Pick at least one model and optional MCP plugins.",
          values: [
            "inferenceGatewayBaseUrl: {{baseUrl}}",
            "apiKey: {{apiKey}}",
          ],
        },
        {
          step: 4,
          title: "Restart Claude Desktop",
          desc: "Quit and reopen Claude Desktop, then start a Cowork session and select the 420router model.",
        },
      ],
      docsUrl: "https://claude.ai/download",
    },
  },
  hermes: {
    id: "hermes",
    name: "Hermes Agent",
    image: "/providers/hermes.png",
    color: "#8B5CF6",
    description: "Nous Research self-improving AI agent",
    docsUrl: "https://github.com/NousResearch/hermes-agent",
    configType: "custom",
    // Model slots Hermes supports besides the default ("model:" block).
    // "default" is not listed - the card renders it as the main model picker.
    // Mirrors the "auxiliary" defaults in hermes_cli/config_defaults.py (Hermes 0.21.5):
    // web_extract/session_search no longer call an LLM (their leftover blocks are ignored,
    // so exposing them only invites dead config), MoA slots are preset-driven and not listed.
    roles: [
      { id: "delegation", label: "Delegation (subagents)" },
      { id: "vision", label: "Vision" },
      { id: "compression", label: "Compression" },
      { id: "title_generation", label: "Title Generation" },
      { id: "approval", label: "Approval" },
      { id: "skills_hub", label: "Skills Hub" },
      { id: "mcp", label: "MCP" },
      { id: "review", label: "Review (/review subagent)" },
      { id: "memory_query_rewrite", label: "Memory Query Rewrite" },
      { id: "background_review", label: "Background Review" },
      { id: "curator", label: "Curator" },
      { id: "monitor", label: "Monitor" },
      { id: "tts_audio_tags", label: "TTS Audio Tags" },
      { id: "triage_specifier", label: "Triage Specifier" },
      { id: "kanban_decomposer", label: "Kanban Decomposer" },
      { id: "profile_describer", label: "Profile Describer" },
      { id: "goal_judge", label: "Goal Judge" },
    ],
    guide: {
      notes: [
        { type: "info", text: "Hermes reads model, delegation and auxiliary roles from ~/.hermes/config.yaml. 420router writes an OpenAI-compatible custom provider block without touching your other settings." },
        { type: "warning", text: "On a remote 420router host, choose Manual Config and paste the provider block into config.yaml on the machine that runs Hermes. Config path: Linux/macOS ~/.hermes/config.yaml • Windows %USERPROFILE%\\.hermes\\config.yaml" },
      ],
      steps: [
        {
          step: 1,
          title: "Install Hermes Agent",
          desc: "Run the official installer:",
          value: "curl -fsSL https://raw.githubusercontent.com/NousResearch/hermes-agent/main/scripts/install.sh | bash",
        },
        {
          step: 2,
          title: "Point Hermes at 420router",
          desc: "Press Apply at the end of this card to write the provider block, or paste the block from Manual Config. Optional roles can use their own model.",
          values: [
            "base_url: {{baseUrl}}",
            "api_key: {{apiKey}}",
            "model: {{model}}",
          ],
        },
        {
          step: 3,
          title: "Start Hermes",
          desc: "Run hermes. The model picker shows the 420router models under the custom provider.",
          value: "hermes",
        },
      ],
      codeBlock: {
        language: "yaml",
        title: "~/.hermes/config.yaml",
        code: `model:
  provider: custom
  base_url: "{{baseUrl}}"
  api_key: "{{apiKey}}"
  model: "{{model}}"`,
      },
      docsUrl: "https://github.com/NousResearch/hermes-agent",
    },
  },
  droid: {
    id: "droid",
    name: "Factory Droid",
    image: "/providers/droid.png",
    color: "#00D4FF",
    description: "Factory Droid AI Assistant",
    docsUrl: "https://docs.factory.ai/cli/getting-started/quickstart",
    configType: "custom",
    guide: {
      notes: [
        { type: "info", text: "420router registers as a custom model provider in ~/.factory/settings.json. Each model entry stores its own base URL and API key." },
        { type: "warning", text: "Config path: Linux/macOS ~/.factory/settings.json • Windows %USERPROFILE%\\.factory\\settings.json. On a remote 420router host, choose Manual Config." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Factory Droid",
          desc: "Run the official installer:",
          value: "curl -fsSL https://app.factory.ai/cli | sh",
        },
        {
          step: 2,
          title: "Point Droid at 420router",
          desc: "Press Apply at the end of this card, or paste the block from Manual Config into ~/.factory/settings.json. Add one or more models.",
          values: [
            "baseUrl: {{baseUrl}}",
            "apiKey: {{apiKey}}",
          ],
        },
        {
          step: 3,
          title: "Verify",
          desc: "Check that the CLI is installed, then pick a 420router model inside droid:",
          value: "droid --version",
        },
      ],
      codeBlock: {
        language: "json",
        title: "~/.factory/settings.json",
        code: `{
  "customModels": [
    {
      "model": "{{model}}",
      "id": "custom:9Router-0",
      "index": 0,
      "baseUrl": "{{baseUrl}}",
      "apiKey": "{{apiKey}}",
      "provider": "anthropic"
    }
  ]
}`,
      },
      docsUrl: "https://docs.factory.ai/cli/getting-started/quickstart",
    },
  },
  cursor: {
    id: "cursor",
    name: "Cursor",
    image: "/providers/cursor.png",
    color: "#000000",
    description: "Cursor AI Code Editor",
    docsUrl: "https://cursor.com/docs/models-and-ai",
    configType: "guide",
    requiresExternalUrl: true,
    notes: [
      { type: "warning", text: "Requires Cursor Pro. Cursor cannot use localhost - use this host's public HTTPS URL as the OpenAI base." },
      { type: "cloudCheck", text: "Cursor routes via its cloud, so a public 420router URL is required (this dashboard URL, Tunnel, or Cloud Endpoint)." },
      { type: "info", text: "In Cursor: Settings → Models → enable OpenAI API key → paste Base URL (…/v1) and a 420router API key. Add custom model cx/gpt-5.6-sol (Composer/auto/gpt-5.6-sol are remapped to Codex automatically)." },
    ],
    guideSteps: [
      { step: 1, title: "Open Settings", desc: "Go to Settings → Models" },
      { step: 2, title: "Enable OpenAI API", desc: "Enable \"OpenAI API key\" option" },
      { step: 3, title: "Base URL", value: "{{baseUrl}}", copyable: true },
      { step: 4, title: "API Key", type: "apiKeySelector" },
      { step: 5, title: "Add Custom Model", desc: "Click \"View All Model\" → \"Add Custom Model\"" },
      { step: 6, title: "Select Model", type: "modelSelector" },
    ],
    guide: {
      notes: [
        { type: "warning", text: "Requires Cursor Pro. Cursor cannot use localhost - use this host's public HTTPS URL as the OpenAI base." },
        { type: "cloudCheck", text: "Cursor routes via its cloud, so a public 420router URL is required (this dashboard URL, Tunnel, or Cloud Endpoint)." },
        { type: "info", text: "Composer, auto and gpt-5.6-sol are remapped to Codex automatically by 420router." },
      ],
      steps: [
        { step: 1, title: "Open Settings", desc: "Go to Settings → Models" },
        { step: 2, title: "Enable OpenAI API", desc: "Enable the \"OpenAI API key\" option" },
        { step: 3, title: "Base URL", value: "{{baseUrl}}", copyable: true },
        { step: 4, title: "API Key", type: "apiKeySelector" },
        { step: 5, title: "Add Custom Model", desc: "Click \"View All Model\" → \"Add Custom Model\" and enter a model id, for example cx/gpt-5.6-sol" },
        { step: 6, title: "Select Model", type: "modelSelector" },
      ],
    },
  },
  cline: {
    id: "cline",
    name: "Cline",
    image: "/providers/cline.png",
    color: "#5B9BD5",
    description: "Cline AI Coding Assistant",
    docsUrl: "https://docs.cline.bot/provider-config/openai-compatible",
    configType: "custom",
    guide: {
      notes: [
        { type: "info", text: "Cline uses the OpenAI Compatible provider type pointed at 420router. The configuration lives in the Cline settings panel." },
        { type: "warning", text: "Cline settings are not read from this host's disk. Copy the values with Manual Config and enter them in the Cline panel on the machine that runs VS Code." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Cline",
          desc: "Install the Cline extension in VS Code or install the CLI:",
          value: "npm install -g cline",
          docsUrl: "https://docs.cline.bot/",
        },
        {
          step: 2,
          title: "Select the provider",
          desc: "Open the Cline panel → Settings → API Provider → OpenAI Compatible.",
          value: "OpenAI Compatible",
        },
        {
          step: 3,
          title: "Enter the 420router endpoint",
          desc: "Paste the Base URL and your 420router API key, then enter a model id from the 420router model list.",
          values: [
            "Base URL: {{baseUrl}}",
            "API Key: {{apiKey}}",
            "Model ID: {{model}}",
          ],
        },
      ],
      codeBlock: {
        language: "text",
        title: "Cline settings",
        code: `API Provider: OpenAI Compatible
Base URL: {{baseUrl}}
API Key: {{apiKey}}
Model ID: {{model}}`,
      },
      docsUrl: "https://docs.cline.bot/provider-config/openai-compatible",
    },
  },
  kilo: {
    id: "kilo",
    name: "Kilo Code",
    image: "/providers/kilocode.png",
    color: "#FF6B6B",
    description: "Kilo Code AI Assistant",
    docsUrl: "https://kilocode.ai/docs",
    configType: "custom",
    guide: {
      notes: [
        { type: "info", text: "Kilo Code uses the OpenAI Compatible provider type pointed at 420router with model prefix kc/." },
        { type: "warning", text: "Kilo Code settings are not read from this host's disk. Copy the values with Manual Config and enter them in the Kilo Code panel on the machine that runs VS Code." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Kilo Code",
          desc: "Install the Kilo Code extension from the VS Code Marketplace, or install the CLI:",
          value: "npm install -g @kilocode/cli",
          docsUrl: "https://kilocode.ai",
        },
        {
          step: 2,
          title: "Select the provider",
          desc: "Open Kilo Code → Settings → API Provider → OpenAI Compatible.",
          value: "OpenAI Compatible",
        },
        {
          step: 3,
          title: "Enter the 420router endpoint",
          desc: "Paste the Base URL and your 420router API key, then enter a model id. The kc/kilo-auto/free model and the free combo work out of the box.",
          values: [
            "Base URL: {{baseUrl}}",
            "API Key: {{apiKey}}",
            "Model ID: kc/kilo-auto/free",
          ],
        },
      ],
      docsUrl: "https://kilocode.ai/docs",
    },
  },
  roo: {
    id: "roo",
    name: "Roo",
    image: "/providers/roo.png",
    color: "#FF6B6B",
    description: "Roo AI Assistant",
    docsUrl: "https://docs.roocode.com/providers/openai-compatible",
    configType: "guide",
    guideSteps: [
      { step: 1, title: "Open Settings", desc: "Go to Roo Settings panel" },
      { step: 2, title: "Select Provider", desc: "Choose API Provider → Ollama" },
      { step: 3, title: "Base URL", value: "{{baseUrl}}", copyable: true },
      { step: 4, title: "API Key", type: "apiKeySelector" },
      { step: 5, title: "Select Model", type: "modelSelector" },
    ],
    guide: {
      notes: [
        { type: "info", text: "Roo Code has an OpenAI Compatible provider type. Use it with the base URL below and a 420router model id." },
        { type: "warning", text: "Roo settings are not read from this host's disk. Copy the values with Manual Config and enter them in the Roo panel on the machine that runs VS Code." },
      ],
      steps: [
        {
          step: 1,
          title: "Open Roo Settings",
          desc: "In VS Code open the Roo Code panel → Settings.",
        },
        {
          step: 2,
          title: "Select the provider",
          desc: "API Provider → OpenAI Compatible. (Ollama also works when it accepts an OpenAI-style endpoint with an API key.)",
          value: "OpenAI Compatible",
        },
        {
          step: 3,
          title: "Enter the 420router endpoint",
          desc: "Paste the Base URL and your 420router API key, then enter a model id.",
          values: [
            "Base URL: {{baseUrl}}",
            "API Key: {{apiKey}}",
            "Model ID: {{model}}",
          ],
        },
      ],
      codeBlock: {
        language: "text",
        title: "Roo settings",
        code: `API Provider: OpenAI Compatible
Base URL: {{baseUrl}}
API Key: {{apiKey}}
Model ID: {{model}}`,
      },
      docsUrl: "https://docs.roocode.com/providers/openai-compatible",
    },
  },
  continue: {
    id: "continue",
    name: "Continue",
    image: "/providers/continue.png",
    color: "#7C3AED",
    description: "Continue AI Assistant",
    docsUrl: "https://docs.continue.dev/customize/model-providers/openai",
    configType: "guide",
    guideSteps: [
      { step: 1, title: "Open Config", desc: "Open Continue configuration file" },
      { step: 2, title: "API Key", type: "apiKeySelector" },
      { step: 3, title: "Select Model", type: "modelSelector" },
      { step: 4, title: "Add Model Config", desc: "Add the following configuration to your models array:" },
    ],
    codeBlock: {
      language: "json",
      code: `{
  "apiBase": "{{baseUrl}}",
  "title": "{{model}}",
  "model": "{{model}}",
  "provider": "openai",
  "apiKey": "{{apiKey}}"
}`,
    },
    guide: {
      notes: [
        { type: "info", text: "Continue stores models in config.yaml (or config.json) in ~/.continue. 420router is an OpenAI-compatible provider." },
        { type: "warning", text: "Continue's settings are not read from this host's disk. Copy the config with Manual Config and add it on the machine that runs Continue." },
      ],
      steps: [
        {
          step: 1,
          title: "Open the config",
          desc: "Open ~/.continue/config.yaml (older installs use config.json) in the Continue panel or your editor.",
          docsUrl: "https://docs.continue.dev/customize/config",
        },
        {
          step: 2,
          title: "Add a 420router model",
          desc: "Add a model entry with the apiBase, apiKey and model below, or paste the JSON model from Manual Config into the models array.",
          values: [
            "apiBase: {{baseUrl}}",
            "apiKey: {{apiKey}}",
            "model: {{model}}",
          ],
        },
        {
          step: 3,
          title: "Reload Continue",
          desc: "Reload the Continue panel, then pick the model in the chat model dropdown.",
        },
      ],
      codeBlock: {
        language: "yaml",
        title: "~/.continue/config.yaml",
        code: `models:
  - name: 420router
    provider: openai
    model: "{{model}}"
    apiBase: "{{baseUrl}}"
    apiKey: "{{apiKey}}"`,
      },
      docsUrl: "https://docs.continue.dev/customize/model-providers/openai",
    },
  },
  amp: {
    id: "amp",
    name: "Amp CLI",
    image: "/providers/amp.png",
    color: "#F97316",
    description: "Sourcegraph Amp coding assistant CLI",
    docsUrl: "https://ampcode.com/manual",
    configType: "guide",
    defaultCommand: "amp",
    modelAliases: ["g25p", "g25f", "cs45", "g54"],
    notes: [
      { type: "info", text: "Amp reads OPENAI_API_KEY and OPENAI_BASE_URL for OpenAI-compatible providers and model aliases from ~/.config/amp/settings.json." },
      { type: "warning", text: "Amp settings are not read from this host's disk. Copy the values with Manual Config and set them on the machine that runs amp." },
    ],
    guideSteps: [
      { step: 1, title: "Install Amp", desc: "Install the Amp CLI using the package manager supported by your environment." },
      { step: 2, title: "API Key", type: "apiKeySelector" },
      { step: 3, title: "Base URL", value: "{{baseUrl}}", copyable: true },
      { step: 4, title: "Select Model", type: "modelSelector" },
      { step: 5, title: "Add Shorthands", desc: "Map Amp shorthand names such as g25p or cs45 to 420router aliases in your local config." },
    ],
    codeBlock: {
      language: "bash",
      code: `export OPENAI_API_KEY="{{apiKey}}"
export OPENAI_BASE_URL="{{baseUrl}}"
amp --model "{{model}}"
# Example shorthand aliases you can map locally:
# g25p -> gemini/gemini-2.5-pro
# cs45 -> cc/claude-sonnet-4-5-20250929`,
    },
    guide: {
      notes: [
        { type: "info", text: "Amp uses OPENAI_API_KEY, OPENAI_BASE_URL and model aliases from ~/.config/amp/settings.json (amp.customModelDefaults / amp.modelAliases)." },
        { type: "warning", text: "Amp settings are not read from this host's disk. Copy the values with Manual Config and set them on the machine that runs amp." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Amp",
          desc: "Install the Amp CLI with npm, or follow the installer on ampcode.com:",
          value: "npm install -g @sourcegraph/amp",
          docsUrl: "https://ampcode.com/manual",
        },
        {
          step: 2,
          title: "Point Amp at 420router",
          desc: "Set the environment variables (or put the same keys in ~/.config/amp/settings.json), then start amp with a 420router model. The base URL must end with /v1.",
          values: [
            "OPENAI_BASE_URL={{baseUrl}}",
            "OPENAI_API_KEY={{apiKey}}",
            "amp --model {{model}}",
          ],
        },
        {
          step: 3,
          title: "Map shorthand names (optional)",
          desc: "Amp accepts shorthand names through amp.modelAliases in settings.json, for example g25p → gemini/gemini-2.5-pro.",
        },
      ],
      codeBlock: {
        language: "bash",
        title: "Terminal",
        code: `export OPENAI_API_KEY="{{apiKey}}"
export OPENAI_BASE_URL="{{baseUrl}}"
amp --model "{{model}}"`,
      },
      docsUrl: "https://ampcode.com/manual",
    },
  },
  qwen: {
    id: "qwen",
    name: "Qwen Code",
    image: "/providers/qwen.png",
    color: "#10B981",
    description: "Alibaba Qwen Code CLI - supports OpenAI, Anthropic & Gemini providers via 420router",
    docsUrl: "https://qwenlm.github.io/qwen-code-docs/en/users/configuration/model-providers/",
    configType: "guide",
    defaultCommand: "qwen",
    notes: [
      { type: "info", text: "Qwen Code supports multiple provider types (openai, anthropic, gemini) via modelProviders in settings.json. 420router works as an OpenAI-compatible endpoint." },
      { type: "info", text: "Any model available in 420router can be used - not just Qwen models. Select from Qwen, Claude, Gemini, GPT, and more." },
      { type: "warning", text: "Config path: Linux/macOS ~/.qwen/settings.json • Windows %USERPROFILE%\\.qwen\\settings.json" },
      { type: "error", text: "Qwen OAuth free tier was discontinued on 2026-04-15. Use 420router with alicode/openrouter/anthropic/gemini providers instead." },
    ],
    modelAliases: ["coder-model", "qwen3-coder-plus", "qwen3-coder-flash", "vision-model", "claude-sonnet-4-6", "claude-opus-4-6-thinking", "gemini-3-flash", "gemini-3.1-pro-high"],
    defaultModels: [
      { id: "coder-model", name: "Coder Model (Qwen 3.6 Plus)", alias: "coder-model", envKey: "OPENAI_MODEL", defaultValue: "coder-model", isTopLevel: true },
      { id: "qwen3-coder-plus", name: "Qwen 3 Coder Plus", alias: "qwen3-coder-plus", envKey: "OPENAI_MODEL", defaultValue: "qwen3-coder-plus" },
      { id: "qwen3-coder-flash", name: "Qwen 3 Coder Flash", alias: "qwen3-coder-flash", envKey: "OPENAI_MODEL", defaultValue: "qwen3-coder-flash" },
      { id: "vision-model", name: "Vision Model (Multimodal)", alias: "vision-model", envKey: "OPENAI_MODEL", defaultValue: "vision-model" },
      { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", alias: "claude-sonnet-4-6", envKey: "OPENAI_MODEL", defaultValue: "claude-sonnet-4-6" },
      { id: "claude-opus-4-6-thinking", name: "Claude Opus 4.6 Thinking", alias: "claude-opus-4-6-thinking", envKey: "OPENAI_MODEL", defaultValue: "claude-opus-4-6-thinking" },
      { id: "gemini-3.1-pro-high", name: "Gemini 3.1 Pro High", alias: "gemini-3.1-pro-high", envKey: "OPENAI_MODEL", defaultValue: "gemini-3.1-pro-high" },
      { id: "gemini-3-flash", name: "Gemini 3 Flash", alias: "gemini-3-flash", envKey: "OPENAI_MODEL", defaultValue: "gemini-3-flash" },
    ],
    guideSteps: [
      { step: 1, title: "Install Qwen Code", desc: "npm install -g @qwen-code/qwen-code" },
      { step: 2, title: "API Key", type: "apiKeySelector" },
      { step: 3, title: "Base URL", value: "{{baseUrl}}", copyable: true },
      { step: 4, title: "Select Model", type: "modelSelector" },
      { step: 5, title: "Save Config", desc: "Copy the JSON below to your ~/.qwen/settings.json file." },
    ],
    codeBlock: {
      language: "json",
      code: `{
  "security": {
    "auth": {
      "selectedType": "openai",
      "apiKey": "{{apiKey}}",
      "baseUrl": "{{baseUrl}}"
    }
  },
  "model": {
    "name": "{{model}}"
  }
}`,
    },
    guide: {
      notes: [
        { type: "info", text: "Qwen Code reads ~/.qwen/settings.json (Windows %USERPROFILE%\\.qwen\\settings.json). The openai authentication type accepts a custom baseUrl." },
        { type: "info", text: "Qwen Code also supports the anthropic and gemini authentication types; 420router works as an OpenAI-compatible endpoint with selectedType openai." },
        { type: "warning", text: "Qwen OAuth free tier was discontinued on 2026-04-15. Use 420router with the openai authentication type instead." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Qwen Code",
          desc: "With Node.js 20 or newer installed:",
          value: "npm install -g @qwen-code/qwen-code",
        },
        {
          step: 2,
          title: "Point Qwen Code at 420router",
          desc: "Merge the block below into ~/.qwen/settings.json. selectedType openai sends OpenAI-compatible requests to 420router. Any 420router model can be used, not only Qwen models.",
          values: [
            "baseUrl: {{baseUrl}}",
            "apiKey: {{apiKey}}",
            "model.name: {{model}}",
          ],
        },
        {
          step: 3,
          title: "Start Qwen Code",
          desc: "Run qwen. The model in settings.json is used by default.",
          value: "qwen",
        },
      ],
      codeBlock: {
        language: "json",
        title: "~/.qwen/settings.json",
        code: `{
  "security": {
    "auth": {
      "selectedType": "openai",
      "apiKey": "{{apiKey}}",
      "baseUrl": "{{baseUrl}}"
    }
  },
  "model": {
    "name": "{{model}}"
  }
}`,
      },
      docsUrl: "https://qwenlm.github.io/qwen-code-docs/en/users/configuration/model-providers/",
    },
    guide: {
      notes: [
        { type: "info", text: "DeepSeek TUI reads ~/.deepseek/config.toml. 420router writes the provider block in openai mode with base_url, api_key and model." },
        { type: "warning", text: "Config path: Linux/macOS ~/.deepseek/config.toml • Windows %USERPROFILE%\.deepseek\config.toml" },
      ],
      steps: [
        {
          step: 1,
          title: "Install DeepSeek TUI",
          desc: "Build or install the Rust binary from the project repository:",
          value: "cargo install --git https://github.com/DeepSeek-TUI/DeepSeek-TUI",
          docsUrl: "https://github.com/DeepSeek-TUI/DeepSeek-TUI",
        },
        {
          step: 2,
          title: "Point DeepSeek TUI at 420router",
          desc: "Press Apply at the end of this card to write ~/.deepseek/config.toml, or paste the block from Manual Config. 420router switches the provider to openai mode.",
          values: [
            "base_url = {{baseUrl}}",
            "api_key = {{apiKey}}",
            "model = {{model}}",
          ],
        },
        {
          step: 3,
          title: "Start DeepSeek TUI",
          desc: "Run the deepseek command in a project folder.",
          value: "deepseek",
        },
      ],
      docsUrl: "https://github.com/DeepSeek-TUI/DeepSeek-TUI",
    },
    guide: {
      notes: [
        { type: "info", text: "DeepSeek TUI reads ~/.deepseek/config.toml. 420router writes the provider block in openai mode with base_url, api_key and model." },
        { type: "warning", text: "Config path: Linux/macOS ~/.deepseek/config.toml • Windows %USERPROFILE%\.deepseek\config.toml" },
      ],
      steps: [
        {
          step: 1,
          title: "Install DeepSeek TUI",
          desc: "Build or install the Rust binary from the project repository:",
          value: "cargo install --git https://github.com/DeepSeek-TUI/DeepSeek-TUI",
          docsUrl: "https://github.com/DeepSeek-TUI/DeepSeek-TUI",
        },
        {
          step: 2,
          title: "Point DeepSeek TUI at 420router",
          desc: "Press Apply at the end of this card to write ~/.deepseek/config.toml, or paste the block from Manual Config. 420router switches the provider to openai mode.",
          values: [
            "base_url = {{baseUrl}}",
            "api_key = {{apiKey}}",
            "model = {{model}}",
          ],
        },
        {
          step: 3,
          title: "Start DeepSeek TUI",
          desc: "Run the deepseek command in a project folder.",
          value: "deepseek",
        },
      ],
      docsUrl: "https://github.com/DeepSeek-TUI/DeepSeek-TUI",
    },
  },
  "deepseek-tui": {
    id: "deepseek-tui",
    name: "DeepSeek TUI",
    image: "/providers/deepseek-tui.png",
    color: "#4D6BFE",
    description: "DeepSeek Terminal Coding Agent (Rust TUI)",
    docsUrl: "https://github.com/DeepSeek-TUI/DeepSeek-TUI",
    configType: "custom",
    defaultCommand: "deepseek",
    modelAliases: ["deepseek-v4-pro", "deepseek-v4-flash", "deepseek-chat", "deepseek-reasoner"],
    defaultModels: [
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", alias: "deepseek-v4-pro" },
      { id: "deepseek-v4-flash", name: "DeepSeek V4 Flash", alias: "deepseek-v4-flash" },
      { id: "deepseek-chat", name: "DeepSeek V3 Chat", alias: "deepseek-chat" },
    ],
    notes: [
      { type: "info", text: "DeepSeek TUI uses ~/.deepseek/config.toml for configuration. 420router will update the provider to 'openai' mode with your base_url, api_key, and model." },
      { type: "warning", text: "Config path: Linux/macOS ~/.deepseek/config.toml • Windows %USERPROFILE%\\.deepseek\\config.toml" },
    ],
    guide: {
      notes: [
        { type: "info", text: "DeepSeek TUI reads ~/.deepseek/config.toml. 420router writes the [providers.openai] block with provider openai, the base URL, key and model." },
        { type: "warning", text: "Config path: Linux/macOS ~/.deepseek/config.toml • Windows %USERPROFILE%\\.deepseek\\config.toml" },
      ],
      steps: [
        {
          step: 1,
          title: "Install DeepSeek TUI",
          desc: "Build or install the Rust binary from the project's release page or cargo:",
          value: "cargo install deepseek-tui",
          docsUrl: "https://github.com/DeepSeek-TUI/DeepSeek-TUI",
        },
        {
          step: 2,
          title: "Point DeepSeek TUI at 420router",
          desc: "Press Apply at the end of this card to write ~/.deepseek/config.toml, or paste the block from Manual Config.",
          values: [
            "base_url = {{baseUrl}}",
            "api_key = {{apiKey}}",
            "model = {{model}}",
          ],
        },
        {
          step: 3,
          title: "Verify",
          desc: "Check that the binary is installed, then start it:",
          value: "deepseek",
        },
      ],
      docsUrl: "https://github.com/DeepSeek-TUI/DeepSeek-TUI",
    },
  },
  jcode: {
    id: "jcode",
    name: "jcode",
    image: "/providers/jcode.png",
    color: "#FF6B35",
    description: "High-performance Rust-based coding agent harness",
    configType: "custom",
    docsUrl: "https://github.com/1jehuang/jcode",
    notes: [
      {
        type: "info",
        text: "jcode is a Rust-based coding agent with semantic memory, multi-agent swarms, and extreme performance (27.8 MB RAM, 14ms boot)."
      },
      {
        type: "info",
        text: "Configure 420router as an OpenAI-compatible provider to route all jcode requests through 420router's optimization layer."
      },
      {
        type: "warning",
        text: "Requires jcode installed. Install via: curl -fsSL https://raw.githubusercontent.com/1jehuang/jcode/master/scripts/install.sh | bash"
      },
    ],
    defaultModels: [
      { id: "claude-opus-5", name: "Claude Opus 5", alias: "opus", defaultValue: "cc/claude-opus-5" },
      { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", alias: "sonnet", defaultValue: "cc/claude-sonnet-4-6" },
      { id: "gpt-6.1-sol", name: "GPT 6.1 Sol", alias: "gpt6", defaultValue: "cx/gpt-6.1-sol" },
      { id: "gemini-3.1-pro", name: "Gemini 3.1 Pro", alias: "gemini", defaultValue: "gemini/gemini-3.1-pro" },
    ],
    guide: {
      notes: [
        { type: "info", text: "jcode reads providers from ~/.jcode/config.toml and the API key from ~/.config/jcode/provider-9router.env. 420router writes both files." },
        { type: "warning", text: "On a remote 420router host, choose Manual Config and paste both blocks on the machine that runs jcode." },
      ],
      steps: [
        {
          step: 1,
          title: "Install jcode",
          desc: "Run the official installer:",
          value: "curl -fsSL https://raw.githubusercontent.com/1jehuang/jcode/master/scripts/install.sh | bash",
          docsUrl: "https://github.com/1jehuang/jcode",
        },
        {
          step: 2,
          title: "Point jcode at 420router",
          desc: "Press Apply at the end of this card to write ~/.jcode/config.toml and the env file, or paste both blocks from Manual Config.",
          values: [
            "base_url = {{baseUrl}}",
            "api_key in ~/.config/jcode/provider-9router.env: {{apiKey}}",
          ],
        },
        {
          step: 3,
          title: "Start jcode with the 9router profile",
          desc: "Pass the provider profile and optionally a model:",
          value: "jcode --provider-profile 9router --model {{model}}",
        },
      ],
      codeBlock: {
        language: "toml",
        title: "~/.jcode/config.toml",
        code: `[providers.9router]
base_url = "{{baseUrl}}"
env_file = "provider-9router.env"

[[providers.9router.models]]
id = "{{model}}"`,
      },
      docsUrl: "https://github.com/1jehuang/jcode",
    },
  },
  "grok-build": {
    id: "grok-build",
    name: "Grok Build",
    image: "/providers/grok-cli.png",
    color: "#1DA1F2",
    description: "xAI Grok Build TUI coding agent",
    configType: "custom",
    docsUrl: "https://x.ai/cli",
    defaultCommand: "grok",
    notes: [
      {
        type: "info",
        text: "Grok Build uses ~/.grok/config.toml. 420router writes a [model.9router] custom model and sets it as the default.",
      },
      {
        type: "info",
        text: "After Apply, run grok (or /model 9router) to use the routed model. Switch back anytime with /model grok-build.",
      },
      {
        type: "warning",
        text: "Config path: Linux/macOS ~/.grok/config.toml • Windows %USERPROFILE%\\.grok\\config.toml",
      },
    ],
    guide: {
      notes: [
        { type: "info", text: "Grok Build and Grok CLI share ~/.grok/config.toml. 420router writes [model.9router] blocks there; switch models inside the TUI with /model 9router." },
        { type: "warning", text: "Config path: Linux/macOS ~/.grok/config.toml • Windows %USERPROFILE%\\.grok\\config.toml" },
      ],
      steps: [
        {
          step: 1,
          title: "Install Grok CLI",
          desc: "Install the official xAI CLI (it ships the grok command used by Grok Build):",
          value: "curl -fsSL https://x.ai/cli/install.sh | bash",
          docsUrl: "https://x.ai/cli",
        },
        {
          step: 2,
          title: "Point Grok at 420router",
          desc: "Press Apply at the end of this card to write ~/.grok/config.toml, or paste the block from Manual Config. Inside a session run /model 9router, or start with --model.",
          values: [
            "base_url = {{baseUrl}}",
            "{{apiKey}}",
          ],
        },
        {
          step: 3,
          title: "Verify",
          desc: "Check that the CLI is installed:",
          value: "grok --version",
        },
      ],
      docsUrl: "https://x.ai/cli",
    },
  },
  devin: {
    id: "devin",
    name: "Devin CLI",
    image: "/providers/devin-cli.png",
    color: "#6366F1",
    description: "Cognition Devin CLI - local binary called by the Devin CLI provider via ACP/stdio",
    docsUrl: "https://cli.devin.ai",
    configType: "guide",
    installUrl: "https://cli.devin.ai",
    notes: [
      { type: "info", text: "This is a local dependency, not a routed CLI. The Devin CLI provider spawns `devin acp --agent-type summarizer` and relays its output." },
      { type: "warning", text: "Install the Devin CLI and run `devin auth login` - without it, the provider returns a spawn error on first request." },
    ],
    guideSteps: [
      { step: 1, title: "Install Devin CLI", desc: "Install via the official installer at cli.devin.ai.", docsUrl: "https://cli.devin.ai" },
      { step: 2, title: "Authenticate", desc: "Log in once so the binary stores its own credentials." },
      { step: 3, title: "Use the provider", desc: "Pick any Devin CLI model under the Providers tab - no API key field needed." },
    ],
    codeBlock: {
      language: "bash",
      code: `# Install Devin CLI (see https://cli.devin.ai for options)
devin auth login

# Verify detection (optional)
devin --version`,
    },
    guide: {
      notes: [
        { type: "info", text: "Devin CLI is a local dependency, not a routed CLI. The Devin CLI provider in 420router spawns `devin acp --agent-type summarizer` and relays its output." },
        { type: "warning", text: "Install the Devin CLI and run `devin auth login` - without it, the provider returns a spawn error on the first request. No API key is configured here." },
      ],
      steps: [
        { step: 1, title: "Install Devin CLI", desc: "Install via the official installer at cli.devin.ai.", docsUrl: "https://cli.devin.ai" },
        { step: 2, title: "Authenticate", desc: "Log in once so the binary stores its own credentials:", value: "devin auth login" },
        { step: 3, title: "Use the provider", desc: "Pick any Devin CLI model under the Providers tab - no API key field is needed in 420router." },
      ],
      codeBlock: {
        language: "bash",
        title: "Terminal",
        code: `# Install Devin CLI (see https://cli.devin.ai for options)
devin auth login

# Verify detection (optional)
devin --version`,
      },
      docsUrl: "https://cli.devin.ai",
    },
  },
  opendesign: {
    id: "opendesign",
    name: "OpenDesign",
    image: "/providers/opendesign.png",
    color: "#7C3AED",
    description: "OpenDesign - claude.ai/design open-sourced! Agent-native design skills pack",
    docsUrl: "https://github.com/manalkaff/opendesign",
    configType: "guide",
    notes: [
      { type: "info", text: "OpenDesign ships as a plugin/skills pack installed into Claude Code, Cursor, OpenAI Codex, Gemini CLI, or OpenCode. It inherits the host agent's model config, so once your host points at 420router, /opendesign design sessions route through 420router automatically - no extra env vars needed." },
      { type: "info", text: "Invoke with /opendesign <brief>. Covers decks, wireframes, interactive prototypes, design-system extraction, and brand systems, with a verifier subagent that checks output against the brief." },
    ],
    guideSteps: [
      { step: 1, title: "Install the plugin", desc: "Pick your host below and run the matching install command from the matrix." },
      { step: 2, title: "No config needed", desc: "OpenDesign runs inside your host agent and uses its model config. If the host already routes through 420router, /opendesign traffic does too." },
      { step: 3, title: "Start designing", desc: "Invoke OpenDesign from your agent:", value: "/opendesign make a pitch deck for a seed-stage AI company, 10 slides", copyable: true },
    ],
    codeBlock: {
      language: "bash",
      code: `# Claude Code
/plugin marketplace add manalkaff/opendesign
/plugin install opendesign@opendesign

# Cursor
/add-plugin opendesign

# OpenAI Codex CLI
/plugins   # search "opendesign" -> Install Plugin

# OpenAI Codex App
# Plugins sidebar -> OpenDesign (Design section) -> +

# Gemini CLI
gemini extensions install https://github.com/manalkaff/opendesign

# OpenCode
# Fetch and follow .opencode/INSTALL.md from the repo`,
    },
    guide: {
      notes: [
        { type: "info", text: "OpenDesign is a plugin/skills pack for Claude Code, Cursor, OpenAI Codex, Gemini CLI and OpenCode. It inherits the host agent's model config, so no API key is entered here." },
        { type: "info", text: "If the host agent already routes through 420router, /opendesign sessions route through 420router automatically. Invoke it with /opendesign <brief>." },
      ],
      steps: [
        { step: 1, title: "Install OpenDesign in your host agent", desc: "Pick your host in the command list below and run the matching install command.", list: [
          "Claude Code: /plugin marketplace add manalkaff/opendesign, then /plugin install opendesign@opendesign",
          "Cursor: /add-plugin opendesign",
          "OpenAI Codex: /plugins, search \"opendesign\" and install",
          "Gemini CLI: gemini extensions install https://github.com/manalkaff/opendesign",
          "OpenCode: follow .opencode/INSTALL.md in the repository",
        ] },
        { step: 2, title: "Use a host that routes through 420router", desc: "OpenDesign uses the host agent's model settings. Configure the host once (Claude Code, Cursor, Codex, Qwen Code) to point at 420router.", docsUrl: "https://github.com/manalkaff/opendesign" },
        { step: 3, title: "Start designing", desc: "Invoke OpenDesign from the host agent with a brief:", value: "/opendesign make a pitch deck for a seed-stage AI company, 10 slides" },
      ],
      docsUrl: "https://github.com/manalkaff/opendesign",
    },
  },
  pi: {
    id: "pi",
    name: "Pi (pi-coding-agent)",
    image: "/providers/pi.svg",
    color: "#6366F1",
    description: "Pi coding agent - minimal, extensible agent harness (pi.dev)",
    docsUrl: "https://pi.dev",
    configType: "custom",
    notes: [
      {
        type: "info",
        text: "Pi uses ~/.pi/agent/models.json. 420router is configured under providers.9router as an OpenAI-compatible endpoint.",
      },
    ],
    guide: {
      notes: [
        { type: "info", text: "Pi reads custom providers from ~/.pi/agent/models.json (Windows %USERPROFILE%\\.pi\\agent\\models.json). 420router is stored under providers.9router as an OpenAI-compatible endpoint." },
        { type: "warning", text: "On a remote 420router host, choose Manual Config and paste the JSON on the machine that runs Pi." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Pi",
          desc: "Run the official installer, or install the npm package:",
          value: "curl -fsSL https://pi.dev/install.sh | sh",
          docsUrl: "https://pi.dev",
        },
        {
          step: 2,
          title: "Point Pi at 420router",
          desc: "Press Apply at the end of this card to write ~/.pi/agent/models.json, or paste the JSON from Manual Config. Each model entry stores its context window and max output tokens.",
          values: [
            "baseUrl: {{baseUrl}}",
            "apiKey: {{apiKey}}",
            "model: {{model}}",
          ],
        },
        {
          step: 3,
          title: "Start Pi",
          desc: "Run pi and select the 9router model, or start with the model flag:",
          value: "pi --model 9router/{{model}}",
        },
      ],
      codeBlock: {
        language: "json",
        title: "~/.pi/agent/models.json",
        code: `{
  "providers": {
    "9router": {
      "baseUrl": "{{baseUrl}}",
      "apiKey": "{{apiKey}}",
      "api": "openai-completions",
      "models": [
        { "id": "{{model}}", "name": "{{model}}", "contextWindow": 200000, "maxTokens": 64000 }
      ]
    }
  }
}`,
      },
      docsUrl: "https://pi.dev",
    },
  },
  omp: {
    id: "omp",
    name: "Oh My Pi",
    image: "/providers/omp.png",
    color: "#EC4899",
    description: "Oh My Pi terminal AI agent with auto-discovery support",
    configType: "custom",
    docsUrl: "https://github.com/can1357/oh-my-pi",
    notes: [
      {
        type: "info",
        text: "Oh My Pi uses ~/.omp/agent/models.yml and agent.db. 420router is configured with proxy discovery so all models appear automatically under /model.",
      },
    ],
    guide: {
      notes: [
        { type: "info", text: "Oh My Pi reads providers from ~/.omp/agent/models.yml and keeps credentials in ~/.omp/agent/agent.db. Type /model inside Oh My Pi to pick a 420router model." },
        { type: "warning", text: "420router is configured with providers.9router.yaml: change the baseUrl and apiKey to point Oh My Pi at this host." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Oh My Pi",
          desc: "Install the npm package:",
          value: "npm install -g oh-my-pi",
          docsUrl: "https://github.com/can1357/oh-my-pi",
        },
        {
          step: 2,
          title: "Point Oh My Pi at 420router",
          desc: "Press Apply at the end of this card to write ~/.omp/agent/models.yml, or paste the YAML from Manual Config. All 420router models are discovered through the proxy endpoint.",
          values: [
            "baseUrl: {{baseUrl}}",
            "apiKey: {{apiKey}}",
          ],
        },
        {
          step: 3,
          title: "Pick a model",
          desc: "Run omp and type /model to choose a 420router model.",
          value: "omp",
        },
      ],
      codeBlock: {
        language: "yaml",
        title: "~/.omp/agent/models.yml",
        code: `providers:
  9router:
    baseUrl: "{{baseUrl}}"
    apiKey: "{{apiKey}}"
    api: openai-completions
    authHeader: true
    disableStrictTools: true
    discovery:
      type: proxy`,
      },
      docsUrl: "https://github.com/can1357/oh-my-pi",
    },
  },
  crush: {
    id: "crush",
    name: "Crush",
    image: "/providers/crush.png",
    color: "#FB923C",
    description: "Charm Crush terminal AI coding agent",
    configType: "custom",
    docsUrl: "https://github.com/charmbracelet/crush",
    notes: [
      {
        type: "info",
        text: "Crush uses ~/.config/crush/crush.json. 420router registers as an openai-compat provider.",
      },
    ],
    guide: {
      notes: [
        { type: "info", text: "Crush reads ~/.config/crush/crush.json. 420router registers under providers.9router as an openai-compat provider." },
        { type: "warning", text: "On a remote 420router host, choose Manual Config and paste the block on the machine that runs Crush." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Crush",
          desc: "Install with Homebrew or Go:",
          value: "brew install charmbracelet/tap/crush",
          docsUrl: "https://github.com/charmbracelet/crush",
        },
        {
          step: 2,
          title: "Point Crush at 420router",
          desc: "Press Apply at the end of this card to write ~/.config/crush/crush.json, or paste the JSON from Manual Config.",
          values: [
            "base_url: {{baseUrl}}",
            "api_key: {{apiKey}}",
            "model: {{model}}",
          ],
        },
        {
          step: 3,
          title: "Start Crush",
          desc: "Run crush in any project folder. The 420router provider appears in the model selector.",
          value: "crush",
        },
      ],
      codeBlock: {
        language: "json",
        title: "~/.config/crush/crush.json",
        code: `{
  "providers": {
    "9router": {
      "type": "openai-compat",
      "base_url": "{{baseUrl}}",
      "api_key": "{{apiKey}}",
      "models": [{ "id": "{{model}}", "name": "{{model}}", "context_window": 128000 }]
    }
  }
}`,
      },
      docsUrl: "https://github.com/charmbracelet/crush",
    },
  },
  forge: {
    id: "forge",
    name: "ForgeCode",
    image: "/providers/forge.png",
    color: "#EAB308",
    description: "Antinomy HQ ForgeCode agent harness",
    configType: "custom",
    docsUrl: "https://github.com/antinomyhq/forge",
    notes: [
      {
        type: "info",
        text: "ForgeCode uses ~/.forge/config.toml. 420router updates the [openai] section with your baseUrl, apiKey, and model.",
      },
    ],
    guide: {
      notes: [
        { type: "info", text: "ForgeCode reads ~/.forge/config.toml. 420router writes the [openai] section with the base URL, key and model." },
        { type: "warning", text: "On a remote 420router host, choose Manual Config and paste the block on the machine that runs ForgeCode." },
      ],
      steps: [
        {
          step: 1,
          title: "Install ForgeCode",
          desc: "Install with cargo:",
          value: "cargo install forgecode",
          docsUrl: "https://github.com/antinomyhq/forge",
        },
        {
          step: 2,
          title: "Point ForgeCode at 420router",
          desc: "Press Apply at the end of this card to write ~/.forge/config.toml, or paste the TOML from Manual Config.",
          values: [
            "base_url = {{baseUrl}}",
            "api_key = {{apiKey}}",
            "model = {{model}}",
          ],
        },
        {
          step: 3,
          title: "Start ForgeCode",
          desc: "Run forge in a project folder.",
          value: "forge",
        },
      ],
      codeBlock: {
        language: "toml",
        title: "~/.forge/config.toml",
        code: `[openai]
api_key = "{{apiKey}}"
base_url = "{{baseUrl}}"
model = "{{model}}"`,
      },
      docsUrl: "https://github.com/antinomyhq/forge",
    },
  },
  smelt: {
    id: "smelt",
    name: "Smelt",
    image: "/providers/smelt.svg",
    color: "#EF4444",
    description: "Smelt terminal AI coding assistant",
    configType: "custom",
    docsUrl: "https://github.com/leonardcser/smelt",
    notes: [
      {
        type: "info",
        text: "Smelt uses ~/.smelt/config.json for OpenAI-compatible endpoint configuration.",
      },
    ],
    guide: {
      notes: [
        { type: "info", text: "Smelt reads ~/.smelt/config.json for OpenAI-compatible endpoint configuration." },
        { type: "warning", text: "On a remote 420router host, choose Manual Config and paste the JSON on the machine that runs Smelt." },
      ],
      steps: [
        {
          step: 1,
          title: "Install Smelt",
          desc: "Install with cargo:",
          value: "cargo install smelt",
          docsUrl: "https://github.com/leonardcser/smelt",
        },
        {
          step: 2,
          title: "Point Smelt at 420router",
          desc: "Press Apply at the end of this card to write ~/.smelt/config.json, or paste the JSON from Manual Config.",
          values: [
            "baseUrl: {{baseUrl}}",
            "apiKey: {{apiKey}}",
            "model: {{model}}",
          ],
        },
        {
          step: 3,
          title: "Start Smelt",
          desc: "Run smelt in a project folder.",
          value: "smelt",
        },
      ],
      codeBlock: {
        language: "json",
        title: "~/.smelt/config.json",
        code: `{
  "baseUrl": "{{baseUrl}}",
  "apiKey": "{{apiKey}}",
  "model": "{{model}}"
}`,
      },
      docsUrl: "https://github.com/leonardcser/smelt",
    },
  },
  windsurf: {
    id: "windsurf",
    name: "Windsurf",
    image: "/providers/windsurf.png",
    color: "#09B6A2",
    description: "Windsurf Cascade - bring your own model endpoint",
    docsUrl: "https://docs.windsurf.com/windsurf/models",
    configType: "guide",
    guide: {
      notes: [
        { type: "info", text: "Windsurf manages custom model endpoints in the Windsurf client. 420router speaks the OpenAI-compatible Chat Completions API, so it connects as an OpenAI-compatible provider." },
        { type: "warning", text: "Windsurf settings are not read from this host's disk. Copy the Base URL and API key with Manual Config and enter them on the machine that runs Windsurf." },
      ],
      steps: [
        { step: 1, title: "Install Windsurf", desc: "Download Windsurf for macOS, Windows or Linux from windsurf.com.", value: "https://windsurf.com/download", docsUrl: "https://windsurf.com/download" },
        { step: 2, title: "Open model settings", desc: "In Windsurf open Settings → Windsurf Settings → Manage Plugins, or the model picker in the Cascade panel." },
        { step: 3, title: "Add an OpenAI-compatible model", desc: "Click Add Model / Add Provider, choose OpenAI and enter the Base URL and your 420router API key:", values: ["Base URL: {{baseUrl}}", "API Key: {{apiKey}}", "Model ID: {{model}}"] },
        { step: 4, title: "Select the model", desc: "Pick the model you added in the Cascade model picker." },
      ],
      codeBlock: {
        language: "text",
        title: "Windsurf model settings",
        code: `Provider: OpenAI compatible
Base URL: {{baseUrl}}
API Key: {{apiKey}}
Model: {{model}}`,
      },
      docsUrl: "https://docs.windsurf.com/windsurf/models",
    },
  },
  codewhale: {
    id: "codewhale",
    name: "CodeWhale",
    image: "/providers/codewhale.svg",
    color: "#4F46E5",
    description: "CodeWhale terminal coding agent (successor to DeepSeek TUI)",
    configType: "custom",
    docsUrl: "https://github.com/Hmbown/CodeWhale",
    notes: [
      {
        type: "info",
        text: "CodeWhale uses ~/.codewhale/config.toml. 420router configures the [openai] provider with your base_url, api_key, and model.",
      },
    ],
    guide: {
      notes: [
        { type: "info", text: "CodeWhale reads ~/.codewhale/config.toml. 420router writes the [openai] provider with base_url, api_key and model." },
        { type: "warning", text: "Config path: Linux/macOS ~/.codewhale/config.toml • Windows %USERPROFILE%\\.codewhale\\config.toml" },
      ],
      steps: [
        {
          step: 1,
          title: "Install CodeWhale",
          desc: "Install with cargo or the instructions in the repository:",
          value: "cargo install codewhale",
          docsUrl: "https://github.com/Hmbown/CodeWhale",
        },
        {
          step: 2,
          title: "Point CodeWhale at 420router",
          desc: "Press Apply at the end of this card to write ~/.codewhale/config.toml, or paste the TOML from Manual Config.",
          values: [
            "base_url = {{baseUrl}}",
            "api_key = {{apiKey}}",
            "model = {{model}}",
          ],
        },
        {
          step: 3,
          title: "Start CodeWhale",
          desc: "Run codewhale in a project folder.",
          value: "codewhale",
        },
      ],
      codeBlock: {
        language: "toml",
        title: "~/.codewhale/config.toml",
        code: `[openai]
base_url = "{{baseUrl}}"
api_key = "{{apiKey}}"
model = "{{model}}"`,
      },
      docsUrl: "https://github.com/Hmbown/CodeWhale",
    },
  },
  zed: {
    id: "zed",
    name: "Zed",
    image: "/providers/zed.png",
    color: "#084CCF",
    description: "Zed editor - agent panel with OpenAI-compatible providers",
    docsUrl: "https://zed.dev/docs/ai/configuration",
    configType: "guide",
    guide: {
      notes: [
        { type: "info", text: "Zed configures custom OpenAI-compatible endpoints in its agent settings. 420router provides /v1/chat/completions and the models list." },
        { type: "warning", text: "Zed settings are not read from this host's disk. Paste the JSON from Manual Config into your settings.json on the machine that runs Zed." },
      ],
      steps: [
        { step: 1, title: "Install Zed", desc: "Download Zed for macOS, Linux or Windows from zed.dev.", value: "https://zed.dev/download", docsUrl: "https://zed.dev/download" },
        { step: 2, title: "Open agent settings", desc: "Press Cmd+, (Ctrl+, on Windows/Linux) and open Agent → Models." },
        { step: 3, title: "Add a custom provider", desc: "Click Add Provider, choose OpenAI, and enter the Base URL and API key:", values: ["API URL: {{baseUrl}}", "API Key: {{apiKey}}", "Model: {{model}}"] },
        { step: 4, title: "Start Zed Agent", desc: "Open the agent panel and pick the 420router model in the model selector." },
      ],
      codeBlock: {
        language: "json",
        title: "Zed settings.json",
        code: `{
  "language_models": {
    "openai_compatible": {
      "420router": {
        "api_url": "{{baseUrl}}",
        "available_models": [
          { "name": "{{model}}", "max_tokens": 128000 }
        ]
      }
    }
  }
}`,
      },
      docsUrl: "https://zed.dev/docs/ai/configuration",
    },
  },
  aider: {
    id: "aider",
    icon: "terminal",
    name: "Aider",
    color: "#14B8A6",
    description: "Aider pair programming in the terminal - OpenAI-compatible API",
    docsUrl: "https://aider.chat/docs/llms/openai-compatible-api.html",
    configType: "guide",
    guide: {
      notes: [
        { type: "info", text: "Aider talks to any OpenAI-compatible endpoint through OPENAI_API_BASE and OPENAI_API_KEY. 420router serves /v1/chat/completions." },
        { type: "warning", text: "Aider reads these variables or ~/.aider.conf.yml on the machine where it runs. Copy the values with Manual Config and set them there." },
      ],
      steps: [
        { step: 1, title: "Install Aider", desc: "Install with pip or pipx (Python 3.9+):", value: "python -m pip install aider-chat", docsUrl: "https://aider.chat/docs/install.html" },
        { step: 2, title: "Point Aider at 420router", desc: "Set the OpenAI base URL and API key, then start aider with a 420router model. The base URL must end with /v1.", values: ["OPENAI_API_BASE={{baseUrl}}", "OPENAI_API_KEY={{apiKey}}", "aider --model openai/{{model}}"] },
        { step: 3, title: "Or use the config file", desc: "Add the same values to ~/.aider.conf.yml (Windows %USERPROFILE%\\.aider.conf.yml) and run aider." },
      ],
      codeBlock: {
        language: "bash",
        title: "Terminal",
        code: `export OPENAI_API_BASE="{{baseUrl}}"
export OPENAI_API_KEY="{{apiKey}}"
aider --model openai/{{model}}`,
      },
      docsUrl: "https://aider.chat/docs/llms/openai-compatible-api.html",
    },
  },
  "gemini-cli": {
    id: "gemini-cli",
    name: "Gemini CLI",
    image: "/providers/gemini-cli.png",
    color: "#4285F4",
    description: "Google Gemini CLI - route through /v1beta/models",
    docsUrl: "https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/authentication.md",
    configType: "guide",
    guide: {
      notes: [
        { type: "info", text: "420router serves the Gemini API under /v1beta/models (generateContent and streamGenerateContent), so Gemini CLI can use it as a gateway endpoint." },
        { type: "warning", text: "Gemini CLI settings are not read from this host's disk. Copy the values with Manual Config and set them on the machine that runs Gemini CLI." },
      ],
      steps: [
        { step: 1, title: "Install Gemini CLI", desc: "With Node.js 20 or newer installed:", value: "npm install -g @google/gemini-cli", docsUrl: "https://github.com/google-gemini/gemini-cli" },
        { step: 2, title: "Set the endpoint", desc: "Export the 420router base URL and API key. GOOGLE_GEMINI_BASE_URL points Gemini CLI at 420router's /v1beta endpoint instead of Google's servers:", values: ["GOOGLE_GEMINI_BASE_URL={{guideBaseUrl}}", "GEMINI_API_KEY={{apiKey}}"] },
        { step: 3, title: "Start Gemini CLI", desc: "Run gemini and select the 420router model, or pass it with --model.", value: "gemini --model {{model}}" },
      ],
      codeBlock: {
        language: "bash",
        title: "Terminal",
        code: `export GOOGLE_GEMINI_BASE_URL="{{guideBaseUrl}}"
export GEMINI_API_KEY="{{apiKey}}"
gemini --model "{{model}}"`,
      },
      docsUrl: "https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/authentication.md",
    },
  },
  "kiro-cli": {
    id: "kiro-cli",
    name: "Kiro CLI",
    image: "/providers/kiro.png",
    color: "#FF6B00",
    description: "Kiro CLI - terminal agent",
    docsUrl: "https://kiro.dev/docs/cli",
    configType: "guide",
    guide: {
      notes: [
        { type: "info", text: "Kiro CLI authenticates with your Kiro account and signs in to AWS. 420router cannot act as the Kiro backend - use an OpenAI-compatible client instead." },
        { type: "warning", text: "If you need a terminal agent with 420router, use Claude Code, Codex, OpenCode, Qwen Code or Aider from this list." },
      ],
      steps: [
        { step: 1, title: "Install Kiro CLI", desc: "Follow the installer on kiro.dev and sign in with your Kiro account:", value: "https://kiro.dev/docs/cliinstallation/", docsUrl: "https://kiro.dev/docs/cli" },
        { step: 2, title: "Routing through 420router", desc: "Kiro CLI talks to AWS with Kiro credentials and cannot point at a custom base URL. Choose a 420router endpoint with one of the CLI clients in this list." },
      ],
      docsUrl: "https://kiro.dev/docs/cli",
    },
  },

};

// Get all provider models for mapping dropdown
export const getProviderModelsForMapping = (providers) => {
  const result = [];
  providers.forEach(conn => {
    if (conn.isActive && (conn.testStatus === "active" || conn.testStatus === "success")) {
      result.push({
        connectionId: conn.id,
        provider: conn.provider,
        name: conn.name,
        models: conn.models || [],
      });
    }
  });
  return result;
};
