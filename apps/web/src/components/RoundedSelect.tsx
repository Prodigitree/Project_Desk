import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface RoundedSelectOption {
  value: string;
  label: string;
  hint?: string;
}

interface RoundedSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: RoundedSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  size?: "xs" | "sm" | "md";
  className?: string;
  buttonClassName?: string;
  align?: "left" | "right";
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  minWidth: number;
  maxHeight: number;
}

export function RoundedSelect({
  value,
  onChange,
  options,
  placeholder = "请选择",
  disabled = false,
  size = "sm",
  className = "",
  buttonClassName = "",
  align = "left",
}: RoundedSelectProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const computeCoords = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const spaceBelow = vh - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const flipUp = spaceBelow < 240 && spaceAbove > spaceBelow;
    const minWidth = Math.max(rect.width, size === "xs" ? 132 : 160);
    const estWidth = Math.min(minWidth, vw - 16);

    let left = align === "right" ? rect.right - estWidth : rect.left;
    if (left + estWidth > vw - 8) left = vw - estWidth - 8;
    if (left < 8) left = 8;

    const maxHeight = Math.max(120, Math.min(256, flipUp ? spaceAbove - 6 : spaceBelow - 6));

    setCoords({
      top: flipUp ? undefined : rect.bottom + 6,
      bottom: flipUp ? vh - rect.top + 6 : undefined,
      left,
      minWidth: estWidth,
      maxHeight,
    });
  }, [align, size]);

  useLayoutEffect(() => {
    if (open) {
      computeCoords();
    } else {
      setCoords(null);
    }
  }, [open, computeCoords]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const handleScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setOpen(false);
    };
    const handleResize = () => setOpen(false);

    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [open]);

  const selected = options.find((o) => o.value === value);
  const pad =
    size === "md"
      ? "rounded-xl px-3.5 py-2 text-xs"
      : size === "xs"
        ? "rounded-lg px-2 py-1 text-[11px]"
        : "rounded-xl px-3 py-1.5 text-xs";

  const defaultAppearance =
    "border-slate-200 bg-white text-slate-700 shadow-sm hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600";

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-1.5 border font-medium transition focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20 disabled:cursor-not-allowed disabled:opacity-50 ${pad} ${
          buttonClassName || defaultAppearance
        }`}
      >
        <span className="truncate">{selected?.label ?? placeholder}</span>
        <ChevronDown
          className={`${size === "xs" ? "h-3 w-3" : "h-3.5 w-3.5"} shrink-0 opacity-60 transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: "fixed",
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              minWidth: coords.minWidth,
              maxHeight: coords.maxHeight,
              zIndex: 9999,
            }}
            className="overflow-y-auto rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xl ring-1 ring-black/5 dark:border-slate-700 dark:bg-slate-900"
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                    active
                      ? "bg-slate-900 font-medium text-white dark:bg-sky-500 dark:text-slate-950"
                      : "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate">{opt.label}</div>
                    {opt.hint && (
                      <div
                        className={`truncate text-[10px] ${
                          active ? "text-slate-300 dark:text-slate-800" : "text-slate-400"
                        }`}
                      >
                        {opt.hint}
                      </div>
                    )}
                  </div>
                  {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}
