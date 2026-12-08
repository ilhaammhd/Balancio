"use client";

import * as React from "react";

function renderInlineMarkdown(text: string): React.ReactNode[] {
  // Tokenize **bold**, `code`, and *italic* cleanly without raw asterisks
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  const parts = text.split(pattern);

  return parts.filter(Boolean).map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-secondary px-1 py-0.5 font-mono text-[11px] text-foreground"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={idx} className="italic text-muted-foreground">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function FormattedAiMessage({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let listItems: { marker: string; body: string }[] = [];
  let keySeq = 0;

  function flushList() {
    if (listItems.length === 0) return;
    const items = listItems;
    listItems = [];
    blocks.push(
      <ul key={`list-${keySeq++}`} className="space-y-1.5 pt-0.5">
        {items.map((item, i) => (
          <li key={i} className="flex items-start gap-2 leading-relaxed">
            <span className="mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full bg-foreground/65" />
            <span className="min-w-0 flex-1">
              {renderInlineMarkdown(item.body)}
            </span>
          </li>
        ))}
      </ul>,
    );
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    // Markdown Heading (#, ##, ###)
    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      flushList();
      blocks.push(
        <p
          key={`h-${keySeq++}`}
          className="pt-0.5 text-[13px] font-bold tracking-tight text-foreground first:pt-0"
        >
          {renderInlineMarkdown(headingMatch[1])}
        </p>,
      );
      continue;
    }

    // Bullet or Numbered List Item (- item, * item, • item, 1. item)
    const bulletMatch = trimmed.match(/^(?:[-•]|\*(?!\*)|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      listItems.push({ marker: "•", body: bulletMatch[1] });
      continue;
    }

    flushList();
    blocks.push(
      <p key={`p-${keySeq++}`} className="leading-relaxed text-foreground/95">
        {renderInlineMarkdown(trimmed)}
      </p>,
    );
  }

  flushList();

  return <div className="space-y-2">{blocks}</div>;
}
