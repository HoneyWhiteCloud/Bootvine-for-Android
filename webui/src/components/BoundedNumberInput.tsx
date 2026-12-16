import { useEffect, useRef, useState } from "preact/hooks";
import { clampInt } from "../core/bridge";
import { externalSyncNonceSignal } from "../state/configStore";

export interface BoundedNumberInputProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  fallback: number;
  onInputValue: (val: number) => void;
  onCommitValue: (val: number, changed: boolean) => void;
  onActiveEdit?: () => void;
}

export function BoundedNumberInput({
  id,
  label,
  value,
  min,
  max,
  fallback,
  onInputValue,
  onCommitValue,
  onActiveEdit,
}: BoundedNumberInputProps) {
  const syncNonce = externalSyncNonceSignal.value;
  const [rawText, setRawText] = useState(String(value));
  const focusedRef = useRef(false);
  const lastSyncNonceRef = useRef(syncNonce);

  useEffect(() => {
    const nonceChanged = syncNonce !== lastSyncNonceRef.current;
    lastSyncNonceRef.current = syncNonce;
    if (!focusedRef.current || nonceChanged) {
      setRawText(String(value));
    }
  }, [value, syncNonce]);

  return (
    <div class="md-input-box">
      <label htmlFor={id}>{label}</label>
      <input
        type="number"
        class="md-input tabular"
        id={id}
        min={min}
        max={max}
        value={rawText}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onInput={(e) => {
          const raw = e.currentTarget.value;
          setRawText(raw);
          onActiveEdit?.();
          const trimmed = raw.trim();
          if (trimmed === "") return;
          const n = Number(trimmed);
          if (!Number.isFinite(n)) return;
          const rounded = Math.round(n);
          if (rounded < min && trimmed.length < String(max).length) return;
          const clamped = clampInt(trimmed, min, max, fallback);
          onInputValue(clamped);
        }}
        onBlur={() => {
          focusedRef.current = false;
          const clamped = clampInt(rawText.trim(), min, max, fallback);
          setRawText(String(clamped));
          onCommitValue(clamped, clamped !== value);
        }}
      />
    </div>
  );
}
