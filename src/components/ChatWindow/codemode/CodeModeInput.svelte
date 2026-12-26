<script>
  import { onMount, onDestroy, createEventDispatcher, tick } from "svelte";
  import { get } from "svelte/store";
  import { EditorState, Compartment, Prec } from "@codemirror/state";
  import { EditorView, keymap } from "@codemirror/view";
  import { basicSetup } from "codemirror";
  import { oneDark } from "@codemirror/theme-one-dark";
  import { javascript } from "@codemirror/lang-javascript";
  import { python } from "@codemirror/lang-python";
  import { json } from "@codemirror/lang-json";
  import { html } from "@codemirror/lang-html";
  import { css } from "@codemirror/lang-css";
  import { markdown } from "@codemirror/lang-markdown";
  import { rust } from "@codemirror/lang-rust";
  import { cpp } from "@codemirror/lang-cpp";
  import { sendMessage } from "$components/ChatWindow/actions";
  import { getChat } from "$lib/stores/messages";
  import { scrollToBottom } from "$lib/utils/scroll";
  import { showAlert } from "$lib/utils/alert";

  const dispatch = createEventDispatcher();

  export let chat;
  export let chatSettings;
  export let messages;
  export let decodedMessages = null;
  export let scrollElement = null;

  const LANGUAGES = [
    { id: "plain", label: "Plain text", ext: null },
    { id: "javascript", label: "JavaScript", ext: "js" },
    { id: "typescript", label: "TypeScript", ext: "ts" },
    { id: "jsx", label: "JSX / TSX", ext: "tsx" },
    { id: "python", label: "Python", ext: "py" },
    { id: "json", label: "JSON", ext: "json" },
    { id: "html", label: "HTML", ext: "html" },
    { id: "css", label: "CSS", ext: "css" },
    { id: "markdown", label: "Markdown", ext: "md" },
    { id: "rust", label: "Rust", ext: "rs" },
    { id: "cpp", label: "C / C++", ext: "cpp" },
  ];

  let hostEl;
  let view;
  let language = "typescript";
  let code = "";
  let sending = false;
  let lastChatId = chat?.id;
  const languageCompartment = new Compartment();

  $: hasCode = code.trim().length > 0;

  function languageExtension(id) {
    switch (id) {
      case "javascript":
        return javascript();
      case "typescript":
        return javascript({ typescript: true });
      case "jsx":
        return javascript({ typescript: true, jsx: true });
      case "python":
        return python();
      case "json":
        return json();
      case "html":
        return html();
      case "css":
        return css();
      case "markdown":
        return markdown();
      case "rust":
        return rust();
      case "cpp":
        return cpp();
      default:
        return [];
    }
  }

  const appTheme = EditorView.theme(
    {
      "&": {
        backgroundColor: "var(--bg-input, #25262d)",
        color: "var(--text-primary, #ffffff)",
        fontSize: "13.5px",
        height: "100%",
        borderRadius: "12px",
      },
      "&.cm-focused": {
        outline: "none",
      },
      ".cm-scroller": {
        fontFamily: "var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)",
        lineHeight: "1.5",
      },
      ".cm-content": {
        padding: "10px 0",
        caretColor: "var(--text-primary, #ffffff)",
        userSelect: "text",
        WebkitUserSelect: "text",
      },
      ".cm-line": {
        padding: "0 12px 0 6px",
      },
      ".cm-gutters": {
        backgroundColor: "transparent",
        border: "none",
        color: "var(--text-subtle, rgba(255, 255, 255, 0.4))",
      },
      ".cm-activeLine": {
        backgroundColor: "rgba(255, 255, 255, 0.045)",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "transparent",
        color: "var(--text-secondary, rgba(255, 255, 255, 0.8))",
      },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
        backgroundColor: "rgba(0, 122, 255, 0.35) !important",
      },
      ".cm-cursor": {
        borderLeftColor: "var(--text-primary, #ffffff)",
      },
      ".cm-tooltip": {
        backgroundColor: "var(--bg-surface-elevated, #25262d)",
        border: "1px solid var(--border-subtle, rgba(255, 255, 255, 0.09))",
        color: "var(--text-primary, #ffffff)",
      },
      ".cm-panels": {
        backgroundColor: "var(--bg-surface, #17181c)",
        color: "var(--text-primary, #ffffff)",
      },
    },
    { dark: true }
  );

  const sendKeymap = Prec.highest(
    keymap.of([
      {
        key: "Mod-Enter",
        run: () => {
          handleSend();
          return true;
        },
      },
    ])
  );

  onMount(() => {
    view = new EditorView({
      parent: hostEl,
      state: EditorState.create({
        doc: "",
        extensions: [
          basicSetup,
          oneDark,
          appTheme,
          EditorView.lineWrapping,
          languageCompartment.of(languageExtension(language)),
          sendKeymap,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) code = update.state.doc.toString();
          }),
        ],
      }),
    });
    view.focus();
  });

  onDestroy(() => {
    view?.destroy();
    view = null;
  });

  $: if (chat?.id !== lastChatId) {
    lastChatId = chat?.id;
    if (view) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "" } });
      code = "";
      view.focus();
    }
  }

  function handleLanguageChange() {
    if (!view) return;
    view.dispatch({ effects: languageCompartment.reconfigure(languageExtension(language)) });
    view.focus();
  }

  function clearEditor() {
    if (!view) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "" } });
    code = "";
  }

  async function handleSend() {
    if (sending || !view) return;
    const text = view.state.doc.toString().trim();
    if (!text) return;
    sending = true;
    try {
      const targetMessages = (chat?.id != null ? getChat(chat.id)?.messages : null) || messages;
      const elements = [{ type: "MONOSPACED", from: 0, length: text.length }];
      await sendMessage(chat, chatSettings, targetMessages, text, null, [], elements, false, null, decodedMessages);
      clearEditor();
      await tick();
      scrollToBottom(scrollElement, false);
      view.focus();
    } catch (e) {
      console.error("[CodeMode] failed to send:", e);
      showAlert("Не удалось отправить код в чат");
    } finally {
      sending = false;
    }
  }
