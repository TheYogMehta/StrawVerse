import { useState, useEffect, useMemo, useRef } from "react";
import { Search, X, Check, Bookmark, Trash2, Tag } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogActions,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export default function TagPickerModal({
  item,
  availableTags = [],
  tagCounts = {},
  currentTags = [],
  onSelectTag,
  onRemoveTag,
  onClose,
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightIndex, setHighlightIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    const timer = setTimeout(() => inputRef.current?.focus(), 40);
    return () => clearTimeout(timer);
  }, []);

  const sortedTags = useMemo(() => {
    return [...availableTags].sort((a, b) => {
      const countA = tagCounts[a] || 0;
      const countB = tagCounts[b] || 0;
      return countB - countA;
    });
  }, [availableTags, tagCounts]);

  const filteredTags = useMemo(() => {
    if (!searchQuery.trim()) return sortedTags;
    const q = searchQuery.toLowerCase().trim();
    return sortedTags.filter((t) => t.toLowerCase().includes(q));
  }, [sortedTags, searchQuery]);

  useEffect(() => {
    if (listRef.current) {
      const highlightedEl = listRef.current.children[highlightIndex];
      if (highlightedEl) {
        highlightedEl.scrollIntoView({ block: "nearest" });
      }
    }
  }, [highlightIndex]);

  const handleKeyDown = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIndex((prev) =>
        filteredTags.length > 0
          ? Math.min(filteredTags.length - 1, prev + 1)
          : 0,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIndex((prev) => Math.max(0, prev - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filteredTags.length > 0 && highlightIndex < filteredTags.length) {
        onSelectTag(filteredTags[highlightIndex]);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  const isItemTaggedWith = (tag) => {
    return (currentTags || []).some(
      (t) => t.toLowerCase().trim() === tag.toLowerCase().trim(),
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Bookmark size={18} className="shrink-0 text-[var(--md-sys-color-primary)]" />
            <DialogTitle className="m3-title-medium truncate" title={item?.title}>
              Tag &quot;{item?.title || "Media"}&quot;
            </DialogTitle>
          </div>
          <button
            type="button"
            className="rounded-full p-1.5 text-[var(--lq-text-dim)] hover:bg-[var(--lq-highlight)] hover:text-[var(--lq-text)]"
            onClick={onClose}
            title="Close (Esc)"
          >
            <X size={16} />
          </button>
        </div>

        <Input
          ref={inputRef}
          type="text"
          placeholder="Type tag name... (Press Enter to select)"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setHighlightIndex(0);
          }}
          onKeyDown={handleKeyDown}
          start={<Search size={15} className="opacity-65" />}
          end={
            searchQuery ? (
              <button
                type="button"
                className="rounded-full p-0.5 opacity-70 hover:opacity-100"
                onClick={() => {
                  setSearchQuery("");
                  setHighlightIndex(0);
                }}
              >
                <X size={14} />
              </button>
            ) : null
          }
        />

        <div
          ref={listRef}
          className="flex max-h-64 flex-col gap-1 overflow-y-auto pr-1"
        >
          {filteredTags.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-[var(--lq-text-dim)]">
              <Tag size={20} />
              <span className="m3-body-small">
                No tags found matching &quot;{searchQuery}&quot;
              </span>
            </div>
          ) : (
            filteredTags.map((tag, idx) => {
              const isSelected = isItemTaggedWith(tag);
              const isFocused = idx === highlightIndex;

              return (
                <button
                  key={tag}
                  type="button"
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left transition-colors",
                    isSelected
                      ? "bg-[var(--md-sys-color-primary-container)] text-[var(--lq-text)]"
                      : isFocused
                        ? "bg-[var(--lq-highlight)] text-[var(--lq-text)]"
                        : "text-[var(--lq-text-dim)] hover:bg-[var(--lq-highlight)] hover:text-[var(--lq-text)]",
                  )}
                  onClick={() => onSelectTag(tag)}
                  onMouseEnter={() => setHighlightIndex(idx)}
                >
                  <span className="m3-body-medium truncate">{tag}</span>
                  {isSelected && (
                    <Check size={16} className="shrink-0 text-[var(--md-sys-color-primary)]" />
                  )}
                </button>
              );
            })
          )}
        </div>

        {currentTags && currentTags.length > 0 && (
          <DialogActions>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => onRemoveTag && onRemoveTag()}
            >
              <Trash2 size={14} />
              <span>Remove Tag</span>
            </Button>
          </DialogActions>
        )}
      </DialogContent>
    </Dialog>
  );
}
