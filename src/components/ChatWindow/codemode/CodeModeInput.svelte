<script>
  import { onMount, onDestroy, createEventDispatcher, tick } from "svelte";
  import { get } from "svelte/store";
  import { EditorState, Prec } from "@codemirror/state";
  import { EditorView, keymap, Decoration, placeholder } from "@codemirror/view";
  import { basicSetup } from "codemirror";
  import { sendMessage } from "$components/ChatWindow/actions";
  import { getChat } from "$lib/stores/messages";
  import { currentUserDetails } from "$lib/stores/api";
  import { scrollToBottom } from "$lib/utils/scroll";
  import { showAlert } from "$lib/utils/alert";
  import { renderDeclarativeTemplate } from "$lib/declarative/template";

  const dispatch = createEventDispatcher();

  export let chat;
  export let chatSettings;
  export let messages;
  export let decodedMessages = null;
  export let scrollElement = null;
  export let title = "";

  const EXAMPLES = [
    {
      id: "greeting",
      label: "Приветствие",
      template:
        'Привет! Сейчас {{ time() }}, {{ date("D MMMM YYYY") }}.\nПишу через декларативные сообщения Max+ ✨',
    },
    {
      id: "pick",
      label: "Случайный выбор",
      template:
        '{{ pick("Сегодня определённо твой день!", "Всё получится — я проверял.", "Отличного настроения! 🌟") }}',
    },
    {
      id: "list",
      label: "Список дел",
      template:
        'Мои планы на сегодня:\n{{#each ["Разобрать входящие", "Написать код", "Отдохнуть"]}}\n{{@number}}. {{this}}\n{{/each}}',
    },
    {
      id: "condition",
      label: "Условие",
      template: "{{#if chat}}\nПишу в чат «{{ chat }}».\n{{else}}\nЛичное сообщение.\n{{/if}}",
    },
    {
      id: "plural",
      label: "Склонения",
      template: '{{#each [1, 2, 5]}}\n{{this}} {{plural(this, "сообщение", "сообщения", "сообщений")}}\n{{/each}}',
    },
  ];

  let hostEl;
  let view;
  let code = "";
  let preview = "";
  let previewError = "";
  let sending = false;
  let exampleId = "";
  let showHelp = false;
  let lastChatId = chat?.id;

  $: canSend = !previewError && preview.length > 0;

  function buildContext() {
    const details = get(currentUserDetails);
    const name = details?.names?.[0];
    const userName = name?.firstName
      ? `${name.firstName} ${name.lastName || ""}`.trim()
      : details?.name || "";
    return {
      user: userName || "Вы",
      chat: title || chat?.title || "",
    };
  }

  function updatePreview(source) {
    if (!source.trim()) {
      preview = "";
      previewError = "";
      return;
    }
    try {
      preview = renderDeclarativeTemplate(source, buildContext()).trim();
      previewError = "";
    } catch (error) {
      preview = "";
      previewError = error?.message || String(error);
    }
  }

  const tagMark = Decoration.mark({ class: "cm-dm-tag" });

  const highlightTags = EditorView.decorations.compute(["doc"], (state) => {
    const source = state.doc.toString();
    const ranges = [];
    const re = /\{\{[\s\S]*?\}\}/g;
    let match;
    while ((match = re.exec(source))) {
      ranges.push(tagMark.range(match.index, match.index + match[0].length));
    }
    return Decoration.set(ranges, true);
  });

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
      ".cm-dm-tag": {
        color: "var(--accent-primary, #4da3ff)",
        fontWeight: "600",
      },
      ".cm-placeholder": {
        color: "var(--text-subtle, rgba(255, 255, 255, 0.4))",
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
          appTheme,
          EditorView.lineWrapping,
          highlightTags,
          sendKeymap,
          placeholder("Например: Привет, {{ user }}! Сейчас {{ time() }}."),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              code = update.state.doc.toString();
              updatePreview(code);
            }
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
    resetEditor();
  }

  function resetEditor() {
    if (view) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "" } });
      view.focus();
    }
    code = "";
    preview = "";
    previewError = "";
  }

  function handleExampleChange() {
    const example = EXAMPLES.find((item) => item.id === exampleId);
    exampleId = "";
    if (!example || !view) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: example.template } });
    view.focus();
  }

  async function handleSend() {
    if (sending || !view) return;
    let text;
    try {
      text = renderDeclarativeTemplate(view.state.doc.toString(), buildContext()).trim();
    } catch (error) {
      showAlert(`Ошибка в шаблоне: ${error?.message || error}`);
      return;
    }
    if (!text) return;
    sending = true;
    try {
      const targetMessages = (chat?.id != null ? getChat(chat.id)?.messages : null) || messages;
      await sendMessage(chat, chatSettings, targetMessages, text, null, [], [], false, null, decodedMessages);
      resetEditor();
      await tick();
      scrollToBottom(scrollElement, false);
      view?.focus();
    } catch (error) {
      console.error("[CodeMode] failed to send:", error);
      showAlert("Не удалось отправить сообщение");
    } finally {
      sending = false;
    }
  }
</script>