</script>

<div class="code-mode-area">
  <div class="code-mode-header">
    <span class="code-mode-title">
      <span class="code-mode-mark">&lt;/&gt;</span>
      Code mode
    </span>
    <select
      class="code-lang"
      bind:value={language}
      on:change={handleLanguageChange}
      aria-label="Язык"
      title="Подсветка синтаксиса"
    >
      {#each LANGUAGES as lang}
        <option value={lang.id}>{lang.label}</option>
      {/each}
    </select>
    <span class="code-mode-spacer"></span>
    <button
      type="button"
      class="code-btn ghost"
      on:click={() => dispatch("close")}
      title="Вернуться к обычному вводу"
    >
      Обычный ввод
    </button>
    <button
      type="button"
      class="code-btn primary"
      on:click={handleSend}
      disabled={sending || !hasCode}
      title="Отправить в чат (Ctrl+Enter)"
    >
      {sending ? "Отправка…" : "Отправить"}
    </button>
  </div>
  <div class="code-editor" bind:this={hostEl}></div>
  <div class="code-mode-footer">
    <span>Ctrl+Enter — отправить · Enter — перенос строки</span>
    <span>{code.length} симв.</span>
  </div>
</div>

<style>
  .code-mode-area {
    position: relative;
    flex-shrink: 0;
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 8px calc(8px + var(--safe-bottom, 0px)) 8px;
    background: var(--bg-topbar, #212126);
    border-top: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.04));
    z-index: var(--z-header, 4);
  }

  .code-mode-header {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 0 4px;
  }

  .code-mode-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text-secondary, rgba(255, 255, 255, 0.8));
    font-size: var(--font-size-subtitle-dynamic, 13px);
    font-weight: 600;
    white-space: nowrap;
  }

  .code-mode-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 22px;
    padding: 0 6px;
    border-radius: 6px;
    background: var(--accent-subtle, rgba(0, 122, 255, 0.16));
    color: var(--accent-primary, #007aff);
    font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: -0.5px;
  }

  .code-lang {
    height: 28px;
    max-width: 150px;
    padding: 0 8px;
    border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.09));
    border-radius: 8px;
    background: var(--bg-input, #25262d);
    color: var(--text-primary, #ffffff);
    font-size: 12px;
    outline: none;
    cursor: pointer;
  }

  .code-mode-spacer {
    flex: 1;
    min-width: 0;
  }

  .code-btn {
    height: 30px;
    padding: 0 12px;
    border: none;
    border-radius: 8px;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease, opacity 0.15s ease, transform 0.15s ease;
  }

  .code-btn:active {
    transform: scale(0.96);
  }

  .code-btn.ghost {
    background: transparent;
    color: var(--text-muted, rgba(255, 255, 255, 0.64));
  }

  .code-btn.ghost:hover {
    background: rgba(255, 255, 255, 0.06);
    color: var(--text-primary, #ffffff);
  }

  .code-btn.primary {
    background: var(--accent-primary, #007aff);
    color: var(--accent-contrast, #ffffff);
  }

  .code-btn.primary:hover:not(:disabled) {
    background: var(--accent-primary-hover, #1a88ff);
  }

  .code-btn.primary:disabled {
    background: var(--accent-primary-disabled, #1b4e8c);
    opacity: 0.6;
    cursor: default;
  }

  .code-editor {
    height: 240px;
    min-height: 120px;
    max-height: 55vh;
    overflow: hidden;
    resize: vertical;
    border-radius: 12px;
    border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.09));
    background: var(--bg-input, #25262d);
  }

  .code-mode-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 4px;
    color: var(--text-subtle, rgba(255, 255, 255, 0.4));
    font-size: 11.5px;
  }

  @media (max-width: 640px) {
    .code-mode-title {
      font-size: 12px;
    }

    .code-btn {
      padding: 0 9px;
      font-size: 12px;
    }

    .code-editor {
      height: 180px;
    }

    .code-mode-footer span:first-child {
      display: none;
    }
  }
</style>
