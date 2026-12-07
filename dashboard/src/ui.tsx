import { ReactNode, useEffect, useRef } from "react";

export function Card({ title, right, children, className = "" }: { title?: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-panel ${className}`}>
      {title && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="text-sm font-medium text-fg">{title}</h2>
          {right}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

const TONES = {
  ok: "text-ok border-ok/30 bg-ok/10",
  warn: "text-warn border-warn/30 bg-warn/10",
  bad: "text-bad border-bad/30 bg-bad/10",
  info: "text-info border-info/30 bg-info/10",
  mute: "text-muted border-line-strong bg-white/5",
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = "mute", children, pulse }: { tone?: Tone; children: ReactNode; pulse?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONES[tone]}`}>
      <span className={`size-1.5 rounded-full bg-current ${pulse ? "pulse" : ""}`} aria-hidden />
      {children}
    </span>
  );
}

export function Button({ variant = "secondary", busy, children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost"; busy?: boolean }) {
  const v = {
    primary: "bg-fg text-bg hover:bg-white",
    secondary: "border border-line-strong bg-transparent text-fg hover:bg-white/5",
    danger: "border border-bad/40 text-bad hover:bg-bad/10",
    ghost: "text-muted hover:text-fg hover:bg-white/5",
  }[variant];
  return (
    <button {...p} disabled={p.disabled || busy} className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${v} ${p.className ?? ""}`}>
      {busy && <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    ref.current?.focus();
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`max-h-[92vh] w-full overflow-auto rounded-t-2xl border border-line-strong bg-panel outline-none sm:rounded-2xl ${wide ? "sm:max-w-3xl" : "sm:max-w-md"}`}>
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="text-sm font-medium">{title}</h2>
          <button onClick={onClose} className="rounded p-1 text-muted hover:text-fg" aria-label="Close">✕</button>
        </header>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export const Mono = ({ children, className = "" }: { children: ReactNode; className?: string }) => <span className={`font-mono text-xs ${className}`}>{children}</span>;

export function Empty({ title, children }: { title?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5 py-8 text-center">
      <span className="grid size-9 place-items-center rounded-full border border-line-strong text-azure" aria-hidden>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"><path d="M2 11.5c1.3 0 1.3-1 2.7-1s1.3 1 2.6 1 1.4-1 2.7-1 1.3 1 2.6 1" /><path d="M8 2.5v6M8 2.5l3.2 5.2H8" /></svg>
      </span>
      {title && <p className="text-sm font-medium text-fg">{title}</p>}
      {children && <p className="max-w-sm text-sm leading-5 text-muted">{children}</p>}
    </div>
  );
}
