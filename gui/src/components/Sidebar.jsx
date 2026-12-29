import { useState, useEffect, useRef } from "react";
import { LiquiGlass } from "@liqui-design/glass";
import {
  Play,
  Library,
  SlidersHorizontal,
  Download,
  Terminal,
  Settings,
  ShoppingBag,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Menu,
  Users,
  Captions,
} from "lucide-react";
import { GLASS_MATERIAL_PRESETS } from "@/design-system/materials/glassPresets";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { TabBar, TabBarItem } from "@/components/ui/tab-bar";
import { cn } from "@/lib/utils";
import "./css/Sidebar.css";

const MOBILE_TAB_SLOT_PX = 76;

export default function Sidebar({
  currentView,
  setView,
  isCollapsed,
  toggleCollapse,
  developerMode: _developerMode = false,
  extensionUpdateCount = 0,
}) {
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1024,
  );
  const [tabBarWidth, setTabBarWidth] = useState(0);
  const tabBarShellRef = useRef(null);
  const isMobile = viewportWidth <= 768;
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [hiddenNavItems, setHiddenNavItems] = useState([
    "logs",
    "subgenerator",
  ]);

  useEffect(() => {
    const onNavVisibility = (e) => {
      if (Array.isArray(e?.detail)) {
        setHiddenNavItems(e.detail);
      }
    };
    window.addEventListener("strawverse-nav-visibility", onNavVisibility);
    if (window.sharedStateAPI?.getSettings) {
      window.sharedStateAPI
        .getSettings()
        .then((data) => {
          const saved = data?.settings?.hiddenNavItems;
          if (Array.isArray(saved)) {
            setHiddenNavItems(saved);
          } else {
            // Legacy fallback: respect developerMode only when hiddenNavItems hasn't been configured
            const dev = Boolean(data?.settings?.developerMode);
            setHiddenNavItems(dev ? [] : ["logs", "subgenerator"]);
          }
        })
        .catch(() => {});
    }
    return () =>
      window.removeEventListener("strawverse-nav-visibility", onNavVisibility);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setViewportWidth(window.innerWidth);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const el = tabBarShellRef.current;
    if (!el || typeof window === "undefined") {
      document.documentElement.style.removeProperty("--mobile-taskbar-height");
      return;
    }

    const updateMetrics = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) setTabBarWidth(rect.width);
      // Distance from the top of the floating taskbar to the bottom of the viewport
      // (includes the bar's own height, bottom margin, and Android safe-area inset).
      if (rect.height > 0) {
        const occupiedBottom = Math.ceil(
          Math.max(rect.height, window.innerHeight - rect.top),
        );
        document.documentElement.style.setProperty(
          "--mobile-taskbar-height",
          `${occupiedBottom}px`,
        );
      }
    };

    updateMetrics();
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateMetrics)
        : null;
    if (ro) ro.observe(el);
    window.addEventListener("resize", updateMetrics);
    window.addEventListener("orientationchange", updateMetrics);

    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener("resize", updateMetrics);
      window.removeEventListener("orientationchange", updateMetrics);
    };
  }, [isMobile]);

  const menuItems = [
    { id: "home", label: "Home", icon: Library },
    { id: "discover", label: "Discover", icon: Play },
    { id: "filters", label: "Filters", icon: SlidersHorizontal },
    { id: "downloads", label: "Downloads", icon: Download },
    { id: "schedule", label: "Schedule", icon: CalendarClock },
    { id: "marketplace", label: "Extensions", icon: ShoppingBag },
    { id: "subgenerator", label: "SubGenerator", icon: Captions },
    { id: "watch-together", label: "Watch Together", icon: Users },
    { id: "logs", label: "Logs", icon: Terminal },
    { id: "settings", label: "Settings", icon: Settings },
  ];

  const filteredMenuItems = menuItems.filter((item) => {
    if (item.id === "subgenerator") {
      return Boolean(window.subgenAPI) && !hiddenNavItems.includes(item.id);
    }
    if (item.id === "watch-together") {
      return (
        Boolean(window.sharedStateAPI?.watchTogether) &&
        !hiddenNavItems.includes(item.id)
      );
    }
    if (item.id !== "settings" && hiddenNavItems.includes(item.id)) {
      return false;
    }
    return true;
  });

  const measuredBarWidth =
    tabBarWidth > 0 ? tabBarWidth : Math.max(152, viewportWidth - 24);
  const availableTabWidth = Math.max(152, measuredBarWidth - 12);
  const maxMobileSlots = Math.max(
    2,
    Math.floor(availableTabWidth / MOBILE_TAB_SLOT_PX),
  );
  const needsMoreMenu = filteredMenuItems.length > maxMobileSlots;
  const mobileBarItems = needsMoreMenu
    ? filteredMenuItems.slice(0, maxMobileSlots - 1)
    : filteredMenuItems;
  const mobileDrawerItems = needsMoreMenu
    ? filteredMenuItems.slice(maxMobileSlots - 1)
    : [];

  const settingsItem = filteredMenuItems.find((item) => item.id === "settings");
  const mainItems = filteredMenuItems.filter((item) => item.id !== "settings");

  if (isMobile) {
    return (
      <>
        {mobileMenuOpen && (
          <div
            className="mobile-more-backdrop"
            onClick={() => setMobileMenuOpen(false)}
          >
            <div
              className="mobile-more-menu"
              onClick={(e) => e.stopPropagation()}
            >
              <LiquiGlass
                {...GLASS_MATERIAL_PRESETS.floating}
                contentClassName="flex flex-col gap-1 p-2"
              >
                {mobileDrawerItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = currentView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={cn(
                        "mobile-more-item rounded-xl transition-colors",
                        isActive &&
                          "active bg-[var(--md-sys-color-primary-container)] text-[var(--lq-text)]",
                      )}
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setView(item.id);
                      }}
                    >
                      <Icon
                        size={18}
                        color={
                          isActive
                            ? "var(--sidebar-active-color, var(--md-sys-color-primary))"
                            : "var(--lq-text-dim)"
                        }
                      />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </LiquiGlass>
            </div>
          </div>
        )}

        <div ref={tabBarShellRef} className="mobile-tabbar-shell">
          <TabBar
            value={mobileMenuOpen ? "__more__" : currentView}
            onValueChange={(nextVal) => {
              if (nextVal === "__more__") {
                setMobileMenuOpen((prev) => !prev);
                return;
              }
              setMobileMenuOpen(false);
              setView(nextVal);
            }}
            className="w-full"
          >
            {mobileBarItems.map((item) => {
              const Icon = item.icon;
              return (
                <TabBarItem
                  key={item.id}
                  value={item.id}
                  icon={<Icon size={20} />}
                  className="min-w-0 flex-1 px-1.5"
                >
                  {item.label}
                </TabBarItem>
              );
            })}
            {needsMoreMenu && (
              <TabBarItem
                value="__more__"
                icon={<Menu size={20} />}
                className="min-w-0 flex-1 px-1.5"
              >
                More
              </TabBarItem>
            )}
          </TabBar>
        </div>
      </>
    );
  }

  return (
    <aside
      className={cn(
        "sidebar shrink-0 p-2.5",
        isCollapsed && "collapsed",
      )}
      style={{
        width: isCollapsed ? 80 : 228,
        background: "transparent",
        border: "none",
      }}
    >
      <LiquiGlass
        {...GLASS_MATERIAL_PRESETS.navigation}
        className="h-full w-full"
        contentClassName="flex h-full w-full flex-col justify-between p-2.5"
      >
        <div className="flex flex-col gap-2">
          <div
            className={cn(
              "flex items-center gap-2 px-1 py-1",
              isCollapsed ? "flex-col justify-center" : "justify-between",
            )}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src="/images/logo.webp"
                alt="StrawVerse"
                className="h-8 w-8 shrink-0 rounded-xl object-contain"
              />
              {!isCollapsed && (
                <span className="m3-title-medium truncate text-[var(--lq-text)]">
                  StrawVerse
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={toggleCollapse}
              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--lq-rim-lo)] bg-[var(--lq-tint-deep)] text-[var(--lq-text)] transition-colors hover:bg-[var(--lq-highlight)] focus-visible:outline-2 focus-visible:outline-[var(--md-sys-color-primary)]"
              title={isCollapsed ? "Expand Menu" : "Collapse Menu"}
              aria-label={isCollapsed ? "Expand Menu" : "Collapse Menu"}
            >
              {isCollapsed ? (
                <ChevronRight size={16} />
              ) : (
                <ChevronLeft size={16} />
              )}
            </button>
          </div>

          <nav
            aria-label="Primary navigation"
            className="flex flex-col gap-1 pt-1"
          >
            {mainItems.map((item) => {
              const Icon = item.icon;
              const isActive = currentView === item.id;

              const btn = (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "group flex w-full cursor-pointer items-center gap-3 rounded-full px-3 py-2 text-left transition-all duration-150 outline-none",
                    "focus-visible:ring-2 focus-visible:ring-[var(--md-sys-color-primary)]",
                    isCollapsed && "justify-center px-0",
                    isActive
                      ? "bg-[var(--md-sys-color-primary-container)] text-[var(--lq-text)]"
                      : "text-[var(--lq-text-dim)] hover:bg-[var(--lq-highlight)] hover:text-[var(--lq-text)]",
                  )}
                >
                  <Icon
                    size={19}
                    strokeWidth={isActive ? 2.25 : 1.9}
                    color={
                      isActive
                        ? "var(--sidebar-active-color, var(--md-sys-color-primary))"
                        : "currentColor"
                    }
                    className="shrink-0"
                  />
                  {!isCollapsed && (
                    <span className="m3-label-large truncate">{item.label}</span>
                  )}
                  {item.id === "marketplace" && extensionUpdateCount > 0 && (
                    <span
                      style={{
                        marginLeft: isCollapsed ? 0 : "auto",
                        minWidth: "18px",
                        height: "18px",
                        padding: "0 5px",
                        borderRadius: "999px",
                        background: "var(--accent, #6366f1)",
                        color: "#fff",
                        fontSize: "11px",
                        fontWeight: 700,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {extensionUpdateCount}
                    </span>
                  )}
                </button>
              );

              if (isCollapsed) {
                return (
                  <Tooltip key={item.id}>
                    <TooltipTrigger render={btn} />
                    <TooltipContent side="right">{item.label}</TooltipContent>
                  </Tooltip>
                );
              }
              return btn;
            })}
          </nav>
        </div>

        {settingsItem &&
          (() => {
            const Icon = settingsItem.icon;
            const isActive = currentView === settingsItem.id;
            const settingsBtn = (
              <button
                type="button"
                onClick={() => setView(settingsItem.id)}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "group flex w-full cursor-pointer items-center gap-3 rounded-full px-3 py-2 text-left transition-all duration-150 outline-none",
                  "focus-visible:ring-2 focus-visible:ring-[var(--md-sys-color-primary)]",
                  isCollapsed && "justify-center px-0",
                  isActive
                    ? "bg-[var(--md-sys-color-primary-container)] text-[var(--lq-text)]"
                    : "text-[var(--lq-text-dim)] hover:bg-[var(--lq-highlight)] hover:text-[var(--lq-text)]",
                )}
              >
                <Icon
                  size={19}
                  strokeWidth={isActive ? 2.25 : 1.9}
                  color={
                    isActive
                      ? "var(--sidebar-active-color, var(--md-sys-color-primary))"
                      : "currentColor"
                  }
                  className="shrink-0"
                />
                {!isCollapsed && (
                  <span className="m3-label-large truncate">
                    {settingsItem.label}
                  </span>
                )}
              </button>
            );

            return (
              <div className="border-t border-[var(--md-sys-color-outline-variant)] pt-2">
                {isCollapsed ? (
                  <Tooltip>
                    <TooltipTrigger render={settingsBtn} />
                    <TooltipContent side="right">
                      {settingsItem.label}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  settingsBtn
                )}
              </div>
            );
          })()}
      </LiquiGlass>
    </aside>
  );
}
