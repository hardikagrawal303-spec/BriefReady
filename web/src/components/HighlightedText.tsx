import gsap from "gsap";
import { Fragment, useEffect, useRef } from "react";
import type { QuoteAnnotation } from "../quoteMatch";

interface HighlightedTextProps {
  text: string;
  annotations: QuoteAnnotation[];
  activeKey: string | null;
  highlightVersion: number;
  onSelectAnnotation: (key: string) => void;
}

export function HighlightedText({
  text,
  annotations,
  activeKey,
  highlightVersion,
  onSelectAnnotation,
}: HighlightedTextProps) {
  const activeMarkRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = activeMarkRef.current;
    if (!activeKey || !el) {
      return;
    }

    const prefersReduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    el.scrollIntoView({
      behavior: prefersReduced ? "auto" : "smooth",
      block: "center",
    });

    if (prefersReduced) {
      el.style.setProperty("--sweep", "100%");
      return;
    }

    const ctx = gsap.context(() => {
      gsap.fromTo(
        el,
        { "--sweep": "0%" },
        {
          "--sweep": "100%",
          duration: 0.28,
          ease: "power2.out",
        }
      );
    }, el);

    return () => ctx.revert();
  }, [activeKey, highlightVersion]);

  if (annotations.length === 0) {
    return <p className="sheet-doc">{text}</p>;
  }

  const segments: Array<{ key: string; node: React.ReactNode }> = [];
  let cursor = 0;

  for (const ann of annotations) {
    if (ann.start > cursor) {
      segments.push({
        key: `t-${cursor}`,
        node: text.slice(cursor, ann.start),
      });
    }

    const matched = text.slice(ann.start, ann.end);
    const isActive = ann.key === activeKey;
    const className = isActive
      ? `doc-quote doc-quote--${ann.tone} doc-quote--active`
      : `doc-quote doc-quote--${ann.tone}`;

    segments.push({
      key: `q-${ann.key}-${ann.start}`,
      node: (
        <mark
          ref={isActive ? activeMarkRef : undefined}
          className={className}
          role="button"
          tabIndex={0}
          aria-pressed={isActive}
          onClick={() => onSelectAnnotation(ann.key)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onSelectAnnotation(ann.key);
            }
          }}
        >
          {matched}
        </mark>
      ),
    });

    cursor = ann.end;
  }

  if (cursor < text.length) {
    segments.push({
      key: `t-end-${cursor}`,
      node: text.slice(cursor),
    });
  }

  return (
    <p className="sheet-doc">
      {segments.map((seg) => (
        <Fragment key={seg.key}>{seg.node}</Fragment>
      ))}
    </p>
  );
}
