import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen } from 'lucide-react';
import { formatGuideRoleTitle } from './roleGuideContent';

export const RoleGuideBanner: React.FC<{ roleName?: string }> = ({ roleName }) => {
  const resolvedRole =
    roleName ||
    (() => {
      try {
        const raw = localStorage.getItem('auth_user');
        if (!raw || raw === 'undefined' || raw === 'null') return '';
        const parsed = JSON.parse(raw);
        return parsed?.roleName || parsed?.role || '';
      } catch {
        return '';
      }
    })();

  const roleTitle = formatGuideRoleTitle(resolvedRole);

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-sky-200/90 bg-gradient-to-r from-sky-50 via-white to-sky-50/40 px-3.5 py-2.5 shadow-2xs sm:flex-row sm:items-center sm:justify-between dark:border-sky-900/60 dark:from-sky-950/40 dark:via-[#0c1830] dark:to-sky-950/20">
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-950/80 dark:text-sky-300"
          aria-hidden="true"
        >
          <BookOpen className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
            {roleTitle} User Guide
          </p>
          <p className="truncate text-[11px] text-slate-600 dark:text-slate-400">
            Need a quick refresher? Open step-by-step instructions for every action in your workspace.
          </p>
        </div>
      </div>
      <Link
        to="/guide"
        className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-xs font-semibold text-sky-700 transition-colors hover:bg-sky-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 sm:self-auto dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200 dark:hover:bg-sky-900/60"
      >
        Open User Guide
        <ArrowRight className="size-3.5" aria-hidden="true" />
      </Link>
    </div>
  );
};
