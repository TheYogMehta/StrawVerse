import { Download, Search, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldControl } from "@/components/ui/field";
import Dropdown from "../common/Dropdown";

export default function CatalogHeader({
  viewName,
  provider,
  type,
  discoverTab: _discoverTab,
  onSubTabChange: _onSubTabChange,
  searchQuery,
  onSearchQueryChange,
  onSearchSubmit,
  onTypeChange,
  showTypeToggle = true,
  catalogSource = "mal",
  isFilterOpen,
  onToggleFilter,
  activeFilterCount = 0,
  showFilterToggle = false,
  onDownloadAll = null,
}) {
  const typeOptions = [
    { value: "Anime", label: "Anime" },
    { value: "Manga", label: "Manga" },
    { value: "Movies", label: "Movies & Series" },
  ];

  const headerMode =
    viewName ||
    (provider === "local"
      ? "home"
      : provider === "provider"
        ? "discover"
        : "filters");

  return (
    <header className="catalog-header">
      <div className="header-left-section">
        <div className="header-title-group">
          {headerMode === "home" && (
            <h1 className="catalog-title m3-headline-medium">Home</h1>
          )}
          {headerMode === "discover" && (
            <h1 className="catalog-title m3-headline-medium">Discover</h1>
          )}
          {headerMode === "filters" && (
            <h1 className="catalog-title m3-headline-medium">Filters</h1>
          )}
          {provider === "provider" && type === "Anime" && (
            <div className="discover-sub-tabs">
              <button
                onClick={() => onSubTabChange && onSubTabChange("latest")}
                className={`discover-sub-tab ${discoverTab === "latest" ? "active" : ""}`}
              >
                Latest
              </button>
              <button
                onClick={() => onSubTabChange && onSubTabChange("calendar")}
                className={`discover-sub-tab ${discoverTab === "calendar" ? "active" : ""}`}
              >
                Airing Calendar
              </button>
            </div>
          )}
        </div>

        {showTypeToggle && (
          <div className="mobile-only">
            <Dropdown
              value={type}
              onChange={(val) => onTypeChange && onTypeChange(val)}
              options={typeOptions}
              className="header-type-dropdown"
              minWidth={140}
            />
          </div>
        )}
      </div>

      <div className="header-search-section">
        <div className="search-and-filter-wrapper flex items-center gap-2">
          <form onSubmit={onSearchSubmit} className="search-form flex items-center gap-2">
            <Field className="min-w-[240px] flex-1">
              <FieldControl
                type="text"
                placeholder={
                  provider === "mal" && catalogSource?.startsWith("unique:")
                    ? `Search unmapped ${type.toLowerCase()}...`
                    : type === "Movies"
                      ? "Search Movies & Series..."
                      : `Search ${type}...`
                }
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                start={<Search size={16} className="opacity-65" />}
              />
            </Field>
          </form>
          {showFilterToggle && onToggleFilter && (
            <Button
              type="button"
              variant={isFilterOpen || activeFilterCount > 0 ? "accent" : "glass"}
              size="sm"
              onClick={onToggleFilter}
              title="Toggle filters panel"
            >
              <SlidersHorizontal size={15} />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="ml-1 rounded-full bg-white/20 px-1.5 py-0.5 text-[11px] font-bold">
                  {activeFilterCount}
                </span>
              )}
            </Button>
          )}
          {onDownloadAll && (
            <Button
              type="button"
              variant="glass"
              size="sm"
              onClick={onDownloadAll}
              title="Download every episode of every title in this source"
            >
              <Download size={15} />
              <span>Download All</span>
            </Button>
          )}
        </div>
      </div>

      {showTypeToggle && (
        <div className="header-right-section desktop-only">
          <Dropdown
            value={type}
            onChange={(val) => onTypeChange && onTypeChange(val)}
            options={typeOptions}
            className="header-type-dropdown"
            minWidth={160}
          />
        </div>
      )}
    </header>
  );
}
