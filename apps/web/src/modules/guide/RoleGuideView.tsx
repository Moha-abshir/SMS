import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Clock,
  Info,
  Search,
  X,
} from 'lucide-react';
import { isNationalExamClass, isSelfContainedClass } from '@school/shared/types';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { apiClient } from '../../lib/apiClient';
import {
  getGuideCategoryOrder,
  formatGuideRoleTitle,
  getGuideTopicsForUser,
  type GuideCategory,
  type GuideTopic,
} from './roleGuideContent';

function readCachedWorkstation() {
  try {
    const raw = localStorage.getItem('teacher_workstation');
    if (raw && raw !== 'undefined' && raw !== 'null') return JSON.parse(raw);
  } catch {}
  return null;
}

export const RoleGuideView: React.FC<{ user: any }> = ({ user }) => {
  const userRole = user?.roleName || user?.role || 'STAFF';
  const roleTitle = formatGuideRoleTitle(userRole);

  const [workstation, setWorkstation] = useState<any>(() => readCachedWorkstation());
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<GuideCategory | 'ALL'>('ALL');

  // Only fetch workstation once if it isn't already cached (avoids unnecessary DB wakeups).
  useEffect(() => {
    if (workstation || !user?.id) return;
    let active = true;
    apiClient
      .get('/api/teacher/workstation')
      .then((res) => {
        const ws = res.data?.data || res.data;
        if (!active || !ws) return;
        setWorkstation(ws);
        try {
          localStorage.setItem('teacher_workstation', JSON.stringify(ws));
        } catch {}
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id, workstation]);

  const classTeacher = workstation?.classTeacher || null;
  const standInClasses = Array.isArray(workstation?.standInClasses)
    ? workstation.standInClasses
    : [];
  const allocations = Array.isArray(workstation?.subjectAllocations)
    ? workstation.subjectAllocations
    : [];

  const allTopics = useMemo(() => {
    const isClassTeacher = Boolean(classTeacher) || standInClasses.length > 0;
    const isStandIn = standInClasses.length > 0;
    const hasSubjectAllocations = allocations.length > 0;
    const hasCatAssignment = [classTeacher, ...standInClasses, ...allocations].some((row) =>
      isNationalExamClass(row && { ...row, name: row.className ?? row.name }),
    );
    const isLowerPrimaryOrPP = classTeacher
      ? isSelfContainedClass({
          levelCategory: classTeacher.levelCategory,
          numericOrder: classTeacher.numericOrder,
          name: classTeacher.className || classTeacher.name,
        })
      : standInClasses.length > 0
        ? standInClasses.every((row: any) =>
            isSelfContainedClass({
              levelCategory: row.levelCategory,
              numericOrder: row.numericOrder,
              name: row.className || row.name,
            }),
          )
        : false;

    return getGuideTopicsForUser({
      roleName: userRole,
      delegatedPermissions: Array.isArray(user?.delegatedPermissions)
        ? user.delegatedPermissions
        : [],
      isClassTeacher,
      isStandIn,
      hasSubjectAllocations,
      hasCatAssignment,
      isLowerPrimaryOrPP,
    });
  }, [userRole, user?.delegatedPermissions, classTeacher, standInClasses, allocations]);

  const categoryOrder = useMemo(() => getGuideCategoryOrder(userRole), [userRole]);

  const availableCategories = useMemo(() => {
    const counts = new Map<GuideCategory, number>();
    for (const topic of allTopics) {
      counts.set(topic.category, (counts.get(topic.category) ?? 0) + 1);
    }
    return categoryOrder.filter((cat) => (counts.get(cat) ?? 0) > 0).map((cat) => ({
      category: cat,
      count: counts.get(cat) ?? 0,
    }));
  }, [allTopics, categoryOrder]);

  const filteredTopics = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allTopics.filter((topic) => {
      if (selectedCategory !== 'ALL' && topic.category !== selectedCategory) return false;
      if (!q) return true;
      const haystack = [
        topic.title,
        topic.summary,
        topic.category,
        ...(topic.prerequisites ?? []),
        ...topic.steps,
        ...(topic.notes ?? []),
        ...topic.keywords,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [allTopics, selectedCategory, searchQuery]);

  const groupedTopics = useMemo(() => {
    const groups = new Map<GuideCategory, GuideTopic[]>();
    for (const topic of filteredTopics) {
      const list = groups.get(topic.category) ?? [];
      list.push(topic);
      groups.set(topic.category, list);
    }
    return categoryOrder.filter((cat) => groups.has(cat)).map((cat) => ({
      category: cat,
      items: groups.get(cat)!,
    }));
  }, [filteredTopics, categoryOrder]);

  const clearFilters = () => {
    setSearchQuery('');
    setSelectedCategory('ALL');
  };

  return (
    <div className="workspace-page mx-auto max-w-7xl space-y-4">
      <WorkspaceHeader
        icon={BookOpen}
        title={`${roleTitle} User Guide`}
        description="Step-by-step instructions, prerequisites, and notifications for every feature available to your account, organized just like your sidebar."
      />

      {/* Search & summary toolbar */}
      <section className="workspace-panel flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-lg">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search topics, steps, dependencies, or keywords (e.g. waiver, timetable, deploy, leave)…"
            aria-label="Search user guide"
            className="workspace-input w-full pl-9 pr-9"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold tabular-nums dark:border-slate-700 dark:bg-slate-900">
            Showing {filteredTopics.length} of {allTopics.length} guides
          </span>
          {(searchQuery || selectedCategory !== 'ALL') && (
            <button type="button" onClick={clearFilters} className="workspace-button-secondary py-1 text-xs">
              Reset filters
            </button>
          )}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(15rem,0.32fr)_minmax(0,1fr)] items-start">
        {/* Category Navigation (matches Sidebar categories) */}
        <aside
          aria-label="Guide categories"
          className="workspace-panel space-y-2 p-3 lg:sticky lg:top-4"
        >
          <p className="px-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Categories
          </p>
          <nav className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
            <button
              type="button"
              onClick={() => setSelectedCategory('ALL')}
              aria-pressed={selectedCategory === 'ALL'}
              className={`flex shrink-0 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors ${
                selectedCategory === 'ALL'
                  ? 'bg-sky-50 text-sky-800 border border-sky-200 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200'
                  : 'border border-transparent text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/60'
              }`}
            >
              <span>All Categories</span>
              <span className="rounded-full bg-white/80 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                {allTopics.length}
              </span>
            </button>
            {availableCategories.map(({ category, count }) => {
              const active = selectedCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setSelectedCategory(category)}
                  aria-pressed={active}
                  className={`flex shrink-0 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-sky-50 text-sky-800 border border-sky-200 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200'
                      : 'border border-transparent text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <span className="whitespace-nowrap lg:whitespace-normal">{category}</span>
                  <span className="rounded-full bg-white/80 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                    {count}
                  </span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Guide content */}
        <div className="min-w-0 space-y-5">
          {groupedTopics.length === 0 ? (
            <section className="workspace-panel space-y-3 py-12 text-center">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                No guide topics matched &ldquo;{searchQuery}&rdquo;.
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Try a simpler keyword like <strong>fee</strong>, <strong>waiver</strong>, <strong>exam</strong>, <strong>timetable</strong>, or <strong>leave</strong>.
              </p>
              <button type="button" onClick={clearFilters} className="workspace-button-secondary">
                Clear search
              </button>
            </section>
          ) : (
            groupedTopics.map(({ category, items }) => (
              <section key={category} aria-labelledby={`guide-cat-${category.replace(/\W+/g, '-').toLowerCase()}`} className="space-y-3">
                <h2
                  id={`guide-cat-${category.replace(/\W+/g, '-').toLowerCase()}`}
                  className="flex items-center gap-2 border-b border-slate-200 pb-1.5 text-sm font-bold uppercase tracking-wider text-slate-700 dark:border-slate-800 dark:text-slate-200"
                >
                  <span>{category}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {items.length}
                  </span>
                </h2>

                <div className="space-y-3">
                  {items.map((topic) => (
                    <article
                      key={topic.id}
                      id={`guide-topic-${topic.id}`}
                      className="workspace-panel space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                              {topic.title}
                            </h3>
                            {topic.badge && (
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  topic.badge === 'Delegated'
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                    : topic.badge === 'Read-only'
                                      ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                      : 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
                                }`}
                              >
                                {topic.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                            {topic.summary}
                          </p>
                        </div>

                        {topic.path && (
                          <Link
                            to={topic.path}
                            className="workspace-button-secondary shrink-0 text-xs"
                          >
                            Open page
                            <ArrowRight className="size-3.5" aria-hidden="true" />
                          </Link>
                        )}
                      </div>

                      {topic.prerequisites && topic.prerequisites.length > 0 && (
                        <div className="rounded-lg border border-amber-200/80 bg-amber-50/70 p-3 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/25 dark:text-amber-200">
                          <p className="mb-1 flex items-center gap-1.5 font-bold">
                            <Clock className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                            Before you start
                          </p>
                          <ul className="list-disc space-y-1 pl-4 leading-relaxed">
                            {topic.prerequisites.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          How to use
                        </p>
                        <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                          {topic.steps.map((step, index) => (
                            <li key={index}>{step}</li>
                          ))}
                        </ol>
                      </div>

                      {topic.notes && topic.notes.length > 0 && (
                        <div className="rounded-lg border border-sky-200/80 bg-sky-50/70 p-3 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
                          <p className="mb-1 flex items-center gap-1.5 font-bold">
                            <Info className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                            Good to know
                          </p>
                          <ul className="list-disc space-y-1 pl-4 leading-relaxed">
                            {topic.notes.map((note, idx) => (
                              <li key={idx}>{note}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
