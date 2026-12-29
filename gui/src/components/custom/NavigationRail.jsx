import { LiquiGlass } from "@liqui-design/glass";
import { GLASS_MATERIAL_PRESETS } from "@/design-system/materials/glassPresets";
import { cn } from "@/lib/utils";

/**
 * Material 3 Navigation Rail / Bar rendered on a LiquiGlass navigation surface.
 * Follows M3 pill active-indicator anatomy and keyboard accessibility.
 */
export function NavigationRail({
  items = [],
  activeId,
  onSelect,
  orientation = "vertical",
  className,
}) {
  const isVertical = orientation === "vertical";

  return (
    <LiquiGlass
      {...GLASS_MATERIAL_PRESETS.navigation}
      className={cn(
        isVertical ? "w-[88px] shrink-0" : "w-full",
        className,
      )}
      contentClassName={cn(
        "flex items-center gap-2 p-2",
        isVertical ? "flex-col py-3" : "flex-row justify-around px-3 py-2",
      )}
    >
      <nav
        aria-label="Primary navigation"
        className={cn(
          "flex w-full gap-1.5",
          isVertical ? "flex-col items-center" : "flex-row items-center justify-around",
        )}
      >
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect?.(item.id)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "group flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl px-2 py-1.5 outline-none transition-all duration-150",
                "focus-visible:ring-2 focus-visible:ring-[var(--md-sys-color-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-transparent",
                isVertical ? "w-full" : "min-w-[64px]",
              )}
            >
              <span
                className={cn(
                  "flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-150",
                  isActive
                    ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-primary)]"
                    : "text-[var(--lq-text-dim)] group-hover:bg-[var(--lq-highlight)] group-hover:text-[var(--lq-text)]",
                )}
              >
                {Icon && <Icon size={18} strokeWidth={isActive ? 2.25 : 1.9} />}
              </span>
              <span
                className={cn(
                  "m3-label-small truncate transition-colors duration-150",
                  isActive
                    ? "text-[var(--lq-text)]"
                    : "text-[var(--lq-text-dim)] group-hover:text-[var(--lq-text)]",
                )}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
    </LiquiGlass>
  );
}
