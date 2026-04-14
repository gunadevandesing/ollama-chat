/**
 * Ollama Chat — Application Logic
 * Connects to a local Ollama instance, streams responses,
 * and provides a ChatGPT-like experience.
 */

// ===================================================
// State
// ===================================================

const state = {
  conversations: JSON.parse(localStorage.getItem('ollama_conversations') || '[]'),
  activeConversationId: null,
  models: [],
  selectedModel: localStorage.getItem('ollama_selected_model') || null,
  isStreaming: false,
  abortController: null,
  settings: JSON.parse(localStorage.getItem('ollama_settings') || JSON.stringify({
    baseUrl: 'http://localhost:11434',
    systemPrompt: 'You are a helpful, harmless, and honest AI assistant.',
    maxTokens: 2048,
    temperature: 0.7,
  })),
};

// ===================================================
// DOM refs
// ===================================================

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const els = {
  sidebar:              $('#sidebar'),
  toggleSidebar:        $('#toggle-sidebar'),
  sidebarToggleMobile:  $('#sidebar-toggle-mobile'),
  newChatBtn:           $('#new-chat-btn'),
  modelSelectorBtn:     $('#model-selector-btn'),
  selectedModelName:    $('#selected-model-name'),
  modelDropdown:        $('#model-dropdown'),
  chatHistory:          $('#chat-history'),
  connectionStatus:     $('#connection-status'),
  statusDot:            $('#connection-status .status-dot'),
  settingsBtn:          $('#settings-btn'),
  settingsModal:        $('#settings-modal'),
  closeSettings:        $('#close-settings'),
  saveSettings:         $('#save-settings'),
  ollamaBaseUrl:        $('#ollama-base-url'),
  systemPrompt:         $('#system-prompt'),
  maxTokens:            $('#max-tokens'),
  maxTokensVal:         $('#max-tokens-val'),
  temperature:          $('#temperature'),
  temperatureVal:       $('#temperature-val'),
  chatTitle:            $('#chat-title'),
  headerModelBadge:     $('#header-model-badge'),
  clearChatBtn:         $('#clear-chat-btn'),
  welcomeScreen:        $('#welcome-screen'),
  welcomeModelName:     $('#welcome-model-name'),
  messagesContainer:    $('#messages-container'),
  messagesList:         $('#messages-list'),
  messageInput:         $('#message-input'),
  sendBtn:              $('#send-btn'),
  charCount:            $('#char-count'),
};

// ===================================================
// Utilities
// ===================================================

function generateId() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function formatTime(ts) {
  const d = new Date(ts);
  const h = d.getHours().toString().padStart(2, '0');
  const m = d.getMinutes().toString().padStart(2, '0');
  return `${h}:${m}`;
}

function formatBytes(bytes) {
  const gb = bytes / 1e9;
  if (gb >= 1) return gb.toFixed(1) + ' GB';
  const mb = bytes / 1e6;
  return mb.toFixed(0) + ' MB';
}

function saveConversations() {
  localStorage.setItem('ollama_conversations', JSON.stringify(state.conversations));
}

function showToast(message, type = 'success') {
  const container = document.querySelector('.toast-container') || (() => {
    const c = document.createElement('div');
    c.className = 'toast-container';
    document.body.appendChild(c);
    return c;
  })();

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.animation = 'toast-out 0.22s ease forwards';
    setTimeout(() => toast.remove(), 220);
  }, 3000);
}

// ===================================================
// Markdown renderer (lightweight)
// ===================================================

