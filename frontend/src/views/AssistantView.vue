<script setup lang="ts">
import { ref, onMounted, nextTick, watch, computed } from 'vue';
import { marked } from 'marked';
import { ApiService } from '../services/api';
import type {
  ActiveToolStatus,
  ChatChunk,
  ChatMessage,
  ToolCallRecord,
} from '../types/api';

const sessionId = ref(localStorage.getItem('golem_kgs_frontend_sessionId') || 'default');
const messages = ref<ChatMessage[]>([]);
const isLoading = ref(false);
const isStreaming = ref(false);
const activeTools = ref<ActiveToolStatus[]>([]);
const streamingText = ref('');
const error = ref<string | null>(null);

const inputMessage = ref('');
const inputRef = ref<HTMLInputElement | null>(null);
const chatContainer = ref<HTMLElement | null>(null);
const useStreaming = ref(true);

const showHistoryDropdown = ref(false);
const historyIndex = ref(-1);
const currentDraft = ref('');

const hasMessages = computed(() => messages.value.length > 0);

const userMessageHistory = computed(() => {
  const list: string[] = [];
  for (let i = messages.value.length - 1; i >= 0; i--) {
    const msg = messages.value[i];
    if (msg?.role === 'user' && msg.content && msg.content.trim()) {
      const text = msg.content.trim();
      if (!list.includes(text)) {
        list.push(text);
      }
    }
  }
  return list;
});

const samplePrompts = [
  'Give me an overview of what is currently in the knowledge base.',
  'What are the top connected entities in the knowledge graph?',
  'Search the knowledge base for Golem and summarize key concepts.',
  'How does durable execution work according to the ingested documents?',
];

const scrollToBottom = async () => {
  await nextTick();
  if (chatContainer.value) {
    chatContainer.value.scrollTop = chatContainer.value.scrollHeight;
  }
};

async function fetchHistory() {
  try {
    messages.value = await ApiService.getAssistantHistory(sessionId.value);
    await scrollToBottom();
  } catch (err) {
    console.warn('Could not fetch assistant history:', err);
  }
}

function handleSessionChange() {
  const trimmed = sessionId.value.trim() || 'default';
  sessionId.value = trimmed;
  localStorage.setItem('golem_kgs_frontend_sessionId', trimmed);
  fetchHistory();
}

onMounted(() => {
  fetchHistory();
});

watch(
  () => messages.value.length,
  () => {
    scrollToBottom();
  },
);

watch(
  () => streamingText.value,
  () => {
    scrollToBottom();
  },
);

const reuseMessage = (content: string, autoSend = false) => {
  if (autoSend) {
    showHistoryDropdown.value = false;
    historyIndex.value = -1;
    currentDraft.value = '';
    handleSend(content);
  } else {
    inputMessage.value = content;
    showHistoryDropdown.value = false;
    historyIndex.value = -1;
    nextTick(() => {
      inputRef.value?.focus();
    });
  }
};

const handleKeyDown = (e: KeyboardEvent) => {
  if (e.key === 'ArrowUp') {
    const input = inputRef.value;
    const isAtStart = !input || input.selectionStart === 0;
    if (userMessageHistory.value.length > 0 && isAtStart) {
      if (historyIndex.value === -1) {
        currentDraft.value = inputMessage.value;
      }
      if (historyIndex.value < userMessageHistory.value.length - 1) {
        historyIndex.value++;
        inputMessage.value = userMessageHistory.value[historyIndex.value] ?? '';
        e.preventDefault();
      }
    }
  } else if (e.key === 'ArrowDown') {
    if (historyIndex.value > 0) {
      historyIndex.value--;
      inputMessage.value = userMessageHistory.value[historyIndex.value] ?? '';
      e.preventDefault();
    } else if (historyIndex.value === 0) {
      historyIndex.value = -1;
      inputMessage.value = currentDraft.value;
      e.preventDefault();
    }
  } else if (e.key === 'Escape') {
    if (showHistoryDropdown.value) {
      showHistoryDropdown.value = false;
    } else if (historyIndex.value !== -1) {
      inputMessage.value = currentDraft.value;
      historyIndex.value = -1;
    }
  }
};

