import { Tool } from "@golemcloud/effect-golem";

// Keep Tool client runtime linked so toolDefinition.client() is available in guest
void Tool.client;

export * from "./knowledge-tools.js";
