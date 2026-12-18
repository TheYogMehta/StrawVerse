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
} from "lucide-react";

export default function Sidebar({
  currentView,
  setView,
  isCollapsed,
  toggleCollapse,
  developerMode = false,
}) {
  const menuItems = [
    { id: "home", label: "Home", icon: Library },
    { id: "discover", label: "Discover", icon: Play },
    { id: "filters", label: "Filters", icon: SlidersHorizontal },
    { id: "downloads", label: "Downloads", icon: Download },
    { id: "schedule", label: "Schedule", icon: CalendarClock },
    { id: "marketplace", label: "Extensions", icon: ShoppingBag },
    { id: "logs", label: "Logs", icon: Terminal },
    { id: "settings", label: "Settings", icon: Settings },
  ];

  const filteredMenuItems = menuItems.filter((item) => {
    if (item.id === "logs") {
      return developerMode;
    }
    return true;
  });

  const settingsItem = filteredMenuItems.find((item) => item.id === "settings");
  const mainItems = filteredMenuItems.filter((item) => item.id !== "settings");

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