const handleSend = async (textToSend?: string) => {
  const message = (textToSend || inputMessage.value).trim();
  if (!message || isLoading.value) return;

  inputMessage.value = '';
  historyIndex.value = -1;
  currentDraft.value = '';
  showHistoryDropdown.value = false;

  messages.value.push({
    role: 'user',
    content: message,
    timestamp: new Date().toISOString(),
    type: 'ok',
  });

  isLoading.value = true;
  error.value = null;
  activeTools.value = [];
  streamingText.value = '';

  const accumulatedToolCalls: ToolCallRecord[] = [];
  let streamHadError = false;

  if (useStreaming.value) {
    isStreaming.value = true;
    try {
      await ApiService.streamChatWithAssistant(
        sessionId.value,
        message,
        (chunk: ChatChunk) => {
          switch (chunk._tag) {
            case 'tool_start': {
              const tc = chunk.toolCall;
              const finalId = tc.id || `${tc.toolName}-${Date.now()}`;
              activeTools.value.push({
                id: finalId,
                name: tc.toolName,
                status: 'running',
                summary: chunk.content,
              });
              accumulatedToolCalls.push({
                id: finalId,
                toolName: tc.toolName,
                arguments: tc.arguments ?? '',
                result: '',
              });
              break;
            }
            case 'tool_result': {
              const tc = chunk.toolCall;
              const finalId = tc.id;
              const tool = activeTools.value.find((t) =>
                finalId
                  ? t.id === finalId
                  : t.name === tc.toolName && t.status === 'running',
              );
              if (tool) {
                tool.status = 'completed';
                tool.summary = chunk.content;
              }
              const existingTc = accumulatedToolCalls.find((t) =>
                finalId ? t.id === finalId : t.toolName === tc.toolName && !t.result,
              );
              if (existingTc) {
                existingTc.result = tc.result || chunk.content;
                if (tc.arguments && !existingTc.arguments) {
                  existingTc.arguments = tc.arguments;
                }
              } else {
                accumulatedToolCalls.push({
                  id: finalId || `${tc.toolName}-${Date.now()}`,
                  toolName: tc.toolName,
                  arguments: tc.arguments ?? '',
                  result: tc.result || chunk.content,
                });
              }
              break;
            }
            case 'text_delta':
              streamingText.value += chunk.content;
              break;
            case 'error':
              streamHadError = true;
              error.value = chunk.content;
              messages.value.push({
                role: 'assistant',
                content: chunk.content,
                toolCalls:
                  accumulatedToolCalls.length > 0
                    ? [...accumulatedToolCalls]
                    : undefined,
                timestamp: new Date().toISOString(),
                type: 'error',
              });
              break;
            case 'done':
              if (!streamHadError && streamingText.value) {
                messages.value.push({
                  role: 'assistant',
                  content: streamingText.value,
                  toolCalls:
                    accumulatedToolCalls.length > 0
                      ? [...accumulatedToolCalls]
                      : undefined,
                  timestamp: new Date().toISOString(),
                  type: 'ok',
                });
              }
              break;
          }
        },
      );
    } catch (streamErr) {
      console.warn('Streaming failed, falling back to sync chat:', streamErr);
      try {
        const res = await ApiService.chatWithAssistant(sessionId.value, message);
        messages.value.push({
          role: 'assistant',
          content: res.reply,
          toolCalls: res.toolCallsUsed,
          timestamp: new Date().toISOString(),
          type: res.type ?? 'ok',
        });
      } catch (syncErr: unknown) {
        error.value =
          syncErr instanceof Error
            ? syncErr.message
            : 'Failed to communicate with Knowledge Assistant.';
      }
    } finally {
      isStreaming.value = false;
      isLoading.value = false;
      streamingText.value = '';
      activeTools.value = [];
      await scrollToBottom();
    }
  } else {
    try {
      const res = await ApiService.chatWithAssistant(sessionId.value, message);
      messages.value.push({
        role: 'assistant',
        content: res.reply,
        toolCalls: res.toolCallsUsed,
        timestamp: new Date().toISOString(),
        type: res.type ?? 'ok',
      });
    } catch (syncErr: unknown) {
      error.value =
        syncErr instanceof Error
          ? syncErr.message
          : 'Failed to communicate with Knowledge Assistant.';
    } finally {
      isLoading.value = false;
      await scrollToBottom();
    }
  }
};

const handleClear = async () => {
  if (confirm(`Clear conversation history for session "${sessionId.value}"?`)) {
    try {
      await ApiService.clearAssistantHistory(sessionId.value);
      messages.value = [];
      error.value = null;
    } catch (err: unknown) {
      error.value =
        err instanceof Error ? err.message : 'Failed to clear history.';
    }
  }
};

