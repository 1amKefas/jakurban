import { createSignal, createEffect, onMount, For, Show, onCleanup } from 'solid-js';
import {
  apiService,
  getChatSessionId,
  resetChatSessionId,
  formatCompactRupiah,
  formatPublicLocation
} from '../services/api';
import { getFallbackBotResponse, getInitialChatGreeting } from '../constants/defaultData';
import { Icons } from '../components/common/Icons';
import ChatMarkdown from '../components/common/ChatMarkdown';
import chatbotLogo from '../assets/img/jakhome-ai.png';
import '../styles/chatbot.css';
import { L, t, isEn } from '../utils/i18n';


export function Chatbot(props) {
  const [messages, setMessages] = createSignal([getInitialChatGreeting()]);
  const [input, setInput] = createSignal('');
  const [isTyping, setIsTyping] = createSignal(false);
  const [streamingText, setStreamingText] = createSignal('');
  const [sessionId, setSessionId] = createSignal(getChatSessionId());
  const [isSidebarOpen, setIsSidebarOpen] = createSignal(false);
  const [historyLoaded, setHistoryLoaded] = createSignal(false);

  let messagesEndRef;

  createEffect(() => {
    messages();
    streamingText();
    isTyping();
    if (messagesEndRef) {
      messagesEndRef.scrollIntoView({ behavior: streamingText() ? 'auto' : 'smooth' });
    }
  });

  onMount(async () => {
    const activeUuid = getChatSessionId();
    setSessionId(activeUuid);

    try {
      const historyData = await apiService.getChatHistory(activeUuid);
      if (historyData?.messages && historyData.messages.length > 0) {
        const restored = historyData.messages.map((m, idx) => ({
          id: m.id || Date.now() + idx,
          sender: m.sender || 'bot',
          text: m.text || '',
          recommendations: m.recommendations || []
        }));
        setMessages([getInitialChatGreeting(), ...restored]);
      }
    } catch (err) {
      console.warn('Belum ada riwayat sesi di server:', err.message);
    } finally {
      setHistoryLoaded(true);
    }
  });

  createEffect(() => {
    const promptToRun = props.initialPrompt;
    if (historyLoaded() && promptToRun && !isTyping()) {
      props.onPromptConsumed?.();
      sendMessage(promptToRun);
    }
  });

  let activeRequestId = 0;
  let activeAbortController = null;
  
  onCleanup(() => {
    activeRequestId++;
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
  });

  const stopTypingResponse = () => {
    activeRequestId++;
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    const partial = streamingText().trim();
    if (partial) {
      setMessages((prev) => [
        ...prev,
        { id: Date.now() + 1, sender: 'bot', text: partial, recommendations: [] }
      ]);
    }
    setStreamingText('');
    setIsTyping(false);
  };

  const handleStartNewChat = async () => {
    stopTypingResponse();
    const oldUuid = sessionId();
    try {
      await apiService.clearChatHistory(oldUuid);
    } catch {
      // Abaikan jika server sedang offline
    }
    const newUuid = resetChatSessionId();
    setSessionId(newUuid);
    setMessages([{ ...getInitialChatGreeting(), id: Date.now() }]);
  };

  const handleExitChat = () => {
    setIsSidebarOpen(false);
    if (props.onClose) {
      props.onClose();
    } else {
      props.setView?.('catalog');
    }
  };

  const sendMessage = async (textToSend) => {
    if (isTyping()) return;
    const trimmed = (typeof textToSend === 'string' ? textToSend : input()).trim();
    if (!trimmed) return;

    const currentReqId = ++activeRequestId;
    const controller = new AbortController();
    activeAbortController = controller;

    const userMessage = { id: Date.now(), sender: 'user', text: trimmed };
    setMessages((prev) => [...prev, userMessage]);
    if (typeof textToSend !== 'string') setInput('');
    setStreamingText('');
    setIsTyping(true);
    props.onMessageSent?.();

    let accumulated = '';
    let finalMeta = null;

    try {
      await apiService.streamChatMessage(trimmed, {
        signal: controller.signal,
        onToken: (chunk) => {
          if (currentReqId !== activeRequestId) return;
          accumulated += chunk;
          setStreamingText(accumulated);
        },
        onDone: (meta) => {
          if (currentReqId !== activeRequestId) return;
          finalMeta = meta;
          if (meta.sessionId) setSessionId(meta.sessionId);
        }
      });

      if (currentReqId !== activeRequestId) return;

      const replyText = accumulated.trim() || getFallbackBotResponse(trimmed);
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          sender: 'bot',
          text: replyText,
          recommendations: finalMeta?.recommendations || []
        }
      ]);
    } catch (err) {
      if (err?.name === 'AbortError' || currentReqId !== activeRequestId) return;
      console.warn('Streaming AI gagal:', err.message);
      const errorReply =
        err?.status === 429
          ? err.message
          : accumulated.trim() || getFallbackBotResponse(trimmed);
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          sender: 'bot',
          text: errorReply
        }
      ]);
    } finally {
      if (currentReqId === activeRequestId) {
        activeAbortController = null;
        setStreamingText('');
        setIsTyping(false);
      }
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      sendMessage();
    }
  };

  const handleQuickAsk = (question) => () => {
    setIsSidebarOpen(false);
    sendMessage(question);
  };

  return (
    <div class={`jakurban-layout ${props.isFullscreen ? 'is-fullscreen' : 'is-widget'}`}>
      <Show when={isSidebarOpen()}>
        <div class="chat-sidebar-backdrop" onClick={() => setIsSidebarOpen(false)}></div>
      </Show>

      {/* SIDEBAR */}
      <aside class={`sidebar ${isSidebarOpen() ? 'open' : ''}`}>
        <div class="sidebar-header">
          <div class="brand">
            <div class="brand-icon">
              <img src={chatbotLogo} alt="JakHome AI" class="brand-logo-img" />
            </div>
            <span class="brand-name">JakHome AI</span>
          </div>
          <div class="sidebar-actions">
            <button
              type="button"
              class="icon-btn"
              aria-label="Tutup Menu"
              onClick={() => {
                if (props.isFullscreen && window.innerWidth > 900) {
                  handleExitChat();
                } else {
                  setIsSidebarOpen(false);
                }
              }}
              title="Tutup"
            >
              <Icons.Close />
            </button>
          </div>
        </div>

        <div class="sidebar-nav">
          <button
            type="button"
            class="nav-item new-chat"
            onClick={() => {
              setIsSidebarOpen(false);
              handleStartNewChat();
            }}
          >
            <Icons.PlusCircle />
            <span>{t('chatNewConv')}</span>
          </button>
          <button
            type="button"
            class="nav-item"
            onClick={handleQuickAsk(t('chatCheckUnitsPrompt'))}
          >
            <Icons.BuildingArea />
            <span>{t('chatCheckUnits')}</span>
          </button>
          <button
            type="button"
            class="nav-item"
            onClick={handleQuickAsk(t('chatKprPrompt'))}
          >
            <Icons.Calculator />
            <span>{t('chatKprSim')}</span>
          </button>
          <button
            type="button"
            class="nav-item"
            onClick={() => {
              handleExitChat();
              props.setView?.('catalog');
            }}
          >
            <Icons.Grid />
            <span>{t('chatBackCatalog')}</span>
          </button>
        </div>

        <div class="sidebar-history">
          <div class="history-section">
            <div class="section-title">{t('chatQuickTitle')}</div>
            <button
              type="button"
              class="history-item"
              onClick={handleQuickAsk(t('chatQuick1Prompt'))}
            >
              {t('chatQuick1Label')}
            </button>
            <button
              type="button"
              class="history-item"
              onClick={handleQuickAsk(t('chatQuick2Prompt'))}
            >
              {t('chatQuick2Label')}
            </button>
            <button
              type="button"
              class="history-item"
              onClick={handleQuickAsk(t('chatQuick3Prompt'))}
            >
              {t('chatQuick3Label')}
            </button>
          </div>
        </div>

        <div class="sidebar-footer">
          <div class="user-profile">
            <div class="avatar">
              <Icons.ShieldCheck />
            </div>
            <div class="session-meta">
              <span class="username">{t('chatPrivateSession')}</span>
              <span class="session-uuid">ID: {String(sessionId()).slice(0, 8)}...</span>
            </div>
          </div>
        </div>
      </aside>

      {/* MAIN CHAT AREA */}
      <main class="chat-main">
        <header class="chat-header">
          <div class="chat-title">
            <button
              type="button"
              class="chat-burger-btn"
              onClick={() => setIsSidebarOpen(true)}
              aria-label="Buka Menu"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <line x1="3" y1="6" x2="21" y2="6"></line>
                <line x1="3" y1="12" x2="21" y2="12"></line>
                <line x1="3" y1="18" x2="21" y2="18"></line>
              </svg>
            </button>
            <img src={chatbotLogo} alt="JakHome AI" class="header-bot-img" />
            <span>JakHome AI</span>
          </div>

          <div class="chat-header-actions">
            <Show when={props.onToggleFullscreen}>
              <button
                type="button"
                class="chat-fullscreen-btn"
                onClick={props.onToggleFullscreen}
                aria-label={props.isFullscreen ? 'Perkecil ke Widget' : 'Tampilan Layar Penuh'}
                title={props.isFullscreen ? 'Perkecil ke Widget' : 'Layar Penuh'}
              >
                <Show
                  when={props.isFullscreen}
                  fallback={
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <polyline points="15 3 21 3 21 9"></polyline>
                      <polyline points="9 21 3 21 3 15"></polyline>
                      <line x1="21" y1="3" x2="14" y2="10"></line>
                      <line x1="3" y1="21" x2="10" y2="14"></line>
                    </svg>
                  }
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="4 14 10 14 10 20"></polyline>
                    <polyline points="20 10 14 10 14 4"></polyline>
                    <line x1="14" y1="10" x2="21" y2="3"></line>
                    <line x1="3" y1="21" x2="10" y2="14"></line>
                  </svg>
                </Show>
              </button>
            </Show>

            <button type="button" class="share-btn" onClick={handleExitChat}>
              {t('chatExit')}
            </button>
          </div>
        </header>

        <div class="chat-scroll-area">
          <div class="chat-content">
            <For each={messages()}>
              {(msg) => (
                <div class={`message-wrapper ${msg.sender === 'user' ? 'is-user' : 'is-bot'}`}>
                  <Show when={msg.sender === 'bot'}>
                    <div class="bot-avatar">
                      <img src={chatbotLogo} alt="JakHome AI" class="bot-avatar-img" />
                    </div>
                  </Show>
                  <div class="message-content">
                    <Show
                      when={msg.sender === 'bot'}
                      fallback={<div style={{ 'white-space': 'pre-wrap' }}>{msg.text}</div>}
                    >
                      <ChatMarkdown text={msg.text} />
                    </Show>

                    <Show when={msg.recommendations && msg.recommendations.length > 0}>
                      <div class="rec-cards-grid">
                        <For each={msg.recommendations}>
                          {(rec) => (
                            <div class="rec-card">
                              <div class="rec-card-meta">
                                {rec.projectName} • {formatPublicLocation(rec.location)}
                              </div>
                              <strong class="rec-card-title">{rec.name}</strong>
                              <div class="rec-card-price">
                                {formatCompactRupiah(rec.rawPrice || rec.price, { useSelectedCurrency: true })}
                              </div>
                              <div class="rec-card-specs">
                                {L(
                                  `LT ${rec.landArea || '-'}m² • LB ${rec.buildArea || '-'}m² • ${rec.beds} KT`,
                                  `Land ${rec.landArea || '-'}m² • Bldg ${rec.buildArea || '-'}m² • ${rec.beds} BR`,
                                  `Tanah ${rec.landArea || '-'}m² • Binaan ${rec.buildArea || '-'}m² • ${rec.beds} Bilik`
                                )}
                              </div>
                              <div class="rec-card-actions">
                                <button
                                  type="button"
                                  class="rec-btn-outline"
                                  onClick={() =>
                                    sendMessage(
                                      L(
                                        `Tolong hitung simulasi KPR untuk unit ${rec.name} di ${rec.projectName}`,
                                        `Please calculate the mortgage (KPR) simulation for unit ${rec.name} at ${rec.projectName}`,
                                        `Tolong kira simulasi ansuran bulanan (KPR) untuk unit ${rec.name} di ${rec.projectName}`
                                      )
                                    )
                                  }
                                >
                                  {t('chatCalcKpr')}
                                </button>
                                <Show when={props.onSelectRecommendedUnit}>
                                  <button
                                    type="button"
                                    class="rec-btn-solid"
                                    onClick={() => props.onSelectRecommendedUnit(rec)}
                                  >
                                    {t('chatViewUnit')}
                                  </button>
                                </Show>
                              </div>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                </div>
              )}
            </For>

            <Show when={isTyping()}>
              <div class="message-wrapper is-bot">
                <div class="bot-avatar">
                  <img src={chatbotLogo} alt="JakHome AI" class="bot-avatar-img" />
                </div>
                <Show
                  when={streamingText().length > 0}
                  fallback={
                    <div class="message-content typing">
                      {t('chatThinking')}
                    </div>
                  }
                >
                  <div class="message-content">
                    <ChatMarkdown text={streamingText()} isStreaming={true} />
                  </div>
                </Show>
              </div>
            </Show>
            <div ref={messagesEndRef} class="scroll-anchor"></div>
          </div>
        </div>

        <div class="input-container">
          <div class="input-pill">
            <input
              type="text"
              class="message-input"
              placeholder={t('chatPlaceholder')}
              value={input()}
              onInput={(e) => setInput(e.currentTarget.value)}
              onKeyDown={handleKeyDown}
            />
            <div class="input-actions">
              <span class="model-selector">JakHome</span>
              <button
                type="button"
                class="send-btn"
                onClick={() => (isTyping() ? stopTypingResponse() : sendMessage())}
                aria-label={isTyping() ? 'Hentikan Respons' : 'Kirim Pesan'}
                title={isTyping() ? 'Hentikan Respons' : 'Kirim Pesan'}
              >
                <Show when={!isTyping()} fallback={<div class="stop-icon"></div>}>
                  <Icons.Send />
                </Show>
              </button>
            </div>
          </div>
          <div class="disclaimer">
            {t('chatDisclaimer')}
          </div>
        </div>
      </main>
    </div>
  );
}

export default Chatbot;