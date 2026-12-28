import { CLI_TOOLS } from "@/shared/constants/cliTools";

export const SYSTEMS = ["Windows", "macOS", "Linux"];
const POPULAR = ["desktop", "claude", "codex", "cursor", "opencode", "kilo"];
const LABELS = {
  desktop: "Claude Code Desktop", claude: "Claude Code CLI", cowork: "Claude Cowork",
  codex: "Codex CLI / App", roo: "Roo Code", pi: "Pi", generic: "Other OpenAI-compatible app",
};
const label = (id) => LABELS[id] || CLI_TOOLS[id].name;
export const CLIENTS = [...POPULAR, ...Object.keys(CLI_TOOLS).filter((id) => !POPULAR.includes(id))
  .sort((a, b) => label(a).localeCompare(label(b))), "generic"].map((id) => ({ value: id, label: label(id) }));

export function detectSystem(platform) {
  if (/^win/i.test(platform)) return "Windows";
  if (/mac|iphone|ipad/i.test(platform)) return "macOS";
  return "Linux";
}

const APP_STEPS = {
  cursor: ["Open Cursor Settings", "Go to Models and expand API Keys. Turn on OpenAI API Key.", "Enable Override OpenAI Base URL. Paste the URL and key, then choose Add Custom Model and paste the model ID.", "Save, open a new chat and select your model instead of Auto."],
  cline: ["Open Cline in VS Code", "Install the Cline extension if needed. Open its sidebar and click the settings gear."],
  kilo: ["Open Kilo Code in VS Code", "Install the Kilo Code extension if needed. Open Kilo Code, then Settings and Providers."],
  roo: ["Open Roo Code in VS Code", "Open the Roo Code sidebar and click the settings gear."],
  windsurf: ["Open Windsurf", "Open the Cascade model picker. If your version offers Add Provider, choose it."],
  zed: ["Open Zed settings", "Go to Agent, then Models and Add Provider."],
  generic: ["Open your app settings", "Find Models or Providers and choose Add provider or Custom endpoint."],
};

const START = {
  codex: "Run codex in your project folder or restart the Codex app.",
  opencode: "Run opencode, type /models and select your model under 420router.",
  openclaw: "Restart OpenClaw and use /model to select your model under 9router.",
  grok: "Run grok --model 9router.", "grok-build": "Run grok --model 9router.",
  droid: "Run droid and select the new custom model.", continue: "Reload VS Code and choose 420router in Continue.",
  copilot: "Reload VS Code and pick the new model in Copilot Chat.",
  pi: "Run pi and use /model to choose the new model.", omp: "Run omp and use /model to choose the new model.",
  crush: "Run crush and select the 420router provider.", jcode: "Run jcode --provider-profile 9router.",
};
const COMMANDS = { hermes: "hermes", forge: "forge", smelt: "smelt", codewhale: "codewhale", qwen: "qwen", "deepseek-tui": "deepseek" };
const INDIRECT = {
  devin: "Devin CLI uses its own sign-in. It cannot use this key as a direct replacement. Choose a client with a custom API endpoint instead.",
  "kiro-cli": "Kiro CLI signs in through AWS. It does not have a custom API URL field. Use a compatible client instead.",
  opendesign: "OpenDesign uses the app it runs in. Set up that app with this key first, then install OpenDesign in it. There is no separate API key field.",
};
const TERMINAL = {
  claude: { url: "ANTHROPIC_BASE_URL", token: "ANTHROPIC_AUTH_TOKEN", command: "claude --model" },
  aider: { url: "OPENAI_API_BASE", token: "OPENAI_API_KEY", command: "aider --model", prefix: "openai/" },
  amp: { url: "OPENAI_BASE_URL", token: "OPENAI_API_KEY", command: "amp --model" },
  "gemini-cli": { url: "GOOGLE_GEMINI_BASE_URL", token: "GEMINI_API_KEY", command: "gemini --model" },
};