const getLastUserQuery = (): string => {
  for (let i = messages.value.length - 1; i >= 0; i--) {
    const msg = messages.value[i];
    if (msg?.role === 'user' && msg.content?.trim()) {
      return msg.content.trim();
    }
  }
  return '';
};

const handleRetry = async () => {
  const query = getLastUserQuery();
  if (query) {
    await handleSend(query);
  }
};

const formatTime = (isoString: string) => {
  try {
    const d = new Date(isoString);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
};

const formatToolName = (name: string) => name.replace(/_/g, ' ');

const copiedFieldKey = ref<string | null>(null);
let copyTimeout: ReturnType<typeof setTimeout> | null = null;

const copyToClipboard = async (text: string, fieldKey: string) => {
  if (!text) return;
  try {
    let toCopy = text;
    try {
      toCopy = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // keep raw
    }
    await navigator.clipboard.writeText(toCopy);
    copiedFieldKey.value = fieldKey;
    if (copyTimeout) clearTimeout(copyTimeout);
    copyTimeout = setTimeout(() => {
      copiedFieldKey.value = null;
    }, 2000);
  } catch (err) {
    console.error('Failed to copy:', err);
  }
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatAndHighlightJson(val: string): string {
  if (!val || !val.trim()) return '';
  let formatted = val;
  try {
    formatted = JSON.stringify(JSON.parse(val), null, 2);
  } catch {
    return escapeHtml(val);
  }
  const escaped = escapeHtml(formatted);
  return escaped.replace(
    /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
    (match) => {
      let cls = 'json-number';
      if (/^"/.test(match)) {
        cls = /:$/.test(match) ? 'json-key' : 'json-string';
      } else if (/true|false/.test(match)) {
        cls = 'json-boolean';
      } else if (/null/.test(match)) {
        cls = 'json-null';
      }
      return `<span class="${cls}">${match}</span>`;
    },
  );
}

function renderMarkdown(md: string): string {
  if (!md) return '';
  return marked(md) as string;
}
</script>

<template>
  <div class="assistant-page animate-fade-in">
    <!-- Header -->
    <div class="assistant-header glass">
      <div class="header-left">
        <div class="assistant-avatar">
          <span>🧠</span>
        </div>
        <div>
          <h2 class="gradient-text">AI Knowledge Assistant</h2>
          <p class="subtitle">
            Pi Agent orchestration over Knowledge Graph &amp; GraphRAG tools
          </p>
        </div>
      </div>
      <div class="header-actions">
        <div class="session-control">
          <label for="assistant-session-id">Session:</label>
          <input
            id="assistant-session-id"
            v-model="sessionId"
            type="text"
            class="session-input"
            @change="handleSessionChange"
          />
        </div>
        <button
          v-if="hasMessages"
          class="btn btn-secondary clear-btn"
          :disabled="isLoading"
          @click="handleClear"
        >
          🗑️ Clear
        </button>
      </div>
    </div>

    <!-- Quick Prompts -->
    <div v-if="!hasMessages" class="starter-card glass">
      <h3>Ask anything or start with a knowledge task:</h3>
      <div class="quick-prompts">
        <button
          v-for="prompt in samplePrompts"
          :key="prompt"
          class="prompt-chip"
          @click="handleSend(prompt)"
        >
          ✨ {{ prompt }}
        </button>
      </div>
    </div>

    <!-- Chat Messages Window -->
    <div ref="chatContainer" class="chat-window glass">
      <div
        v-for="(msg, idx) in messages"
        :key="idx"
        :class="[
          'chat-bubble',
          msg.role === 'user' ? 'user-bubble' : 'assistant-bubble',
          msg.type === 'error' ? 'error-bubble' : '',
        ]"
      >
        <div class="bubble-header">
          <span class="bubble-role">
            <template v-if="msg.role === 'user'">You</template>
            <template v-else-if="msg.type === 'error'">⚠️ Error</template>
            <template v-else>🧠 Knowledge Assistant</template>
          </span>
          <div class="bubble-header-right">
            <span v-if="msg.timestamp" class="bubble-time">
              {{ formatTime(msg.timestamp) }}
            </span>
            <button
              v-if="msg.role === 'user'"
              type="button"
              class="btn-icon-action"
              title="Reuse this message (Shift+Click to send)"
              @click.exact="reuseMessage(msg.content, false)"
              @click.shift.exact="reuseMessage(msg.content, true)"
            >
              ↺ Reuse
            </button>
            <button
              v-if="msg.type === 'error'"
              type="button"
              class="btn-icon-action retry"
              :disabled="isLoading"
              @click="handleRetry"
            >
              🔄 Retry
            </button>
          </div>
        </div>

        <template v-if="msg.type === 'error'">
          <div class="bubble-content error-text-body">{{ msg.content }}</div>
        </template>
        <div
          v-else-if="msg.role === 'assistant'"
          class="bubble-content markdown-body"
          v-html="renderMarkdown(msg.content)"
        ></div>
        <div v-else class="bubble-content">{{ msg.content }}</div>

        <!-- Tool Calls -->
        <details
          v-if="msg.toolCalls && msg.toolCalls.length > 0"
          class="tool-calls-group"
        >
          <summary class="tool-calls-summary">
            <span>⚡ {{ msg.toolCalls.length }} {{ msg.toolCalls.length === 1 ? 'tool call' : 'tool calls' }}</span>
            <span>▾</span>
          </summary>
          <div class="tool-calls-container">
            <div v-for="tc in msg.toolCalls" :key="tc.id" class="tool-call-card">
              <div class="tool-card-header">
                <span class="tool-card-name">⚡ {{ formatToolName(tc.toolName) }}</span>
                <span v-if="tc.id" class="tool-card-id">#{{ tc.id.slice(-8) }}</span>
              </div>

              <details v-if="tc.arguments && tc.arguments.trim()" class="tool-section">
                <summary class="tool-section-summary">
                  <span>▸ Arguments</span>
                  <button
                    type="button"
                    class="tool-copy-btn"
                    @click.stop="copyToClipboard(tc.arguments, `${tc.id}-args`)"
                  >
                    {{ copiedFieldKey === `${tc.id}-args` ? '✓ Copied' : '📋 Copy' }}
                  </button>
                </summary>
                <pre class="tool-code-block"><code v-html="formatAndHighlightJson(tc.arguments)"></code></pre>
              </details>

              <details v-if="tc.result && tc.result.trim()" class="tool-section">
                <summary class="tool-section-summary">
                  <span>▸ Result</span>
                  <button
                    type="button"
                    class="tool-copy-btn"
                    @click.stop="copyToClipboard(tc.result, `${tc.id}-res`)"
                  >
                    {{ copiedFieldKey === `${tc.id}-res` ? '✓ Copied' : '📋 Copy' }}
                  </button>
                </summary>
                <pre class="tool-code-block"><code v-html="formatAndHighlightJson(tc.result)"></code></pre>
              </details>
            </div>
          </div>
        </details>
      </div>

      <!-- Active Tools -->
      <div v-if="activeTools.length > 0" class="active-tools-indicator">
        <div
          v-for="tool in activeTools"
          :key="tool.id"
          :class="['active-tool-badge', tool.status]"
        >
          <span v-if="tool.status === 'running'" class="spinner"></span>
          <span v-else>✔</span>
          <span>{{ formatToolName(tool.name) }}</span>
          <span v-if="tool.summary" class="tool-summary">• {{ tool.summary }}</span>
        </div>
      </div>

      <!-- Streaming Delta -->
      <div
        v-if="isStreaming && streamingText"
        class="chat-bubble assistant-bubble streaming-bubble"
      >
        <div class="bubble-header">
          <span class="bubble-role">🧠 Knowledge Assistant</span>
          <span class="streaming-pulse">generating...</span>
        </div>
        <div
          class="bubble-content markdown-body"
          v-html="renderMarkdown(streamingText) + '<span class=\'typing-cursor\'>▋</span>'"
        ></div>
      </div>

      <!-- Loading Dots -->
      <div
        v-if="isLoading && !streamingText && activeTools.length === 0"
        class="chat-bubble assistant-bubble loading-bubble"
      >
        <div class="thinking-dots"><span></span><span></span><span></span></div>
      </div>
    </div>

    <!-- Error Banner -->
    <div v-if="error" class="error-banner glass">
      <span>⚠️ {{ error }}</span>
      <div class="error-banner-actions">
        <button type="button" class="btn-icon-action retry" @click="handleRetry">
          🔄 Retry
        </button>
        <button type="button" class="btn-icon-action" @click="error = null">✕</button>
      </div>
    </div>

    <!-- Input & History Bar -->
    <div class="chat-input-area">
      <div v-if="userMessageHistory.length > 0" class="history-bar">
        <button
          type="button"
          class="history-toggle-btn"
          :class="{ active: showHistoryDropdown }"
          @click="showHistoryDropdown = !showHistoryDropdown"
        >
          🕒 History ({{ userMessageHistory.length }})
        </button>
        <div class="recent-chips-scroll">
          <button
            v-for="(item, hIdx) in userMessageHistory.slice(0, 4)"
            :key="hIdx"
            type="button"
            class="recent-chip"
            @click.exact="reuseMessage(item, false)"
            @click.shift.exact="reuseMessage(item, true)"
          >
            {{ item.length > 32 ? item.slice(0, 32) + '...' : item }}
          </button>
        </div>
      </div>

      <div
        v-if="showHistoryDropdown && userMessageHistory.length > 0"
        class="history-dropdown glass"
      >
        <div class="history-dropdown-header">
          <span>Past Messages ({{ userMessageHistory.length }})</span>
          <button type="button" class="btn-icon-action" @click="showHistoryDropdown = false">
            ✕
          </button>
        </div>
        <div class="history-dropdown-list">
          <div v-for="(item, i) in userMessageHistory" :key="i" class="history-item">
            <span class="history-text" @click="reuseMessage(item, false)">{{ item }}</span>
            <div class="history-actions">
              <button type="button" class="btn-icon-action" @click="reuseMessage(item, false)">
                ✏️ Edit
              </button>
              <button
                type="button"
                class="btn-icon-action"
                :disabled="isLoading"
                @click="reuseMessage(item, true)"
              >
                🚀 Resend
              </button>
            </div>
          </div>
        </div>
      </div>

      <form class="chat-input-bar glass" @submit.prevent="handleSend()">
        <input
          ref="inputRef"
          v-model="inputMessage"
          type="text"
          placeholder="Ask the Knowledge Assistant (↑/↓ for history)..."
          :disabled="isLoading"
          class="chat-text-input"
          @keydown="handleKeyDown"
        />
        <div class="input-controls">
          <label class="stream-toggle">
            <input v-model="useStreaming" type="checkbox" />
            <span>Stream</span>
          </label>
          <button
            type="submit"
            class="btn-send"
            :disabled="!inputMessage.trim() || isLoading"
          >
            <span v-if="isLoading" class="spinner"></span>
            <span v-else>Send →</span>
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<style scoped>
.assistant-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
  height: calc(100vh - 250px);
  min-height: 540px;
}

