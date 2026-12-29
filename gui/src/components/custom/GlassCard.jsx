import { LiquiGlass } from "@liqui-design/glass";
import { GLASS_MATERIAL_PRESETS } from "@/design-system/materials/glassPresets";
import { cn } from "@/lib/utils";

/**
 * M3-aligned Liquid Glass Card.
 * Liqui Design does not ship a dedicated Card primitive, so this bridges
 * Material 3 card anatomy (header, supporting text, actions, 16px-20px corner)
 * with LiquiGlass optical presets.
 */
export function GlassCard({
  variant = "card",
  className,
  contentClassName,
  children,
  ...props
}) {
  const preset = GLASS_MATERIAL_PRESETS[variant] || GLASS_MATERIAL_PRESETS.card;

  return (
    <LiquiGlass
      {...preset}
      className={cn(
        "transition-transform duration-200 ease-out",
        className,
      )}
      contentClassName={cn(
        "flex flex-col gap-3 p-5 text-[var(--lq-text)]",
        contentClassName,
      )}
      {...props}
    >
      {children}
    </LiquiGlass>
  );
}

export function GlassCardHeader({ className, children, ...props }) {
  return (
    <div className={cn("flex flex-col gap-1", className)} {...props}>
      {children}
    </div>
  );
}

export function GlassCardTitle({ className, children, ...props }) {
  return (
    <h3
      className={cn("m3-title-medium text-[var(--lq-text)]", className)}
      {...props}
    >
      {children}
    </h3>
  );
}

export function GlassCardDescription({ className, children, ...props }) {
  return (
    <p
      className={cn("m3-body-medium text-[var(--lq-text-dim)]", className)}
      {...props}
    >
      {children}
    </p>
  );
}

export function GlassCardFooter({ className, children, ...props }) {
  return (
    <div
      className={cn("mt-auto flex items-center justify-end gap-2 pt-2", className)}
      {...props}
    >
      {children}
    </div>
  );
}