function renderMarkdown(text) {
  if (!text) return '';

  // Extract code blocks first, replace with placeholders
  const codeBlocks = [];
  let processed = text.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: lang || 'text', code: code.trim() });
    return `\x00CODE${idx}\x00`;
  });

  // Inline code
  processed = processed.replace(/`([^`]+)`/g, '<code>$1</code>');

  // Headings
  processed = processed.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  processed = processed.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  processed = processed.replace(/^# (.+)$/gm, '<h1>$1</h1>');

  // Bold / italic
  processed = processed.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  processed = processed.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  processed = processed.replace(/\*(.+?)\*/g, '<em>$1</em>');
  processed = processed.replace(/_(.+?)_/g, '<em>$1</em>');

  // Blockquote
  processed = processed.replace(/^> (.+)$/gm, '<blockquote>$1</blockquote>');

  // Horizontal rule
  processed = processed.replace(/^(-{3,}|\*{3,}|_{3,})$/gm, '<hr>');

  // Bullet lists
  processed = processed.replace(/^[-*] (.+)$/gm, '<li>$1</li>');
  processed = processed.replace(/(<li>[\s\S]*?<\/li>)(\n(?!<li>)|(?!<li>)|$)/g, '<ul>$1</ul>$2');

  // Numbered lists
  processed = processed.replace(/^\d+\. (.+)$/gm, '<oli>$1</oli>');
  processed = processed.replace(/(<oli>[\s\S]*?<\/oli>)(\n(?!<oli>)|(?!<oli>)|$)/g, '<ol>$1</ol>$2');
  processed = processed.replace(/<oli>/g, '<li>').replace(/<\/oli>/g, '</li>');

  // Links
  processed = processed.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  // Paragraphs — wrap non-tagged lines
  const lines = processed.split('\n');
  const result = [];
  let inPara = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isBlock = /^(<h[1-6]|<ul|<ol|<li|<blockquote|<hr|<pre|\x00CODE)/.test(line);
    if (isBlock) {
      if (inPara) { result.push('</p>'); inPara = false; }
      result.push(line);
    } else if (line.trim() === '') {
      if (inPara) { result.push('</p>'); inPara = false; }
    } else {
      if (!inPara) { result.push('<p>'); inPara = true; }
      result.push(line);
    }
  }
  if (inPara) result.push('</p>');

  let html = result.join('\n');

  // Restore code blocks
  html = html.replace(/\x00CODE(\d+)\x00/g, (_, idx) => {
    const { lang, code } = codeBlocks[parseInt(idx)];
    const escaped = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const blockId = `code-${generateId()}`;
    return `
<div class="code-block-header">
  <span>${lang}</span>
  <button class="copy-code-btn" data-target="${blockId}">Copy</button>
</div>
<pre id="${blockId}"><code>${escaped}</code></pre>`;
  });

  return html;
}

// ===================================================
// Connection & Models
// ===================================================

async function checkConnection() {
  setStatus('checking', 'Checking…');
  try {
    const res = await fetch(`${state.settings.baseUrl}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      setStatus('connected', 'Ollama connected');
      return true;
    }
    setStatus('disconnected', 'Ollama unreachable');
    return false;
  } catch {
    setStatus('disconnected', 'Ollama offline');
    return false;
  }
}

function setStatus(state_, text) {
  els.statusDot.className = `status-dot ${state_}`;
  els.connectionStatus.querySelector('span').textContent = text;
}