.assistant-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 20px;
  border-radius: 14px;
  flex-wrap: wrap;
  gap: 12px;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.assistant-avatar {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.4rem;
  background: rgba(139, 92, 246, 0.2);
  border: 1px solid rgba(139, 92, 246, 0.4);
}

.header-left h2 {
  margin: 0;
  font-size: 1.25rem;
}

.subtitle {
  margin: 2px 0 0;
  font-size: 0.85rem;
  color: var(--text-muted);
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.session-control {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.85rem;
  color: var(--text-muted);
}

.session-input {
  width: 110px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-main);
  font-size: 0.85rem;
}

.clear-btn {
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-main);
  cursor: pointer;
}

.starter-card {
  padding: 18px 20px;
  border-radius: 14px;
}

.starter-card h3 {
  margin: 0 0 12px;
  font-size: 0.95rem;
  color: var(--text-muted);
}

.quick-prompts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.prompt-chip {
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid rgba(139, 92, 246, 0.35);
  background: rgba(139, 92, 246, 0.12);
  color: var(--text-main);
  font-size: 0.85rem;
  cursor: pointer;
  transition: all 0.2s;
}

.prompt-chip:hover {
  background: rgba(139, 92, 246, 0.25);
}

.chat-window {
  flex: 1;
  overflow-y: auto;
  padding: 18px;
  border-radius: 14px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.chat-bubble {
  max-width: 85%;
  padding: 12px 16px;
  border-radius: 14px;
  border: 1px solid var(--border-color);
}

.user-bubble {
  align-self: flex-end;
  background: rgba(139, 92, 246, 0.18);
  border-color: rgba(139, 92, 246, 0.35);
}

.assistant-bubble {
  align-self: flex-start;
  background: rgba(255, 255, 255, 0.04);
}

.error-bubble {
  border-color: rgba(239, 68, 68, 0.5);
  background: rgba(239, 68, 68, 0.1);
}

.bubble-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 6px;
  font-size: 0.78rem;
  color: var(--text-muted);
}

