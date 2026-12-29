import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  Calendar,
  CalendarClock,
  RefreshCw,
  Trash2,
  Plus,
  Clock,
  Check,
  Tv,
} from "lucide-react";
import { apiPost, formatProviderLabel } from "../utils/common";
import { swalError, swalSuccess } from "../utils/swal";
import { Button } from "@/components/ui/button";
import "./css/Catalog.css";
import "./css/ScheduleView.css";

const getProxiedImageUrl = (url) => {
  if (!url) return "/images/image-404.png";
  if (
    url.startsWith("/api/image") ||
    url.startsWith("data:") ||
    url.startsWith("file://") ||
    url.startsWith("/images/")
  ) {
    return url;
  }
  return `/api/image?url=${encodeURIComponent(url)}`;
};

function formatRelativeTime(unixSec) {
  if (!unixSec) return "Soon";
  const nowSec = Math.floor(Date.now() / 1000);
  const diff = unixSec - nowSec;
  if (diff <= 0) return "Due now";
  const mins = Math.ceil(diff / 60);
  if (mins < 60) return `In ${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return remMins > 0 ? `In ${hrs}h ${remMins}m` : `In ${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `In ${days}d ${hrs % 24}h`;
}

function formatDateTime(unixSec) {
  if (!unixSec) return "—";
  try {
    return new Date(unixSec * 1000).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

export default function ScheduleView({ onSelectMedia }) {
  const [tab, setTab] = useState(
    () => sessionStorage.getItem("schedule_view_tab") || "autocheck",
  );
  const [dayFilter, setDayFilter] = useState(
    () => sessionStorage.getItem("schedule_view_day") || "Today",
  );

  const [loading, setLoading] = useState(true);
  const [autoCheck, setAutoCheck] = useState([]);
  const [upcoming, setUpcoming] = useState([]);
  const [checkingId, setCheckingId] = useState(null);

  const scrollRef = useRef(null);
  const restoredScrollRef = useRef(false);

  useEffect(() => {
    sessionStorage.setItem("schedule_view_tab", tab);
  }, [tab]);

  useEffect(() => {
    sessionStorage.setItem("schedule_view_day", dayFilter);
  }, [dayFilter]);

  useEffect(() => {
    if (loading || restoredScrollRef.current || !scrollRef.current) return;
    const saved = parseInt(
      sessionStorage.getItem("schedule_view_scroll") || "0",
      10,
    );
    restoredScrollRef.current = true;
    if (saved > 0) {
      requestAnimationFrame(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = saved;
      });
    }
  }, [loading]);

  const loadSchedule = useCallback(async () => {
    try {
      const res = await fetch("/api/schedule");
      const data = await res.json();
      if (data?.ok) {
        setAutoCheck(Array.isArray(data.autoCheck) ? data.autoCheck : []);
        setUpcoming(Array.isArray(data.upcoming) ? data.upcoming : []);
      }
    } catch (_) {
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSchedule();
    const t = setInterval(loadSchedule, 30000);
    return () => clearInterval(t);
  }, [loadSchedule]);

  const handleCheckNow = async (e, item) => {
    e.stopPropagation();
    if (checkingId) return;
    setCheckingId(item.id);
    try {
      const res = await apiPost("/api/schedule/check-now", { id: item.id });
      await loadSchedule();
      if (res?.completed) {
        swalSuccess(
          "Completed",
          `${item.title} finished airing and was removed from Auto-Check.`,
        );
      } else if (res?.queuedCount > 0) {
        swalSuccess(
          "New Episode Queued",
          `Queued ${res.queuedCount} new episode(s) for ${item.title}.`,
        );
      } else if (res?.ok === false) {
        swalError("Check Failed", res?.error || "Provider check failed.");
      }
    } catch (err) {
      swalError("Check Failed", err.message || "Provider check failed.");
    } finally {
      setCheckingId(null);
    }
  };

  const handleRemove = async (e, item) => {
    e.stopPropagation();
    try {
      await apiPost("/api/schedule/remove", { id: item.id, malid: item.malid });
      setAutoCheck((prev) => prev.filter((x) => x.id !== item.id));
    } catch (_) {}
  };

  const handleAddUpcoming = async (e, u) => {
    e.stopPropagation();
    try {
      const res = await apiPost("/api/schedule/add", {
        id: u.malid || u.livechart_id,
        malid: u.malid,
        title: u.title,
        image: u.image,
        totalEpisodes: u.total_episodes,
      });
      if (res?.ok) {
        await loadSchedule();
        swalSuccess("Added to Auto-Check", `${u.title} will be auto-checked.`);
      }
    } catch (err) {
      swalError("Failed", err.message || "Could not add to Auto-Check.");
    }
  };

  const scheduledMalIds = useMemo(
    () =>
      new Set(autoCheck.map((x) => x.malid && String(x.malid)).filter(Boolean)),
    [autoCheck],
  );

  const { dayTabs, filteredGroups, totalEpisodesCount } = useMemo(() => {
    const daysOfWeek = [
      "Sunday",
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
    ];
    const dayAbbr = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
    const today = new Date();
    const yest = new Date(today.getTime() - 24 * 60 * 60 * 1000);
    const tomo = new Date(today.getTime() + 24 * 60 * 60 * 1000);

    const tabs = [
      { id: "All", label: "ALL", dateNum: "", month: "" },
      {
        id: "Yesterday",
        label: "YEST",
        dateNum: yest.getDate().toString(),
        month: yest.toLocaleDateString(undefined, { month: "short" }),
      },
      {
        id: "Today",
        label: "TODAY",
        dateNum: today.getDate().toString(),
        month: today.toLocaleDateString(undefined, { month: "short" }),
      },
      {
        id: "Tomorrow",
        label: "TOMO",
        dateNum: tomo.getDate().toString(),
        month: tomo.toLocaleDateString(undefined, { month: "short" }),
      },
    ];

    for (let i = 2; i < 6; i++) {
      const nextDate = new Date(today.getTime() + i * 24 * 60 * 60 * 1000);
      tabs.push({
        id: daysOfWeek[nextDate.getDay()],
        label: dayAbbr[nextDate.getDay()],
        dateNum: nextDate.getDate().toString(),
        month: nextDate.toLocaleDateString(undefined, { month: "short" }),
      });
    }

    const scheduleByDay = [];
    for (let i = -1; i < 6; i++) {
      const targetDate = new Date(today.getTime() + i * 24 * 60 * 60 * 1000);
      const dayName = daysOfWeek[targetDate.getDay()];
      const dateStr = targetDate.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      });
      const dayStart =
        new Date(
          targetDate.getFullYear(),
          targetDate.getMonth(),
          targetDate.getDate(),
          0,
          0,
          0,
        ).getTime() / 1000;
      const dayEnd = dayStart + 24 * 3600;
      const dayEpisodes = upcoming.filter(
        (ep) => ep.date >= dayStart && ep.date < dayEnd,
      );

      scheduleByDay.push({
        dayName:
          i === -1
            ? "Yesterday"
            : i === 0
              ? "Today"
              : i === 1
                ? "Tomorrow"
                : dayName,
        dateStr,
        episodes: dayEpisodes,
      });
    }

    const groups = scheduleByDay.filter(
      (g) => dayFilter === "All" || g.dayName === dayFilter,
    );
    const total = groups.reduce((acc, g) => acc + g.episodes.length, 0);

    return { dayTabs: tabs, filteredGroups: groups, totalEpisodesCount: total };
  }, [upcoming, dayFilter]);

  return (
    <div
      ref={scrollRef}
      className="catalog-wrapper"
      onScroll={(e) => {
        sessionStorage.setItem(
          "schedule_view_scroll",
          String(e.currentTarget.scrollTop || 0),
        );
      }}
    >
      <div className="catalog-sticky-top">
        <header className="catalog-header">
          <div className="header-left-section">
            <div className="header-title-group">
              <h1 className="catalog-title">Schedule</h1>
            </div>
          </div>
          <div className="header-search-section schedule-header-actions">
            <div className="flex w-full flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant={tab === "autocheck" ? "accent" : "glass"}
                size="sm"
                onClick={() => setTab("autocheck")}
              >
                Auto-Check Queue ({autoCheck.length})
              </Button>
              <Button
                type="button"
                variant={tab === "upcoming" ? "accent" : "glass"}
                size="sm"
                onClick={() => setTab("upcoming")}
              >
                Airing Schedule ({upcoming.length})
              </Button>
            </div>
          </div>
        </header>
      </div>

      <div className="calendar-view-container">
        {loading ? (
          <div className="loading-center-panel">
            <img
              src="/images/loading.gif"
              alt="loading"
              className="u-style-17"
            />
            <p className="u-style-18">Loading schedule...</p>
          </div>
        ) : tab === "autocheck" ? (
          <div className="calendar-section">
            <h2 className="calendar-section-title">Auto-Check Queue</h2>
            <div className="schedule-feed-container">
              {autoCheck.length === 0 ? (
                <div className="schedule-empty-state glass-panel">
                  <div className="empty-state-icon">
                    <CalendarClock size={36} className="u-style-23" />
                  </div>
                  <h3>No anime in Auto-Check Queue</h3>
                  <p>
                    Open any anime&apos;s Info page and click Auto-Check, or add
                    one from Airing Schedule.
                  </p>
                </div>
              ) : (
                <div className="schedule-vertical-list">
                  {autoCheck.map((item) => (
                    <div
                      key={item.id}
                      className="schedule-row-card glass-panel"
                      onClick={() => {
                        if (onSelectMedia && (item.malid || item.provider_id)) {
                          onSelectMedia({
                            id: item.malid || item.provider_id,
                            malid: item.malid || null,
                            type: "Anime",
                            provider: item.malid
                              ? "mal"
                              : item.provider || "pahe",
                            title: item.title,
                          });
                        }
                      }}
                    >
                      <div className="schedule-row-left">
                        <img
                          src={getProxiedImageUrl(item.image)}
                          alt={item.title}
                          className="schedule-row-img"
                          onError={(e) => {
                            e.target.onerror = null;
                            e.target.src = "/images/image-404.png";
                          }}
                        />
                      </div>
                      <div className="schedule-row-info">
                        <div className="schedule-row-meta">
                          <span className="schedule-row-ep-badge">
                            EPISODE {item.next_episode || 1}
                          </span>
                          <span className="schedule-row-status-dot airing" />
                          <span className="schedule-meta-provider">
                            {formatProviderLabel(item.provider || "pahe")}
                          </span>
                        </div>
                        <h4
                          className="schedule-row-title-new"
                          title={item.title}
                        >
                          {item.title}
                        </h4>
                        <div className="schedule-row-badges">
                          <span className="schedule-row-time-badge">
                            <Clock size={11} />
                            Next: {formatDateTime(item.next_check_at)}
                          </span>
                          <span className="schedule-row-countdown-badge airing">
                            {formatRelativeTime(item.next_check_at)}
                          </span>
                          {item.last_checked_at && (
                            <span className="schedule-row-time-badge">
                              Last: {formatDateTime(item.last_checked_at)}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="schedule-row-actions">
                        <button
                          type="button"
                          className="schedule-row-action-btn"
                          disabled={checkingId !== null}
                          onClick={(e) => handleCheckNow(e, item)}
                          title="Check Now"
                        >
                          <RefreshCw
                            size={14}
                            className={checkingId === item.id ? "spin" : ""}
                          />
                          <span className="btn-text-desktop">
                            {checkingId === item.id
                              ? "Checking..."
                              : "Check Now"}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="schedule-danger-btn"
                          onClick={(e) => handleRemove(e, item)}
                          title="Remove from Auto-Check"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="calendar-section">
            <h2 className="calendar-section-title">Weekly Airing Schedule</h2>

            <div className="calendar-tabs-container">
              {dayTabs.map((t) => {
                const isActive = dayFilter === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`calendar-day-tab ${t.id === "Yesterday" ? "yesterday" : ""} ${isActive ? "active" : ""} ${t.id === "All" ? "all-tab" : ""}`}
                    onClick={() => setDayFilter(t.id)}
                  >
                    {t.id === "All" ? (
                      <div className="calendar-tab-content-all">
                        <Calendar size={16} />
                        <span className="tab-day-label">{t.label}</span>
                      </div>
                    ) : (
                      <div className="calendar-tab-content">
                        <span className="tab-day-label">{t.label}</span>
                        <span className="tab-date-num">{t.dateNum}</span>
                        <span className="tab-month-label">{t.month}</span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="schedule-feed-container">
              {totalEpisodesCount === 0 ? (
                <div className="schedule-empty-state glass-panel">
                  <div className="empty-state-icon">
                    <Tv size={36} className="u-style-23" />
                  </div>
                  <h3>
                    No episodes airing{" "}
                    {dayFilter !== "All"
                      ? dayFilter.toLowerCase()
                      : "this week"}
                  </h3>
                  <p>Check back later or view other days in the calendar.</p>
                </div>
              ) : (
                filteredGroups.map((group) => {
                  if (group.episodes.length === 0) return null;
                  return (
                    <div
                      key={group.dayName}
                      className={`schedule-day-section ${group.dayName === "Yesterday" ? "yesterday-section" : ""}`}
                    >
                      <div className="schedule-section-header">
                        <span className="section-day-name">
                          {group.dayName}
                        </span>
                        <span className="section-day-date">
                          {group.dateStr}
                        </span>
                      </div>

                      <div className="schedule-vertical-list">
                        {group.episodes.map((ep, idx) => {
                          const isAdded =
                            ep.malid && scheduledMalIds.has(String(ep.malid));
                          const airTime = new Date(
                            ep.date * 1000,
                          ).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          });
                          const isAired = ep.date * 1000 <= Date.now();

                          return (
                            <div
                              key={`${ep.livechart_id}-${ep.episode}-${idx}`}
                              className="schedule-row-card glass-panel"
                              onClick={() => {
                                if (!onSelectMedia) return;
                                if (ep.malid) {
                                  onSelectMedia({
                                    id: ep.malid,
                                    malid: ep.malid,
                                    type: "Anime",
                                    provider: "mal",
                                    title: ep.title,
                                  });
                                } else {
                                  onSelectMedia({
                                    id: null,
                                    malid: null,
                                    type: "Anime",
                                    provider: "providers",
                                    title: ep.title,
                                  });
                                }
                              }}
                            >
                              <div className="schedule-row-left">
                                <img
                                  src={getProxiedImageUrl(ep.image)}
                                  alt={ep.title}
                                  className="schedule-row-img"
                                  onError={(e) => {
                                    e.target.onerror = null;
                                    e.target.src = "/images/image-404.png";
                                  }}
                                />
                              </div>
                              <div className="schedule-row-info">
                                <div className="schedule-row-meta">
                                  <span className="schedule-row-ep-badge">
                                    EPISODE {ep.episode}
                                  </span>
                                  <span
                                    className={`schedule-row-status-dot ${isAired ? "aired" : "airing"}`}
                                  />
                                </div>
                                <h4
                                  className="schedule-row-title-new"
                                  title={ep.title}
                                >
                                  {ep.title || `LiveChart #${ep.livechart_id}`}
                                </h4>
                                <div className="schedule-row-badges">
                                  <span className="schedule-row-time-badge">
                                    <Clock size={11} />
                                    {airTime}
                                  </span>
                                  <span
                                    className={`schedule-row-countdown-badge ${isAired ? "aired" : "airing"}`}
                                  >
                                    {isAired
                                      ? "Aired"
                                      : formatRelativeTime(ep.date)}
                                  </span>
                                </div>
                              </div>
                              {ep.malid && (
                                <div className="schedule-row-actions">
                                  {isAdded ? (
                                    <span className="schedule-added-pill">
                                      <Check size={13} />
                                      <span className="btn-text-desktop">
                                        Auto-Check On
                                      </span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      className="schedule-row-action-btn"
                                      onClick={(e) => handleAddUpcoming(e, ep)}
                                      title="Add to Auto-Check"
                                    >
                                      <Plus size={14} />
                                      <span className="btn-text-desktop">
                                        Auto-Check
                                      </span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
