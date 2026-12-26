import { ContentSkeleton } from '../../components/ContentSkeleton';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
  Calendar, Clock, BookOpen, Users, Printer, Settings,
  Sparkles, AlertCircle, ArrowRightLeft, UserCheck, CheckCircle2,
  ChevronDown, X, Info, Download, ShieldCheck, AlertTriangle, ArrowRight,
  Search, Check, GraduationCap, User, Loader2, BarChart3
} from 'lucide-react';
import { TIMETABLE_DAYS, getCoCurricularDays } from '@school/shared/types';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { RequestError } from '../../components/RequestError';
import { TimetableWizardModal } from './TimetableWizardModal';
import { TimetablePrintModal } from './TimetablePrintModal';
import { ConflictModal } from './ConflictModal';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';

interface TimetableManagementViewProps {
  user: any;
  personalOnly?: boolean;
}

const SUBJECT_COLORS: Record<string, string> = {
  MATH: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  ENG: 'bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800',
  KISW: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  SCI: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  SS: 'bg-teal-100 text-teal-800 border-teal-300 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
  IRE: 'bg-violet-100 text-violet-800 border-violet-300 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800',
  CRE: 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800',
  AGR: 'bg-lime-100 text-lime-800 border-lime-300 dark:bg-lime-950/60 dark:text-lime-300 dark:border-lime-800',
  ART: 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-300 dark:bg-fuchsia-950/60 dark:text-fuchsia-300 dark:border-fuchsia-800',
  PRE: 'bg-cyan-100 text-cyan-800 border-cyan-300 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800',
};

const getSubjectBadgeColor = (codeOrName: string) => {
  const upper = (codeOrName || '').toUpperCase();
  for (const [key, val] of Object.entries(SUBJECT_COLORS)) {
    if (upper.includes(key)) return val;
  }
  return 'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700';
};

