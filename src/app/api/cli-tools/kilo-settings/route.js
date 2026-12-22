"use server";

import { NextResponse } from "next/server";
import { exec } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import os from "os";

const execAsync = promisify(exec);

const getLegacyDataDir = () => path.join(os.homedir(), ".local", "share", "kilo");
const getLegacyAuthPath = () => path.join(getLegacyDataDir(), "auth.json");
const getKiloConfigDir = () => path.join(os.homedir(), ".config", "kilo");
const getKiloJsoncPath = () => path.join(getKiloConfigDir(), "kilo.jsonc");
const getKiloJsonPath = () => path.join(getKiloConfigDir(), "kilo.json");
const getVscodeSettingsPath = () => path.join(os.homedir(), ".config", "Code", "User", "settings.json");

const checkInstalled = async () => {
  try {
    const isWindows = os.platform() === "win32";
    const command = isWindows ? "where kilo" : "which kilo";
    const env = isWindows
      ? { ...process.env, PATH: `${process.env.APPDATA}\\npm;${process.env.PATH}` }
      : process.env;
    await execAsync(command, { windowsHide: true, env });
    return true;
  } catch {
    try {
      await fs.access(getKiloJsoncPath());
      return true;
    } catch {
      try {
        await fs.access(getLegacyAuthPath());
        return true;
      } catch {
        return false;
      }
    }
  }
};

const readJson = async (filePath) => {
  try {
    const content = await fs.readFile(filePath, "utf-8");
    const stripped = content.replace(/,(\s*[}\]])/g, "$1");
    return JSON.parse(stripped);
  } catch {
    return null;
  }
};

const looksLike9Router = (value) => {
  const text = typeof value === "string" ? value : JSON.stringify(value || "");
  return text.includes("localhost") || text.includes("127.0.0.1") || text.includes("9router");
};

const has9RouterConfig = (auth, kiloConfig) => {
  if (auth) {
    const entry = auth["openai-compatible"] || auth["9router"];
    const baseUrl = entry?.baseUrl || entry?.baseURL || "";
    if (looksLike9Router(baseUrl)) return true;
  }
  if (kiloConfig?.provider) {
    for (const entry of Object.values(kiloConfig.provider)) {
      const baseUrl = entry?.options?.baseURL || entry?.options?.baseUrl || "";
      if (looksLike9Router(baseUrl)) return true;
    }
  }
  return false;
};

function buildKiloJsonc({ baseUrl, apiKey, model }) {
  const modelId = String(model || "kc/kilo-auto/free").replace(/^9router\//, "");
  return {
    $schema: "https://app.kilo.ai/config.json",
    model: `9router/${modelId}`,
    provider: {
      "9router": {
        npm: "@ai-sdk/openai-compatible",
        name: "420router",
        options: {
          apiKey,
          baseURL: baseUrl,
        },
      },
    },
  };
}

export async function GET() {
  try {
    const installed = await checkInstalled();
    const auth = await readJson(getLegacyAuthPath());
    const kiloConfig = (await readJson(getKiloJsoncPath())) || (await readJson(getKiloJsonPath()));
    return NextResponse.json({
      installed,
      settings: { auth: auth ? Object.keys(auth) : [] },
      has9Router: has9RouterConfig(auth, kiloConfig),
      authPath: getLegacyAuthPath(),
      configPath: getKiloJsoncPath(),
      message: installed ? undefined : "Kilo Code CLI is not installed",
    });
  } catch (error) {
    console.log("Error checking kilo settings:", error);
    return NextResponse.json({ error: "Failed to check kilo settings" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const { baseUrl, apiKey, model } = await request.json();
    if (!baseUrl || !apiKey || !model) {
      return NextResponse.json({ error: "baseUrl, apiKey and model are required" }, { status: 400 });
    }

    const normalizedBaseUrl = baseUrl.endsWith("/v1") ? baseUrl : `${baseUrl}/v1`;
    const kiloConfig = buildKiloJsonc({ baseUrl: normalizedBaseUrl, apiKey, model });

    await fs.mkdir(getKiloConfigDir(), { recursive: true });
    await fs.writeFile(getKiloJsoncPath(), `${JSON.stringify(kiloConfig, null, 2)}\n`);

    await fs.mkdir(getLegacyDataDir(), { recursive: true });
    const auth = (await readJson(getLegacyAuthPath())) || {};
    auth["openai-compatible"] = {
      type: "api-key",
      apiKey,
      baseUrl: normalizedBaseUrl,
      model,
    };
    auth["9router"] = auth["openai-compatible"];
    await fs.writeFile(getLegacyAuthPath(), JSON.stringify(auth, null, 2));

    try {
      const vscode = (await readJson(getVscodeSettingsPath())) || {};
      vscode["kilocode.customProvider"] = { name: "420router", baseURL: normalizedBaseUrl, apiKey };
      vscode["kilocode.defaultModel"] = model;
      await fs.writeFile(getVscodeSettingsPath(), JSON.stringify(vscode, null, 2));
    } catch { /* VS Code settings not writable */ }

    return NextResponse.json({
      success: true,
      message: "Kilo Code settings applied successfully!",
      configPath: getKiloJsoncPath(),
      authPath: getLegacyAuthPath(),
    });
  } catch (error) {
    console.log("Error updating kilo settings:", error);
    return NextResponse.json({ error: "Failed to update kilo settings" }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    const auth = await readJson(getLegacyAuthPath());
    if (auth) {
      delete auth["openai-compatible"];
      delete auth["9router"];
      await fs.writeFile(getLegacyAuthPath(), JSON.stringify(auth, null, 2));
    }

    const kiloConfig = (await readJson(getKiloJsoncPath())) || (await readJson(getKiloJsonPath()));
    if (kiloConfig?.provider?.["9router"]) {
      delete kiloConfig.provider["9router"];
      if (typeof kiloConfig.model === "string" && kiloConfig.model.startsWith("9router/")) {
        delete kiloConfig.model;
      }
      await fs.writeFile(getKiloJsoncPath(), `${JSON.stringify(kiloConfig, null, 2)}\n`);
    }

    try {
      const vscode = await readJson(getVscodeSettingsPath());
      if (vscode) {
        delete vscode["kilocode.customProvider"];
        delete vscode["kilocode.defaultModel"];
        await fs.writeFile(getVscodeSettingsPath(), JSON.stringify(vscode, null, 2));
      }
    } catch { /* ignore */ }

    return NextResponse.json({ success: true, message: "420router settings removed from Kilo Code" });
  } catch (error) {
    console.log("Error resetting kilo settings:", error);
    return NextResponse.json({ error: "Failed to reset kilo settings" }, { status: 500 });
  }
}
