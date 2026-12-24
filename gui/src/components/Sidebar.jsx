import { useState, useEffect } from "react";
import "./css/Sidebar.css";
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

const MOBILE_MENU_IDS = new Set([
  "marketplace",
  "subgenerator",
  "watch-together",
  "logs",
  "settings",
]);

export default function Sidebar({
  currentView,
  setView,
  isCollapsed,
  toggleCollapse,
  developerMode = false,
}) {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 768 : false,
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 768px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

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
    if (item.id === "logs") {
      return developerMode;
    }
    if (item.id === "subgenerator") {
      return Boolean(developerMode && window.subgenAPI);
    }
    if (item.id === "watch-together") {
      return Boolean(window.sharedStateAPI?.watchTogether);
    }
    return true;
  });

  const mobileBarItems = filteredMenuItems.filter(
    (item) => !MOBILE_MENU_IDS.has(item.id),
  );
  const mobileDrawerItems = filteredMenuItems.filter((item) =>
    MOBILE_MENU_IDS.has(item.id),
  );
  const isMoreActive = mobileMenuOpen || MOBILE_MENU_IDS.has(currentView);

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
              {mobileDrawerItems.map((item) => {
                const Icon = item.icon;
                const isActive = currentView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`mobile-more-item ${isActive ? "active" : ""}`}
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setView(item.id);
                    }}
                  >
                    <Icon
                      size={18}
                      color={
                        isActive
                          ? "var(--sidebar-active-color, var(--accent))"
                          : "#9ca3af"
                      }
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <aside className="sidebar">
          <nav className="sidebar-nav">
            {mobileBarItems.map((item) => {
              const Icon = item.icon;
              const isActive = !mobileMenuOpen && currentView === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setView(item.id);
                  }}
                  className={`sidebar-item ${isActive ? "active" : ""}`}
                  title={item.label}
                >
                  <Icon
                    size={22}
                    color={
                      isActive
                        ? "var(--sidebar-active-color, var(--accent))"
                        : "#9ca3af"
                    }
                  />
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className={`sidebar-item ${isMoreActive ? "active" : ""}`}
              title="More"
            >
              <Menu
                size={22}
                color={
                  isMoreActive
                    ? "var(--sidebar-active-color, var(--accent))"
                    : "#9ca3af"
                }
              />
            </button>
          </nav>
        </aside>
      </>
    );
  }

  return (
    <aside className={`sidebar ${isCollapsed ? "collapsed" : ""}`}>
      <div className="sidebar-header">
        <div className="sidebar-logo-wrapper">
          <img
            src="/images/logo.webp"
            alt="logo"
            className="sidebar-logo-img"
          />
          {!isCollapsed && (
            <span className="sidebar-logo-text">StrawVerse</span>
          )}
        </div>
        <button
          onClick={toggleCollapse}
          className="sidebar-toggle-btn"
          title={isCollapsed ? "Expand Menu" : "Collapse Menu"}
        >
          {isCollapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
        </button>
      </div>

      <nav className="sidebar-nav">
        {mainItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentView === item.id;

          return (
            <button
              key={item.id}
              onClick={() => setView(item.id)}
              className={`sidebar-item ${isActive ? "active" : ""}`}
              title={item.label}
            >
              <Icon
                size={22}
                color={
                  isActive
                    ? "var(--sidebar-active-color, var(--accent))"
                    : "#9ca3af"
                }
              />
            </button>
          );
        })}
      </nav>

      {settingsItem &&
        (() => {
          const Icon = settingsItem.icon;
          const isActive = currentView === settingsItem.id;
          return (
            <div className="sidebar-footer">
              <button
                onClick={() => setView(settingsItem.id)}
                className={`sidebar-item ${isActive ? "active" : ""}`}
                title={settingsItem.label}
              >
                <Icon
                  size={22}
                  color={
                    isActive
                      ? "var(--sidebar-active-color, var(--accent))"
                      : "#9ca3af"
                  }
                />
              </button>
            </div>
          );
        })()}
    </aside>
  );
}
