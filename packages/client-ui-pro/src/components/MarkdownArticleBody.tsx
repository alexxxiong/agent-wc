import { Fragment, memo, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { openExternalUrl } from "../lib/tauri-bridge.ts";

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Render inline Markdown tokens: `[label](url)`, `**bold**`, `*italic*`, and `` `code` ``.
 */
function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*/g;
  let lastIndex = 0;
  let keyIdx = 0;
  for (const match of text.matchAll(tokenRe)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      nodes.push(<Fragment key={`t-${keyIdx++}`}>{text.slice(lastIndex, start)}</Fragment>);
    }
    const [full, linkLabel, linkUrl, boldText, codeText, italicText] = match;
    if (linkLabel !== undefined && linkUrl !== undefined) {
      if (isSafeHttpUrl(linkUrl)) {
        nodes.push(
          <a
            key={`a-${keyIdx++}`}
            href={linkUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              void openExternalUrl(linkUrl);
            }}
            className="inline-flex items-baseline gap-0.5 font-medium text-link underline decoration-link/40 underline-offset-2 hover:decoration-link"
          >
            <span>{linkLabel}</span>
            <ExternalLink className="inline h-3 w-3 shrink-0 translate-y-[1px]" />
          </a>,
        );
      } else {
        nodes.push(<Fragment key={`l-${keyIdx++}`}>{linkLabel}</Fragment>);
      }
    } else if (boldText !== undefined) {
      nodes.push(
        <strong key={`b-${keyIdx++}`} className="font-semibold text-ink">
          {boldText}
        </strong>,
      );
    } else if (codeText !== undefined) {
      nodes.push(
        <code key={`c-${keyIdx++}`} className="rounded-[4px] bg-soft px-1.5 py-0.5 font-mono text-[13px] text-ink">
          {codeText}
        </code>,
      );
    } else if (italicText !== undefined) {
      nodes.push(
        <em key={`i-${keyIdx++}`} className="italic">
          {italicText}
        </em>,
      );
    } else {
      nodes.push(<Fragment key={`f-${keyIdx++}`}>{full}</Fragment>);
    }
    lastIndex = start + full.length;
  }
  if (lastIndex < text.length) {
    nodes.push(<Fragment key={`tail-${keyIdx++}`}>{text.slice(lastIndex)}</Fragment>);
  }
  return nodes;
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = parseTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function isTableBlock(lines: string[]): boolean {
  if (lines.length < 2) return false;
  return lines[0].includes("|") && isTableSeparator(lines[1]);
}

/**
 * Lightweight zero-dependency Markdown renderer for Official Account & shared articles.
 * Supports headings (#..####), GFM pipe tables, bullet/numbered lists, blockquotes,
 * fenced code blocks, image placeholders, bold/italic/code, and safe inline links.
 */
export const MarkdownArticleBody = memo(function MarkdownArticleBody({ markdown }: { markdown: string }) {
  if (!markdown.trim()) {
    return <p className="text-[14px] text-ink-3">（文章正文为空）</p>;
  }

  // Split out fenced code blocks first so internal blank lines stay intact.
  const segments = markdown.split(/(```[\s\S]*?```)/g);
  const elements: ReactNode[] = [];
  let blockKey = 0;

  for (const segment of segments) {
    if (!segment.trim()) continue;
    if (segment.startsWith("```") && segment.endsWith("```")) {
      const codeBody = segment.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, "");
      elements.push(
        <pre
          key={`pre-${blockKey++}`}
          className="overflow-x-auto rounded-[10px] border border-line bg-soft-2 p-3.5 font-mono text-[13px] leading-[1.6] text-ink"
        >
          <code>{codeBody}</code>
        </pre>,
      );
      continue;
    }

    const blocks = segment.split(/\n{2,}/);
    for (const rawBlock of blocks) {
      const trimmed = rawBlock.trim();
      if (!trimmed) continue;
      const lines = trimmed.split("\n").map((l) => l.trimEnd());

      // GFM Table
      if (isTableBlock(lines)) {
        const headers = parseTableRow(lines[0]);
        const bodyRows = lines
          .slice(2)
          .filter((l) => l.includes("|"))
          .map(parseTableRow);
        elements.push(
          <div key={`tbl-${blockKey++}`} className="overflow-x-auto rounded-[10px] border border-line bg-panel">
            <table data-testid="oa-markdown-table" className="tnum w-full border-collapse text-left text-[14px] leading-[1.6]">
              <thead>
                <tr className="border-b border-line bg-soft-2">
                  {headers.map((h, hi) => (
                    <th key={hi} className="px-3.5 py-2.5 font-semibold text-ink">
                      {renderInline(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {bodyRows.map((row, ri) => (
                  <tr key={ri} className="hover:bg-soft-2/60">
                    {headers.map((_, ci) => (
                      <td key={ci} className="px-3.5 py-2 text-ink">
                        {renderInline(row[ci] ?? "")}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      // Headings (# .. ####)
      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch && lines.length === 1) {
        const level = headingMatch[1].length;
        const text = headingMatch[2];
        const sizeClass =
          level === 1
            ? "pt-3 text-[20px] font-semibold"
            : level === 2
              ? "pt-3 text-[18px] font-semibold"
              : level === 3
                ? "pt-2 text-[16px] font-semibold"
                : "pt-1.5 text-[15px] font-semibold";
        elements.push(
          <h2 key={`h-${blockKey++}`} className={`${sizeClass} leading-[1.45] text-ink`}>
            {renderInline(text)}
          </h2>,
        );
        continue;
      }

      // Image caption block
      if (lines.length === 1 && trimmed.startsWith("![")) {
        const alt = trimmed.match(/^!\[([^\]]*)\]/)?.[1] || "文章配图";
        elements.push(
          <div key={`img-${blockKey++}`} className="rounded-[9px] border border-line bg-soft-2 px-3.5 py-2.5 text-[13px] text-ink-2">
            [配图] {alt}
          </div>,
        );
        continue;
      }

      // Blockquote
      if (lines.every((l) => l.trim().startsWith(">"))) {
        const quoteText = lines.map((l) => l.trim().replace(/^>\s?/, "")).join("\n");
        elements.push(
          <blockquote key={`bq-${blockKey++}`} className="border-l-[3px] border-line-2 bg-soft-2/70 py-2 pr-3 pl-3.5 text-[15px] text-ink-2">
            {renderInline(quoteText)}
          </blockquote>,
        );
        continue;
      }

      // Unordered list
      if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
        elements.push(
          <ul key={`ul-${blockKey++}`} className="list-disc space-y-1.5 pl-5">
            {lines.map((l, li) => (
              <li key={li}>{renderInline(l.replace(/^\s*[-*]\s+/, ""))}</li>
            ))}
          </ul>,
        );
        continue;
      }

      // Ordered list
      if (lines.every((l) => /^\s*\d+\.\s+/.test(l))) {
        elements.push(
          <ol key={`ol-${blockKey++}`} className="list-decimal space-y-1.5 pl-5">
            {lines.map((l, li) => (
              <li key={li}>{renderInline(l.replace(/^\s*\d+\.\s+/, ""))}</li>
            ))}
          </ol>,
        );
        continue;
      }

      // Standard paragraph
      elements.push(
        <p key={`p-${blockKey++}`} className="whitespace-pre-wrap">
          {renderInline(trimmed)}
        </p>,
      );
    }
  }

  return <div className="mt-6 space-y-3.5 text-[16px] leading-[1.85] text-ink select-text">{elements}</div>;
});