<div class="code-mode-area">
  <div class="code-mode-header">
    <span class="code-mode-title">
      <span class="code-mode-mark" aria-hidden="true">{'{{ }}'}</span>
      Декларативные сообщения
    </span>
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
      disabled={sending || !canSend}
      title="Отправить в чат (Ctrl+Enter)"
    >
      {sending ? "Отправка…" : "Отправить"}
    </button>
  </div>

  {#if showHelp}
    <div class="code-help">
      <div>
        <b>Переменные:</b> <code>{'{{ user }}'}</code> — ваше имя; <code>{'{{ chat }}'}</code> — название чата.
      </div>
      <div>
        <b>Функции:</b> <code>{'date("D MMMM YYYY")'}</code>, <code>{'time("HH:mm")'}</code>,
        <code>{'pick("a", "b")'}</code>, <code>random(1, 100)</code>,
        <code>{'plural(n, "сообщение", "сообщения", "сообщений")'}</code>, <code>upper(s)</code>,
        <code>lower(s)</code>, <code>repeat(s, n)</code>, <code>len(x)</code>, <code>{'join(list, ", ")'}</code>.
      </div>
      <div>
        <b>Блоки:</b> <code>{'{{#if условие}}…{{else}}…{{/if}}'}</code>,
        <code>{'{{#each список}}…{{/each}}'}</code> — внутри доступны <code>this</code>, <code>@number</code>,
        <code>@index</code>, <code>@first</code>, <code>@last</code>. Комментарий: <code>{'{{! … }}'}</code>.
        Экранирование: <code>{'\\{{'}</code>.
      </div>
    </div>
  {/if}

  <div class="code-editor" bind:this={hostEl}></div>

  <div class="code-preview" class:has-error={Boolean(previewError)}>
    {#if previewError}
      <span class="code-preview-label error">Ошибка:</span> {previewError}
    {:else if preview}
      <span class="code-preview-label">Отправится в чат:</span>
      <pre class="code-preview-text">{preview}</pre>
    {:else}
      <span class="code-preview-hint">
        Здесь появится текст, который уйдёт в чат. Попробуйте <code>{'{{ user }}'}</code>,
        <code>{'{{ chat }}'}</code>, блоки и функции.
      </span>
    {/if}
  </div>

  <div class="code-mode-footer">
    <select
      class="code-examples"
      bind:value={exampleId}
      on:change={handleExampleChange}
      aria-label="Примеры"
      title="Вставить пример"
    >
      <option value="">Примеры…</option>
      {#each EXAMPLES as example (example.id)}
        <option value={example.id}>{example.label}</option>
      {/each}
    </select>
    <button
      type="button"
      class="code-help-toggle"
      on:click={() => (showHelp = !showHelp)}
      title="Подсказка по синтаксису"
    >
      {showHelp ? "Скрыть подсказку" : "Подсказка"}
    </button>
    <span class="code-mode-spacer"></span>
    <span class="code-mode-hint">Ctrl+Enter — отправить</span>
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

  .code-examples {
    height: 24px;
    max-width: 124px;
    padding: 0 5px;
    border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.09));
    border-radius: 7px;
    background: var(--bg-input, #25262d);
    color: var(--text-primary, #ffffff);
    font-size: 11.5px;
    outline: none;
    cursor: pointer;
  }

  .code-help-toggle {
    padding: 0 2px;
    border: none;
    background: transparent;
    color: var(--accent-primary, #4da3ff);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .code-help-toggle:hover {
    text-decoration: underline;
  }

  .code-mode-hint {
    white-space: nowrap;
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

  .code-help {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 130px;
    overflow: auto;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.09));
    background: rgba(255, 255, 255, 0.03);
    color: var(--text-muted, rgba(255, 255, 255, 0.64));
    font-size: 11.5px;
    line-height: 16px;
    user-select: text;
    -webkit-user-select: text;
  }

  .code-help b {
    color: var(--text-secondary, rgba(255, 255, 255, 0.8));
    font-weight: 600;
  }

  .code-help code,
  .code-preview code {
    font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
    font-size: 11px;
    color: var(--text-secondary, rgba(255, 255, 255, 0.8));
    background: rgba(255, 255, 255, 0.06);
    padding: 1px 4px;
    border-radius: 4px;
  }

  .code-editor {
    height: 150px;
    min-height: 90px;
    max-height: 40vh;
    overflow: hidden;
    resize: vertical;
    border-radius: 12px;
    border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.09));
    background: var(--bg-input, #25262d);
  }

  .code-preview {
    min-height: 32px;
    max-height: 120px;
    overflow: auto;
    padding: 7px 10px;
    border-radius: 10px;
    border: 1px dashed var(--border-subtle, rgba(255, 255, 255, 0.12));
    background: rgba(255, 255, 255, 0.025);
    color: var(--text-primary, #ffffff);
    font-size: 12.5px;
    line-height: 17px;
    white-space: pre-wrap;
    word-break: break-word;
    user-select: text;
    -webkit-user-select: text;
  }

  .code-preview.has-error {
    border-color: rgba(255, 82, 82, 0.55);
    color: #ff8a80;
    white-space: normal;
  }

  .code-preview-label {
    display: inline-block;
    margin-right: 6px;
    color: var(--text-subtle, rgba(255, 255, 255, 0.4));
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.2px;
    text-transform: uppercase;
  }

  .code-preview-label.error {
    color: #ff8a80;
  }

  .code-preview-text {
    margin: 3px 0 0;
    font-family: inherit;
    font-size: inherit;
    line-height: inherit;
    color: inherit;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .code-preview-hint {
    color: var(--text-subtle, rgba(255, 255, 255, 0.4));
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

    .code-examples {
      max-width: 92px;
    }

    .code-btn {
      padding: 0 9px;
      font-size: 12px;
    }

    .code-editor {
      height: 120px;
    }

    .code-mode-hint {
      display: none;
    }
  }
</style>