.bubble-role {
  font-weight: 600;
}

.bubble-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.btn-icon-action {
  background: transparent;
  border: 1px solid var(--border-color);
  color: var(--text-muted);
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 0.75rem;
  cursor: pointer;
}

.btn-icon-action:hover {
  color: white;
  background: rgba(255, 255, 255, 0.08);
}

.bubble-content {
  font-size: 0.95rem;
  line-height: 1.55;
}

.tool-calls-group {
  margin-top: 10px;
  border-top: 1px solid var(--border-color);
  padding-top: 8px;
}

.tool-calls-summary {
  display: flex;
  justify-content: space-between;
  cursor: pointer;
  font-size: 0.82rem;
  color: #38bdf8;
}

.tool-calls-container {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
}

.tool-call-card {
  background: rgba(11, 15, 25, 0.6);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 8px 10px;
}

.tool-card-header {
  display: flex;
  justify-content: space-between;
  font-size: 0.82rem;
  font-weight: 600;
}

.tool-card-id {
  color: var(--text-muted);
  font-family: 'JetBrains Mono', monospace;
}

.tool-section {
  margin-top: 6px;
}

.tool-section-summary {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.78rem;
  color: var(--text-muted);
  cursor: pointer;
}

.tool-copy-btn {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--border-color);
  color: var(--text-muted);
  border-radius: 4px;
  padding: 2px 6px;
  font-size: 0.72rem;
  cursor: pointer;
}

