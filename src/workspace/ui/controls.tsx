/** Shared controls: number/text fields, help, dialog, metric card, segmented control. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useStore, useT, type T } from '../context.tsx';
import { Icon, type IconName } from './Icon.tsx';

export interface NumRule {
  min?: number;
  exclusiveMin?: number;
  max?: number;
  integer?: boolean;
  /** Allow an empty field (value null). */
  optional?: boolean;
}

export function ruleError(v: number, rule: NumRule, t: T): string | null {
  if (rule.integer && !Number.isInteger(v)) return t('err.not-integer');
  if (rule.min !== undefined && v < rule.min) return t('err.min', { min: rule.min });
  if (rule.exclusiveMin !== undefined && v <= rule.exclusiveMin) return t('err.exmin', { min: rule.exclusiveMin });
  if (rule.max !== undefined && v > rule.max) return t('err.max', { max: rule.max });
  return null;
}

let sessionCounter = 0;

/**
 * Number input that never rewrites what the user is typing:
 * - keeps its own text while focused; the model is updated only with finite numbers;
 * - errors are shown under the field (or as a tooltip in compact mode);
 * - one focus session = one undo step (mergeKey).
 */
export function NumberField(props: {
  value: number | null;
  onCommit: (v: number | null, mergeKey: string) => void;
  rule?: NumRule;
  label?: ReactNode;
  unit?: string;
  help?: string;
  error?: string | null;
  compact?: boolean;
  ariaLabel?: string;
  testId?: string;
  disabled?: boolean;
  placeholder?: string;
}) {
  const { t } = useT();
  const store = useStore();
  const { value, rule = {} } = props;
  const [text, setText] = useState(value === null ? '' : String(value));
  const [focused, setFocused] = useState(false);
  const session = useRef('');
  const id = useId();

  // A new value while not focused is shown in the same render. Syncing only in an effect left the previous
  // value on screen for one paint, and typing that started in that gap was appended to the stale text.
  const [shownValue, setShownValue] = useState(value);
  if (!focused && shownValue !== value) {
    setShownValue(value);
    setText(value === null ? '' : String(value));
  }
  useEffect(() => {
    if (!focused) setText(value === null ? '' : String(value));
  }, [value, focused]);
  // Undo/redo while focused elsewhere is covered above; an external change while focused (e.g. undo button)
  // only replaces the text when the field no longer represents the model value.
  const lastValue = useRef(value);
  useEffect(() => {
    if (focused && lastValue.current !== value && Number(text.trim()) !== value) setText(value === null ? '' : String(value));
    lastValue.current = value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const trimmed = text.trim();
  const parsed = trimmed === '' ? null : Number(trimmed);
  let localErr: string | null = null;
  if (trimmed === '' && !rule.optional) localErr = t('err.not-a-number');
  else if (parsed !== null && !Number.isFinite(parsed)) localErr = t('err.not-a-number');
  else if (parsed !== null) localErr = ruleError(parsed, rule, t);
  const err = localErr ?? props.error ?? null;

  const input = (
    <input
      id={id}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      className={err ? 'invalid' : ''}
      value={text}
      disabled={props.disabled}
      placeholder={props.placeholder}
      aria-label={props.ariaLabel ?? (typeof props.label === 'string' ? props.label : undefined)}
      aria-invalid={err ? true : undefined}
      title={props.compact && err ? err : undefined}
      data-testid={props.testId}
      onFocus={() => {
        setFocused(true);
        session.current = `num:${++sessionCounter}`;
      }}
      onBlur={() => {
        setFocused(false);
        store.sealHistory();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      onChange={(e) => {
        const s = e.target.value;
        setText(s);
        const tr = s.trim();
        if (tr === '') {
          if (rule.optional) props.onCommit(null, session.current);
          return;
        }
        const v = Number(tr);
        // Only values that pass the field rule reach the model; the field keeps showing what was typed.
        if (Number.isFinite(v) && ruleError(v, rule, t) === null) props.onCommit(v, session.current);
      }}
    />
  );
  if (props.compact) return input;
  return (
    <label htmlFor={id} className="label">
      {props.label !== undefined && (
        <span className="label-line">
          {props.label}
          {props.help && <Help text={props.help} label={typeof props.label === 'string' ? props.label : undefined} />}
        </span>
      )}
      {props.unit ? (
        <span className="unit">
          {input}
          <small>{props.unit}</small>
        </span>
      ) : (
        input
      )}
      {err && <span className="field-error">{err}</span>}
    </label>
  );
}

/** Text input with focus-session undo merging. */
export function TextField(props: {
  value: string;
  onCommit: (v: string, mergeKey: string) => void;
  label?: string;
  compact?: boolean;
  required?: boolean;
  ariaLabel?: string;
  testId?: string;
  maxLength?: number;
  help?: string;
  placeholder?: string;
}) {
  const { t } = useT();
  const store = useStore();
  const [text, setText] = useState(props.value);
  const [focused, setFocused] = useState(false);
  const session = useRef('');
  // Same as NumberField: show a new value in the same render, not one paint later.
  const [shownValue, setShownValue] = useState(props.value);
  if (!focused && shownValue !== props.value) {
    setShownValue(props.value);
    setText(props.value);
  }
  useEffect(() => {
    if (!focused) setText(props.value);
  }, [props.value, focused]);
  const err = props.required && text.trim() === '' ? t('err.empty') : null;
  const input = (
    <input
      type="text"
      className={`${props.compact ? 'text' : ''} ${err ? 'invalid' : ''}`}
      value={text}
      placeholder={props.placeholder}
      maxLength={props.maxLength ?? 80}
      aria-label={props.ariaLabel ?? props.label}
      data-testid={props.testId}
      onFocus={() => {
        setFocused(true);
        session.current = `txt:${++sessionCounter}`;
      }}
      onBlur={() => {
        setFocused(false);
        store.sealHistory();
      }}
      onChange={(e) => {
        setText(e.target.value);
        if (!props.required || e.target.value.trim() !== '') props.onCommit(e.target.value, session.current);
      }}
    />
  );
  if (props.compact) return input;
  return (
    <label className="label">
      {props.help ? (
        <span className="label-line">
          {props.label}
          <Help text={props.help} label={props.label} />
        </span>
      ) : (
        props.label
      )}
      {input}
      {err && <span className="field-error">{err}</span>}
    </label>
  );
}

/**
 * Info icon with an explanation. Opens on hover, keyboard focus or click (click pins it open until a second
 * click, Esc or a click elsewhere). The bubble is positioned in the viewport and never runs off-screen.
 */
export function Help({ text, label }: { text: string; label?: string }) {
  const { t } = useT();
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const open = hover || focus || pinned;
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverOn = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setHover(true);
  };
  const hoverOff = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setHover(false), 120);
  };
  useEffect(() => () => void (closeTimer.current && clearTimeout(closeTimer.current)), []);

  // place the bubble: above the icon when there is room, else below; clamped to the viewport
  useLayoutEffect(() => {
    if (!open) return setPos(null);
    const place = () => {
      const b = btn.current?.getBoundingClientRect();
      const tw = tip.current?.offsetWidth ?? 280;
      const th = tip.current?.offsetHeight ?? 80;
      if (!b) return;
      const m = 8;
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const left = Math.min(Math.max(m, b.left + b.width / 2 - tw / 2), vw - tw - m);
      const below = b.top - th - 10 < m && b.bottom + th + 10 <= vh - m;
      const top = below ? b.bottom + 8 : Math.max(m, b.top - th - 8);
      setPos({ left, top, below });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, text]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setHover(false);
        setFocus(false);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (!btn.current?.contains(e.target as Node)) setPinned(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  return (
    <button
      type="button"
      ref={btn}
      className={`help ${open ? 'open' : ''}`}
      aria-label={label ? `${label}: ${t('help')}` : t('help')}
      aria-describedby={open ? id : undefined}
      aria-expanded={pinned}
      data-testid="help"
      onMouseEnter={hoverOn}
      onMouseLeave={hoverOff}
      onFocus={() => setFocus(true)}
      onBlur={() => {
        setFocus(false);
        setPinned(false);
      }}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        // a click toggles: it pins an open bubble, and closes a pinned one even though the icon keeps focus
        if (pinned) {
          setPinned(false);
          setFocus(false);
          setHover(false);
        } else setPinned(true);
      }}
    >
      <Icon name="help" size={14} />
      {open && (
        <span
          ref={tip}
          id={id}
          role="tooltip"
          className={`tip ${pos?.below ? 'below' : ''}`}
          style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden', left: 0, top: 0 }}
          data-testid="help-tip"
          onMouseEnter={hoverOn}
          onMouseLeave={hoverOff}
        >
          {text}
        </span>
      )}
    </button>
  );
}

/** Collapsed original (engine / browser) wording behind a plain-language message, for bug reports. */
export function TechDetails({ lines }: { lines: string[] }) {
  const { t } = useT();
  if (lines.length === 0) return null;
  return (
    <details className="tech-details" data-testid="tech-details">
      <summary>{t('techDetails')}</summary>
      <pre lang="en">{lines.join('\n')}</pre>
    </details>
  );
}

export function Btn(props: {
  children?: ReactNode;
  icon?: IconName;
  kind?: 'primary' | 'secondary' | 'danger' | 'plain';
  small?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  testId?: string;
  type?: 'button' | 'submit';
}) {
  const k = props.kind ?? 'secondary';
  return (
    <button
      type={props.type ?? 'button'}
      className={`btn ${k === 'plain' ? '' : k} ${props.small ? 'small' : ''} ${props.children ? '' : 'icon'}`}
      onClick={props.onClick}
      disabled={props.disabled}
      title={props.title}
      aria-label={props.children ? undefined : props.title}
      data-testid={props.testId}
    >
      {props.icon && <Icon name={props.icon} size={16} />}
      {props.children}
    </button>
  );
}

export function Dialog(props: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; testId?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useT();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.open && !d.open) d.showModal?.();
    if (!props.open && d.open) d.close();
  }, [props.open]);
  if (!props.open) return null;
  return (
    <dialog
      ref={ref}
      className={`dlg ${props.wide ? 'wide' : ''}`}
      data-testid={props.testId}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
    >
      <div className="fields">
        <div className="between">
          <h2>{props.title}</h2>
          <Btn kind="plain" icon="close" title={t('close')} onClick={props.onClose} />
        </div>
        {props.children}
      </div>
    </dialog>
  );
}

