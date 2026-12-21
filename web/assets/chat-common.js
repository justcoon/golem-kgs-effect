// @ts-check

import { marked } from "./vendor/marked.esm.js";

/**
 * Shared chat formatting and utilities for Golem Web Clients.
 */

/**
 * Escapes HTML characters to prevent XSS.
 * @param {any} str
 * @returns {string}
 */
export function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Normalizes mojibake UTF-8 corruption from LLM responses.
 * @param {string} text
 * @returns {string}
 */
export function cleanMojibake(text) {
  if (!text) return "";
  return text
    .replace(/â€“/g, "-")
    .replace(/â€”/g, " - ")
    .replace(/â€˜/g, "'")
    .replace(/â€™/g, "'")
    .replace(/â€œ/g, '"')
    .replace(/â€\x9d/g, '"')
    .replace(/â€/g, '"')
    .replace(/â€¢/g, "•")
    .replace(/â€¦/g, "...")
    .replace(/Â /g, " ")
    .replace(/Â\$/g, "$");
}

/**
 * Formats an ISO timestamp or date into HH:MM.
 * @param {string | undefined | null} [isoString]
 * @returns {string}
 */
export function formatTime(isoString) {
  try {
    const date = isoString ? new Date(isoString) : new Date();
    if (isNaN(date.getTime())) return "";
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

const mdRenderer = new marked.Renderer();
mdRenderer.html = ({ text }) => escapeHtml(text);

/**
 * Renders Markdown formatted text into HTML using marked (with raw HTML escaped).
 * @param {string} md
 * @returns {string}
 */
export function renderMarkdown(md) {
  if (!md) return "";
  return /** @type {string} */ (
    marked.parse(cleanMojibake(md), {
      async: false,
      breaks: true,
      gfm: true,
      renderer: mdRenderer,
    })
  );
}

/**
 * Normalizes raw Golem SSE event data into typed chat stream events.
 * Handles array batches, WIT variant keying ({ tool_start: {...} }),
 * kebab-case keys ({ "tool-start": {...} }), PascalCase ({ "ToolStart": {...} }),
 * and Effect TaggedStruct ({ _tag: "tool_start", ... }).
 *
 * @param {string} rawData
 * @returns {Array<{ tag: string, payload: any }>}
 */
export function parseStreamEvents(rawData) {
  if (!rawData) return [];
  try {
    const parsed = JSON.parse(rawData);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    /** @type {Array<{ tag: string, payload: any }>} */
    const events = [];

    for (const item of items) {
      if (typeof item === "string") {
        const lower = item.toLowerCase().trim();
        if (lower === "done" || lower === '"done"') {
          events.push({ tag: "done", payload: { content: "" } });
        }
        continue;
      }

      if (!item || typeof item !== "object") continue;

      let tag = item._tag;
      let payload = item;

      if (!tag) {
        const keys = Object.keys(item);
        if (keys.length === 1) {
          const key = keys[0];
          tag = key
            .replace(/([a-z])([A-Z])/g, "$1_$2")
            .replace(/-/g, "_")
            .toLowerCase();
          payload = item[key] || {};
        }
      } else {
        tag = String(tag)
          .replace(/([a-z])([A-Z])/g, "$1_$2")
          .replace(/-/g, "_")
          .toLowerCase();
      }

      if (tag) {
        events.push({ tag, payload });
      }
    }

    return events;
  } catch (err) {
    console.warn("Failed to parse stream event:", err);
    return [];
  }
}

/**
 * Extracts a normalized tool name from a tool call object.
 * @param {any} toolCall
 * @returns {string}
 */
export function getToolName(toolCall) {
  return toolCall?.toolName || toolCall?.tool_name || "tool";
}

/**
 * Creates a running tool card element with a spinner.
 * @param {any} toolCall
 * @returns {any}
 */
export function createRunningToolCard(toolCall) {
  const card =
    typeof document !== "undefined"
      ? document.createElement("div")
      : { className: "", innerHTML: "" };
  card.className = "tool-card running";
  card.innerHTML = `
    <span class="tool-spinner"></span>
    <span>Executing <strong>${escapeHtml(getToolName(toolCall))}</strong>...</span>
  `;
  return card;
}

/**
 * Updates a running tool card element to completed or failed state.
 * @param {any} card
 * @param {any} toolCall
 */
export function updateCompletedToolCard(card, toolCall) {
  let summary = "Completed";
  try {
    const resObj =
      typeof toolCall.result === "string" ? JSON.parse(toolCall.result) : toolCall.result;
    if (Array.isArray(resObj)) {
      summary = `${resObj.length} item${resObj.length === 1 ? "" : "s"}`;
    } else {
      summary = resObj?.summary || (resObj?.error ? `Failed: ${resObj.error}` : "Done");
    }
  } catch {
    summary = toolCall?.result ? String(toolCall.result) : "Done";
  }
  const isFailed = summary.toLowerCase().includes("failed");
  card.className = `tool-card ${isFailed ? "failed" : "completed"}`;
  card.innerHTML = `
    <span>${isFailed ? "⚠️" : "✅"}</span>
    <span><strong>${escapeHtml(getToolName(toolCall))}</strong>${summary ? ` <span class="tool-summary-divider">•</span> ${escapeHtml(summary)}` : ""}</span>
  `;
}

/**
 * Creates a static completed tool card (for historical messages or sync fallback).
 * @param {any} toolCall
 * @returns {any}
 */
export function createCompletedToolCard(toolCall) {
  const card =
    typeof document !== "undefined"
      ? document.createElement("div")
      : { className: "", innerHTML: "" };
  let summary = "";
  if (toolCall?.result) {
    try {
      const resObj =
        typeof toolCall.result === "string" ? JSON.parse(toolCall.result) : toolCall.result;
      if (Array.isArray(resObj)) {
        summary = `${resObj.length} item${resObj.length === 1 ? "" : "s"}`;
      } else {
        summary = resObj?.summary || (resObj?.error ? `Failed: ${resObj.error}` : "");
      }
    } catch {
      summary = "";
    }
  }
  const isFailed =
    summary.toLowerCase().includes("failed") || summary.toLowerCase().includes("error");
  card.className = `tool-card ${isFailed ? "failed" : "completed"}`;
  card.innerHTML = `
    <span>${isFailed ? "⚠️" : "✅"}</span>
    <span><strong>${escapeHtml(getToolName(toolCall))}</strong>${summary ? ` <span class="tool-summary-divider">•</span> ${escapeHtml(summary)}` : ""}</span>
  `;
  return card;
}


