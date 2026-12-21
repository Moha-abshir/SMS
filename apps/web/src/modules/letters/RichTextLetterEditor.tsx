import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Redo2,
  RemoveFormatting,
  Underline,
  Undo2,
} from 'lucide-react';
import {
  hasVisibleLetterText,
  normalizeEditorHtml,
  plainTextToLetterHtml,
  safeSetLetterHtml,
  sanitizePastedHtml,
} from './letterHtml';

interface RichTextLetterEditorProps {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  error?: string | null;
  editorId?: string;
  resetKey: string;
}

interface ActiveFormats {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  unorderedList: boolean;
  orderedList: boolean;
  heading: boolean;
  align: 'left' | 'center' | 'right' | 'justify';
}

const DEFAULT_FORMATS: ActiveFormats = {
  bold: false,
  italic: false,
  underline: false,
  unorderedList: false,
  orderedList: false,
  heading: false,
  align: 'left',
};

const ALIGN_CLASS_LIST = [
  'letter-align-left',
  'letter-align-center',
  'letter-align-right',
  'letter-align-justify',
] as const;

export const RichTextLetterEditor: React.FC<RichTextLetterEditorProps> = ({
  value,
  onChange,
  placeholder = 'Write the official body text of the letter here...',
  error,
  editorId = 'official-letter-body-editor',
  resetKey,
}) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const lastResetKeyRef = useRef<string | null>(null);
  const [formats, setFormats] = useState<ActiveFormats>(DEFAULT_FORMATS);
  const isEmpty = !hasVisibleLetterText(value);

  const emitChange = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    onChange(normalizeEditorHtml(editor));
  }, [onChange]);

  const getCurrentBlockElement = useCallback((): HTMLElement | null => {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection || selection.rangeCount === 0) return null;
    let node: Node | null = selection.anchorNode;
    if (!node || !editor.contains(node)) return null;
    if (node.nodeType === Node.TEXT_NODE) node = node.parentNode;
    while (node && node !== editor) {
      if (node instanceof HTMLElement) {
        const tag = node.tagName.toLowerCase();
        if (['p', 'div', 'h3', 'li', 'blockquote'].includes(tag)) {
          return node;
        }
      }
      node = node.parentNode;
    }
    return null;
  }, []);

  const refreshActiveFormats = useCallback(() => {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection || !selection.anchorNode || !editor.contains(selection.anchorNode)) {
      return;
    }

    const block = getCurrentBlockElement();
    let align: ActiveFormats['align'] = 'left';
    if (block) {
      if (block.classList.contains('letter-align-center')) align = 'center';
      else if (block.classList.contains('letter-align-right')) align = 'right';
      else if (block.classList.contains('letter-align-justify')) align = 'justify';
    }

    setFormats({
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline'),
      unorderedList: document.queryCommandState('insertUnorderedList'),
      orderedList: document.queryCommandState('insertOrderedList'),
      heading: block?.tagName.toLowerCase() === 'h3',
      align,
    });
  }, [getCurrentBlockElement]);

  // Populate editor content only when the modal opens or switches letters (keeps cursor stable).
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || lastResetKeyRef.current === resetKey) return;
    lastResetKeyRef.current = resetKey;
    void safeSetLetterHtml(editor, value).then(() => {
      try {
        document.execCommand('defaultParagraphSeparator', false, 'p');
      } catch {
        // Ignore unsupported execCommand calls
      }
    });
  }, [resetKey, value]);

  useEffect(() => {
    const handleSelectionChange = () => refreshActiveFormats();
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [refreshActiveFormats]);

  const runCommand = (command: string, arg?: string) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    document.execCommand('defaultParagraphSeparator', false, 'p');
    document.execCommand(command, false, arg);
    refreshActiveFormats();
    emitChange();
  };

  const handleToggleHeading = () => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const block = getCurrentBlockElement();
    const nextTag = block?.tagName.toLowerCase() === 'h3' ? 'p' : 'h3';
    document.execCommand('formatBlock', false, nextTag);
    refreshActiveFormats();
    emitChange();
  };

  const handleAlign = (alignment: 'left' | 'center' | 'right' | 'justify') => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);
    let blocks = Array.from(editor.querySelectorAll('p, h3, li, blockquote, div')).filter(
      (node): node is HTMLElement =>
        node instanceof HTMLElement &&
        range.intersectsNode(node) &&
        !node.querySelector('p, h3, blockquote'),
    );

    if (blocks.length === 0) {
      const current = getCurrentBlockElement();
      if (current) {
        blocks = [current];
      } else {
        document.execCommand('formatBlock', false, 'p');
        const created = getCurrentBlockElement();
        if (created) blocks = [created];
      }
    }

    for (const block of blocks) {
      for (const cls of ALIGN_CLASS_LIST) block.classList.remove(cls);
      if (alignment !== 'left') {
        block.classList.add(`letter-align-${alignment}`);
      }
    }

    refreshActiveFormats();
    emitChange();
  };

  const handleClearFormatting = () => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    document.execCommand('removeFormat', false);
    const block = getCurrentBlockElement();
    if (block) {
      for (const cls of ALIGN_CLASS_LIST) block.classList.remove(cls);
      if (block.tagName.toLowerCase() === 'h3') {
        document.execCommand('formatBlock', false, 'p');
      }
    }
    refreshActiveFormats();
    emitChange();
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const editor = editorRef.current;
    if (!editor) return;
    const htmlData = e.clipboardData.getData('text/html');
    const plainData = e.clipboardData.getData('text/plain');

    const safeHtml = htmlData
      ? await sanitizePastedHtml(htmlData)
      : plainTextToLetterHtml(plainData);

    if (!safeHtml) return;
    editor.focus();
    document.execCommand('insertHTML', false, safeHtml);
    refreshActiveFormats();
    emitChange();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      const block = getCurrentBlockElement();
      if (block?.tagName.toLowerCase() === 'li') {
        e.preventDefault();
        runCommand(e.shiftKey ? 'outdent' : 'indent');
      }
    }
  };

  const toolbarBtnClass = (active: boolean) =>
    `p-1.5 rounded-lg transition-colors cursor-pointer ${
      active
        ? 'bg-sky-600 text-white shadow-xs'
        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-white'
    }`;

  return (
    <div className="space-y-1.5">
      <div
        className={`rounded-xl border overflow-hidden transition-colors bg-white dark:bg-[#0c1830] ${
          error
            ? 'border-rose-500 ring-1 ring-rose-500/40'
            : 'border-slate-200 dark:border-slate-700 focus-within:border-sky-500'
        }`}
      >
        {/* Formatting Toolbar */}
        <div
          role="toolbar"
          aria-label="Letter formatting controls"
          className="flex flex-wrap items-center gap-1 px-2.5 py-2 border-b border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/70"
        >
          {/* Text style */}
          <div className="flex items-center gap-0.5 pr-1.5 border-r border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand('bold')}
              className={toolbarBtnClass(formats.bold)}
              title="Bold (Ctrl+B)"
              aria-label="Bold"
              aria-pressed={formats.bold}
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand('italic')}
              className={toolbarBtnClass(formats.italic)}
              title="Italic (Ctrl+I)"
              aria-label="Italic"
              aria-pressed={formats.italic}
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand('underline')}
              className={toolbarBtnClass(formats.underline)}
              title="Underline (Ctrl+U)"
              aria-label="Underline"
              aria-pressed={formats.underline}
            >
              <Underline className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Structure & Lists */}
          <div className="flex items-center gap-0.5 px-1.5 border-r border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleToggleHeading}
              className={toolbarBtnClass(formats.heading)}
              title="Toggle section heading"
              aria-label="Section heading"
              aria-pressed={formats.heading}
            >
              <Heading3 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand('insertUnorderedList')}
              className={toolbarBtnClass(formats.unorderedList)}
              title="Bullet list"
              aria-label="Bullet list"
              aria-pressed={formats.unorderedList}
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand('insertOrderedList')}
              className={toolbarBtnClass(formats.orderedList)}
              title="Numbered list"
              aria-label="Numbered list"
              aria-pressed={formats.orderedList}
            >
              <ListOrdered className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Alignment */}
          <div className="flex items-center gap-0.5 px-1.5 border-r border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleAlign('left')}
              className={toolbarBtnClass(formats.align === 'left')}
              title="Align left"
              aria-label="Align left"
              aria-pressed={formats.align === 'left'}
            >
              <AlignLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleAlign('center')}
              className={toolbarBtnClass(formats.align === 'center')}
              title="Align center"
              aria-label="Align center"
              aria-pressed={formats.align === 'center'}
            >
              <AlignCenter className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleAlign('right')}
              className={toolbarBtnClass(formats.align === 'right')}
              title="Align right"
              aria-label="Align right"
              aria-pressed={formats.align === 'right'}
            >
              <AlignRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleAlign('justify')}
              className={toolbarBtnClass(formats.align === 'justify')}
              title="Justify"
              aria-label="Justify"
              aria-pressed={formats.align === 'justify'}
            >
              <AlignJustify className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Utility & History */}
          <div className="flex items-center gap-0.5 pl-1">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleClearFormatting}
              className={toolbarBtnClass(false)}
              title="Clear formatting"
              aria-label="Clear formatting"
            >
              <RemoveFormatting className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand('undo')}
              className={toolbarBtnClass(false)}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand('redo')}
              className={toolbarBtnClass(false)}
              title="Redo (Ctrl+Y)"
              aria-label="Redo"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Editable Body Area */}
        <div className="relative">
          {isEmpty && (
            <div
              aria-hidden="true"
              className="pointer-events-none select-none absolute top-3.5 left-3.5 right-3.5 text-xs text-slate-400"
            >
              {placeholder}
            </div>
          )}
          <div
            ref={editorRef}
            id={editorId}
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-required="true"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${editorId}-error` : `${editorId}-hint`}
            onInput={emitChange}
            onBlur={() => {
              emitChange();
              setFormats(DEFAULT_FORMATS);
            }}
            onKeyUp={refreshActiveFormats}
            onMouseUp={refreshActiveFormats}
            onKeyDown={handleKeyDown}
            onPaste={(e) => {
              void handlePaste(e);
            }}
            className="letter-rich-content min-h-[220px] max-h-[380px] overflow-y-auto p-3.5 text-xs sm:text-[13px] leading-relaxed text-slate-800 dark:text-slate-100 outline-none"
          />
        </div>
      </div>

      {error ? (
        <p id={`${editorId}-error`} className="text-[11px] font-medium text-rose-500">
          {error}
        </p>
      ) : (
        <p id={`${editorId}-hint`} className="text-[11px] text-slate-500 dark:text-slate-400">
          Tip: Use Ctrl+B (Bold), Ctrl+I (Italic), Ctrl+U (Underline), or toolbar buttons for bullet and numbered lists.
        </p>
      )}
    </div>
  );
};