async function fetchModels() {
  els.modelDropdown.innerHTML = `
    <div class="dropdown-loading">
      <div class="spinner"></div>
      <span>Fetching models…</span>
    </div>`;

  try {
    const res = await fetch(`${state.settings.baseUrl}/api/tags`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error('Failed');
    const data = await res.json();
    state.models = data.models || [];

    if (state.models.length === 0) {
      els.modelDropdown.innerHTML = `
        <div class="dropdown-error">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
            <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
          No models found. Pull one via ollama pull.
        </div>`;
      return;
    }

    // Auto-select first if none stored or stored model not available
    const modelNames = state.models.map(m => m.name);
    if (!state.selectedModel || !modelNames.includes(state.selectedModel)) {
      state.selectedModel = state.models[0].name;
      localStorage.setItem('ollama_selected_model', state.selectedModel);
    }

    renderModelDropdown();
    updateModelDisplay();
  } catch (err) {
    els.modelDropdown.innerHTML = `
      <div class="dropdown-error">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
          <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
        </svg>
        ${err.message.includes('timeout') ? 'Connection timed out' : 'Could not reach Ollama'}
      </div>`;
    els.selectedModelName.textContent = 'Ollama offline';
  }
}

function renderModelDropdown() {
  let html = '';
  state.models.forEach(m => {
    const isActive = m.name === state.selectedModel;
    const size = m.size ? formatBytes(m.size) : '';
    const params = m.details?.parameter_size || '';
    const meta = [params, size].filter(Boolean).join(' · ');
    html += `
      <button class="model-option ${isActive ? 'active' : ''}" role="option" aria-selected="${isActive}" data-model="${m.name}">
        <div class="model-option-info">
          <div class="model-option-name">${m.name}</div>
          ${meta ? `<div class="model-option-meta">${meta}</div>` : ''}
        </div>
        <svg class="model-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <polyline points="20 6 9 17 4 12"/>
        </svg>
      </button>`;
  });
  els.modelDropdown.innerHTML = html;

  // Bind click
  els.modelDropdown.querySelectorAll('.model-option').forEach(btn => {
    btn.addEventListener('click', () => selectModel(btn.dataset.model));
  });
}

function selectModel(modelName) {
  state.selectedModel = modelName;
  localStorage.setItem('ollama_selected_model', modelName);
  renderModelDropdown();
  updateModelDisplay();
  closeModelDropdown();
  showToast(`Switched to ${modelName}`, 'success');
}

function updateModelDisplay() {
  if (state.selectedModel) {
    const short = state.selectedModel.split(':')[0];
    els.selectedModelName.textContent = state.selectedModel;
    els.headerModelBadge.textContent = short;
    els.headerModelBadge.classList.add('visible');

    // Update welcome badge
    const span = els.welcomeModelName.querySelector('span');
    if (span) span.textContent = state.selectedModel;
  } else {
    els.selectedModelName.textContent = 'No model selected';
    els.headerModelBadge.classList.remove('visible');
  }
}

function openModelDropdown() {
  els.modelDropdown.classList.add('open');
  els.modelSelectorBtn.setAttribute('aria-expanded', 'true');
}

function closeModelDropdown() {
  els.modelDropdown.classList.remove('open');
  els.modelSelectorBtn.setAttribute('aria-expanded', 'false');
}

// ===================================================
// Conversations
// ===================================================

function createConversation(firstMessage = '') {
  const id = generateId();
  const title = firstMessage
    ? firstMessage.slice(0, 40) + (firstMessage.length > 40 ? '…' : '')
    : 'New Chat';

  const conv = {
    id,
    title,
    model: state.selectedModel,
    createdAt: Date.now(),
    messages: [],
  };

  state.conversations.unshift(conv);
  state.activeConversationId = id;
  saveConversations();
  renderHistory();
  return conv;
}

function getActiveConversation() {
  return state.conversations.find(c => c.id === state.activeConversationId);
}

function switchConversation(id) {
  state.activeConversationId = id;
  const conv = getActiveConversation();
  if (!conv) return;

  els.chatTitle.textContent = conv.title;
  els.messagesList.innerHTML = '';

  if (conv.messages.length === 0) {
    showWelcome();
  } else {
    showMessages();
    conv.messages.forEach(msg => appendMessageDOM(msg, false));
    scrollToBottom();
  }

  renderHistory();
}

function deleteConversation(id, e) {
  e.stopPropagation();
  state.conversations = state.conversations.filter(c => c.id !== id);
  saveConversations();

  if (state.activeConversationId === id) {
    state.activeConversationId = null;
    showWelcome();
    els.chatTitle.textContent = 'New Chat';
    els.messagesList.innerHTML = '';
  }

  renderHistory();
  showToast('Conversation deleted');
}

function renderHistory() {
  if (state.conversations.length === 0) {
    els.chatHistory.innerHTML = '<div class="history-empty">No conversations yet</div>';
    return;
  }

  els.chatHistory.innerHTML = '';
  state.conversations.forEach(conv => {
    const isActive = conv.id === state.activeConversationId;
    const item = document.createElement('button');
    item.className = `history-item ${isActive ? 'active' : ''}`;
    item.setAttribute('aria-label', conv.title);
    item.innerHTML = `
      <svg class="history-item-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
      </svg>
      <span class="history-item-text">${escapeHtml(conv.title)}</span>
      <button class="history-item-delete" title="Delete" aria-label="Delete conversation">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>`;

    item.addEventListener('click', () => switchConversation(conv.id));
    item.querySelector('.history-item-delete').addEventListener('click', (e) => deleteConversation(conv.id, e));
    els.chatHistory.appendChild(item);
  });
}

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ===================================================
// UI Helpers
// ===================================================

function showWelcome() {
  els.welcomeScreen.classList.remove('hidden');
  els.messagesContainer.classList.add('hidden');
}

function showMessages() {
  els.welcomeScreen.classList.add('hidden');
  els.messagesContainer.classList.remove('hidden');
}

function scrollToBottom(smooth = true) {
  if (smooth) {
    els.messagesContainer.scrollTo({ top: els.messagesContainer.scrollHeight, behavior: 'smooth' });
  } else {
    els.messagesContainer.scrollTop = els.messagesContainer.scrollHeight;
  }
}

// ===================================================
// Message DOM
// ===================================================

function appendMessageDOM(msg, animate = true) {
  const div = document.createElement('div');
  div.className = `message ${msg.role}`;
  div.dataset.id = msg.id;

  const isUser = msg.role === 'user';
  const avatarInner = isUser
    ? '<span>U</span>'
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="12" r="3"/>
        <path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83"/>
       </svg>`;

  div.innerHTML = `
    <div class="avatar ${isUser ? 'user-avatar' : 'ai-avatar'}">${avatarInner}</div>
    <div class="message-content">
      <div class="message-meta">
        <span class="message-role">${isUser ? 'You' : msg.model || 'AI'}</span>
        <span class="message-time">${formatTime(msg.timestamp)}</span>
      </div>
      <div class="message-text"></div>
      <div class="message-actions">
        <button class="msg-action-btn copy-msg-btn" title="Copy">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
          </svg>
          Copy
        </button>
      </div>
    </div>`;

  const textDiv = div.querySelector('.message-text');
  if (msg.role === 'user') {
    textDiv.textContent = msg.content;
  } else {
    textDiv.innerHTML = renderMarkdown(msg.content);
  }

  // Bind copy button
  div.querySelector('.copy-msg-btn').addEventListener('click', () => {
    navigator.clipboard.writeText(msg.content).then(() => showToast('Copied to clipboard'));
  });

  // Bind copy code buttons
  textDiv.querySelectorAll('.copy-code-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const pre = document.getElementById(btn.dataset.target);
      if (pre) {
        navigator.clipboard.writeText(pre.textContent).then(() => {
          btn.textContent = 'Copied!';
          btn.classList.add('copied');
          setTimeout(() => {
            btn.textContent = 'Copy';
            btn.classList.remove('copied');
          }, 2000);
        });
      }
    });
  });

  if (!animate) div.style.animation = 'none';
  els.messagesList.appendChild(div);
  return div;
}

function createStreamingBubble(modelName) {
  const msg = {
    id: generateId(),
    role: 'assistant',
    content: '',
    model: modelName,
    timestamp: Date.now(),
  };

  const div = document.createElement('div');
  div.className = 'message assistant';
  div.dataset.id = msg.id;
  div.innerHTML = `
    <div class="avatar ai-avatar">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="12" r="3"/>
        <path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83"/>
      </svg>
    </div>
    <div class="message-content">
      <div class="message-meta">
        <span class="message-role">${modelName.split(':')[0]}</span>
        <span class="message-time">${formatTime(msg.timestamp)}</span>
      </div>
      <div class="message-text">
        <div class="thinking-indicator">
          <div class="thinking-dot"></div>
          <div class="thinking-dot"></div>
          <div class="thinking-dot"></div>
        </div>
      </div>
      <div class="message-actions" style="display:none"></div>
    </div>`;

  els.messagesList.appendChild(div);
  scrollToBottom();
  return { div, msg };
}

function updateStreamingBubble(div, msg, text, done = false) {
  msg.content = text;
  const textDiv = div.querySelector('.message-text');

  if (done) {
    textDiv.classList.remove('cursor-blink');
    textDiv.innerHTML = renderMarkdown(text);

    // Re-bind copy code buttons
    textDiv.querySelectorAll('.copy-code-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const pre = document.getElementById(btn.dataset.target);
        if (pre) {
          navigator.clipboard.writeText(pre.textContent).then(() => {
            btn.textContent = 'Copied!';
            btn.classList.add('copied');
            setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 2000);
          });
        }
      });
    });

    // Show actions
    const actionsDiv = div.querySelector('.message-actions');
    actionsDiv.style.display = '';
    actionsDiv.innerHTML = `
      <button class="msg-action-btn copy-msg-btn" title="Copy">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
        </svg>
        Copy
      </button>`;
    actionsDiv.querySelector('.copy-msg-btn').addEventListener('click', () => {
      navigator.clipboard.writeText(msg.content).then(() => showToast('Copied to clipboard'));
    });
  } else {
    // Streaming: show raw text with cursor
    textDiv.className = 'message-text cursor-blink';
    textDiv.textContent = text;
  }

  scrollToBottom();
}

// ===================================================
// Sending Messages
// ===================================================

async function sendMessage(userText) {
  if (!userText.trim()) return;
  if (state.isStreaming) return;
  if (!state.selectedModel) {
    showToast('Please select a model first', 'error');
    return;
  }

  // Create or get conversation
  let conv = getActiveConversation();
  if (!conv) {
    conv = createConversation(userText);
    els.chatTitle.textContent = conv.title;
  }

  // Push user message
  const userMsg = {
    id: generateId(),
    role: 'user',
    content: userText,
    timestamp: Date.now(),
  };
  conv.messages.push(userMsg);
  saveConversations();

  showMessages();
  appendMessageDOM(userMsg);
  scrollToBottom();

  // Clear input
  els.messageInput.value = '';
  els.messageInput.style.height = '';
  updateSendBtn();

  // Show stop button
  state.isStreaming = true;
  state.abortController = new AbortController();
  setSendBtnStop();

  // Create streaming bubble
  const { div: streamDiv, msg: streamMsg } = createStreamingBubble(state.selectedModel);

  // Build messages array for API
  const apiMessages = [];
  if (state.settings.systemPrompt) {
    apiMessages.push({ role: 'system', content: state.settings.systemPrompt });
  }
  conv.messages.slice(0, -1).forEach(m => {
    apiMessages.push({ role: m.role, content: m.content });
  });
  apiMessages.push({ role: 'user', content: userText });

  let fullText = '';
  let firstChunk = true;

  try {
    const res = await fetch(`${state.settings.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: state.selectedModel,
        messages: apiMessages,
        stream: true,
        options: {
          num_predict: state.settings.maxTokens,
          temperature: state.settings.temperature,
        },
      }),
      signal: state.abortController.signal,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Ollama returned ${res.status}: ${errText}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      const chunk = decoder.decode(value, { stream: true });
      const lines = chunk.split('\n').filter(l => l.trim());

      for (const line of lines) {
        try {
          const json = JSON.parse(line);
          if (json.message?.content) {
            if (firstChunk) {
              // Remove thinking dots
              streamDiv.querySelector('.thinking-indicator')?.remove();
              firstChunk = false;
            }
            fullText += json.message.content;
            updateStreamingBubble(streamDiv, streamMsg, fullText, false);
          }
          if (json.done) {
            updateStreamingBubble(streamDiv, streamMsg, fullText, true);
          }
        } catch {
          // ignore parse errors for partial JSON
        }
      }
    }

    // If we somehow didn't get done signal
    if (fullText && firstChunk === false) {
      updateStreamingBubble(streamDiv, streamMsg, fullText, true);
    }

  } catch (err) {
    if (err.name === 'AbortError') {
      // User stopped: finalize what we have
      updateStreamingBubble(streamDiv, streamMsg, fullText || '*(Generation stopped)*', true);
      showToast('Generation stopped');
    } else {
      streamDiv.querySelector('.message-text').innerHTML = `
        <span style="color:var(--error)">
          ⚠ ${escapeHtml(err.message)}
        </span>`;
      showToast(err.message, 'error');
    }
  } finally {
    // Save assistant message
    streamMsg.content = fullText;
    conv.messages.push(streamMsg);
    saveConversations();

    state.isStreaming = false;
    state.abortController = null;
    setSendBtnSend();
    updateSendBtn();
  }
}

