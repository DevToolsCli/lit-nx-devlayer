import React, { useEffect, useState } from 'react';
import { Box, Text, useInput, useStdout } from 'ink';

export function useViewport(reservedRows = 6): { cols: number; rows: number; listRows: number } {
  const { stdout } = useStdout();
  const readSize = () => ({
    cols: Math.max(30, (stdout?.columns || 80) - 4),
    rows: stdout?.rows || 22,
  });
  const [size, setSize] = useState(readSize);

  useEffect(() => {
    if (!stdout) return;
    const onResize = () => setSize(readSize());
    stdout.on('resize', onResize);
    return () => {
      stdout.off('resize', onResize);
    };
  }, [stdout]);

  return {
    cols: size.cols,
    rows: size.rows,
    listRows: Math.max(2, size.rows - reservedRows),
  };
}

export function trunc(s: string, max: number): string {
  if (s.length <= max) return s;
  return max <= 1 ? s.slice(0, max) : `${s.slice(0, max - 1)}…`;
}

export const HeaderBar: React.FC<{ title: string; meta?: string; color?: string }> = ({
  title,
  meta,
  color = 'cyan',
}) => {
  const { cols } = useViewport();
  const text = meta ? `${title} · ${meta}` : title;
  return (
    <Box>
      <Text bold color={color} wrap="truncate">
        {trunc(text, cols)}
      </Text>
    </Box>
  );
};

export const Divider: React.FC = () => {
  const { cols } = useViewport();
  return (
    <Text dimColor wrap="truncate">
      {'─'.repeat(Math.min(cols, 78))}
    </Text>
  );
};

export const FooterBar: React.FC<{
  hint: string;
  status?: string;
  statusColor?: string;
  compact?: boolean;
}> = ({ hint, status, statusColor = 'yellow', compact = false }) => {
  const { cols } = useViewport();
  return (
    <Box flexDirection="column" marginTop={compact ? 0 : 1}>
      {status ? (
        <Text color={statusColor} wrap="truncate">
          {trunc(status, cols)}
        </Text>
      ) : null}
      <Text dimColor wrap="truncate">
        {trunc(hint, cols)}
      </Text>
    </Box>
  );
};

export interface SelectOption<T> {
  value: T;
  label: string;
  hint?: string;
  badge?: string;
}

export function SelectList<T>({
  options,
  initialIndex = 0,
  onSelect,
  onCancel,
  allowNumberShortcuts = true,
  reservedRows = 6,
}: {
  options: SelectOption<T>[];
  initialIndex?: number;
  onSelect: (value: T, index: number) => void;
  onCancel?: () => void;
  allowNumberShortcuts?: boolean;
  reservedRows?: number;
}): React.ReactElement {
  const { cols, listRows } = useViewport(reservedRows);
  const [cursor, setCursor] = useState(() =>
    Math.min(Math.max(0, initialIndex), Math.max(0, options.length - 1))
  );

  useEffect(() => {
    setCursor((c) => Math.min(Math.max(0, c), Math.max(0, options.length - 1)));
  }, [options.length]);

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input === 'c')) {
      onCancel?.();
      return;
    }
    if (key.upArrow || input === 'k') {
      setCursor((c) => (c > 0 ? c - 1 : Math.max(0, options.length - 1)));
      return;
    }
    if (key.downArrow || input === 'j') {
      setCursor((c) => (c < options.length - 1 ? c + 1 : 0));
      return;
    }
    if (key.return && options[cursor]) {
      onSelect(options[cursor].value, cursor);
      return;
    }
    if (allowNumberShortcuts && /^[1-9]$/.test(input)) {
      const idx = Number.parseInt(input, 10) - 1;
      if (idx >= 0 && idx < options.length && options[idx]) {
        onSelect(options[idx].value, idx);
      }
    }
  });

  const visibleCount = Math.max(2, listRows);
  const half = Math.floor(visibleCount / 2);
  let start = Math.max(0, cursor - half);
  if (start + visibleCount > options.length) {
    start = Math.max(0, options.length - visibleCount);
  }
  const slice = options.slice(start, start + visibleCount);

  return (
    <Box flexDirection="column">
      {slice.map((opt, i) => {
        const realIdx = start + i;
        const active = realIdx === cursor;
        const prefix = active ? '❯ ' : '  ';
        const num = allowNumberShortcuts && realIdx < 9 ? `${realIdx + 1}. ` : '';
        const badge = opt.badge ? ` [${opt.badge}]` : '';
        const hint = opt.hint ? ` — ${opt.hint}` : '';
        const line = trunc(`${prefix}${num}${opt.label}${badge}${hint}`, cols);
        return (
          <Text key={`${realIdx}-${opt.label}`} color={active ? 'cyan' : undefined} bold={active}>
            {line}
          </Text>
        );
      })}
      {options.length > visibleCount ? (
        <Text dimColor>
          {'  '}({cursor + 1}/{options.length})
        </Text>
      ) : null}
    </Box>
  );
}

export interface MultiSelectOption {
  id: string;
  label: string;
  hint?: string;
  badge?: string;
}

