import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fileURLToPath } from "node:url";
import agents from "./extensions/agents.ts";

export default function piAgents(pi: ExtensionAPI) {
  agents(pi, undefined, fileURLToPath(import.meta.url));
}
