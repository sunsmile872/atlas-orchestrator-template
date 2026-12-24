import React, { useMemo, useState } from "react";
import { diffArrays, diffLines } from "diff";
import { Check, RotateCcw, Eye, EyeOff } from "lucide-react";

interface DiffSegment {
  value: string;
  added?: boolean;
  removed?: boolean;
}

function tokenizeThaiAware(text: string): string[] {
  const IntlAny = Intl as any;
  if (typeof IntlAny.Segmenter === "function") {
    const seg = new IntlAny.Segmenter("th", { granularity: "word" });
    const out: string[] = [];
    for (const part of seg.segment(text)) {
      out.push(part.segment);
    }
    return out;
  }
  return text.match(/(\s+|[\u0E00-\u0E7F]+|[A-Za-z0-9]+|[^\s])/g) || [text];
}

/**
 * Thai-aware word diff that groups adjacent edits into readable phrase blocks
 * instead of choppy single-character red/green fragments.
 */
function diffThaiPhrases(oldText: string, newText: string): DiffSegment[] {
  const oldTokens = tokenizeThaiAware(oldText);
  const newTokens = tokenizeThaiAware(newText);
  const raw = diffArrays(oldTokens, newTokens).map((p) => ({
    value: p.value.join(""),
    added: p.added,
    removed: p.removed,
  }));

  // First pass: merge tiny unchanged "bridges" (<= 2 non-space chars, e.g. single Thai letter)
  // that sit between changed segments so a replaced word shows as ONE red + ONE green block.
  const merged: DiffSegment[] = [];
  for (let i = 0; i < raw.length; i++) {
    const cur = raw[i];
    if (!cur.added && !cur.removed) {
      const prev = merged[merged.length - 1];
      const next = raw[i + 1];
      const trimmedLen = cur.value.trim().length;
      if (prev && (prev.added || prev.removed) && next && (next.added || next.removed) && trimmedLen <= 2 && !cur.value.includes("\n")) {
        merged.push({ value: cur.value, removed: true });
        merged.push({ value: cur.value, added: true });
        continue;
      }
    }
    merged.push(cur);
  }

  // Second pass: reorder consecutive mixed removed/added runs into [all removed][all added]
  // and coalesce adjacent segments of the same type.
  const out: DiffSegment[] = [];
  let i = 0;
  while (i < merged.length) {
    const cur = merged[i];
    if (!cur.added && !cur.removed) {
      if (out.length && !out[out.length - 1].added && !out[out.length - 1].removed) {
        out[out.length - 1].value += cur.value;
      } else {
        out.push({ value: cur.value });
      }
      i++;
      continue;
    }
    let rem = "";
    let add = "";
    while (i < merged.length && (merged[i].added || merged[i].removed)) {
      if (merged[i].removed) rem += merged[i].value;
      if (merged[i].added) add += merged[i].value;
      i++;
    }
    if (rem) out.push({ value: rem, removed: true });
    if (add) out.push({ value: add, added: true });
  }
  return out;
}

interface DiffViewerProps {
  baselineContent: string;
  currentContent: string;
  baselineLabel: string;
  baselineAt: string;
  hasDiff: boolean;
  busy: boolean;
  onAcceptAll: () => void;
  onRevertAll: () => void;
}

interface DiffHunk {
  id: number;
  kind: "unchanged" | "changed";
  oldText: string;
  newText: string;
  oldLineStart: number;
  newLineStart: number;
}