.tool-code-block {
  margin: 6px 0 0;
  padding: 8px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.4);
  font-size: 0.76rem;
  overflow-x: auto;
  max-height: 220px;
}

.active-tools-indicator {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.active-tool-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 0.8rem;
  background: rgba(56, 189, 248, 0.12);
  border: 1px solid rgba(56, 189, 248, 0.35);
  color: #38bdf8;
}

.active-tool-badge.completed {
  background: rgba(34, 197, 94, 0.12);
  border-color: rgba(34, 197, 94, 0.35);
  color: #4ade80;
}

.error-banner {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 14px;
  border-radius: 10px;
  border-color: rgba(239, 68, 68, 0.5);
  color: #fca5a5;
}

.error-banner-actions {
  display: flex;
  gap: 8px;
}

.chat-input-area {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.history-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  overflow-x: auto;
}

.history-toggle-btn,
.recent-chip {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--border-color);
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-muted);
  font-size: 0.78rem;
  cursor: pointer;
  white-space: nowrap;
}

.recent-chips-scroll {
  display: flex;
  gap: 6px;
  overflow-x: auto;
}

.history-dropdown {
  position: absolute;
  bottom: 72px;
  left: 0;
  right: 0;
  max-height: 240px;
  overflow-y: auto;
  border-radius: 12px;
  padding: 12px;
  z-index: 20;
}

.history-dropdown-header {
  display: flex;
  justify-content: space-between;
  margin-bottom: 8px;
  font-size: 0.85rem;
  font-weight: 600;
}

.history-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 6px 0;
  border-top: 1px solid var(--border-color);
}

.history-text {
  flex: 1;
  font-size: 0.85rem;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-actions {
  display: flex;
  gap: 6px;
}

.chat-input-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 14px;
}

.chat-text-input {
  flex: 1;
  background: transparent;
  border: none;
  color: var(--text-main);
  font-size: 0.95rem;
  outline: none;
}

.input-controls {
  display: flex;
  align-items: center;
  gap: 10px;
}

.stream-toggle {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 0.82rem;
  color: var(--text-muted);
  cursor: pointer;
}

.btn-send {
  padding: 8px 16px;
  border-radius: 10px;
  border: none;
  background: linear-gradient(135deg, #8b5cf6, #38bdf8);
  color: white;
  font-weight: 600;
  cursor: pointer;
}

.btn-send:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.thinking-dots {
  display: flex;
  gap: 5px;
}

.thinking-dots span {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #a855f7;
  animation: pulse 1.2s infinite ease-in-out;
}

.thinking-dots span:nth-child(2) {
  animation-delay: 0.2s;
}

.thinking-dots span:nth-child(3) {
  animation-delay: 0.4s;
}

.spinner {
  display: inline-block;
  width: 12px;
  height: 12px;
  border: 2px solid rgba(255, 255, 255, 0.3);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes pulse {
  0%,
  80%,
  100% {
    opacity: 0.3;
    transform: scale(0.8);
  }
  40% {
    opacity: 1;
    transform: scale(1);
  }
}

:deep(.json-key) {
  color: #93c5fd;
}
:deep(.json-string) {
  color: #86efac;
}
:deep(.json-number) {
  color: #fcd34d;
}
:deep(.json-boolean) {
  color: #f9a8d4;
}
:deep(.json-null) {
  color: #cbd5e1;
}
</style>