export function Metric(props: { icon: IconName; label: string; value: string; unit?: string; detail?: ReactNode; feature?: boolean; compact?: boolean; testId?: string }) {
  return (
    <div className={`panel metric ${props.feature ? 'feature' : ''} ${props.compact ? 'compact' : ''}`} data-testid={props.testId}>
      <div className="label">
        <Icon name={props.icon} size={16} />
        {props.label}
      </div>
      <strong className={props.value === '—' ? 'na' : ''}>
        {props.value}
        {props.unit && props.value !== '—' && <em>{props.unit}</em>}
      </strong>
      {props.detail !== undefined && <small>{props.detail}</small>}
    </div>
  );
}

export function Seg<V extends string | number>(props: { value: V; options: Array<{ value: V; label: ReactNode; icon?: IconName }>; onChange: (v: V) => void; ariaLabel: string; testId?: string }) {
  return (
    <div className="seg" role="group" aria-label={props.ariaLabel} data-testid={props.testId}>
      {props.options.map((o) => (
        <button
          type="button"
          key={String(o.value)}
          className={o.value === props.value ? 'active' : ''}
          aria-pressed={o.value === props.value}
          onClick={() => props.onChange(o.value)}
        >
          {o.icon && <Icon name={o.icon} size={15} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function PanelHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="panel-head">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function Heading({ title, desc, children }: { title: string; desc?: ReactNode; children?: ReactNode }) {
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}