function buildHunks(oldStr: string, newStr: string): DiffHunk[] {
  const parts = diffLines(oldStr, newStr);
  const hunks: DiffHunk[] = [];
  let oldLine = 1;
  let newLine = 1;
  let i = 0;
  let hid = 1;

  while (i < parts.length) {
    const p = parts[i];
    const lineCount = p.count || p.value.split("\n").length - 1;
    if (!p.added && !p.removed) {
      hunks.push({
        id: hid++,
        kind: "unchanged",
        oldText: p.value,
        newText: p.value,
        oldLineStart: oldLine,
        newLineStart: newLine,
      });
      oldLine += lineCount;
      newLine += lineCount;
      i++;
    } else {
      let oldChunk = "";
      let newChunk = "";
      const startOld = oldLine;
      const startNew = newLine;
      while (i < parts.length && (parts[i].added || parts[i].removed)) {
        const cur = parts[i];
        const lc = cur.count || cur.value.split("\n").length - 1;
        if (cur.removed) {
          oldChunk += cur.value;
          oldLine += lc;
        } else if (cur.added) {
          newChunk += cur.value;
          newLine += lc;
        }
        i++;
      }
      hunks.push({
        id: hid++,
        kind: "changed",
        oldText: oldChunk,
        newText: newChunk,
        oldLineStart: startOld,
        newLineStart: startNew,
      });
    }
  }
  return hunks;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  baselineContent,
  currentContent,
  baselineLabel,
  baselineAt,
  hasDiff,
  busy,
  onAcceptAll,
  onRevertAll,
}) => {
  const [showUnchanged, setShowUnchanged] = useState(false);

  const { hunks, changedCount, addedWords, removedWords } = useMemo(() => {
    const h = buildHunks(baselineContent, currentContent);
    let ch = 0;
    let add = 0;
    let rem = 0;
    for (const item of h) {
      if (item.kind === "changed") {
        ch++;
        const w = diffThaiPhrases(item.oldText, item.newText);
        for (const seg of w) {
          const cnt = seg.value.trim() ? tokenizeThaiAware(seg.value.trim()).filter((t) => t.trim()).length : 0;
          if (seg.added) add += cnt;
          else if (seg.removed) rem += cnt;
        }
      }
    }
    return { hunks: h, changedCount: ch, addedWords: add, removedWords: rem };
  }, [baselineContent, currentContent]);

  if (!hasDiff || changedCount === 0) {
    return (
      <div className="ps-diff-empty">
        <div className="ps-diff-empty-title">ไม่มีจุดเปลี่ยนแปลงเทียบกับ Baseline ล่าสุด</div>
        <p className="ps-muted">
          Baseline ปัจจุบัน: <strong>{baselineLabel}</strong> ({new Date(baselineAt).toLocaleString("th-TH")})
        </p>
        <p className="ps-muted">
          เมื่อคุณกด <strong>Quick Edit</strong> หรือส่ง Comment ให้ Agent แก้ไข ระบบจะแสดง Track Changes สีเขียว/แดงให้อัตโนมัติ
        </p>
      </div>
    );
  }

  return (
    <div className="ps-diff-root">
      <div className="ps-diff-bar">
        <div className="ps-diff-stats">
          <span className="ps-pill ps-pill-neutral">{changedCount} จุดที่แก้</span>
          <span className="ps-pill ps-pill-add">+{addedWords} เพิ่ม</span>
          <span className="ps-pill ps-pill-del">-{removedWords} ตัดออก</span>
          <span className="ps-diff-meta">เทียบกับ: {baselineLabel}</span>
        </div>
        <div className="ps-diff-actions">
          <button
            type="button"
            className="ps-btn ps-btn-ghost"
            onClick={() => setShowUnchanged((v) => !v)}
          >
            {showUnchanged ? <EyeOff size={14} /> : <Eye size={14} />}
            <span>{showUnchanged ? "ซ่อนส่วนที่ไม่แก้" : "แสดงทั้งเอกสาร"}</span>
          </button>
          <button
            type="button"
            className="ps-btn ps-btn-danger-ghost"
            disabled={busy}
            onClick={onRevertAll}
          >
            <RotateCcw size={14} />
            <span>ย้อนกลับทั้งหมด</span>
          </button>
          <button
            type="button"
            className="ps-btn ps-btn-primary"
            disabled={busy}
            onClick={onAcceptAll}
          >
            <Check size={14} />
            <span>ยอมรับทั้งหมด</span>
          </button>
        </div>
      </div>

      <div className="ps-diff-body">
        {hunks.map((h) => {
          if (h.kind === "unchanged") {
            if (!showUnchanged) {
              const lines = h.newText.split("\n").filter((l) => l.trim());
              if (!lines.length) return null;
              return (
                <div key={h.id} className="ps-diff-collapsed">
                  ··· ไม่เปลี่ยนแปลง {lines.length} บรรทัด (L{h.newLineStart}) ···
                </div>
              );
            }
            return (
              <div key={h.id} className="ps-diff-unchanged">
                {h.newText}
              </div>
            );
          }

          const wordParts = diffThaiPhrases(h.oldText, h.newText);
          return (
            <section key={h.id} className="ps-diff-hunk">
              <div className="ps-diff-hunk-head">
                <span>บรรทัด L{h.newLineStart}</span>
              </div>
              <div className="ps-diff-hunk-content">
                {wordParts.map((wp, wi) => {
                  if (wp.added) {
                    return (
                      <ins key={wi} className="ps-diff-ins">
                        {wp.value}
                      </ins>
                    );
                  }
                  if (wp.removed) {
                    return (
                      <del key={wi} className="ps-diff-del">
                        {wp.value}
                      </del>
                    );
                  }
                  return <span key={wi}>{wp.value}</span>;
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