function setSendBtnStop() {
  els.sendBtn.classList.add('stop-btn');
  els.sendBtn.disabled = false;
  els.sendBtn.title = 'Stop generation';
  els.sendBtn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <rect x="6" y="6" width="12" height="12" rx="2"/>
    </svg>`;
}

function setSendBtnSend() {
  els.sendBtn.classList.remove('stop-btn');
  els.sendBtn.title = 'Send message';
  els.sendBtn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <line x1="22" y1="2" x2="11" y2="13"/>
      <polygon points="22 2 15 22 11 13 2 9 22 2"/>
    </svg>`;
}

// ===================================================
// Input Handling
// ===================================================

function updateSendBtn() {
  const hasText = els.messageInput.value.trim().length > 0;
  const charLen = els.messageInput.value.length;
  els.sendBtn.disabled = !hasText && !state.isStreaming;
  els.charCount.textContent = charLen > 50 ? charLen : '';
}

function autoResizeTextarea() {
  els.messageInput.style.height = 'auto';
  const scrollH = els.messageInput.scrollHeight;
  const max = 200;
  els.messageInput.style.height = Math.min(scrollH, max) + 'px';
}

// ===================================================
// Settings
// ===================================================

function loadSettings() {
  els.ollamaBaseUrl.value = state.settings.baseUrl;
  els.systemPrompt.value = state.settings.systemPrompt;
  els.maxTokens.value = state.settings.maxTokens;
  els.maxTokensVal.textContent = state.settings.maxTokens;
  els.temperature.value = state.settings.temperature;
  els.temperatureVal.textContent = state.settings.temperature;
}

