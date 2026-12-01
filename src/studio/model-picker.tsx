"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

import {
  MODE_LABELS,
  PROVIDERS,
  PROVIDER_LABELS,
  priceLabel,
} from "@/studio/data";
import { modelsFor, modesForSurface, type Mode, type Provider } from "@/generation/catalog";
import type { ModelEntry, Surface } from "@/generation/catalog";

import { swatchFor } from "./artwork";
import { CheckIcon, CloseIcon, SearchIcon } from "./icons";
import { ModelIcon, modelIconSrc } from "./model-icon";

export function ModelPicker({
  selectedId,
  surface,
  mode: currentMode,
  onPick,
  onClose,
}: {
  selectedId: string;
  surface: Surface;
  /** The job the composer is set to. The filter starts here so opening the
      picker answers "what else can do this?", not "what exists?". */
  mode: Mode;
  onPick: (model: ModelEntry) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [provider, setProvider] = useState<Provider | "all">("all");
  const [mode, setMode] = useState<Mode | "all">(currentMode);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const query = search.trim().toLowerCase();
  const catalog = modelsFor({ provider, mode, surface });
  /* The description is searchable too: "references", "4K" and "audio" are how
     a visitor asks for a model whose name they do not remember. */
  const models = catalog.filter((model) => {
    const haystack = `${model.label} ${model.id} ${model.blurb}`.toLowerCase();
    return !query || haystack.includes(query);
  });

  const pick = (nextProvider: Provider | "all", nextMode: Mode | "all") => {
    setProvider(nextProvider);
    setMode(nextMode);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  return (
    <div
      className="ohf-popover ohf-popover--picker"
      role="dialog"
      aria-label="Models"
      style={{ "--ohf-picker-rows": catalog.length } as CSSProperties}
    >
      <div className="ohf-picker-head">
        <span className="ohf-picker-search-ic" aria-hidden>
          <SearchIcon size={16} />
        </span>
        <input
          ref={inputRef}
          className="ohf-picker-input"
          value={search}
          placeholder="Search models"
          aria-label="Search models"
          onChange={(event) => {
            setSearch(event.target.value);
            if (listRef.current) listRef.current.scrollTop = 0;
          }}
        />
        <button type="button" className="ohf-icon-btn ohf-icon-btn--ghost ohf-picker-close" aria-label="Close" title="Close" onClick={onClose}>
          <CloseIcon size={13} />
        </button>
      </div>

      <div className="ohf-picker-list ohf-scroll" ref={listRef}>
        {/* Provider chips — OpenRouter leads, because it is the primary route. */}
        <div className="ohf-chip-row ohf-chip-row--provider">
          <button type="button" className={provider === "all" ? "ohf-chip ohf-chip--on" : "ohf-chip"} onClick={() => pick("all", mode)}>All</button>
          {PROVIDERS.map((name) => (
            <button
              key={name}
              type="button"
              className={`ohf-chip${provider === name ? " ohf-chip--on" : ""}`}
              aria-pressed={provider === name}
              onClick={() => pick(name, mode)}
            >
              {PROVIDER_LABELS[name]}
            </button>
          ))}
        </div>
        {/* Mode chips — the job decides which models are worth listing. */}
        <div className="ohf-chip-row">
          <button type="button" className={mode === "all" ? "ohf-chip ohf-chip--on" : "ohf-chip"} onClick={() => pick(provider, "all")}>All jobs</button>
          {modesForSurface(surface).map((m) => (
            <button
              key={m}
              type="button"
              className={`ohf-chip${mode === m ? " ohf-chip--on" : ""}`}
              aria-pressed={mode === m}
              onClick={() => pick(provider, m)}
            >
              {MODE_LABELS[m]}
            </button>
          ))}
        </div>

        <div className="ohf-pop-head">{query ? `${models.length} of ${catalog.length} models` : `${catalog.length} models`}</div>

        {models.length === 0 && (
          <div className="ohf-picker-empty">
            <span className="ohf-picker-empty-ic"><SearchIcon size={15} /></span>
            <span className="ohf-picker-empty-title">No model matches "{search.trim()}"</span>
            <span className="ohf-picker-empty-hint">
              {catalog.length === 0
                ? "Every model is filtered out by your choices. Clear a filter and try again."
                : `${catalog.length} models match the other filters.`}
            </span>
            <button
              type="button"
              className="ohf-btn-solid"
              onClick={() => {
                setSearch("");
                inputRef.current?.focus();
              }}
            >
              Clear search
            </button>
          </div>
        )}

        {models.map((model) => {
          const selected = model.id === selectedId;
          const price = priceLabel(model);
          return (
            <button
              key={model.id}
              type="button"
              className="ohf-model-row"
              aria-current={selected || undefined}
              onClick={() => onPick(model)}
            >
              {modelIconSrc(model.id) ? (
                <span className="ohf-model-row-swatch ohf-model-row-swatch--icon">
                  <ModelIcon modelId={model.id} size={18} />
                </span>
              ) : (
                <span className="ohf-model-row-swatch" style={{ background: swatchFor(model.surface, model.id) }}>
                  <span className="ohf-grain" style={{ opacity: 0.22 }} />
                </span>
              )}
              <span className="ohf-model-row-text">
                <span className="ohf-model-row-name">{model.label}</span>
                <span className="ohf-model-row-desc">{model.blurb}</span>
                <span className="ohf-model-row-meta">
                  {PROVIDER_LABELS[model.provider]}
                  {price ? ` · ${price}` : ""}
                </span>
              </span>
              <span className="ohf-model-row-check" aria-hidden>
                {selected && <CheckIcon />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
