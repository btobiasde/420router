"use server";

import { NextResponse } from "next/server";
import { exec } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { parseTOML, stringifyTOML } from "confbox";
import {
  apply9RouterGrokConfig,
  getGrokHomeDir,
  has9RouterGrokConfig,
  remove9RouterGrokConfig,
} from "@/lib/cli-tools/grokConfig";

const execAsync = promisify(exec);

const getGrokDir = () => getGrokHomeDir(os.homedir(), process.env.GROK_HOME);
const getGrokConfigPath = () => path.join(getGrokDir(), "config.toml");

const checkGrokInstalled = async () => {
  try {
    const isWindows = os.platform() === "win32";
    const command = isWindows ? "where grok" : "which grok";
    const env = isWindows
      ? { ...process.env, PATH: `${process.env.USERPROFILE}\\.grok\\bin;${process.env.PATH}` }
      : { ...process.env, PATH: `${process.env.HOME}/.grok/bin:${process.env.PATH}` };
    await execAsync(command, { windowsHide: true, env });
    return true;
  } catch {
    try {
      await fs.access(getGrokConfigPath());
      return true;
    } catch {
      return false;
    }
  }
};

const readParsedConfig = async () => {
  try {
    const content = await fs.readFile(getGrokConfigPath(), "utf-8");
    return parseTOML(content) || {};
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
};

export async function GET() {
  try {
    const isInstalled = await checkGrokInstalled();
    if (!isInstalled) {
      return NextResponse.json({
        installed: false,
        config: null,
        has9Router: false,
        message: "Grok CLI is not installed",
      });
    }

    const config = await readParsedConfig();
    return NextResponse.json({
      installed: true,
      config,
      has9Router: has9RouterGrokConfig(config),
      configPath: getGrokConfigPath(),
    });
  } catch (error) {
    console.log("Error checking grok settings:", error);
    return NextResponse.json({ error: "Failed to check grok settings" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const { baseUrl, apiKey, model } = await request.json();
    if (!baseUrl || !apiKey || !model) {
      return NextResponse.json({ error: "baseUrl, apiKey and model are required" }, { status: 400 });
    }

    const grokDir = getGrokDir();
    await fs.mkdir(grokDir, { recursive: true });

    const existing = await readParsedConfig();
    const next = apply9RouterGrokConfig(existing, { baseUrl, apiKey, model });
    await fs.writeFile(getGrokConfigPath(), stringifyTOML(next), "utf-8");

    return NextResponse.json({
      success: true,
      message: "Grok CLI configured. Run: grok  (then /model 9router if needed)",
      configPath: getGrokConfigPath(),
    });
  } catch (error) {
    console.log("Error configuring grok:", error);
    return NextResponse.json({ error: error.message || "Failed to configure grok" }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    const existing = await readParsedConfig();
    if (!has9RouterGrokConfig(existing)) {
      return NextResponse.json({ success: true, message: "No 420router Grok configuration to remove" });
    }

    const next = remove9RouterGrokConfig(existing);
    await fs.writeFile(getGrokConfigPath(), stringifyTOML(next), "utf-8");

    return NextResponse.json({
      success: true,
      message: "420router configuration removed from Grok CLI",
    });
  } catch (error) {
    console.log("Error removing grok configuration:", error);
    return NextResponse.json({ error: error.message || "Failed to reset grok settings" }, { status: 500 });
  }
}