const step = (title, text) => ({ title, text });
const pathForOS = (path, windows) => windows ? path.replace(/^~\//, "%USERPROFILE%/").replaceAll("/", "\\") : path;
const quoted = (value, windows) => `'${String(value).replaceAll("'", windows ? "''" : "'\\''")}'`;

function terminalBlock(id, windows, url, model) {
  const { url: name, token, command, prefix = "" } = TERMINAL[id];
  const set = (key, value) => windows ? `$env:${key} = ${quoted(value, true)}` : `export ${key}=${quoted(value, false)}`;
  const commands = (key) => {
    if (/[\p{Cc}\p{Cf}]/u.test(key) || (windows && /[‘’‚‛]/u.test(key))) throw new Error("Invalid key");
    return [set(name, url), set(token, key), `${command} ${quoted(prefix + model, windows)}`].join("\n");
  };
  return { title: windows ? "PowerShell" : "Terminal", render: commands, secret: true };
}

function fileBlocks(id, system, url, model) {
  const windows = system === "Windows";
  const tool = CLI_TOOLS[id === "grok-build" ? "grok" : id];
  let { title, code } = tool.guide.codeBlock || {};
  if (id === "qwen") {
    title = "~/.qwen/settings.json";
    code = tool.codeBlock.code;
  } else if (id === "deepseek-tui") {
    title = "~/.deepseek/config.toml";
    code = 'provider = "openai"\n\n[providers.openai]\nbase_url = "{{baseUrl}}"\napi_key = "{{apiKey}}"\nmodel = "{{model}}"';
  } else if (id === "copilot") {
    title = windows ? "%APPDATA%/Code/User/chatLanguageModels.json" : system === "macOS"
      ? "~/Library/Application Support/Code/User/chatLanguageModels.json" : "~/.config/Code/User/chatLanguageModels.json";
  } else if (id === "jcode") {
    code = '[providers.9router]\ntype = "openai-compatible"\nbase_url = "{{baseUrl}}"\nauth = "bearer"\napi_key_env = "JCODE_9ROUTER_API_KEY"\nenv_file = "provider-9router.env"\ndefault_model = "{{model}}"\nrequires_api_key = true';
  }
  const blocks = [{
    title: pathForOS(title, windows), secret: code.includes("{{apiKey}}"),
    render: (apiKey) => code.replace(/\{\{(baseUrl|apiKey|model)\}\}/g, (_, field) =>
      JSON.stringify({ baseUrl: url, apiKey, model }[field]).slice(1, -1)),
  }];
  if (id === "jcode") blocks.push({
    title: pathForOS("~/.config/jcode/provider-9router.env", windows), secret: true,
    render: (key) => `JCODE_9ROUTER_API_KEY=${key}`,
  });
  return blocks;
}

export function buildSetup(id, system, origin, model, persistent = false) {
  const tool = CLI_TOOLS[id === "desktop" ? "cowork" : id];
  const name = label(id);
  const windows = system === "Windows";
  const shell = windows ? "PowerShell" : "Terminal";
  const desktop = id === "desktop" || id === "cowork";
  const root = new URL(origin).origin;
  if (/[\p{Cc}\p{Cf}]/u.test(model) || (TERMINAL[id] && windows && /[‘’‚‛]/u.test(model))) {
    return { note: "This model name contains characters that cannot be copied safely. Select a different model." };
  }
  const url = desktop || ["claude", "gemini-cli", "droid"].includes(id) ? root : `${root}/v1`;
  const docs = tool?.docsUrl;
  if (INDIRECT[id]) return { note: INDIRECT[id], docs, alternative: id === "opendesign" ? "claude" : "opencode" };
  if (desktop) {
    if (system === "Linux") return { note: "Claude Desktop is available for macOS and Windows. On Linux, use Claude Code in Terminal.", alternative: "claude", docs };
    const menu = windows ? "On the sign-in screen, open the top-left menu." : "Use the menu bar at the top of your screen.";
    return { url, docs: "https://claude.com/docs/third-party/claude-desktop/in-app-configuration", install: "https://claude.ai/download", steps: [
      step("Open Claude Desktop", `${menu} Choose Help > Troubleshooting > Enable Developer Mode.`),
      step("Connect the gateway", "Go to Developer > Configure Third-Party Inference. Choose Gateway, Static API key and Bearer. Copy the Base URL and API key into the matching fields."),
      step("Add the model and restart", `Paste the Model ID under Models. Click Test connection > Apply Changes > Save & Restart. Choose third-party inference and open ${id === "desktop" ? "Code" : "Claude"}.`),
    ] };
  }
  if (APP_STEPS[id]) {
    const [title, text, paste, start] = APP_STEPS[id];
    return { url, docs, steps: [step(title, text), step("Connect to 420router", paste || "Choose OpenAI Compatible as the provider. Copy each value here into the field with the same name."), step("Start a chat", start || "Save the settings and select the model you just added in a new chat.")] };
  }
  if (id === "claude" && persistent) {
    const title = pathForOS("~/.claude/settings.json", windows);
    const render = (apiKey) => JSON.stringify({ env: {
      ANTHROPIC_BASE_URL: root, ANTHROPIC_AUTH_TOKEN: apiKey, ANTHROPIC_MODEL: model,
      ...Object.fromEntries(tool.defaultModels.map(({ envKey }) => [envKey, model])),
    } }, null, 2);
    return { url, docs, install: "https://code.claude.com/docs/en/setup", blocks: [{ title, secret: true, render }], steps: [
      step("Open your Claude Code settings", `Install Claude Code if needed. ${windows ? "Press Win + R, enter %USERPROFILE%\\.claude and press Enter." : system === "macOS" ? "In Finder, press Cmd + Shift + G and enter ~/.claude." : "In your home folder, press Ctrl + H and open .claude."} Open or create settings.json in a text editor.`),
      step("Save the configuration", "If the file is empty, paste the whole config. Otherwise, back it up and add the entries under env without removing existing settings. This applies to every project."),
      step("Restart Claude Code", `Open ${shell} in your project folder, run claude and send “Hello”. Check Recent requests below.`),
    ] };
  }
  if (TERMINAL[id]) {
    const install = id === "claude" ? "https://code.claude.com/docs/en/setup" : tool.guide.steps[0].docsUrl || docs;
    return { url, docs, install, terminal: true, blocks: [terminalBlock(id, windows, url, model)], steps: [
      step(`Open ${shell}`, `Install ${name} if needed. ${windows ? "In File Explorer, open your project folder. Type powershell in the address bar and press Enter." : "Open Terminal in your project folder."}`),
      step("Paste the commands", "Click Copy commands, paste into the terminal and press Enter. The app starts with the selected model."),
      step("Check the connection", "Send “Hello” and check Recent requests below. Repeat step 2 each time you open a new terminal."),
    ] };
  }
  const blocks = fileBlocks(id, system, url, model);
  const install = id === "qwen" ? "https://github.com/QwenLM/qwen-code" : id === "codex" ? "https://developers.openai.com/codex/quickstart/" : tool.guide.steps[0].docsUrl || docs;
  const folderTip = windows ? "Paste the folder path into File Explorer’s address bar." : system === "macOS" ? "In Finder, press Cmd + Shift + G to open the folder." : "In Files, press Ctrl + H to show hidden folders.";
  return { url, docs, install, blocks, steps: [
    step(`Open the ${name} config`, `Install ${name} if needed. ${folderTip} Open the listed file in a text editor. Create any missing folders or files.`),
    step(blocks.length > 1 ? "Save both files" : "Paste and save", "Copy the configuration into the matching file. If it already contains settings, back it up and merge the new entries instead of replacing everything."),
    step("Try it out", `${START[id] || `Run ${COMMANDS[id]} in ${shell}.`} Send a short message and check Recent requests below.`),
  ] };
}