export const MultiSelectList: React.FC<{
  options: MultiSelectOption[];
  initialSelected?: string[];
  onSubmit: (selectedIds: string[]) => void;
  onCancel: () => void;
  reservedRows?: number;
}> = ({ options, initialSelected = [], onSubmit, onCancel, reservedRows = 6 }) => {
  const { cols, listRows } = useViewport(reservedRows);
  const [cursor, setCursor] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialSelected));

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input === 'c')) {
      onCancel();
      return;
    }
    if (key.upArrow || input === 'k') {
      setCursor((c) => (c > 0 ? c - 1 : Math.max(0, options.length - 1)));
      return;
    }
    if (key.downArrow || input === 'j') {
      setCursor((c) => (c < options.length - 1 ? c + 1 : 0));
      return;
    }
    if (input === ' ' && options[cursor]) {
      const id = options[cursor].id;
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      return;
    }
    if (input === 'a' || input === 'A') {
      setSelected((prev) =>
        prev.size === options.length ? new Set() : new Set(options.map((o) => o.id))
      );
      return;
    }
    if (key.return) {
      onSubmit(options.filter((o) => selected.has(o.id)).map((o) => o.id));
    }
  });

  const visibleCount = Math.max(2, listRows);
  let start = Math.max(0, cursor - Math.floor(visibleCount / 2));
  if (start + visibleCount > options.length) {
    start = Math.max(0, options.length - visibleCount);
  }
  const slice = options.slice(start, start + visibleCount);

  return (
    <Box flexDirection="column">
      {slice.map((opt, i) => {
        const realIdx = start + i;
        const active = realIdx === cursor;
        const checked = selected.has(opt.id);
        const mark = checked ? '[x]' : '[ ]';
        const pointer = active ? '❯' : ' ';
        const badge = opt.badge ? ` (${opt.badge})` : '';
        const hint = opt.hint ? ` — ${opt.hint}` : '';
        return (
          <Text key={opt.id} color={active ? 'cyan' : checked ? 'green' : undefined} bold={active}>
            {trunc(`${pointer} ${mark} ${opt.label}${badge}${hint}`, cols)}
          </Text>
        );
      })}
      {options.length > visibleCount ? (
        <Text dimColor>
          {'  '}({cursor + 1}/{options.length})
        </Text>
      ) : null}
    </Box>
  );
};

export const TextField: React.FC<{
  label: string;
  initialValue?: string;
  placeholder?: string;
  preview?: (value: string) => string | null;
  validate?: (value: string) => string | null;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}> = ({ label, initialValue = '', placeholder = '', preview, validate, onSubmit, onCancel }) => {
  const { cols } = useViewport();
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input === 'c')) {
      onCancel();
      return;
    }
    if (key.return) {
      const err = validate ? validate(value) : null;
      if (err) {
        setError(err);
        return;
      }
      onSubmit(value);
      return;
    }
    if (key.backspace || key.delete) {
      setError(null);
      setValue((v) => v.slice(0, -1));
      return;
    }
    if (key.ctrl && input === 'u') {
      setError(null);
      setValue('');
      return;
    }
    if (input && !key.ctrl && !key.meta) {
      setError(null);
      setValue((v) => v + input);
    }
  });

  const previewText = preview ? preview(value) : null;

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate">
        {trunc(label, cols)}
      </Text>
      <Box>
        <Text color="cyan">{'❯ '}</Text>
        {value ? <Text>{trunc(value, cols - 4)}</Text> : <Text dimColor>{trunc(placeholder, cols - 4)}</Text>}
        <Text color="cyan">█</Text>
      </Box>
      {error ? (
        <Text color="red" wrap="truncate">
          {trunc(`✖ ${error}`, cols)}
        </Text>
      ) : previewText ? (
        <Text dimColor wrap="truncate">
          {trunc(previewText, cols)}
        </Text>
      ) : null}
    </Box>
  );
};

export const CompactConfirm: React.FC<{
  title: string;
  lines?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  defaultConfirm?: boolean;
  onResult: (confirmed: boolean) => void;
}> = ({
  title,
  lines = [],
  confirmLabel = 'Sí',
  cancelLabel = 'No',
  defaultConfirm = true,
  onResult,
}) => {
  const { cols } = useViewport();
  const [selected, setSelected] = useState<'confirm' | 'cancel'>(
    defaultConfirm ? 'confirm' : 'cancel'
  );

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input === 'c') || input === 'q' || input === 'Q') {
      onResult(false);
      return;
    }
    if (key.leftArrow || key.rightArrow || key.tab) {
      setSelected((s) => (s === 'confirm' ? 'cancel' : 'confirm'));
      return;
    }
    if (input.toLowerCase() === 'y' || input.toLowerCase() === 's') {
      onResult(true);
      return;
    }
    if (input.toLowerCase() === 'n') {
      onResult(false);
      return;
    }
    if (key.return) {
      onResult(selected === 'confirm');
    }
  });

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate">
        {trunc(title, cols)}
      </Text>
      {lines.map((line, i) => (
        <Text key={i} dimColor wrap="truncate">
          {trunc(line, cols)}
        </Text>
      ))}
      <Box gap={2}>
        <Text
          color={selected === 'confirm' ? 'green' : undefined}
          bold={selected === 'confirm'}
          inverse={selected === 'confirm'}
        >
          {` ${confirmLabel} `}
        </Text>
        <Text
          color={selected === 'cancel' ? 'yellow' : undefined}
          bold={selected === 'cancel'}
          inverse={selected === 'cancel'}
        >
          {` ${cancelLabel} `}
        </Text>
      </Box>
    </Box>
  );
};
