import { Check } from "lucide-react";

const SURFACE_LABELS = {
  glass: "Glass",
  matte: "Matte",
  paper: "Paper",
  oled: "OLED",
};

const MODE_LABELS = {
  dark: "Dark",
  light: "Light",
};

export default function ThemePresetPicker({
  presets = [],
  activePresetId,
  onSelectPreset,
}) {
  return (
    <div
      className="theme-preset-grid"
      role="radiogroup"
      aria-label="Preset Themes"
    >
      {presets.map((theme) => {
        const isActive = activePresetId === theme.id;
        const previewSurface = theme.surfaceTokens?.bgSecondary || theme.bg;
        const previewElevated =
          theme.surfaceTokens?.bgTertiary ||
          (theme.mode === "light"
            ? "rgba(24, 23, 21, 0.08)"
            : "rgba(255, 255, 255, 0.1)");
        const previewBorder =
          theme.surfaceTokens?.border ||
          (theme.mode === "light"
            ? "rgba(28, 27, 31, 0.16)"
            : "rgba(255, 255, 255, 0.14)");
        const previewMuted =
          theme.surfaceTokens?.textMuted ||
          (theme.mode === "light" ? "#57534e" : "rgba(243, 244, 246, 0.58)");
        const surfaceLabel = SURFACE_LABELS[theme.surface] || theme.surface;
        const modeLabel = MODE_LABELS[theme.mode] || theme.mode;

        return (
          <button
            key={theme.id}
            type="button"
            role="radio"
            aria-checked={isActive}
            className={`theme-preset-card ${isActive ? "active" : ""}`}
            onClick={() => onSelectPreset(theme)}
          >
            <div
              className="theme-preset-preview"
              style={{
                backgroundColor: theme.bg,
                borderColor: previewBorder,
              }}
              aria-hidden="true"
            >
              <div
                className="theme-preview-sidebar"
                style={{
                  backgroundColor: previewSurface,
                  borderRightColor: previewBorder,
                }}
              >
                <span
                  className="theme-preview-dot"
                  style={{ backgroundColor: theme.sidebarActive }}
                />
                <span
                  className="theme-preview-dot muted"
                  style={{ backgroundColor: previewMuted }}
                />
                <span
                  className="theme-preview-dot muted"
                  style={{ backgroundColor: previewMuted }}
                />
              </div>
              <div className="theme-preview-main">
                <div className="theme-preview-topbar">
                  <span
                    className="theme-preview-bar"
                    style={{ backgroundColor: theme.text }}
                  />
                  <span
                    className="theme-preview-pill"
                    style={{ backgroundColor: theme.primary }}
                  />
                </div>
                <div className="theme-preview-tiles">
                  <span
                    className="theme-preview-tile"
                    style={{
                      backgroundColor: previewSurface,
                      borderColor: previewBorder,
                    }}
                  >
                    <i
                      className="theme-preview-accent-line"
                      style={{ backgroundColor: theme.primary }}
                    />
                  </span>
                  <span
                    className="theme-preview-tile"
                    style={{
                      backgroundColor: previewElevated,
                      borderColor: previewBorder,
                    }}
                  >
                    <i
                      className="theme-preview-accent-line"
                      style={{ backgroundColor: theme.secondary }}
                    />
                  </span>
                </div>
              </div>
              {isActive && (
                <span
                  className="theme-preset-check"
                  style={{
                    backgroundColor: theme.primary,
                    color: theme.id === "obsidian-studio" || theme.id === "cosmic" ? "#04150e" : "#ffffff",
                  }}
                >
                  <Check size={12} strokeWidth={3} />
                </span>
              )}
            </div>

            <div className="theme-preset-meta">
              <div className="theme-preset-header-row">
                <span className="theme-preset-name">{theme.name}</span>
              </div>
              {theme.tagline && (
                <span className="theme-preset-tagline">{theme.tagline}</span>
              )}
              <div className="theme-preset-badges">
                <span className="theme-preset-badge">{modeLabel}</span>
                <span className="theme-preset-badge">{surfaceLabel}</span>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
