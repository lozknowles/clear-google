#!/usr/bin/env node

import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { fileURLToPath } from "node:url";

function parseArgs(argv) {
  const options = { remote: "origin", branch: "main", push: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => argv[++i];
    if (arg === "--provider") options.provider = value();
    else if (arg === "--repo") options.repo = value();
    else if (arg === "--remote") options.remote = value();
    else if (arg === "--branch") options.branch = value();
    else if (arg === "--token-env") options.tokenEnv = value();
    else if (arg === "--token-stdin") options.tokenStdin = true;
    else if (arg === "--push") options.push = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function help() {
  console.log(`
Activate a GitHub or GitLab remote

Usage:
  npm run activate -- --provider github --repo OWNER/REPO --push
  npm run activate -- --provider gitlab --repo GROUP/REPO --token-env GITLAB_TOKEN --push
  Get-Content token.txt | npm run activate -- --provider github --repo OWNER/REPO --token-stdin --push

Credentials:
  Existing Git Credential Manager credentials are used by default.
  --token-env NAME reads a token from an environment variable.
  --token-stdin reads a token from standard input.
  Tokens are never written to Git config or the remote URL.
`);
}

function run(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env, shell: false });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`))));
    child.on("error", reject);
  });
}

function capture(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "inherit"], env, shell: false });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.on("exit", (code) => (code === 0 ? resolve(output.trim()) : reject(new Error(`${command} exited with ${code}`))));
    child.on("error", reject);
  });
}

async function readStdin() {
  const rl = createInterface({ input: stdin, output: stdout, terminal: false });
  const lines = [];
  for await (const line of rl) lines.push(line);
  rl.close();
  return lines.join("\n").trim();
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return help();
  if (!["github", "gitlab"].includes(options.provider) || !options.repo) {
    throw new Error("--provider github|gitlab and --repo OWNER/REPO are required");
  }

  const host = options.provider === "github" ? "github.com" : "gitlab.com";
  const url = `https://${host}/${options.repo.replace(/\.git$/, "")}.git`;
  const remotes = (await capture("git", ["remote"])).split(/\r?\n/).filter(Boolean);
  if (remotes.includes(options.remote)) {
    await run("git", ["remote", "set-url", options.remote, url]);
  } else {
    await run("git", ["remote", "add", options.remote, url]);
  }
  await run("git", ["branch", "-M", options.branch]);
  console.log(`Activated ${options.remote}: ${url}`);

  if (!options.push) return;

  let token;
  if (options.tokenEnv) token = process.env[options.tokenEnv];
  if (options.tokenStdin) token = await readStdin();
  if ((options.tokenEnv || options.tokenStdin) && !token) {
    throw new Error("The requested credential source did not contain a token");
  }

  const env = { ...process.env };
  if (token) {
    env.GIT_AUTH_TOKEN = token;
    env.GIT_AUTH_USERNAME = options.provider === "github" ? "x-access-token" : "oauth2";
    env.GIT_ASKPASS = fileURLToPath(new URL("./git-askpass.cmd", import.meta.url));
    env.GIT_TERMINAL_PROMPT = "0";
  }
  await run("git", ["push", "-u", options.remote, options.branch], env);
}

main().catch((error) => {
  console.error(`ERROR: ${error.message}`);
  process.exitCode = 1;
});
