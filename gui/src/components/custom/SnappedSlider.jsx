import {
  Slider,
  SliderControl,
  SliderTrack,
  SliderThumb,
} from "@/components/ui/slider";

/**
 * Discrete snapped slider built on Liqui Design Slider.
 * Only values inside `values` are selectable; the thumb snaps to each index.
 */
export function SnappedSlider({
  values = [],
  value,
  onChange,
  formatLabel,
  ariaLabel,
  className = "",
}) {
  if (!values.length) return null;

  // Find closest allowed index so legacy custom values snap cleanly.
  let activeIndex = values.indexOf(value);
  if (activeIndex === -1) {
    activeIndex = 0;
    let bestDist = Infinity;
    const numVal = Number(value);
    values.forEach((v, i) => {
      const dist = Math.abs(Number(v) - numVal);
      if (Number.isFinite(dist) && dist < bestDist) {
        bestDist = dist;
        activeIndex = i;
      }
    });
  }

  const currentVal = values[activeIndex];
  const display = formatLabel ? formatLabel(currentVal) : String(currentVal);

  return (
    <div
      className={`flex min-w-[200px] items-center gap-3 ${className}`.trim()}
    >
      <Slider
        min={0}
        max={Math.max(0, values.length - 1)}
        step={1}
        value={activeIndex}
        aria-label={ariaLabel}
        className="flex-1"
        onValueChange={(idx) => {
          const nextIdx = Array.isArray(idx) ? idx[0] : idx;
          const clamped = Math.max(
            0,
            Math.min(values.length - 1, Math.round(Number(nextIdx) || 0)),
          );
          if (onChange) onChange(values[clamped]);
        }}
      >
        <SliderControl>
          <SliderTrack>
            <SliderThumb aria-label={ariaLabel} />
          </SliderTrack>
        </SliderControl>
      </Slider>
      <span className="m3-label-large min-w-[68px] text-right tabular-nums text-[var(--lq-text)]">
        {display}
      </span>
    </div>
  );
}
