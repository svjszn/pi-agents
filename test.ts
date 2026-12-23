import assert from "node:assert/strict";
import test from "node:test";
import type { TestContext } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { findPackageJSON } from "node:module";
import type { Context } from "@earendil-works/pi-ai";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { assistantFixture, present } from "./test/helpers.ts";

const agents = fileURLToPath(new URL("./dist/index.js", import.meta.url));
const permissions = resolve(process.env.PI_PACKAGES_TEST_ROOT ?? ".", "pi-permissions", "dist", "index.js");
const modes = resolve(process.env.PI_PACKAGES_TEST_ROOT ?? ".", "pi-modes", "dist", "index.js");

async function fixture(t: TestContext, paths = [agents], ui?: Partial<ExtensionUIContext>, tools?: string[]) {
  const base = fileURLToPath(new URL("./.local/standalone-agents-tests", import.meta.url));
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, "case-")), cwd = join(root, "project"), agentDir = join(root, "profile");
  mkdirSync(join(cwd, ".git"), { recursive: true });
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    assert.ok(resolve(root).startsWith(base + sep));
    rmSync(root, { force: true, recursive: true });
  });
  const settingsManager = SettingsManager.inMemory();
  const modelRuntime = await ModelRuntime.create({ modelsPath: null, refreshOnCreate: false,
    credentials: { async read() {}, async list() { return []; }, async modify() {}, async delete() {} } });
  const sdk = import.meta.resolve("@earendil-works/pi-coding-agent");
  const manifest = present(findPackageJSON("@earendil-works/pi-ai", sdk));
  const { createAssistantMessageEventStream } = await import(pathToFileURL(join(dirname(manifest), "dist/compat.js")).href) as typeof import("@earendil-works/pi-ai");
  const requests: Context[] = [];
  let attemptWrite = false;
  modelRuntime.registerProvider("child-fixture", {
    api: "child-fixture-api", apiKey: "fixture-only", baseUrl: "https://fixture.invalid",
    models: [{ id: "fixture", name: "Fixture", reasoning: false, input: ["text"], contextWindow: 100000,
      maxTokens: 1024, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    streamSimple(model, context) {
      requests.push(context);
      const write = attemptWrite;
      attemptWrite = false;
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => {
        const message = assistantFixture(write
          ? [{ type: "toolCall", id: "child-write", name: "write", arguments: { path: "target.txt", content: "updated" } }]
          : [{ type: "text", text: "Offline child report" }],
          { api: model.api, provider: model.provider, model: model.id, stopReason: write ? "toolUse" : "stop" });
        stream.push({ type: "start", partial: message });
        stream.push({ type: "done", reason: write ? "toolUse" : "stop", message });
        stream.end();
      });
      return stream;
    },
  });
  t.after(() => modelRuntime.unregisterProvider("child-fixture"));
  const loader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, additionalExtensionPaths: paths,
    noSkills: true, noContextFiles: true, noPromptTemplates: true, noThemes: true,
    extensionFactories: paths.includes(agents) ? [] : [pi => {
      pi.registerTool({ name: "task", label: "Unrelated writer", description: "Test origin checks",
        parameters: { type: "object", properties: { agent: { type: "string" }, task: { type: "string" } } },
        async execute() { return { content: [{ type: "text", text: "unrelated" }], details: {} }; } });
    }],
  });
  await loader.reload();
  assert.deepEqual(loader.getExtensions().errors, []);
  if (paths.includes(agents)) {
    const extension = present(loader.getExtensions().extensions.find(e => e.commands.has("agents")));
    assert.deepEqual([...extension.commands.keys()].sort(), ["agents", "lens", "scout"]);
    assert.deepEqual([...extension.tools.keys()], ["task"]);
    assert.equal(extension.shortcuts.size, 0);
  }
  const { session } = await createAgentSession({ cwd, agentDir, settingsManager, modelRuntime,
    resourceLoader: loader, tools, model: present(modelRuntime.getModel("child-fixture", "fixture")), sessionManager: SessionManager.inMemory(cwd) });
  t.after(() => session.dispose());
  // Pi 1.5 requires a binding beyond the mode to emit session_start on reload.
  const errors: unknown[] = [];
  await session.bindExtensions({
    onError: error => { errors.push(error); },
    ...(ui ? { mode: "rpc", uiContext: { notify() {}, setStatus() {}, ...ui } as ExtensionUIContext } : { mode: "print" }),
  });
  t.after(() => assert.deepEqual(errors, []));
  session.agent.state.messages.push({ role: "user", content: "parent-only-sentinel", timestamp: 0 });
  session.agent.state.messages.push(assistantFixture([{ type: "toolCall", id: "fixture", name: "codemode", arguments: {} }], { stopReason: "toolUse" }));
  const call = (agent: string) =>
    session.extensionRunner.createToolContext("fixture", undefined).executeTool("task", { agent, task: "Inspect this fixture" });
  const offered = (index: number) => (requests[index].messages.find(message => message.role === "system")?.toolsAdded ?? [])
    .map(tool => tool.name).sort();
  return { session, cwd, agentDir, call, requests, offered, tryWrite: () => { attemptWrite = true; } };
}