function saveSettingsToState() {
  state.settings.baseUrl = els.ollamaBaseUrl.value.trim() || 'http://localhost:11434';
  state.settings.systemPrompt = els.systemPrompt.value;
  state.settings.maxTokens = parseInt(els.maxTokens.value);
  state.settings.temperature = parseFloat(els.temperature.value);
  localStorage.setItem('ollama_settings', JSON.stringify(state.settings));
  showToast('Settings saved');
  closeSettingsModal();
  checkConnection().then(ok => { if (ok) fetchModels(); });
}

function openSettingsModal() {
  loadSettings();
  els.settingsModal.classList.remove('hidden');
}

function closeSettingsModal() {
  els.settingsModal.classList.add('hidden');
}

// ===================================================
// Event Bindings
// ===================================================

function bindEvents() {
  // Sidebar toggle
  els.toggleSidebar.addEventListener('click', () => els.sidebar.classList.toggle('open'));
  els.sidebarToggleMobile.addEventListener('click', () => els.sidebar.classList.toggle('open'));

  // New chat
  els.newChatBtn.addEventListener('click', () => {
    state.activeConversationId = null;
    showWelcome();
    els.chatTitle.textContent = 'New Chat';
    els.messagesList.innerHTML = '';
    renderHistory();
    els.messageInput.focus();
    // On mobile, close sidebar
    if (window.innerWidth < 720) els.sidebar.classList.remove('open');
  });

  // Model dropdown
  els.modelSelectorBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (els.modelDropdown.classList.contains('open')) {
      closeModelDropdown();
    } else {
      fetchModels().then(() => openModelDropdown());
    }
  });

  document.addEventListener('click', (e) => {
    if (!els.modelSelectorBtn.contains(e.target) && !els.modelDropdown.contains(e.target)) {
      closeModelDropdown();
    }
  });

  // Clear chat
  els.clearChatBtn.addEventListener('click', () => {
    const conv = getActiveConversation();
    if (conv) {
      conv.messages = [];
      saveConversations();
      els.messagesList.innerHTML = '';
      showWelcome();
    }
  });

  // Suggestion chips
  $$('.suggestion-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const prompt = chip.dataset.prompt;
      els.messageInput.value = prompt;
      autoResizeTextarea();
      updateSendBtn();
      sendMessage(prompt);
    });
  });

  // Settings
  els.settingsBtn.addEventListener('click', openSettingsModal);
  els.closeSettings.addEventListener('click', closeSettingsModal);
  els.settingsModal.addEventListener('click', (e) => { if (e.target === els.settingsModal) closeSettingsModal(); });
  els.saveSettings.addEventListener('click', saveSettingsToState);

  els.maxTokens.addEventListener('input', () => {
    els.maxTokensVal.textContent = els.maxTokens.value;
  });
  els.temperature.addEventListener('input', () => {
    els.temperatureVal.textContent = parseFloat(els.temperature.value).toFixed(1);
  });

  // Message input
  els.messageInput.addEventListener('input', () => {
    autoResizeTextarea();
    updateSendBtn();
  });

  els.messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (state.isStreaming) {
        // Stop
        state.abortController?.abort();
      } else if (!els.sendBtn.disabled) {
        sendMessage(els.messageInput.value);
      }
    }
  });

  // Send / Stop button
  els.sendBtn.addEventListener('click', () => {
    if (state.isStreaming) {
      state.abortController?.abort();
    } else {
      sendMessage(els.messageInput.value);
    }
  });

  // Escape closes modal / dropdown
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeSettingsModal();
      closeModelDropdown();
    }
  });
}

// ===================================================
// Boot
// ===================================================

async function init() {
  bindEvents();
  loadSettings();
  renderHistory();
  updateModelDisplay();

  const ok = await checkConnection();
  if (ok) {
    await fetchModels();
  }

  els.messageInput.focus();
}

init();