/* Custom Designed Dropdown for Selecting Teachers */
const TeacherSelectDropdown: React.FC<{
  teachers: any[];
  selectedId: string;
  onSelect: (id: string) => void;
}> = ({ teachers, selectedId, onSelect }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  const selectedTeacher = useMemo(
    () => teachers.find((t) => t.id === selectedId) || teachers[0],
    [teachers, selectedId]
  );

  const filteredTeachers = useMemo(() => {
    if (!search.trim()) return teachers;
    const q = search.toLowerCase();
    return teachers.filter(
      (t) =>
        `${t.firstName} ${t.lastName}`.toLowerCase().includes(q) ||
        (t.roleName && t.roleName.toLowerCase().includes(q))
    );
  }, [teachers, search]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const formatRole = (role?: string) => {
    if (!role) return 'Teacher';
    if (role === 'HEAD_TEACHER') return 'Head Teacher';
    if (role === 'DEPUTY_HEAD' || role === 'DEPUTY_HEAD_TEACHER') return 'Deputy Head';
    if (role === 'DOS') return 'DOS';
    return role.replace(/_/g, ' ');
  };

  const getInitials = (firstName?: string, lastName?: string) => {
    return `${firstName?.[0] || ''}${lastName?.[0] || ''}`.toUpperCase() || 'T';
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => {
          setIsOpen(!isOpen);
          setSearch('');
        }}
        className={`flex items-center justify-between gap-2.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer shadow-xs ${
          isOpen
            ? 'border-sky-500 ring-2 ring-sky-500/20 bg-sky-50/60 dark:bg-[#0c1830]'
            : 'border-slate-200 dark:border-[#162b4d] bg-white dark:bg-[#091326] hover:border-sky-300 dark:hover:border-sky-500/50'
        } text-slate-800 dark:text-slate-100 min-w-[210px] max-w-[280px]`}
      >
        <div className="flex items-center gap-2 truncate">
          <div className="w-5 h-5 rounded-md bg-sky-100 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 flex items-center justify-center text-[10px] font-black shrink-0 border border-sky-200/60 dark:border-sky-800/60">
            {getInitials(selectedTeacher?.firstName, selectedTeacher?.lastName)}
          </div>
          <span className="truncate">
            {selectedTeacher ? `${selectedTeacher.firstName} ${selectedTeacher.lastName}` : 'Select Teacher'}
          </span>
          {selectedTeacher?.roleName && (
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#0c1830] text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-[#162b4d] shrink-0">
              {formatRole(selectedTeacher.roleName)}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-sky-500' : ''
          } `}
        />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 top-full mt-1.5 w-72 bg-white/95 dark:bg-[#091326]/95 border border-slate-200 dark:border-[#162b4d] rounded-lg shadow-xl z-50 overflow-hidden"
          >
            {teachers.length > 5 && (
              <div className="p-2 border-b border-slate-100 dark:border-[#162b4d]">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search teacher..."
                    autoFocus
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-[#0c1830] border border-slate-200 dark:border-[#162b4d] rounded-lg text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-sky-500"
                  />
                </div>
              </div>
            )}

            <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
              {filteredTeachers.length === 0 ? (
                <div className="px-3 py-3 text-center text-xs text-slate-400">
                  No matching teachers found
                </div>
              ) : (
                filteredTeachers.map((t) => {
                  const isSelected = t.id === selectedId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        onSelect(t.id);
                        setIsOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left ${
                        isSelected
                          ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 font-bold'
                          : 'hover:bg-slate-50 dark:hover:bg-[#0c1830] text-slate-700 dark:text-slate-300'
                      } `}
                    >
                      <div className="flex items-center gap-2 truncate">
                        <div
                          className={`w-6 h-6 rounded-lg flex items-center justify-center text-[10px] font-bold shrink-0 border ${
                            isSelected
                              ? 'bg-sky-500 text-white border-sky-600'
                              : 'bg-slate-100 dark:bg-[#0c1830] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#162b4d]'
                          } `}
                        >
                          {getInitials(t.firstName, t.lastName)}
                        </div>
                        <div className="truncate">
                          <span className="block truncate">
                            {t.firstName} {t.lastName}
                          </span>
                          <span className="text-[10px] font-medium text-slate-400 block truncate">
                            {formatRole(t.roleName)}
                          </span>
                        </div>
                      </div>
                      {isSelected && (
                        <Check className="w-4 h-4 text-sky-500 shrink-0 ml-1" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

/* Custom Designed Dropdown for Selecting Grades */
const GradeSelectDropdown: React.FC<{
  classes: any[];
  selectedId: string;
  onSelect: (id: string) => void;
}> = ({ classes, selectedId, onSelect }) => {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const selectedClass = useMemo(
    () => classes.find((c) => c.id === selectedId) || classes[0],
    [classes, selectedId]
  );

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const formatCategory = (cat?: string) => {
    if (cat === 'JUNIOR') return 'Junior Secondary';
    return 'Upper Primary';
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`flex items-center justify-between gap-2.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer shadow-xs ${
          isOpen
            ? 'border-sky-500 ring-2 ring-sky-500/20 bg-sky-50/60 dark:bg-[#0c1830]'
            : 'border-slate-200 dark:border-[#162b4d] bg-white dark:bg-[#091326] hover:border-sky-300 dark:hover:border-sky-500/50'
        } text-slate-800 dark:text-slate-100 min-w-[190px] max-w-[260px]`}
      >
        <div className="flex items-center gap-2 truncate">
          <GraduationCap className="w-4 h-4 text-sky-500 shrink-0" />
          <span className="truncate">{selectedClass ? selectedClass.name : 'Select Grade'}</span>
          {selectedClass && (
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#0c1830] text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-[#162b4d] shrink-0">
              {formatCategory(selectedClass.levelCategory)}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-sky-500' : ''
          } `}
        />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 top-full mt-1.5 w-64 bg-white/95 dark:bg-[#091326]/95 border border-slate-200 dark:border-[#162b4d] rounded-lg shadow-xl z-50 overflow-hidden p-1.5 space-y-0.5"
          >
            {classes.map((cls) => {
              const isSelected = cls.id === selectedId;
              return (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => {
                    onSelect(cls.id);
                    setIsOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left ${
                    isSelected
                      ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 font-bold'
                      : 'hover:bg-slate-50 dark:hover:bg-[#0c1830] text-slate-700 dark:text-slate-300'
                  } `}
                >
                  <div className="flex items-center gap-2 truncate">
                    <GraduationCap
                      className={`w-4 h-4 shrink-0 ${isSelected ? 'text-sky-500' : 'text-slate-400'} `}
                    />
                    <div className="truncate">
                      <span className="block truncate font-bold">{cls.name}</span>
                      <span className="text-[10px] font-medium text-slate-400 block truncate">
                        {formatCategory(cls.levelCategory)}
                      </span>
                    </div>
                  </div>
                  {isSelected && <Check className="w-4 h-4 text-sky-500 shrink-0 ml-1" />}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export const TimetableManagementView: React.FC<TimetableManagementViewProps> = ({ user, personalOnly = false }) => {
  const navigate = useNavigate();
  const userRole = user?.roleName || user?.role || 'TEACHER';
  const canManageTimetable =
    userRole === 'DEPUTY_HEAD' ||
    userRole === 'DEPUTY_HEAD_TEACHER' ||
    (Array.isArray(user?.delegatedPermissions) && user.delegatedPermissions.includes('timetable:manage'));
  const isDeputy = !personalOnly && canManageTimetable;
  const isHeadTeacher = userRole === 'HEAD_TEACHER';

  // Navigation mode: 'class' | 'teacher' (Master Timetable removed as requested)
  const [activeTab, setActiveTab] = useState<'class' | 'teacher'>(
    isDeputy ? 'class' : 'teacher'
  );

  // Filters & State
  const [loading, setLoading] = useState<boolean>(true);
  const [initialLoading, setInitialLoading] = useState<boolean>(true);
  const [initialAttempt, setInitialAttempt] = useState(0);
  const [initialError, setInitialError] = useState<string | null>(null);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const scheduleRequest = useRef<AbortController | null>(null);
  const [academicYear, setAcademicYear] = useState<number>(2026);
  const [term, setTerm] = useState<number>(1);
  const [schoolName, setSchoolName] = useState<string>('Eldoret Muslim Academy');
  const [logoUrl, setLogoUrl] = useState<string | null>(null);

  // Allocations Prerequisite Status
  const [allocationsStatus, setAllocationsStatus] = useState<{
    isReady: boolean;
    totalRequired: number;
    totalAllocated: number;
    missing: Array<{ className: string; subjectName: string; subjectCode: string }>;
    unqualified?: Array<{ className: string; subjectName: string; subjectCode: string; teacherName: string }>;
  } | null>(null);

  // Metadata
  const [classesList, setClassesList] = useState<any[]>([]);
  const [teachersList, setTeachersList] = useState<any[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>(user?.id || '');

  // Timetable Data
  const [periodsGrid, setPeriodsGrid] = useState<Record<string, any[]>>({});
  const [slotsList, setSlotsList] = useState<any[]>([]);
  const [config, setConfig] = useState<any>(null);
  const [isMixedLevelSchedule, setIsMixedLevelSchedule] = useState<boolean>(false);

  // Swapping State & Real-time Compatible Highlighting
  const [selectedSwapSlotA, setSelectedSwapSlotA] = useState<any | null>(null);
  const [compatibleSwapMap, setCompatibleSwapMap] = useState<
    Map<string, { status: string; reason: string; nonOverridable?: boolean }>
  >(new Map());
  const [loadingSwaps, setLoadingSwaps] = useState<boolean>(false);
  const [swapping, setSwapping] = useState<boolean>(false);
  const [swappingSlotB, setSwappingSlotB] = useState<any | null>(null);
  // High performance cache for instant (< 1ms) compatibility lookups
  const swapCompatibilityCache = useRef<
    Map<string, Map<string, { status: string; reason: string; nonOverridable?: boolean }>>
  >(new Map());

  // Teacher Load & Fairness summary from latest generation
  const [lastTeacherSummaries, setLastTeacherSummaries] = useState<any[]>([]);
  const [isLoadSummaryOpen, setIsLoadSummaryOpen] = useState<boolean>(false);

  // Modals State
  const [isWizardOpen, setIsWizardOpen] = useState<boolean>(false);
  const [isPrintOpen, setIsPrintOpen] = useState<boolean>(false);
  const [conflictModalData, setConflictModalData] = useState<{
    isOpen: boolean;
    message: string;
    slotA: any | null;
    slotB: any | null;
  }>({
    isOpen: false,
    message: '',
    slotA: null,
    slotB: null,
  });

  // Initial load: Metadata & Allocation Readiness
  useEffect(() => {
    const controller = new AbortController();
    const init = async () => {
      try {
        setInitialLoading(true);
        setInitialError(null);
        const [settingsRes, classesRes, configRes, teachersRes, statusRes] = await Promise.all([
          apiClient.get('/api/settings/public', { signal: controller.signal }),
          apiClient.get('/api/timetable/classes', { signal: controller.signal }),
          apiClient.get('/api/timetable/config', { signal: controller.signal }),
          isDeputy
            ? apiClient.get('/api/timetable/teachers', { signal: controller.signal })
            : Promise.resolve(null),
          isDeputy
            ? apiClient.get('/api/timetable/status', { signal: controller.signal })
            : Promise.resolve(null),
        ]);

        if (controller.signal.aborted) return;
        if (settingsRes.data?.data) {
          if (settingsRes.data.data.schoolName) setSchoolName(settingsRes.data.data.schoolName);
          if (settingsRes.data.data.logoUrl) setLogoUrl(settingsRes.data.data.logoUrl);
        }

        if (statusRes?.data?.data) {
          setAllocationsStatus(statusRes.data.data);
        } else if (!isDeputy) {
          setAllocationsStatus(null);
        }

        const cleanClasses = classesRes.data?.data || [];
        setClassesList(cleanClasses);
        let initialClassId = '';
        if (cleanClasses.length > 0) {
          initialClassId = cleanClasses[0].id;
          setSelectedClassId(initialClassId);
        }

        // Resolve the active term from the API instead of silently loading Term 1.
        const currentConfig = configRes.data?.data;
        if (!currentConfig?.academicYear || !currentConfig?.term) throw new Error('The active timetable term could not be resolved.');
        setAcademicYear(currentConfig.academicYear);
        setTerm(currentConfig.term);
        setConfig(currentConfig);

        if (isDeputy) {
          const cleanTeachers = teachersRes?.data?.data || [];
          setTeachersList(cleanTeachers);

          if (cleanTeachers.length > 0) {
            const currentTeacher = cleanTeachers.find((t: any) => t.id === user?.id);
            const initialTeacherId = currentTeacher ? currentTeacher.id : cleanTeachers[0].id;
            setSelectedTeacherId(initialTeacherId);
          }
        } else {
          setTeachersList([]);
          setSelectedTeacherId(user?.id || '');
        }

      } catch (err: any) {
        if (controller.signal.aborted) return;
        setInitialError(err.response?.data?.message || 'Failed to initialize timetable view.');
      } finally {
        if (!controller.signal.aborted) setInitialLoading(false);
      }
    };

    init();
    return () => controller.abort();
  }, [user?.id, isDeputy, initialAttempt]);

  // Tab change handler
  const handleTabChange = (tab: 'class' | 'teacher') => {
    if (swapping) return;
    setActiveTab(tab);
    setSelectedSwapSlotA(null);
    setSwappingSlotB(null);
    setCompatibleSwapMap(new Map());
    swapCompatibilityCache.current.clear();
  };

  // Fetch real-time candidate compatibility when a slot is chosen for swap
  const fetchCompatibleSwaps = async (slotId: string) => {
    // 1. Instant cache hit: 0ms response time
    if (swapCompatibilityCache.current.has(slotId)) {
      setCompatibleSwapMap(swapCompatibilityCache.current.get(slotId)!);
      return;
    }

    try {
      setLoadingSwaps(true);
      const res = await apiClient.get(`/api/timetable/slots/${slotId}/compatible-swaps`);
      if (res.data?.data?.candidates) {
        const map = new Map<string, { status: string; reason: string; nonOverridable?: boolean }>();
        for (const c of res.data.data.candidates) {
          map.set(c.slotId, { status: c.status, reason: c.reason, nonOverridable: c.nonOverridable });
        }
        swapCompatibilityCache.current.set(slotId, map);
        setCompatibleSwapMap(map);
      }
    } catch (err: any) {
      console.error('Failed to fetch compatible swaps', err);
    } finally {
      setLoadingSwaps(false);
    }
  };

  // Load Timetable Data based on active tab and selected filter
  const fetchTimetableData = async (silent: boolean = false) => {
    scheduleRequest.current?.abort();
    const controller = new AbortController();
    scheduleRequest.current = controller;
    setScheduleError(null);
    if (!silent) { setSlotsList([]); setPeriodsGrid({}); }
    try {
      if (!silent) setLoading(true);

      if (activeTab === 'class') {
        if (!selectedClassId) {
          if (!silent) setLoading(false);
          return;
        }
        const res = await apiClient.get(
          `/api/timetable/classes/${selectedClassId}?academicYear=${academicYear}&term=${term}`,
          { signal: controller.signal }
        );
        if (controller.signal.aborted) return;
        if (res.data?.data) {
          const { periodsGrid, slots, config, academicYear: yr, term: t } = res.data.data;
          setPeriodsGrid(periodsGrid || {});
          setSlotsList(slots || []);
          setConfig(config);
          setIsMixedLevelSchedule(false);
          if (yr) setAcademicYear(yr);
          if (t) setTerm(t);
        }
      } else if (activeTab === 'teacher') {
        const teacherIdToUse = isDeputy ? selectedTeacherId : user?.id;
        if (!teacherIdToUse) {
          if (!silent) setLoading(false);
          return;
        }
        const res = await apiClient.get(
          `/api/timetable/teachers/${teacherIdToUse}?academicYear=${academicYear}&term=${term}`,
          { signal: controller.signal }
        );
        if (controller.signal.aborted) return;
        if (res.data?.data) {
          const {
            periodsGrid,
            slots,
            config,
            academicYear: yr,
            term: t,
            isMixedLevelSchedule: mixed,
          } = res.data.data;
          setPeriodsGrid(periodsGrid || {});
          setSlotsList(slots || []);
          setConfig(config);
          setIsMixedLevelSchedule(Boolean(mixed));
          if (yr) setAcademicYear(yr);
          if (t) setTerm(t);
        }
      }
    } catch (err: any) {
      if (controller.signal.aborted) return;
      setScheduleError(err.response?.data?.message || 'Failed to load timetable schedule');
    } finally {
      if (!controller.signal.aborted && !silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (!initialLoading && !initialError) {
      fetchTimetableData();
    }
    return () => scheduleRequest.current?.abort();
  }, [initialError, activeTab, selectedClassId, selectedTeacherId, academicYear, term, initialLoading]);

  // Slot click handler for manual swapping by Deputy
  const handleSlotClick = async (slot: any) => {
    if (!isDeputy) return;
    if (swapping) return; // Prevent clicking twice while a swap is already executing

    if (activeTab === 'teacher') {
      // Swapping across different classes is disabled to protect schedule integrity.
      // Safely navigate to that lesson's class timetable to reschedule!
      if (slot.classId) {
        swapCompatibilityCache.current.clear();
        setSelectedClassId(slot.classId);
        setActiveTab('class');
        setSelectedSwapSlotA(slot);
        fetchCompatibleSwaps(slot.id);
        toast.info(
          `Switched to ${slot.className} timetable. Select another period in this class to swap ${slot.subjectName}.`
        );
      }
      return;
    }

    // Active tab is 'class'
    if (!selectedSwapSlotA) {
      setSelectedSwapSlotA(slot);
      fetchCompatibleSwaps(slot.id);
      toast.info(
        `Selected ${slot.subjectName} (P${slot.periodIndex}, ${slot.dayOfWeek}). Green slots indicate safe compatible swaps.`
      );
    } else {
      if (selectedSwapSlotA.id === slot.id) {
        setSelectedSwapSlotA(null);
        setSwappingSlotB(null);
        setCompatibleSwapMap(new Map());
        return;
      }

      if (selectedSwapSlotA.classId !== slot.classId) {
        toast.warning('Swapping is strictly class-centric. Slots must belong to the same class.');
        return;
      }

      if (loadingSwaps) {
        toast.info('Evaluating swap compatibility, please wait a moment...');
        return;
      }

      const candidateInfo = compatibleSwapMap.get(slot.id);
      if (candidateInfo?.nonOverridable) {
        toast.error(candidateInfo.reason);
        return;
      }

      executeSwap(selectedSwapSlotA, slot, false);
    }
  };

  // Execute Swap API call with instant optimistic swap for single lessons (atomic refresh for doubles)
  const executeSwap = async (slotA: any, slotB: any, force: boolean = false) => {
    if (!slotA || !slotB) return;

    // Snapshot previous slotsList for instant rollback on error
    const previousSlotsList = [...slotsList];
    const isPairedDoubleSwap = Boolean(slotA.isDoubleLesson);

    try {
      setSwapping(true);
      setSwappingSlotB(slotB);

      const slotAId = slotA.id;
      const slotBId = slotB.id;

      // 1. OPTIMISTIC SWAP for single lessons only; paired double swaps refresh atomically from server
      if (!isPairedDoubleSwap) {
        const dayA = slotA.dayOfWeek;
        const periodA = slotA.periodIndex;
        const startA = slotA.startTime;
        const endA = slotA.endTime;
        const dayB = slotB.dayOfWeek;
        const periodB = slotB.periodIndex;
        const startB = slotB.startTime;
        const endB = slotB.endTime;

        setSlotsList((prev) =>
          prev.map((s) => {
            if (s.id === slotAId) {
              return { ...s, dayOfWeek: dayB, periodIndex: periodB, startTime: startB, endTime: endB };
            }
            if (s.id === slotBId) {
              return { ...s, dayOfWeek: dayA, periodIndex: periodA, startTime: startA, endTime: endA };
            }
            return s;
          })
        );
      }

      // Instantly clear swap selection and guide badges so UI feels completely resolved
      setSelectedSwapSlotA(null);
      setSwappingSlotB(null);
      setCompatibleSwapMap(new Map());
      swapCompatibilityCache.current.clear();
      setConflictModalData({ isOpen: false, message: '', slotA: null, slotB: null });

      // 2. Persist swap to backend
      const res = await apiClient.patch('/api/timetable/swap', {
        slotAId,
        slotBId,
        force,
      });

      toast.success(res.data?.message || 'Slots swapped successfully!');

      // 3. Silent background refresh without reloading or tearing down the table
      fetchTimetableData(true);
    } catch (err: any) {
      // Revert optimistic swap on error
      setSlotsList(previousSlotsList);

      if (err.response?.status === 409 && err.response?.data?.hasConflict) {
        setConflictModalData({
          isOpen: true,
          message: err.response.data.message,
          slotA,
          slotB,
        });
      } else {
        toast.error(err.response?.data?.message || 'Failed to swap slots');
      }
    } finally {
      setSwapping(false);
      setSwappingSlotB(null);
    }
  };

  // Detect when persisted slots no longer match the current configured bell grid (saved settings without regenerating)
  const staleScheduleInfo = useMemo(() => {
    if (slotsList.length === 0 || Object.keys(periodsGrid).length === 0) {
      return { hasStale: false, hiddenCount: 0, timeMismatchCount: 0 };
    }
    let hiddenCount = 0;
    let timeMismatchCount = 0;
    for (const s of slotsList) {
      const daySlots = periodsGrid[s.dayOfWeek] || [];
      const matchingDef = daySlots.find((p: any) => !p.isBreak && p.periodIndex === s.periodIndex);
      if (!matchingDef) {
        hiddenCount++;
      } else if (
        (s.startTime && s.startTime !== matchingDef.startTime) ||
        (s.endTime && s.endTime !== matchingDef.endTime)
      ) {
        timeMismatchCount++;
      }
    }
    return {
      hasStale: hiddenCount > 0 || timeMismatchCount > 0,
      hiddenCount,
      timeMismatchCount,
    };
  }, [slotsList, periodsGrid]);

  // Quick lookup map: "DAY_PERIODINDEX" -> Slot
  const singleViewSlotsMap = useMemo(() => {
    const map = new Map<string, any>();
    slotsList.forEach((s) => {
      map.set(`${s.dayOfWeek}_${s.periodIndex}`, s);
    });
    return map;
  }, [slotsList]);

  // Timeline Column Headers (calculated from Monday or day with most periods)
  const timelineColumns = useMemo(() => {
    const mondaySlots = periodsGrid['MONDAY'] || [];
    if (mondaySlots.length > 0) return mondaySlots;

    const allDays = Object.values(periodsGrid);
    if (allDays.length === 0) return [];
    return allDays.reduce((max, cur) => (cur.length > max.length ? cur : max), []);
  }, [periodsGrid]);

  // Dynamic active school days from config (Monday–Friday)
  const activeDays = useMemo(() => {
    const configured: string[] =
      Array.isArray(config?.schoolDays) && config.schoolDays.length > 0
        ? config.schoolDays.map((d: string) => d.toUpperCase())
        : ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'];
    return TIMETABLE_DAYS.filter((d) => configured.includes(d.id));
  }, [config?.schoolDays]);

  // Lookup map of reserved co-curricular activities for the currently viewed class
  const classCoCurricularMap = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    if (activeTab !== 'class' || !selectedClassId || !Array.isArray(config?.coCurriculars)) {
      return map;
    }
    for (const cc of config.coCurriculars) {
      if (!cc || !Array.isArray(cc.classIds) || !cc.classIds.includes(selectedClassId)) continue;
      for (const dayUpper of getCoCurricularDays(cc)) {
        map.set(`${dayUpper}_${Number(cc.periodIndex)}`, {
          id: cc.id || `${dayUpper}_${cc.periodIndex}`,
          name: cc.name || 'Co-Curricular',
        });
      }
    }
    return map;
  }, [activeTab, selectedClassId, config?.coCurriculars]);

  const activeClassName =
    classesList.find((c) => c.id === selectedClassId)?.name || 'Class Timetable';

  const activeTeacherName = isHeadTeacher && !isDeputy
    ? `${user?.firstName || 'Head Teacher'} ${user?.lastName || ''}`.trim()
    : teachersList.find((t) => t.id === (isDeputy ? selectedTeacherId : user?.id))
    ? `${teachersList.find((t) => t.id === (isDeputy ? selectedTeacherId : user?.id))?.firstName} ${
        teachersList.find((t) => t.id === (isDeputy ? selectedTeacherId : user?.id))?.lastName
      }`.trim()
    : !isDeputy && user?.firstName
    ? `${user.firstName} ${user.lastName || ''}`.trim()
    : 'Teacher Schedule';

  if (initialError && !initialLoading) return <RequestError message={initialError} onRetry={() => setInitialAttempt(value => value + 1)} />;

  return (
    <PageLoadingWrapper
      isLoading={initialLoading}
      title={isDeputy ? 'School Timetable Management' : 'My Timetable'}
      subtitle="Compiling teaching periods, room allocations, and weekly schedules..."
      icon={Calendar}
    >
      {isDeputy && allocationsStatus && !allocationsStatus.isReady ? (
      <div className="workspace-page max-w-5xl mx-auto">
        <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-[#0c182d] p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 pb-6 border-b border-amber-200/80 dark:border-amber-900/40">
            <div className="w-14 h-14 rounded-lg bg-amber-100 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-800 flex items-center justify-center text-amber-700 dark:text-amber-400 shrink-0">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-slate-100">
                Class & Subject Allocations Required
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
                Before generating the school timetable, every subject in Grades 4 through 9 must have an assigned teacher.
              </p>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="workspace-panel border-amber-100">
              <span className="text-xs font-semibold text-slate-500">Allocation Progress:</span>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-black text-amber-700 dark:text-amber-400">
                  {allocationsStatus.totalAllocated}
                </span>
                <span className="text-xs text-slate-400">/ {allocationsStatus.totalRequired} subjects assigned</span>
              </div>
              <div className="w-full bg-slate-100 dark:bg-slate-800 h-2 rounded-full mt-3 overflow-hidden">
                <div
                  className="bg-amber-500 h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${Math.round((allocationsStatus.totalAllocated / (allocationsStatus.totalRequired || 1)) * 100)}%`,
                  }}
                />
              </div>
            </div>

            <div className="workspace-panel border-amber-100 flex flex-col justify-center">
              <span className="text-xs font-semibold text-slate-500">Next Step:</span>
              <p className="text-xs text-slate-700 dark:text-slate-300 mt-1 leading-relaxed">
                Complete teacher assignments in the Teacher Allocations module to enable automatic schedule generation.
              </p>
              <button
                type="button"
                onClick={() => navigate('/allocations')}
                className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer w-fit"
              >
                Go to Teacher Allocations
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {allocationsStatus.missing?.length > 0 && (
            <div className="mt-6">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-2.5">
                Subjects Awaiting Teacher Allocation ({allocationsStatus.missing.length})
              </h4>
              <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#091326] divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {allocationsStatus.missing.map((item, idx) => (
                  <div key={idx} className="p-2.5 flex items-center justify-between">
                    <span className="font-bold text-slate-800 dark:text-slate-200">{item.className}</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {item.subjectName} ({item.subjectCode})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {allocationsStatus.unqualified && allocationsStatus.unqualified.length > 0 && (
            <div className="mt-6">
              <h4 className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-2.5 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                Uncertified Teacher Allocations ({allocationsStatus.unqualified.length})
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                The following subject allocations must be assigned to teachers certified for these subjects before timetable generation:
              </p>
              <div className="max-h-56 overflow-y-auto rounded-xl border border-amber-200 dark:border-amber-900/60 bg-white dark:bg-[#091326] divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {allocationsStatus.unqualified.map((item, idx) => (
                  <div key={idx} className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                    <div>
                      <span className="font-bold text-slate-800 dark:text-slate-200">{item.className}</span>
                      <span className="text-slate-500 dark:text-slate-400 ml-2">
                        {item.subjectName} ({item.subjectCode})
                      </span>
                    </div>
                    <span className="font-semibold text-amber-700 dark:text-amber-400 text-[11px]">
                      Assigned to: {item.teacherName} (Uncertified)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    ) : (
      <div className="workspace-page">
      {/* Top Banner & Header Bar */}
      <WorkspaceHeader icon={Calendar} title={isDeputy ? 'School Timetable' : 'My Timetable'} description={`Academic year ${academicYear} · Term ${term}`}>
{/* Global Action Buttons */}
        <div className="flex flex-wrap items-center gap-2.5">
          {isDeputy && (
            <button
              type="button"
              onClick={() => setIsWizardOpen(true)}
              className="px-3.5 py-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-sky-800 dark:text-sky-200 text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer shadow-xs"
            >
              <Settings className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              Edit Schedule Settings
            </button>
          )}

          {isDeputy && lastTeacherSummaries.length > 0 && (
            <button
              type="button"
              onClick={() => setIsLoadSummaryOpen(true)}
              className="px-3.5 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-indigo-800 dark:text-indigo-200 text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer shadow-xs"
            >
              <BarChart3 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              Load Summary
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsPrintOpen(true)}
            disabled={loading || Boolean(scheduleError) || !Object.keys(periodsGrid).length}
            className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b172e] hover:bg-slate-50 dark:hover:bg-[#112038] text-slate-700 dark:text-slate-300 text-xs font-bold flex items-center gap-2 shadow-xs transition-colors cursor-pointer"
          >
            <Printer className="w-4 h-4 text-slate-500" />
            A4 Print Preview
          </button>
        </div>
      </WorkspaceHeader>

      {/* Navigation Tabs Bar: Only Class Timetables & Teachers Timetables (Master removed) */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        {!isDeputy ? (
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200 font-bold text-xs">
            <UserCheck className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>Personal Teaching Schedule</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-[#091326] rounded-lg w-fit">
            <button
              type="button"
              disabled={swapping}
              onClick={() => handleTabChange('class')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                swapping ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
              }  ${
                activeTab === 'class'
                  ? 'bg-white dark:bg-sky-600 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              } `}
            >
              Class Timetables
            </button>

            <button
              type="button"
              disabled={swapping}
              onClick={() => handleTabChange('teacher')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                swapping ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
              }  ${
                activeTab === 'teacher'
                  ? 'bg-white dark:bg-sky-600 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              } `}
            >
              Teachers Timetables
            </button>
          </div>
        )}

        {/* Dynamic Filters depending on active tab */}
        <div className="flex flex-wrap items-center gap-3">
          {activeTab === 'class' && isDeputy && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500">Select Grade:</span>
              <GradeSelectDropdown
                classes={classesList}
                selectedId={selectedClassId}
                onSelect={(id) => {
                  if (swapping) return;
                  setSelectedClassId(id);
                  setSelectedSwapSlotA(null);
                  setSwappingSlotB(null);
                  setCompatibleSwapMap(new Map());
                  swapCompatibilityCache.current.clear();
                }}
              />
            </div>
          )}

          {activeTab === 'teacher' && isDeputy && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500">Select Teacher:</span>
              <TeacherSelectDropdown
                teachers={teachersList}
                selectedId={selectedTeacherId}
                onSelect={(id) => {
                  if (swapping) return;
                  setSelectedTeacherId(id);
                  setSelectedSwapSlotA(null);
                  setSwappingSlotB(null);
                  setCompatibleSwapMap(new Map());
                  swapCompatibilityCache.current.clear();
                }}
              />
            </div>
          )}

          {activeTab === 'teacher' && isDeputy && (
            <div className="flex items-center gap-1.5 text-[11px] text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200/80 dark:border-sky-800/80 px-2.5 py-1 rounded-xl">
              <Info className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span>Click any lesson to switch to its class timetable and reschedule.</span>
            </div>
          )}
        </div>
      </div>

      {/* Swapping Active Instruction Banner */}
      {selectedSwapSlotA && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className={`p-3.5 rounded-lg border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs shadow-xs transition-all ${
            swapping
              ? 'bg-sky-100/90 dark:bg-sky-950/80 border-sky-300 dark:border-sky-700 text-sky-950 dark:text-sky-100'
              : 'bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'
          } `}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              {swapping ? (
                <>
                  <Loader2 className="w-4 h-4 text-sky-600 dark:text-sky-400 animate-spin shrink-0" />
                  <span>
                    <strong>Swapping Lessons:</strong> Rescheduling{' '}
                    <span className="font-bold underline">{selectedSwapSlotA.subjectName}</span>{' '}
                    with{' '}
                    <span className="font-bold underline">
                      {swappingSlotB?.subjectName || 'the selected slot'}
                    </span>
                    ... Please wait.
                  </span>
                </>
              ) : (
                <>
                  <ArrowRightLeft className="w-4 h-4 text-sky-600 animate-pulse shrink-0" />
                  <span>
                    <strong>Swap Mode Active:</strong> Selected{' '}
                    <span className="font-bold underline">{selectedSwapSlotA.subjectName}</span> (Period{' '}
                    {selectedSwapSlotA.periodIndex}, {selectedSwapSlotA.dayOfWeek}
                    {selectedSwapSlotA.className ? ` • ${selectedSwapSlotA.className}` : ''}).{' '}
                    {selectedSwapSlotA.isDoubleLesson
                      ? 'Double lesson selected — both periods will move together.'
                      : 'Click another slot in this class to swap positions.'}
                  </span>
                </>
              )}
            </div>
            {!swapping && (
              <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-[11px] text-slate-600 dark:text-slate-400 pl-6">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block shrink-0 shadow-xs" />
                  <strong className="text-emerald-700 dark:text-emerald-400">Green:</strong> Safe swap
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block shrink-0 shadow-xs" />
                  <strong className="text-amber-700 dark:text-amber-400">Amber:</strong> Soft warning (check consecutive/duplicates)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block shrink-0 shadow-xs" />
                  <strong className="text-rose-700 dark:text-rose-400">Red:</strong> Blocked / collision
                </span>
                {loadingSwaps && (
                  <span className="text-sky-600 dark:text-sky-400 italic">
                    Analyzing teacher schedules...
                  </span>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={swapping}
            onClick={() => {
              if (swapping) return;
              setSelectedSwapSlotA(null);
              setSwappingSlotB(null);
              setCompatibleSwapMap(new Map());
            }}
            className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#0b172e] border border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-300 font-bold hover:bg-sky-100 transition-colors cursor-pointer shrink-0 shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Cancel Selection
          </button>
        </motion.div>
      )}

      {/* MAIN TIMETABLE VIEW */}
      {scheduleError ? <RequestError message={scheduleError} onRetry={() => fetchTimetableData()} /> : loading ? (
        <ContentSkeleton layout="timetable" rows={4}/>
      ) : slotsList.length === 0 ? (
        /* Empty State / First-Time Deputy Onboarding */
        <div className="py-16 text-center p-8 rounded-lg border border-dashed border-slate-300 dark:border-slate-800 bg-slate-50/50 dark:bg-[#091326] max-w-2xl mx-auto">
          <div className="w-14 h-14 rounded-lg bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 flex items-center justify-center text-sky-600 dark:text-sky-400 mx-auto mb-4">
            <Sparkles className="w-7 h-7" />
          </div>
          <h3 className="text-lg font-bold text-slate-800 dark:text-slate-200 mb-1">
            Configure School Timetable Schedule
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mb-6 leading-relaxed">
            Wait for the timetable for Academic Year {academicYear}, Term {term} to be configured by the Deputy Head Teacher. You will receive a notification once it is published.
          </p>
          {isDeputy && (
            <button
              type="button"
              onClick={() => setIsWizardOpen(true)}
              className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs inline-flex items-center gap-2 shadow-xs transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              Launch Setup Wizard
            </button>
          )}
        </div>
      ) : (
        /* CLASSIC TIMETABLE GRID: Columns = Periods/Time, Rows = Days of the Week */
        <div className="space-y-4 min-w-0">
          {/* Subheader info badge */}
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0b172e] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-slate-800 dark:text-slate-200">
                {activeTab === 'class' ? `Class Schedule: ${activeClassName}` : `Teacher Schedule: ${activeTeacherName}`}
              </span>
              {activeTab === 'class' && config?.levelSchedules?.useLevelSpecificDurations && (() => {
                const activeCls = classesList.find((c) => c.id === selectedClassId);
                const lvl = activeCls?.levelCategory;
                const dur =
                  lvl === 'UPPER_PRIMARY'
                    ? config.levelSchedules.UPPER_PRIMARY?.lessonDurationMinutes
                    : lvl === 'JUNIOR'
                    ? config.levelSchedules.JUNIOR?.lessonDurationMinutes
                    : config.lessonDurationMinutes;
                return dur ? (
                  <span className="px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 font-semibold text-[10px]">
                    {dur} min periods
                  </span>
                ) : null;
              })()}
              {activeTab === 'teacher' && isMixedLevelSchedule && (
                <span className="px-2 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300 font-semibold text-[10px]">
                  Chronological timeline (Upper Primary & Junior School bell lengths)
                </span>
              )}
            </div>
            <span className="text-slate-500 dark:text-slate-400">
              {slotsList.length} teaching lessons assigned
            </span>
          </div>

          {staleScheduleInfo.hasStale && !(activeTab === 'teacher' && isMixedLevelSchedule) && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>
                Timetable settings changed since this schedule was generated — regenerate to apply the updated bell times.
                {staleScheduleInfo.hiddenCount > 0
                  ? ` (${staleScheduleInfo.hiddenCount} scheduled lesson${staleScheduleInfo.hiddenCount === 1 ? ' is' : 's are'} beyond the updated daily period count and hidden from the grid.)`
                  : ''}
              </span>
            </div>
          )}

          {activeTab === 'teacher' && isMixedLevelSchedule ? (
            /* Chronological Daily Timeline for teachers spanning different per-level lesson durations */
            <div className="space-y-3">
              {activeDays.map((dayObj) => {
                const dayLessons = slotsList
                  .filter((s) => s.dayOfWeek === dayObj.id)
                  .map((s) => ({ kind: 'lesson' as const, startTime: s.startTime, endTime: s.endTime, slot: s }));
                const dayBreaks = (periodsGrid[dayObj.id] || [])
                  .filter((p) => p.isBreak)
                  .map((b) => ({ kind: 'break' as const, startTime: b.startTime, endTime: b.endTime, breakName: b.breakName }));
                const timeline = [...dayLessons, ...dayBreaks].sort((a, b) =>
                  a.startTime.localeCompare(b.startTime)
                );
                return (
                  <div
                    key={dayObj.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#091326] overflow-hidden shadow-xs"
                  >
                    <div className="px-4 py-2 bg-slate-100/80 dark:bg-[#0b172e] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                      <span className="font-black uppercase tracking-wider text-slate-900 dark:text-slate-100">
                        {dayObj.label}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {dayLessons.length} lesson{dayLessons.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    {dayLessons.length === 0 ? (
                      <div className="p-4 text-xs text-slate-400 italic">No lessons scheduled on {dayObj.label}.</div>
                    ) : (
                      <div className="p-3 flex flex-wrap gap-2.5">
                        {timeline.map((entry, idx) =>
                          entry.kind === 'break' ? (
                            <div
                              key={`b-${idx}`}
                              className="px-3 py-2 rounded-xl border border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 text-amber-800 dark:text-amber-300 text-[10px] flex flex-col justify-center min-w-[110px]"
                            >
                              <span className="font-bold uppercase tracking-wider">{entry.breakName}</span>
                              <span className="font-mono opacity-80 mt-0.5">
                                {entry.startTime} – {entry.endTime}
                              </span>
                            </div>
                          ) : (
                            <div
                              key={entry.slot.id}
                              onClick={() => handleSlotClick(entry.slot)}
                              className={`p-3 rounded-xl border min-w-[165px] flex flex-col justify-between gap-1.5 ${
                                isDeputy ? 'cursor-pointer hover:shadow-xs hover:scale-[1.01] transition-all' : ''
                              } ${getSubjectBadgeColor(entry.slot.subjectCode || entry.slot.subjectName)}`}
                              title={
                                isDeputy
                                  ? `Click to reschedule ${entry.slot.subjectName} in ${entry.slot.className} timetable`
                                  : `${entry.slot.subjectName} (${entry.slot.className})`
                              }
                            >
                              <div className="flex items-center justify-between gap-2 text-[10px] font-mono font-bold opacity-85">
                                <span>
                                  {entry.startTime} – {entry.endTime}
                                </span>
                                {entry.slot.isDoubleLesson && (
                                  <span className="px-1.5 py-0.2 rounded bg-white/70 dark:bg-black/40 text-[9px]">
                                    Dbl {entry.slot.doubleLessonPart ? `${entry.slot.doubleLessonPart}/2` : ''}
                                  </span>
                                )}
                              </div>
                              <div className="font-black text-xs leading-tight">{entry.slot.subjectName}</div>
                              <div className="flex items-center justify-between gap-1 text-[10px] font-semibold opacity-85">
                                <span>{entry.slot.className}</span>
                                <span className="text-[9px] px-1.5 py-0.2 rounded bg-white/60 dark:bg-black/30">
                                  {entry.slot.classLevelCategory === 'UPPER_PRIMARY'
                                    ? 'Upper Primary'
                                    : entry.slot.classLevelCategory === 'JUNIOR'
                                    ? 'Junior'
                                    : ''}
                                </span>
                              </div>
                            </div>
                          )
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#091326] shadow-xs overflow-hidden">
            <div className="overflow-x-auto max-w-full overscroll-x-contain workspace-table-scroll" role="region" aria-label="Scrollable table" tabIndex={0}>
              <table className="w-full border-collapse text-xs min-w-[900px]">
                {/* TABLE HEADER: Periods & Times as Columns */}
                <thead>
                  <tr className="bg-slate-100/80 dark:bg-[#0b172e] border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
                    <th className="p-3 text-left font-black w-24 shrink-0 border-r border-slate-200 dark:border-slate-800 sticky left-0 bg-slate-100 dark:bg-[#0b172e] z-10 shadow-xs">
                      Day
                    </th>
                    {timelineColumns.map((col, idx) => (
                      <th
                        key={idx}
                        className={`p-2.5 text-center font-bold border-r border-slate-200 dark:border-slate-800 last:border-r-0 ${
                          col.isBreak
                            ? 'bg-amber-100/70 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 min-w-[100px]'
                            : 'min-w-[130px]'
                        } `}
                      >
                        {col.isBreak ? (
                          <div>
                            <span className="block text-[11px] font-bold uppercase tracking-wider">{col.breakName}</span>
                            <span className="text-[10px] font-normal text-amber-700/80 dark:text-amber-400/80 font-mono mt-0.5 block">
                              {col.startTime} – {col.endTime}
                            </span>
                          </div>
                        ) : (
                          <div>
                            <span className="font-black text-slate-900 dark:text-slate-100">Period {col.periodIndex}</span>
                            <span className="block text-[10px] font-normal text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                              {col.startTime} – {col.endTime}
                            </span>
                          </div>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>

                {/* TABLE BODY: Days of the Week as Rows */}
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeDays.map((dayObj) => {
                    const daySlots = periodsGrid[dayObj.id] || [];
                    if (daySlots.length === 0) return null;

                    return (
                      <tr key={dayObj.id} className="hover:bg-slate-50/40 dark:hover:bg-[#0b172e]/40 transition-colors">
                        {/* Day Title (Sticky column) */}
                        <td className="p-3 font-bold text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-[#091326] border-r border-slate-200 dark:border-slate-800 sticky left-0 z-10 shadow-xs align-middle">
                          <div className="flex flex-col">
                            <span className="font-black text-xs uppercase tracking-wider text-slate-900 dark:text-slate-100">
                              {dayObj.label}
                            </span>
                            <span className="text-[10px] text-slate-400 font-medium mt-0.5">
                              {slotsList.filter((s) => s.dayOfWeek === dayObj.id).length} lessons
                            </span>
                          </div>
                        </td>

                        {/* Period & Break Cells for this day */}
                        {timelineColumns.map((colDef, colIdx) => {
                          const slotDef = colDef.isBreak
                            ? daySlots.find(
                                (s) =>
                                  s.isBreak &&
                                  (s.startTime === colDef.startTime ||
                                    s.breakName === colDef.breakName)
                              )
                            : daySlots.find(
                                (s) => !s.isBreak && s.periodIndex === colDef.periodIndex
                              );

                          // Case 1: Slot does not exist on this day (e.g. Friday early dismissal or break not on this day)
                          if (!slotDef) {
                            if (colDef.isBreak) {
                              return (
                                <td
                                  key={colIdx}
                                  className="p-2 border-r border-slate-200 dark:border-slate-800 last:border-r-0 bg-slate-50/30 dark:bg-[#070e1c] text-center text-slate-300 dark:text-slate-700 text-xs align-middle"
                                >
                                  —
                                </td>
                              );
                            }
                            return (
                              <td
                                key={colIdx}
                                className="p-2 border-r border-slate-200 dark:border-slate-800 last:border-r-0 bg-slate-50/50 dark:bg-[#070e1c] text-center text-slate-400 dark:text-slate-600 text-[10px] italic align-middle"
                              >
                                {dayObj.id === 'FRIDAY' ? 'Friday Dismissal' : 'Early Dismissal'}
                              </td>
                            );
                          }

                          // Case 2: Break interval (Tea break, Lunch, Friday Jumuaa)
                          if (slotDef.isBreak) {
                            return (
                              <td
                                key={colIdx}
                                className="p-2 border-r border-slate-200 dark:border-slate-800 last:border-r-0 bg-amber-50/40 dark:bg-amber-950/20 text-center align-middle"
                              >
                                <div className="flex flex-col items-center justify-center py-1.5 px-1 text-amber-800 dark:text-amber-300">
                                  <span className="text-[10px] font-bold uppercase tracking-wider line-clamp-1">
                                    {slotDef.breakName}
                                  </span>
                                  <span className="text-[9px] text-amber-600/80 dark:text-amber-400/80 font-mono mt-0.5">
                                    {slotDef.startTime} – {slotDef.endTime}
                                  </span>
                                </div>
                              </td>
                            );
                          }

                          // Case 3: Teaching period
                          const lesson = singleViewSlotsMap.get(`${dayObj.id}_${slotDef.periodIndex}`);
                          const isSelected = selectedSwapSlotA?.id === lesson?.id;
                          const isSwappingTarget = swappingSlotB?.id === lesson?.id;
                          const swapInfo = lesson ? compatibleSwapMap.get(lesson.id) : undefined;
                          const isCompatible = swapInfo?.status === 'COMPATIBLE';
                          const isWarning = swapInfo?.status === 'WARNING';
                          const isConflict = swapInfo?.status === 'CONFLICT';
                          const isLessonTimeMismatch = Boolean(
                            lesson &&
                              ((lesson.startTime && lesson.startTime !== slotDef.startTime) ||
                                (lesson.endTime && lesson.endTime !== slotDef.endTime))
                          );
                          const isShiftedTime =
                            slotDef.startTime !== colDef.startTime ||
                            slotDef.endTime !== colDef.endTime ||
                            isLessonTimeMismatch;
                          const displayStartTime = lesson?.startTime || slotDef.startTime;
                          const displayEndTime = lesson?.endTime || slotDef.endTime;

                          return (
                            <td
                              key={colIdx}
                              className={`p-1.5 border-r border-slate-200 dark:border-slate-800 last:border-r-0 align-middle transition-colors ${
                                isSelected || isSwappingTarget ? 'bg-sky-100/80 dark:bg-sky-950/80' : ''
                              } `}
                            >
                              {lesson ? (
                                <div
                                  onClick={() => {
                                    if (swapping) return;
                                    handleSlotClick(lesson);
                                  }}
                                  className={`p-2.5 rounded-xl border flex flex-col justify-between min-h-[72px] transition-all relative ${
                                    isDeputy
                                      ? swapping
                                        ? 'cursor-wait'
                                        : 'cursor-pointer hover:shadow-xs hover:scale-[1.01]'
                                      : ''
                                  }  ${getSubjectBadgeColor(
                                    lesson.subjectCode || lesson.subjectName
                                  )}  ${
                                    isSwappingTarget
                                      ? 'ring-2 ring-sky-500 shadow-md scale-[1.02] bg-sky-100/70 dark:bg-sky-950/70 animate-pulse'
                                      : isSelected
                                      ? `ring-2 ring-sky-500 shadow-md scale-[1.02] ${swapping ? 'animate-pulse' : ''}`
                                      : swapping
                                      ? 'opacity-40 pointer-events-none'
                                      : selectedSwapSlotA && activeTab === 'class'
                                      ? isCompatible
                                        ? 'ring-2 ring-emerald-500 shadow-md bg-emerald-50/40 dark:bg-emerald-950/30 hover:ring-emerald-400'
                                        : isWarning
                                        ? 'ring-2 ring-amber-400 shadow-sm bg-amber-50/40 dark:bg-amber-950/20 hover:ring-amber-300'
                                        : isConflict
                                        ? 'ring-1 ring-rose-400/80 opacity-65 hover:opacity-100'
                                        : loadingSwaps
                                        ? 'opacity-80 animate-pulse cursor-wait'
                                        : ''
                                      : ''
                                  } `}
                                  title={
                                    isDeputy
                                      ? swapping
                                        ? isSelected || isSwappingTarget
                                          ? `Swapping ${lesson.subjectName}... Please wait.`
                                          : 'Timetable swap in progress...'
                                        : activeTab === 'teacher'
                                        ? `Click to reschedule ${lesson.subjectName} in ${lesson.className} timetable`
                                        : selectedSwapSlotA
                                        ? isSelected
                                          ? 'Currently selected for swapping (click to cancel)'
                                          : isCompatible
                                          ? swapInfo?.reason || 'Safe swap: Both teachers free. Click to swap positions.'
                                          : isWarning
                                          ? `Caution: ${swapInfo?.reason || 'Soft constraint warning.'}`
                                          : isConflict
                                          ? `${swapInfo?.nonOverridable ? 'Blocked: ' : 'Collision: '}${swapInfo?.reason || 'Teacher busy'}`
                                          : loadingSwaps
                                          ? 'Evaluating teacher collision safety...'
                                          : `Click to swap with ${selectedSwapSlotA.subjectName}`
                                        : `Click to select ${lesson.subjectName} (P${lesson.periodIndex}, ${dayObj.label}) for swapping`
                                      : `${lesson.subjectName}`
                                  }
                                >
                                  <div>
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="font-black text-xs leading-tight truncate">
                                        {lesson.subjectName}
                                      </span>
                                      {isSwappingTarget ? (
                                        <span className="px-1.5 py-0.2 rounded font-black text-[8px] bg-sky-600 text-white shrink-0 shadow-xs uppercase flex items-center gap-1">
                                          <Loader2 className="w-2.5 h-2.5 animate-spin" /> Swapping...
                                        </span>
                                      ) : isSelected ? (
                                        swapping ? (
                                          <span className="px-1.5 py-0.2 rounded font-black text-[8px] bg-sky-600 text-white shrink-0 shadow-xs uppercase flex items-center gap-1">
                                            <Loader2 className="w-2.5 h-2.5 animate-spin" /> Swapping...
                                          </span>
                                        ) : (
                                          <span className="px-1.5 py-0.2 rounded font-black text-[8px] bg-sky-600 text-white shrink-0 shadow-xs uppercase">
                                            Selected
                                          </span>
                                        )
                                      ) : swapping ? null : selectedSwapSlotA && activeTab === 'class' ? (
                                        isCompatible ? (
                                          <span className="px-1.5 py-0.2 rounded font-black text-[8px] bg-emerald-600 text-white shrink-0 shadow-xs uppercase flex items-center gap-0.5">
                                            <Check className="w-2.5 h-2.5" /> Safe
                                          </span>
                                        ) : isWarning ? (
                                          <span className="px-1.5 py-0.2 rounded font-black text-[8px] bg-amber-500 text-white shrink-0 shadow-xs uppercase flex items-center gap-0.5">
                                            <AlertTriangle className="w-2.5 h-2.5" /> Caution
                                          </span>
                                        ) : isConflict ? (
                                          <span className="px-1.5 py-0.2 rounded font-black text-[8px] bg-rose-600 text-white shrink-0 shadow-xs uppercase flex items-center gap-0.5">
                                            <AlertTriangle className="w-2.5 h-2.5" /> {swapInfo?.nonOverridable ? 'Locked' : 'Clash'}
                                          </span>
                                        ) : loadingSwaps ? (
                                          <span className="px-1.5 py-0.2 rounded font-bold text-[8px] bg-slate-300/80 dark:bg-slate-700 text-slate-700 dark:text-slate-300 shrink-0 shadow-xs uppercase animate-pulse">
                                            Checking...
                                          </span>
                                        ) : null
                                      ) : activeTab === 'teacher' && isDeputy ? (
                                        <ArrowRight className="w-3 h-3 text-slate-400 opacity-60 hover:opacity-100 shrink-0" />
                                      ) : null}
                                    </div>

                                    <div className="text-[10px] opacity-80 truncate mt-0.5 font-semibold">
                                      {activeTab === 'teacher'
                                        ? lesson.className
                                        : `${lesson.teacherFirstName || ''} ${lesson.teacherLastName || ''}`}
                                    </div>
                                  </div>

                                  <div className="flex items-center justify-between mt-1 text-[9px] gap-1">
                                    {lesson.isDoubleLesson ? (
                                      <span className="px-1.5 py-0.2 rounded font-bold bg-white/70 dark:bg-black/40 text-[9px]">
                                        Double {lesson.doubleLessonPart ? `(${lesson.doubleLessonPart}/2)` : ''}
                                      </span>
                                    ) : (
                                      <span />
                                    )}
                                      <span
                                        className={`font-mono ${
                                          isShiftedTime
                                            ? 'px-1 py-0.2 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 font-bold'
                                            : 'opacity-70'
                                        }`}
                                        title={
                                          isLessonTimeMismatch
                                            ? `Saved lesson time (${displayStartTime}–${displayEndTime}) differs from current bell setting (${slotDef.startTime}–${slotDef.endTime})`
                                            : isShiftedTime
                                            ? `Actual ${dayObj.label} time differs from regular header (${colDef.startTime}–${colDef.endTime})`
                                            : undefined
                                        }
                                      >
                                        {isShiftedTime
                                          ? `${displayStartTime}–${displayEndTime}`
                                          : displayStartTime}
                                      </span>
                                  </div>
                                </div>
                              ) : (() => {
                                const coCurr = classCoCurricularMap.get(`${dayObj.id}_${slotDef.periodIndex}`);
                                if (coCurr) {
                                  return (
                                    <div
                                      className="p-2.5 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 flex flex-col justify-between min-h-[72px]"
                                      title={`Reserved co-curricular slot: ${coCurr.name}`}
                                    >
                                      <span className="font-black text-xs leading-tight">
                                        {coCurr.name}
                                      </span>
                                      <div className="flex items-center justify-between gap-1 mt-1 text-[9px]">
                                        <span className="px-1.5 py-0.2 rounded font-bold bg-indigo-100 dark:bg-indigo-900/70 text-indigo-700 dark:text-indigo-300">
                                          Co-Curricular
                                        </span>
                                        <span className="font-mono opacity-75">
                                          {isShiftedTime
                                            ? `${slotDef.startTime}–${slotDef.endTime}`
                                            : slotDef.startTime}
                                        </span>
                                      </div>
                                    </div>
                                  );
                                }
                                return (
                                  <div className="p-2 text-center text-slate-300 dark:text-slate-700 text-[10px] italic">
                                    Free
                                  </div>
                                );
                              })()}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          )}
        </div>
      )}

      {/* CONFIGURATION WIZARD MODAL (Deputy Only) */}
      <TimetableWizardModal
        isOpen={isWizardOpen}
        onClose={() => setIsWizardOpen(false)}
        onGenerated={(result) => {
          if (Array.isArray(result?.teacherSummaries)) {
            setLastTeacherSummaries(result.teacherSummaries);
          }
          apiClient.get('/api/timetable/status').then((res) => {
            if (res.data?.data) setAllocationsStatus(res.data.data);
          }).catch(() => {});
          fetchTimetableData();
        }}
        academicYear={academicYear}
        term={term}
      />

      {/* TEACHER LOAD & FAIRNESS SUMMARY MODAL */}
      <AnimatePresence>
        {isLoadSummaryOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsLoadSummaryOpen(false)}
              className="fixed inset-0 bg-slate-900/60 dark:bg-black/75 backdrop-blur-xs"
            />
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="relative w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl bg-white dark:bg-[#0c182d] border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden z-10"
            >
              <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    Teacher Load & Fairness Summary
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Distribution from the latest timetable generation (Term {term}, {academicYear})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsLoadSummaryOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="overflow-auto p-4">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3 font-bold">Teacher</th>
                      <th className="py-2 px-2 font-bold text-center">Lessons</th>
                      <th className="py-2 px-2 font-bold text-center">Free</th>
                      <th className="py-2 px-2 font-bold text-center">Early</th>
                      <th className="py-2 px-2 font-bold text-center">Mid</th>
                      <th className="py-2 px-2 font-bold text-center">Afternoon</th>
                      <th className="py-2 pl-2 font-bold text-center">Max Consec</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {lastTeacherSummaries.map((ts) => (
                      <tr key={ts.teacherId} className="hover:bg-slate-50 dark:hover:bg-[#0b172e]">
                        <td className="py-2 pr-3 font-semibold text-slate-800 dark:text-slate-200">{ts.teacherName}</td>
                        <td className="py-2 px-2 text-center font-bold text-sky-700 dark:text-sky-400">{ts.totalLessons}</td>
                        <td className="py-2 px-2 text-center text-slate-600 dark:text-slate-400">{ts.freePeriods ?? '—'}</td>
                        <td className="py-2 px-2 text-center text-slate-600 dark:text-slate-400">{ts.earlyMorning}</td>
                        <td className="py-2 px-2 text-center text-slate-600 dark:text-slate-400">{ts.midMorning}</td>
                        <td className="py-2 px-2 text-center text-slate-600 dark:text-slate-400">{ts.afternoon}</td>
                        <td className="py-2 pl-2 text-center font-semibold text-slate-700 dark:text-slate-300">{ts.maxConsecutiveExperienced}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* OFFICIAL PRINT MODAL */}
      <TimetablePrintModal
        isOpen={isPrintOpen}
        onClose={() => setIsPrintOpen(false)}
        title={
          activeTab === 'class'
            ? `Class Timetable: ${activeClassName}`
            : `Teacher Schedule: ${activeTeacherName}`
        }
        schoolName={schoolName}
        logoUrl={logoUrl}
        academicYear={academicYear}
        term={term}
        periodsGrid={periodsGrid}
        schoolDays={config?.schoolDays}
        slots={slotsList}
        viewType={activeTab}
        classes={classesList}
        isMixedLevelSchedule={activeTab === 'teacher' && isMixedLevelSchedule}
        coCurriculars={config?.coCurriculars}
        selectedClassId={activeTab === 'class' ? selectedClassId : undefined}
      />

      {/* POLITE COLLISION WARNING MODAL */}
      <ConflictModal
        isOpen={conflictModalData.isOpen}
        onClose={() => setConflictModalData({ ...conflictModalData, isOpen: false })}
        conflictMessage={conflictModalData.message}
        onRevert={() => {
          setSelectedSwapSlotA(null);
          setCompatibleSwapMap(new Map());
          setConflictModalData({ isOpen: false, message: '', slotA: null, slotB: null });
          toast.info('Reverted to previous schedule.');
        }}
        onForceSwap={() => {
          if (conflictModalData.slotA && conflictModalData.slotB) {
            executeSwap(conflictModalData.slotA, conflictModalData.slotB, true);
          }
        }}
        isSwapping={swapping}
      />
      </div>
    )}
  </PageLoadingWrapper>
  );
};