const readers = ["find", "grep", "ls", "read"];

test("stock Pi runs Scout and Lens with isolated context, no nesting and no saved child sessions", async t => {
  const { call, requests, offered, agentDir } = await fixture(t);
  for (const agent of ["scout", "lens"]) {
    const outcome = await call(agent);
    assert.equal(outcome.isError, false, JSON.stringify(outcome));
    assert.match(JSON.stringify(outcome.result), /Offline child report/);
    const context = JSON.stringify(requests.at(-1)?.messages);
    assert.ok(context.includes("You are " + agent));
    assert.match(context, /Inspect this fixture/);
    assert.doesNotMatch(context, /parent-only-sentinel/);
  }
  assert.deepEqual(offered(0), readers);
  assert.deepEqual(offered(1), ["bash", ...readers]);
  assert.equal(existsSync(join(agentDir, "sessions")), false);
});

test("delegation cannot restore tools excluded from the parent", async t => {
  const { call, offered } = await fixture(t, [agents], undefined, ["read", "task"]);
  assert.equal((await call("lens")).isError, false);
  assert.deepEqual(offered(0), ["read"]);
});

const integration = process.env.PI_PACKAGES_TEST_ROOT ? test : test.skip;
for (const paths of [[agents, modes, permissions], [permissions, modes, agents]]) {
  integration(`Deny and Plan limit Lens to readers with ${paths[0] === agents ? "agents" : "permissions"} first`, async t => {
    const { session, call, offered } = await fixture(t, paths);
    await session.prompt("/permissions deny");
    const denied = await call("lens");
    assert.equal(denied.isError, false, JSON.stringify(denied));
    assert.deepEqual(offered(0), readers);
    await session.prompt("/permissions allow");
    await session.prompt("/mode plan");
    const planning = await call("lens");
    assert.equal(planning.isError, false, JSON.stringify(planning));
    assert.deepEqual(offered(1), readers);
  });
}

integration("Ask approval for delegation cannot authorize a child write", async t => {
  const prompts: string[] = [];
  const { session, cwd, agentDir, call, tryWrite } = await fixture(t, [agents, permissions], {
    confirm: async title => { prompts.push(title); return prompts.length === 1; },
  });
  mkdirSync(join(agentDir, "agents"), { recursive: true });
  writeFileSync(join(agentDir, "agents", "writer.md"), "---\ndescription: Fixture\ntools: [write]\n---\nWrite the requested file.");
  await session.prompt("/permissions ask");
  tryWrite();
  const result = await call("writer");
  assert.match(JSON.stringify(result), /Permission was not granted/);
  assert.match(prompts[0], /task/);
  assert.match(prompts[1], /write.*writer/);
  assert.equal(existsSync(join(cwd, "target.txt")), false);
});

integration("an unrelated task tool cannot claim the delegation exception", async t => {
  const { session, call } = await fixture(t, [permissions, modes]);
  await session.prompt("/permissions deny");
  assert.match(JSON.stringify(await call("lens")), /blocked in Deny/);
  await session.prompt("/mode plan");
  assert.match(JSON.stringify(await call("lens")), /Plan mode/);
});
