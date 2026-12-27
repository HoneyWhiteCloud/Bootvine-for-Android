import type { JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  chipDraftResetSeqSignal,
  consumeSuppressChipBlur,
  mergeUniqueChips,
  registerChipFlusher,
  tokenizeAndNormalizeChips,
} from "../core/chip-utils";
import { t } from "../core/i18n";

export interface ChipInputProps {
  id: string;
  values: readonly string[];
  onChange: (next: string[]) => void;
  normalizer?: (raw: string) => string;
  placeholder?: string;
  disabled?: boolean;
}

export function ChipInput({
  id,
  values,
  onChange,
  normalizer,
  placeholder,
  disabled = false,
}: ChipInputProps) {
  const [entryText, setEntryText] = useState("");
  const entryRef = useRef<HTMLInputElement | null>(null);
  const entryTextRef = useRef(entryText);
  entryTextRef.current = entryText;
  const resetSeq = chipDraftResetSeqSignal.value;

  useEffect(() => {
    setEntryText("");
  }, [resetSeq]);

  const commitText = useCallback(
    (rawText: string) => {
      const added = tokenizeAndNormalizeChips(rawText, normalizer);
      setEntryText("");
      if (added.length === 0) return;
      const merged = mergeUniqueChips(values, added);
      if (merged.length !== values.length || merged.some((v, idx) => v !== values[idx])) {
        onChange(merged);
      }
    },
    [normalizer, onChange, values]
  );

  const commitRef = useRef(commitText);
  commitRef.current = commitText;

  useEffect(() => {
    return registerChipFlusher(() => {
      if (entryTextRef.current.trim()) {
        commitRef.current(entryTextRef.current);
      }
    });
  }, []);

  const hasItems = values.length > 0;
  const hasAny = hasItems || entryText.length > 0;
  const resolvedPlaceholder = hasItems ? "" : placeholder || t("chip_input_add_ph");

  const handleKeyDown = (e: JSX.TargetedKeyboardEvent<HTMLInputElement>) => {
    if (disabled || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" || e.key === "," || e.key === "，" || e.key === ";") {
      e.preventDefault();
      commitText(entryText);
    } else if (e.key === "Backspace" && entryText === "" && values.length > 0) {
      e.preventDefault();
      onChange(values.slice(0, -1));
    }
  };

  const handleInput = (e: JSX.TargetedEvent<HTMLInputElement>) => {
    const val = e.currentTarget.value;
    if (!("isComposing" in e && e.isComposing) && /[,，;\n]/.test(val)) {
      commitText(val);
    } else {
      setEntryText(val);
    }
  };

  const handlePaste = (e: JSX.TargetedClipboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    const pasted = e.clipboardData?.getData("text") || "";
    if (/[,，;\n]/.test(pasted)) {
      e.preventDefault();
      commitText(`${entryText},${pasted}`);
    }
  };

  const handleBlur = () => {
    if (consumeSuppressChipBlur()) {
      return;
    }
    if (entryText.trim()) {
      commitText(entryText);
    } else if (entryText !== "") {
      setEntryText("");
    }
  };

  return (
    <div
      class={hasAny ? "md-chip-box has-chips" : "md-chip-box"}
      onClick={(e) => {
        if (
          typeof Element !== "undefined" &&
          e.target instanceof Element &&
          e.target.closest(".md-input-chip-remove")
        ) {
          return;
        }
        entryRef.current?.focus({ preventScroll: true });
      }}
    >
      <div class="md-chip-items">
        {values.map((item, idx) => (
          <span key={`${item}:${idx}`} class="md-input-chip">
            <span class="md-input-chip-text">{item}</span>
            <button
              type="button"
              class="md-input-chip-remove"
              disabled={disabled}
              aria-label={t("chip_remove_aria", { item })}
              onClick={(e) => {
                e.stopPropagation();
                if (e.detail === 0) entryRef.current?.focus({ preventScroll: true });
                onChange(values.filter((_, i) => i !== idx));
              }}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <input
        ref={entryRef}
        id={id}
        type="text"
        class="md-chip-entry"
        size={1}
        autoComplete="off"
        spellcheck={false}
        disabled={disabled}
        value={entryText}
        placeholder={resolvedPlaceholder}
        onKeyDown={handleKeyDown}
        onInput={handleInput}
        onPaste={handlePaste}
        onBlur={handleBlur}
      />
    </div>
  );
}
