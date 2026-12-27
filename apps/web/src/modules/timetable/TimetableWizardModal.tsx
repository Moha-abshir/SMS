import { ContentSkeleton } from '../../components/ContentSkeleton';
import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Calendar, Clock, BookOpen, UserCheck, CheckCircle2, Plus, Trash2,
  HelpCircle, Save, Zap, ChevronRight, ChevronLeft,
  X, Layers, Info, User, ShieldCheck, Sparkles, AlertTriangle
} from 'lucide-react';
import { toast } from 'react-toastify';
import {
  TIMETABLE_DAYS,
  DEFAULT_TIMETABLE_LESSONS_BY_CODE,
  getCoCurricularDays,
  type TimetableLevelSchedules,
} from '@school/shared/types';
import { apiClient } from '../../lib/apiClient';
import { PasswordConfirmModal } from './PasswordConfirmModal';

interface TimetableWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onGenerated: (result?: { teacherSummaries?: any[]; warnings?: any[] }) => void;
  academicYear: number;
  term: number;
}

export const TimetableWizardModal: React.FC<TimetableWizardModalProps> = ({
  isOpen,
  onClose,
  onGenerated,
  academicYear,
  term,
}) => {
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [maxStepReached, setMaxStepReached] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(true);
  const [isSavingSettings, setIsSavingSettings] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState<boolean>(false);
  const [isAuthorizing, setIsAuthorizing] = useState<boolean>(false);

  // Available metadata
  const [classesList, setClassesList] = useState<any[]>([]);
  const [subjectsList, setSubjectsList] = useState<any[]>([]);
  const [allocationsList, setAllocationsList] = useState<any[]>([]);

  // Config State
  const [schoolDays, setSchoolDays] = useState<string[]>([
    'MONDAY',
    'TUESDAY',
    'WEDNESDAY',
    'THURSDAY',
    'FRIDAY',
  ]);
  const [startTime, setStartTime] = useState<string>('08:00');
  const [endTime, setEndTime] = useState<string>('15:40');
  const [lessonDurationMinutes, setLessonDurationMinutes] = useState<number>(40);
  const [lessonsPerDay, setLessonsPerDay] = useState<number>(9);

  // Breaks
  const [breaks, setBreaks] = useState<
    Array<{ id: string; name: string; startTime: string; endTime: string; days: string[] }>
  >([
    {
      id: 'break-1',
      name: 'Morning Tea Break',
      startTime: '10:00',
      endTime: '10:30',
      days: ['ALL'],
    },
    {
      id: 'break-2',
      name: 'Lunch & Dhuhr Break',
      startTime: '12:30',
      endTime: '13:30',
      days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
    },
  ]);

  // Friday Jumuaa Schedule
  const [fridaySpecial, setFridaySpecial] = useState<{
    isSpecial: boolean;
    jummahBreakStart: string;
    afternoonReturnTime: string;
    afternoonDismissalTime: string;
  }>({
    isSpecial: true,
    jummahBreakStart: '12:30',
    afternoonReturnTime: '14:00',
    afternoonDismissalTime: '15:30',
  });

  // Co-curriculars (empty by default; editable in Step 2)
  const [coCurriculars, setCoCurriculars] = useState<
    Array<{ id: string; name: string; day: string; days?: string[]; periodIndex: number; classIds: string[] }>
  >([]);

  // Optional per-level lesson durations (Upper Primary & Junior School; schoolwide start time & breaks)
  const [levelSchedules, setLevelSchedules] = useState<TimetableLevelSchedules>({
    useLevelSpecificDurations: false,
    lessonsPerDay: 9,
    UPPER_PRIMARY: { lessonDurationMinutes: 35, lessonsPerDay: 7, endTime: '14:05' },
    JUNIOR: { lessonDurationMinutes: 40, lessonsPerDay: 9, endTime: '15:40' },
  });

  // Subject Requirements: { [classId]: { [subjectId]: { weeklyLessons, doubleLessonsAllowed, doubleLessonCount } } }
  const [subjectRequirements, setSubjectRequirements] = useState<Record<string, Record<string, any>>>({});
  const [selectedClassTab, setSelectedClassTab] = useState<string>('');

  // Teacher Constraints
  const [maxConsecutiveLessons, setMaxConsecutiveLessons] = useState<number>(3);

  // Under-allocated warning modal state (Pre-generation validation)
  const [underAllocatedModalData, setUnderAllocatedModalData] = useState<{
    isOpen: boolean;
    classes: { id: string; name: string; count: number; available: number; missing: number }[];
  }>({ isOpen: false, classes: [] });

  // Post-generation report modal state
  const [generationReportData, setGenerationReportData] = useState<{
    isOpen: boolean;
    totalSlots: number;
    totalRequired: number;
    unplacedPeriodsCount: number;
    unplacedLessons: any[];
    warnings: any[];
    teacherSummaries: any[];
    showSummaries: boolean;
  }>({
    isOpen: false,
    totalSlots: 0,
    totalRequired: 0,
    unplacedPeriodsCount: 0,
    unplacedLessons: [],
    warnings: [],
    teacherSummaries: [],
    showSummaries: false,
  });

  // Helper to format "HH:mm" -> "02:05 PM" for display
  const formatTime12h = (t?: string) => {
    if (!t || !/^\d{1,2}:\d{2}$/.test(t)) return t || '—';
    const [hStr, mStr] = t.split(':');
    const h = parseInt(hStr, 10);
    const period = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${String(h12).padStart(2, '0')}:${mStr} ${period}`;
  };

  // Helper to convert total minutes from midnight to "HH:mm"
  const minutesToTime = (totalMins: number) => {
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };

  // Helper to calculate total minutes from HH:mm
  const timeToMinutes = (t: string) => {
    if (!t) return 0;
    const [h, m] = t.split(':').map((v) => parseInt(v, 10) || 0);
    return h * 60 + m;
  };

  // Backward-compatible helper to infer lessons per day from legacy saved endTime configs
  const inferLessonsPerDayFromEndTime = (
    start: string,
    end: string,
    durationInput: number,
    breaksArr: Array<{ name?: string; startTime: string; endTime: string; days?: string[] }>,
    daysArr: string[],
    fridayObj: { isSpecial?: boolean } | undefined,
    fallback: number
  ): number => {
    const startMins = timeToMinutes(start) || 480;
    const endMins = timeToMinutes(end);
    const dur = Math.max(15, Number(durationInput) || 40);
    if (!endMins || endMins <= startMins + dur) return fallback;

    const validBreaks = (breaksArr || []).filter((b) => {
      const bStart = timeToMinutes(b.startTime);
      const bEnd = timeToMinutes(b.endTime);
      return bStart > 0 && bEnd > bStart;
    });
    const regularDays = (daysArr || []).filter(
      (d) => !(d.toUpperCase() === 'FRIDAY' && fridayObj?.isSpecial)
    );
    const repDay = (regularDays[0] || daysArr?.[0] || 'MONDAY').toUpperCase();
    const dayBreaks = validBreaks
      .filter(
        (b) =>
          !b.days ||
          b.days.length === 0 ||
          b.days.includes('ALL') ||
          b.days.map((d) => d.toUpperCase()).includes(repDay)
      )
      .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));

    let t = startMins;
    let count = 0;
    let watchdog = 0;
    while (t + dur <= endMins && ++watchdog <= 100) {
      const upcomingBreak = dayBreaks.find((b) => {
        const bStart = timeToMinutes(b.startTime);
        const bEnd = timeToMinutes(b.endTime);
        return t < bEnd && t + dur > bStart;
      });
      if (upcomingBreak) {
        t = Math.max(t + 1, timeToMinutes(upcomingBreak.endTime));
        continue;
      }
      count++;
      t += dur;
    }
    return count >= 1 ? Math.min(15, count) : fallback;
  };

  // Fetch initial config & metadata
  useEffect(() => {
    if (!isOpen) return;

    setCurrentStep(1);
    setMaxStepReached(1);

    const loadData = async () => {
      try {
        setLoading(true);
        const [configRes, allocRes, classesRes] = await Promise.all([
          apiClient.get(`/api/timetable/config?academicYear=${academicYear}&term=${term}`),
          apiClient.get('/api/allocations'),
          apiClient.get('/api/timetable/classes'),
        ]);

        let targetClasses: any[] = [];
        if (classesRes.data?.data && Array.isArray(classesRes.data.data) && classesRes.data.data.length > 0) {
          targetClasses = classesRes.data.data;
        } else if (allocRes.data?.data?.classes) {
          targetClasses = allocRes.data.data.classes
            .map((c: any) => c.class || c)
            .filter(
              (c: any) => c.levelCategory === 'UPPER_PRIMARY' || c.levelCategory === 'JUNIOR'
            );
        }
        setClassesList(targetClasses);

        if (allocRes.data?.data) {
          const { subjects, subjectAllocations } = allocRes.data.data;
          setSubjectsList(subjects || []);
          setAllocationsList(subjectAllocations || []);
        }

        if (targetClasses.length > 0 && !selectedClassTab) {
          setSelectedClassTab(targetClasses[0].id);
        }

        if (configRes.data?.data) {
          const conf = configRes.data.data;
          const loadedDays = Array.isArray(conf.schoolDays)
            ? (() => {
                const validIds = new Set(TIMETABLE_DAYS.map((d) => d.id));
                const filtered = conf.schoolDays.filter((d: string) => validIds.has(d.toUpperCase()));
                return filtered.length > 0 ? filtered : TIMETABLE_DAYS.map((d) => d.id);
              })()
            : TIMETABLE_DAYS.map((d) => d.id);
          if (Array.isArray(conf.schoolDays)) {
            setSchoolDays(loadedDays);
          }
          const loadedStart = conf.startTime || '08:00';
          const loadedEnd = conf.endTime || '15:40';
          const loadedDuration = conf.lessonDurationMinutes || 40;
          const loadedBreaks = conf.breaks || breaks;
          const loadedFriday = conf.fridaySchedule
            ? {
                isSpecial: conf.fridaySchedule.isSpecial ?? true,
                jummahBreakStart: conf.fridaySchedule.jummahBreakStart || '12:30',
                afternoonReturnTime: conf.fridaySchedule.afternoonReturnTime || '14:00',
                afternoonDismissalTime: conf.fridaySchedule.afternoonDismissalTime || '15:30',
              }
            : fridaySpecial;

          if (conf.startTime) setStartTime(conf.startTime);
          if (conf.endTime) setEndTime(conf.endTime);
          if (conf.lessonDurationMinutes) setLessonDurationMinutes(conf.lessonDurationMinutes);
          if (conf.breaks) setBreaks(conf.breaks);
          if (conf.fridaySchedule) {
            setFridaySpecial(loadedFriday);
          }

          const inferredBaseLessons = inferLessonsPerDayFromEndTime(
            loadedStart,
            loadedEnd,
            loadedDuration,
            loadedBreaks,
            loadedDays,
            loadedFriday,
            9
          );
          const loadedBaseLessons = Number(conf.levelSchedules?.lessonsPerDay) >= 1
            ? Math.min(15, Math.round(Number(conf.levelSchedules.lessonsPerDay)))
            : inferredBaseLessons;
          setLessonsPerDay(loadedBaseLessons);

          if (Array.isArray(conf.coCurriculars)) {
            setCoCurriculars(
              conf.coCurriculars.map((cc: any) => {
                const days = getCoCurricularDays(cc);
                const primaryDay = days[0] || 'THURSDAY';
                return {
                  ...cc,
                  day: primaryDay,
                  days: days.length > 0 ? days : [primaryDay],
                };
              })
            );
          }
          if (conf.levelSchedules) {
            const upDur = conf.levelSchedules.UPPER_PRIMARY?.lessonDurationMinutes ?? 35;
            const upEnd = conf.levelSchedules.UPPER_PRIMARY?.endTime || conf.endTime || '14:05';
            const upLessons = Number(conf.levelSchedules.UPPER_PRIMARY?.lessonsPerDay) >= 1
              ? Math.min(15, Math.round(Number(conf.levelSchedules.UPPER_PRIMARY.lessonsPerDay)))
              : inferLessonsPerDayFromEndTime(loadedStart, upEnd, upDur, loadedBreaks, loadedDays, loadedFriday, 7);

            const jssDur = conf.levelSchedules.JUNIOR?.lessonDurationMinutes ?? 40;
            const jssEnd = conf.levelSchedules.JUNIOR?.endTime || conf.endTime || '15:40';
            const jssLessons = Number(conf.levelSchedules.JUNIOR?.lessonsPerDay) >= 1
              ? Math.min(15, Math.round(Number(conf.levelSchedules.JUNIOR.lessonsPerDay)))
              : inferLessonsPerDayFromEndTime(loadedStart, jssEnd, jssDur, loadedBreaks, loadedDays, loadedFriday, 9);

            setLevelSchedules({
              useLevelSpecificDurations: Boolean(conf.levelSchedules.useLevelSpecificDurations),
              lessonsPerDay: loadedBaseLessons,
              UPPER_PRIMARY: {
                lessonDurationMinutes: upDur,
                lessonsPerDay: upLessons,
                endTime: upEnd,
              },
              JUNIOR: {
                lessonDurationMinutes: jssDur,
                lessonsPerDay: jssLessons,
                endTime: jssEnd,
              },
            });
          } else {
            setLevelSchedules((prev) => ({
              ...prev,
              lessonsPerDay: loadedBaseLessons,
            }));
          }
          if (conf.subjectRequirements) setSubjectRequirements(conf.subjectRequirements);
          if (conf.teacherConstraints) {
            setMaxConsecutiveLessons(conf.teacherConstraints.maxConsecutiveLessons ?? 3);
          }
        }
      } catch (err: any) {
        console.error('Failed to load timetable config', err);
        toast.error('Could not load timetable configuration.');
      } finally {
        setLoading(false);
      }
    };

    loadData();
  }, [isOpen, academicYear, term]);

  const validateSettings = (): boolean => {
    if (isOverCapacity) {
      toast.error(
        `${currentSelectedClass?.name} exceeds available weekly lessons (${totalClassLessons} > ${currentClassAvailableSlots}).`
      );
      return false;
    }

    // Validate breaks time ranges
    for (const b of breaks) {
      if (b.startTime && b.endTime && timeToMinutes(b.endTime) <= timeToMinutes(b.startTime)) {
        toast.error(`Break "${b.name || 'Break'}" has invalid times: End time must be after start time.`);
        return false;
      }
    }

    // Validate Friday Jummah prayer routine if enabled
    if (fridaySpecial.isSpecial) {
      const jStart = timeToMinutes(fridaySpecial.jummahBreakStart);
      const jReturn = timeToMinutes(fridaySpecial.afternoonReturnTime);
      const jDismissal = timeToMinutes(fridaySpecial.afternoonDismissalTime);
      if (jStart <= 0) {
        toast.error('Friday Jummah break start time must be a valid time.');
        return false;
      }
      if (jReturn <= jStart) {
        toast.error('Friday afternoon return time must be after Jummah break start time.');
        return false;
      }
      if (jDismissal <= 0 || jDismissal < jReturn) {
        toast.error('Friday afternoon dismissal time is required and must be on or after the afternoon return time.');
        return false;
      }
    }

    // Validate lesson durations, lessons per day, and calculated end times
    if (levelSchedules.useLevelSpecificDurations) {
      for (const [label, lvl, stats] of [
        ['Upper Primary', levelSchedules.UPPER_PRIMARY, weeklySlotStatsByLevel.UPPER_PRIMARY],
        ['Junior School', levelSchedules.JUNIOR, weeklySlotStatsByLevel.JUNIOR],
      ] as const) {
        const dur = Number(lvl?.lessonDurationMinutes);
        if (!Number.isFinite(dur) || dur < 15 || dur > 120) {
          toast.error(`${label} lesson duration must be between 15 and 120 minutes.`);
          return false;
        }
        const lpd = Number(lvl?.lessonsPerDay);
        if (!Number.isFinite(lpd) || !Number.isInteger(lpd) || lpd < 1 || lpd > 15) {
          toast.error(`${label} lessons per day must be a whole number between 1 and 15.`);
          return false;
        }
        if (timeToMinutes(stats.endTime) > 20 * 60) {
          toast.error(
            `${label} calculated end time (${stats.endTime}) exceeds 20:00. Please reduce lessons per day, lesson duration, or breaks.`
          );
          return false;
        }
      }
    } else {
      if (!Number.isFinite(lessonDurationMinutes) || lessonDurationMinutes < 15 || lessonDurationMinutes > 120) {
        toast.error('Lesson duration must be between 15 and 120 minutes.');
        return false;
      }
      if (!Number.isFinite(lessonsPerDay) || !Number.isInteger(lessonsPerDay) || lessonsPerDay < 1 || lessonsPerDay > 15) {
        toast.error('Lessons per day must be a whole number between 1 and 15.');
        return false;
      }
      if (timeToMinutes(weeklySlotStatsByLevel.base.endTime) > 20 * 60) {
        toast.error(
          `Calculated end time (${weeklySlotStatsByLevel.base.endTime}) exceeds 20:00. Please reduce lessons per day, lesson duration, or breaks.`
        );
        return false;
      }
    }

    return true;
  };

  const getSettingsPayload = () => {
    // Explicitly serialize all visible target classes & their level subjects so Wizard and Backend match 100%
    const resolvedSubjectRequirements: Record<string, Record<string, any>> = {};
    for (const cls of classesList) {
      const clsSubjects = subjectsList.filter(
        (s: any) =>
          (s.levelCategory === 'UPPER_PRIMARY' || s.levelCategory === 'JUNIOR') &&
          s.levelCategory === cls.levelCategory
      );
      const classMap: Record<string, any> = {};
      for (const sub of clsSubjects) {
        const req = getSubjectReq(cls.id, sub);
        classMap[sub.id] = {
          lessonsPerWeek: req.lessons,
          weeklyLessons: req.lessons,
          doubleLessonsAllowed: req.doubleCount > 0,
          doubleLessonsCount: req.doubleCount,
          doubleLessonCount: req.doubleCount,
        };
      }
      resolvedSubjectRequirements[cls.id] = classMap;
    }

    const derivedUpEnd = weeklySlotStatsByLevel.UPPER_PRIMARY.endTime;
    const derivedJssEnd = weeklySlotStatsByLevel.JUNIOR.endTime;
    const derivedEndTime = levelSchedules.useLevelSpecificDurations
      ? timeToMinutes(derivedUpEnd) >= timeToMinutes(derivedJssEnd)
        ? derivedUpEnd
        : derivedJssEnd
      : weeklySlotStatsByLevel.base.endTime;

    const payloadLevelSchedules: TimetableLevelSchedules = {
      ...levelSchedules,
      lessonsPerDay,
      UPPER_PRIMARY: {
        lessonDurationMinutes: levelSchedules.UPPER_PRIMARY?.lessonDurationMinutes ?? 35,
        lessonsPerDay: levelSchedules.UPPER_PRIMARY?.lessonsPerDay ?? 7,
        endTime: derivedUpEnd,
      },
      JUNIOR: {
        lessonDurationMinutes: levelSchedules.JUNIOR?.lessonDurationMinutes ?? 40,
        lessonsPerDay: levelSchedules.JUNIOR?.lessonsPerDay ?? 9,
        endTime: derivedJssEnd,
      },
    };

    return {
      academicYear,
      term,
      schoolDays,
      startTime,
      endTime: derivedEndTime,
      lessonDurationMinutes,
      lessonsPerDay,
      breaks,
      fridaySchedule: fridaySpecial,
      coCurriculars,
      levelSchedules: payloadLevelSchedules,
      subjectRequirements: resolvedSubjectRequirements,
      teacherConstraints: {
        maxConsecutiveLessons: Math.max(1, Math.min(6, Math.round(Number(maxConsecutiveLessons) || 3))),
        minFreePeriodsPerWeek: 0,
        specialStaffLimits: {},
      },
    };
  };

  // Action 1: Save settings only without generating (allows Deputy to return and resume anytime)
  const handleSaveSettingsOnly = async () => {
    if (!validateSettings()) return;

    try {
      setIsSavingSettings(true);
      await apiClient.post('/api/timetable/config', getSettingsPayload());
      toast.success('Settings saved successfully.');
      onClose();
    } catch (err: any) {
      console.error('Error saving timetable config:', err);
      toast.error(err.response?.data?.message || 'Failed to save configuration');
    } finally {
      setIsSavingSettings(false);
    }
  };

  // Action 2: Actually initiate the timetable generation flow
  const handleGenerateTimetable = async () => {
    if (!validateSettings()) return;

    try {
      setIsGenerating(true);

      // Auto-save the latest settings before initiating generation
      await apiClient.post('/api/timetable/config', getSettingsPayload());

      // Pre-generation validation across ALL classes (accounting for co-curricular reservations)
      const underAllocated: { id: string; name: string; count: number; available: number; missing: number }[] = [];
      const overAllocated: { name: string; count: number; available: number; excess: number }[] = [];

      for (const cls of classesList) {
        const clsSubjects = subjectsList.filter((s: any) => s.levelCategory === cls.levelCategory);
        let clsLessons = 0;
        for (const sub of clsSubjects) {
          const req = getSubjectReq(cls.id, sub);
          clsLessons += req.lessons;
        }
        const availableForClass = getClassAvailableSlots(cls.id);
        if (clsLessons > availableForClass) {
          overAllocated.push({
            name: cls.name,
            count: clsLessons,
            available: availableForClass,
            excess: clsLessons - availableForClass,
          });
        } else if (clsLessons < availableForClass) {
          underAllocated.push({
            id: cls.id,
            name: cls.name,
            count: clsLessons,
            available: availableForClass,
            missing: availableForClass - clsLessons,
          });
        }
      }

      if (overAllocated.length > 0) {
        toast.error(
          `Cannot generate: ${overAllocated.map((c) => `${c.name} (${c.count}/${c.available})`).join(', ')} exceed weekly lesson capacity.`
        );
        return;
      }

      if (underAllocated.length > 0) {
        setUnderAllocatedModalData({
          isOpen: true,
          classes: underAllocated,
        });
        return;
      }

      setIsPasswordModalOpen(true);
    } catch (err: any) {
      console.error('Error preparing timetable generation:', err);
      toast.error(err.response?.data?.message || 'Failed to prepare generation');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleAuthorizeAndGenerate = async (password: string) => {
    setIsAuthorizing(true);
    try {
      const genRes = await apiClient.post(
        '/api/timetable/generate',
        {
          academicYear,
          term,
          password,
        }
      );
      const data = genRes.data?.data;
      setIsPasswordModalOpen(false);

      const unplacedLessons = data?.unplacedLessons || [];
      const warnings = data?.warnings || [];
      const teacherSummaries = data?.teacherSummaries || [];
      const unplacedPeriodsCount =
        data?.unplacedPeriodsCount ??
        Math.max(0, (data?.totalRequiredLessons || 0) - (data?.totalPlacedLessons || data?.count || 0));

      // Notify parent view with fresh summaries & reload grid
      onClose();
      onGenerated({ teacherSummaries, warnings });

      if (unplacedPeriodsCount > 0 || warnings.length > 0) {
        setGenerationReportData({
          isOpen: true,
          totalSlots: data?.count || data?.totalPlacedLessons || 0,
          totalRequired: data?.totalRequiredLessons || 0,
          unplacedPeriodsCount,
          unplacedLessons,
          warnings,
          teacherSummaries,
          showSummaries: false,
        });
        if (unplacedPeriodsCount > 0) {
          toast.warn(
            `Timetable generated with ${data?.count || 0} periods. ${unplacedPeriodsCount} period(s) could not be scheduled due to constraints.`
          );
        } else {
          toast.info(
            `Timetable generated with ${data?.count || 0} periods and ${warnings.length} scheduling notice(s).`
          );
        }
      } else {
        toast.success(genRes.data?.message || 'Timetable generated with 100% full coverage (0 free periods)!');
      }
    } catch (err: any) {
      console.error('Error generating timetable:', err);
      const msg = err.response?.data?.message || err.message || 'Failed to generate timetable';
      toast.error(msg);
      throw new Error(msg);
    } finally {
      setIsAuthorizing(false);
    }
  };

  // Helper for Break Operations
  const addBreak = () => {
    let defaultStart = '11:00';
    let defaultEnd = '11:30';

    if (breaks.length > 0) {
      const validExisting = breaks
        .filter((b) => b && b.endTime && timeToMinutes(b.endTime) > 0)
        .sort((a, b) => timeToMinutes(a.endTime) - timeToMinutes(b.endTime));

      if (validExisting.length > 0) {
        const lastBreak = validExisting[validExisting.length - 1];
        const lastEndMins = timeToMinutes(lastBreak.endTime);
        const nextStartMins = lastEndMins + 40;
        const nextEndMins = nextStartMins + 30;
        const endLimitMins = timeToMinutes(weeklySlotStatsByLevel.base.endTime) || 940;

        if (nextEndMins <= endLimitMins) {
          const pad = (n: number) => String(n).padStart(2, '0');
          defaultStart = `${pad(Math.floor(nextStartMins / 60))}:${pad(nextStartMins % 60)}`;
          defaultEnd = `${pad(Math.floor(nextEndMins / 60))}:${pad(nextEndMins % 60)}`;
        }
      }
    }

    const newBreak = {
      id: `break-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name: `Break ${breaks.length + 1}`,
      startTime: defaultStart,
      endTime: defaultEnd,
      days: ['ALL'],
    };
    setBreaks([...breaks, newBreak]);
  };

  const updateBreak = (index: number, field: string, value: any) => {
    setBreaks((prev) => {
      const copy = [...prev];
      if (copy[index]) {
        copy[index] = { ...copy[index], [field]: value };
      }
      return copy;
    });
  };

  const removeBreak = (index: number) => {
    setBreaks((prev) => prev.filter((_, i) => i !== index));
  };

  // Ensure selectedClassTab is always valid and defaults to first class
  useEffect(() => {
    if (classesList.length > 0) {
      if (!selectedClassTab || !classesList.some((c) => c.id === selectedClassTab)) {
        setSelectedClassTab(classesList[0].id);
      }
    }
  }, [classesList, selectedClassTab]);

  // Filter subjects for the selected class: ONLY Upper Primary or Junior Secondary!
  // Exclude PPE and Lower Primary completely!
  const currentSelectedClass = useMemo(() => {
    return classesList.find((c) => c.id === selectedClassTab) || classesList[0];
  }, [classesList, selectedClassTab]);

  const classLevelCategory = currentSelectedClass?.levelCategory; // 'UPPER_PRIMARY' or 'JUNIOR'

  const filteredClassSubjects = useMemo(() => {
    return subjectsList.filter(
      (s) =>
        (s.levelCategory === 'UPPER_PRIMARY' || s.levelCategory === 'JUNIOR') &&
        s.levelCategory === classLevelCategory
    );
  }, [subjectsList, classLevelCategory]);

  // Derives regular weekday end time & full weekly slot stats from explicit lessonsPerDay (matching TimetableEngine.deriveRegularEndTime 1:1)
  const deriveSlotStatsForLevel = (durationInput: number, lessonsPerDayInput: number) => {
    const lessonDuration = Math.max(15, Number(durationInput) || 40);
    const dayStartMins = timeToMinutes(startTime) || 480;
    const regularDayPeriods = Math.max(1, Math.min(20, Math.round(Number(lessonsPerDayInput) || 8)));

    const validBreaks = (breaks || []).filter((b) => {
      if (!b || !b.startTime || !b.endTime) return false;
      const bStart = timeToMinutes(b.startTime);
      const bEnd = timeToMinutes(b.endTime);
      return bStart > 0 && bEnd > bStart;
    });

    const isFridaySpecial = Boolean(fridaySpecial?.isSpecial);
    const jummahStartMins = timeToMinutes(fridaySpecial?.jummahBreakStart);
    const jummahReturnMins = timeToMinutes(fridaySpecial?.afternoonReturnTime);
    const validJummah =
      isFridaySpecial &&
      jummahStartMins > 0 &&
      jummahReturnMins > jummahStartMins;
    const fridayDismissalMins = timeToMinutes(fridaySpecial?.afternoonDismissalTime);

    const getDayBreaks = (dayUpper: string, isFriSpecial: boolean) => {
      const filtered = validBreaks.filter((b) => {
        const appliesToDay =
          !b.days ||
          b.days.length === 0 ||
          b.days.includes('ALL') ||
          b.days.map((d) => d.toUpperCase()).includes(dayUpper);
        if (!appliesToDay) return false;
        if (isFriSpecial) {
          const bStart = timeToMinutes(b.startTime);
          const bEnd = timeToMinutes(b.endTime);
          const overlapsJummah = bStart < jummahReturnMins && bEnd > jummahStartMins;
          const nameLower = (b.name || '').toLowerCase();
          if (overlapsJummah || nameLower.includes('lunch') || nameLower.includes('dhuhr')) {
            return false;
          }
        }
        return true;
      });
      filtered.sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
      return filtered;
    };

    const hasFriday = schoolDays.some((d) => d.toUpperCase() === 'FRIDAY');
    const regularDays = schoolDays.filter((d) => !(d.toUpperCase() === 'FRIDAY' && validJummah));
    const regularDayCount = regularDays.length;

    const periodTimesByDay: Record<string, Record<number, { startTime: string; endTime: string }>> = {};
    let maxDeadGapMinutes = 0;
    let fridayLastEndMins = 0;

    let maxFridayPeriods = 0;
    if (hasFriday && validJummah) {
      const friEndMins = fridayDismissalMins > dayStartMins ? fridayDismissalMins : 960;
      const friBreaks = getDayBreaks('FRIDAY', true);
      const friTimes: Record<number, { startTime: string; endTime: string }> = {};
      let t = dayStartMins;
      let watchdog = 0;
      while (t + lessonDuration <= friEndMins && ++watchdog <= 100) {
        if (t < jummahReturnMins && t + lessonDuration > jummahStartMins) {
          t = Math.max(t + 1, jummahReturnMins);
          continue;
        }
        const upcomingBreak = friBreaks.find((b) => {
          const bStart = timeToMinutes(b.startTime);
          const bEnd = timeToMinutes(b.endTime);
          return t < bEnd && t + lessonDuration > bStart;
        });
        if (upcomingBreak) {
          t = Math.max(t + 1, timeToMinutes(upcomingBreak.endTime));
          continue;
        }
        if (maxFridayPeriods < regularDayPeriods) {
          maxFridayPeriods++;
          friTimes[maxFridayPeriods] = {
            startTime: minutesToTime(t),
            endTime: minutesToTime(t + lessonDuration),
          };
          fridayLastEndMins = t + lessonDuration;
        } else {
          break;
        }
        t += lessonDuration;
      }
      periodTimesByDay['FRIDAY'] = friTimes;
    }

    // Walk every regular day until `regularDayPeriods` teaching slots are placed,
    // taking the latest end time across all regular weekdays.
    const daysToWalk = regularDays.length > 0 ? regularDays : [schoolDays[0] || 'MONDAY'];
    let maxLastEndMins = dayStartMins + lessonDuration;

    for (const day of daysToWalk) {
      const dayUpper = day.toUpperCase();
      const dayBreaks = getDayBreaks(dayUpper, false);
      const dayTimes: Record<number, { startTime: string; endTime: string }> = {};
      let currentTimeMins = dayStartMins;
      let placed = 0;
      let dayLastEndMins = dayStartMins + lessonDuration;
      let watchdog = 0;
      while (placed < regularDayPeriods && ++watchdog <= 100) {
        if (currentTimeMins > 22 * 60) break;
        const upcomingBreak = dayBreaks.find((b) => {
          const bStart = timeToMinutes(b.startTime);
          const bEnd = timeToMinutes(b.endTime);
          return currentTimeMins < bEnd && currentTimeMins + lessonDuration > bStart;
        });
        if (upcomingBreak) {
          const bStart = timeToMinutes(upcomingBreak.startTime);
          const deadGap = bStart - currentTimeMins;
          if (deadGap > maxDeadGapMinutes) {
            maxDeadGapMinutes = deadGap;
          }
          currentTimeMins = Math.max(currentTimeMins + 1, timeToMinutes(upcomingBreak.endTime));
          continue;
        }
        placed++;
        dayTimes[placed] = {
          startTime: minutesToTime(currentTimeMins),
          endTime: minutesToTime(currentTimeMins + lessonDuration),
        };
        currentTimeMins += lessonDuration;
        dayLastEndMins = currentTimeMins;
      }
      periodTimesByDay[dayUpper] = dayTimes;
      if (dayLastEndMins > maxLastEndMins) {
        maxLastEndMins = dayLastEndMins;
      }
    }

    const fridayPeriods = hasFriday ? (validJummah ? Math.min(maxFridayPeriods, regularDayPeriods) : regularDayPeriods) : 0;
    const totalWeeklySlots = Math.max(
      1,
      validJummah && hasFriday ? regularDayCount * regularDayPeriods + fridayPeriods : regularDayCount * regularDayPeriods
    );

    const slotsByDay: Record<string, number[]> = {};
    for (const day of schoolDays) {
      const dayUpper = day.toUpperCase();
      const count = dayUpper === 'FRIDAY' && validJummah ? fridayPeriods : regularDayPeriods;
      slotsByDay[dayUpper] = Array.from({ length: count }, (_, idx) => idx + 1);
    }

    return {
      endTime: minutesToTime(maxLastEndMins),
      fridayEndTime: hasFriday && validJummah && fridayLastEndMins > 0 ? minutesToTime(fridayLastEndMins) : '',
      maxDeadGapMinutes,
      totalWeeklySlots,
      regularDayPeriods,
      fridayPeriods,
      maxDailyPeriods: Math.max(1, regularDayPeriods, fridayPeriods),
      slotsByDay,
      periodTimesByDay,
    };
  };

  const weeklySlotStatsByLevel = useMemo(() => {
    const baseStats = deriveSlotStatsForLevel(lessonDurationMinutes, lessonsPerDay);
    if (!levelSchedules.useLevelSpecificDurations) {
      return { base: baseStats, UPPER_PRIMARY: baseStats, JUNIOR: baseStats };
    }
    const upStats = deriveSlotStatsForLevel(
      levelSchedules.UPPER_PRIMARY?.lessonDurationMinutes || lessonDurationMinutes,
      levelSchedules.UPPER_PRIMARY?.lessonsPerDay || 7
    );
    const jssStats = deriveSlotStatsForLevel(
      levelSchedules.JUNIOR?.lessonDurationMinutes || lessonDurationMinutes,
      levelSchedules.JUNIOR?.lessonsPerDay || 9
    );
    return { base: baseStats, UPPER_PRIMARY: upStats, JUNIOR: jssStats };
  }, [
    schoolDays,
    startTime,
    lessonDurationMinutes,
    lessonsPerDay,
    breaks,
    fridaySpecial,
    levelSchedules,
  ]);

  const weeklySlotStats = {
    ...weeklySlotStatsByLevel.base,
    maxDailyPeriods: Math.max(
      weeklySlotStatsByLevel.UPPER_PRIMARY.maxDailyPeriods,
      weeklySlotStatsByLevel.JUNIOR.maxDailyPeriods
    ),
  };

  const getStatsForClass = (classId?: string) => {
    if (!classId) return weeklySlotStatsByLevel.base;
    const cls = classesList.find((c: any) => c.id === classId);
    if (cls?.levelCategory === 'UPPER_PRIMARY') return weeklySlotStatsByLevel.UPPER_PRIMARY;
    if (cls?.levelCategory === 'JUNIOR') return weeklySlotStatsByLevel.JUNIOR;
    return weeklySlotStatsByLevel.base;
  };

  const getReservedCoCurricularCount = (classId?: string): number => {
    if (!classId || !coCurriculars || coCurriculars.length === 0) return 0;
    const clsStats = getStatsForClass(classId);
    const reserved = new Set<string>();
    for (const cc of coCurriculars) {
      if (!cc || !Array.isArray(cc.classIds) || !cc.classIds.includes(classId)) continue;
      for (const dayUpper of getCoCurricularDays(cc)) {
        const validPeriods = clsStats.slotsByDay[dayUpper] || [];
        if (validPeriods.includes(Number(cc.periodIndex))) {
          reserved.add(`${dayUpper}_${cc.periodIndex}`);
        }
      }
    }
    return reserved.size;
  };

  const getClassAvailableSlots = (classId?: string): number => {
    const clsStats = getStatsForClass(classId);
    return Math.max(0, clsStats.totalWeeklySlots - getReservedCoCurricularCount(classId));
  };

  // Helper to retrieve requirements for a specific subject in a specific class with shared CBC defaults
  const getSubjectReq = (classId: string, sub: any) => {
    const req = subjectRequirements[classId]?.[sub.id];
    const defaults = DEFAULT_TIMETABLE_LESSONS_BY_CODE[sub.code] || { lessons: 4, doubleLessons: 0 };
    const doubleCount = req?.doubleLessonsCount ?? req?.doubleLessonCount ?? defaults.doubleLessons;
    const lessons = req?.lessonsPerWeek ?? req?.weeklyLessons ?? defaults.lessons;
    const singleCount = Math.max(0, lessons - doubleCount * 2);

    return {
      singleCount,
      doubleCount,
      lessons,
      doubleAllowed: doubleCount > 0,
    };
  };

  // Helper to update requirement: double lesson is counted as 2 and lessons per week updates appropriately
  const updateSubjectLessons = (
    classId: string,
    subjectId: string,
    subCode: string,
    newSingle: number,
    newDouble: number
  ) => {
    const validSingle = Math.max(0, newSingle);
    const validDouble = Math.max(0, newDouble);
    const calculatedTotal = validSingle + validDouble * 2;

    const updated = {
      lessonsPerWeek: calculatedTotal,
      weeklyLessons: calculatedTotal,
      doubleLessonsAllowed: validDouble > 0,
      doubleLessonsCount: validDouble,
      doubleLessonCount: validDouble,
    };

    setSubjectRequirements((prev) => ({
      ...prev,
      [classId]: {
        ...(prev[classId] || {}),
        [subjectId]: updated,
      },
    }));
  };

  // Live totals for currently selected class
  const { totalClassLessons, totalClassDoubles } = useMemo(() => {
    if (!currentSelectedClass) return { totalClassLessons: 0, totalClassDoubles: 0 };
    let lessons = 0;
    let doubles = 0;
    for (const sub of filteredClassSubjects) {
      const req = getSubjectReq(currentSelectedClass.id, sub);
      lessons += req.lessons;
      doubles += req.doubleCount;
    }
    return { totalClassLessons: lessons, totalClassDoubles: doubles };
  }, [currentSelectedClass, filteredClassSubjects, subjectRequirements]);

  const currentClassReservedSlots = getReservedCoCurricularCount(currentSelectedClass?.id);
  const currentClassAvailableSlots = getClassAvailableSlots(currentSelectedClass?.id);
  const isOverCapacity = totalClassLessons > currentClassAvailableSlots;
  const isBalanced = totalClassLessons === currentClassAvailableSlots;
  const remainingSlots = Math.max(0, currentClassAvailableSlots - totalClassLessons);
  const excessSlots = Math.max(0, totalClassLessons - currentClassAvailableSlots);

  // Navigate to next step with capacity validation
  const handleNextStep = () => {
    if (currentStep === 3 && isOverCapacity) {
      toast.warning(
        `${currentSelectedClass?.name} lessons (${totalClassLessons}) exceed available weekly slots (${currentClassAvailableSlots}). Please reduce lessons before continuing.`
      );
      return;
    }
    const next = currentStep + 1;
    setCurrentStep(next);
    setMaxStepReached((prev) => Math.max(prev, next));
  };

  if (!isOpen && !underAllocatedModalData.isOpen && !generationReportData.isOpen && !isPasswordModalOpen) {
    return null;
  }

  return (
    <>
      <AnimatePresence>
        {isOpen && !isPasswordModalOpen && (
          <div key="timetable-wizard-modal-root" className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
            {/* Backdrop overlay */}
            <motion.div
              key="timetable-wizard-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={onClose}
              className="fixed inset-0 bg-slate-900/60 dark:bg-black/75 backdrop-blur-xs"
            />

            {/* Modal Window Container */}
            <motion.div
              key="timetable-wizard-dialog"
          initial={{ opacity: 0, y: 20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.98 }}
          className="relative w-full max-w-4xl max-h-[92vh] flex flex-col bg-white dark:bg-[#091326] rounded-2xl sm:rounded-3xl shadow-2xl border border-sky-100 dark:border-[#162b4d] overflow-hidden my-auto"
        >
          {/* Header */}
          <div className="p-5 sm:p-6 border-b border-slate-100 dark:border-[#162b4d] flex items-center justify-between bg-sky-50/50 dark:bg-[#0b172e] shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-xs">
                <Calendar className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Timetable Setup & Configuration Wizard
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Deputy Headteacher Control Panel • Academic Year {academicYear}, Term {term}
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-white dark:hover:bg-[#112038] transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Wizard Step Progress Bar */}
          <div className="px-6 py-3 border-b border-slate-100 dark:border-[#162b4d] bg-white dark:bg-[#091326] shrink-0">
            <div className="grid grid-cols-4 gap-2">
              {[
                { num: 1, label: 'Hours & Days', icon: Clock },
                { num: 2, label: 'Breaks & Jumuaa', icon: Calendar },
                { num: 3, label: 'Subject Lessons', icon: BookOpen },
                { num: 4, label: 'Constraints & Generate', icon: UserCheck },
              ].map((step) => {
                const isActive = currentStep === step.num;
                const isPassed = currentStep > step.num;
                const isReached = step.num <= maxStepReached;

                return (
                  <button
                    key={step.num}
                    type="button"
                    disabled={!isReached}
                    onClick={() => {
                      if (isReached) {
                        setCurrentStep(step.num);
                      }
                    }}
                    className={`flex items-center gap-2 p-2 rounded-xl text-left transition-all ${
                      isActive
                        ? 'bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300 font-bold cursor-default'
                        : isPassed
                        ? 'text-emerald-700 dark:text-emerald-400 hover:bg-slate-50 dark:hover:bg-[#0d1c38] cursor-pointer'
                        : isReached
                        ? 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#0d1c38] cursor-pointer'
                        : 'text-slate-400/50 dark:text-slate-600 opacity-40 cursor-not-allowed select-none'
                    }`}
                  >
                    <div
                      className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold ${
                        isActive
                          ? 'bg-sky-600 text-white'
                          : isPassed
                          ? 'bg-emerald-600 text-white'
                          : isReached
                          ? 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          : 'bg-slate-100 dark:bg-slate-800/40 text-slate-400 dark:text-slate-600'
                      }`}
                    >
                      {isPassed ? '✓' : step.num}
                    </div>
                    <span className="text-xs truncate hidden sm:inline">{step.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Modal Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
            {loading ? (
              <ContentSkeleton layout="form" rows={4}/>
            ) : (
              <>
                {/* STEP 1: School Hours & Days */}
                {currentStep === 1 && (
                  <div className="space-y-5">
                    <div className="p-4 rounded-xl bg-sky-50/60 dark:bg-[#0b1b36] border border-sky-100 dark:border-sky-900/40 text-xs text-sky-800 dark:text-sky-300 flex items-start gap-2.5">
                      <Info className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <strong>Flexible Schedule Setup:</strong> Choose active school days, first lesson start time, lesson duration, and lessons per day. End times and weekly lesson totals are calculated in Step 2 after breaks and Friday Jummah.
                      </div>
                    </div>

                    {/* School Days */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2">
                        Active School Days
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {TIMETABLE_DAYS.map((day) => {
                          const isSelected = schoolDays.includes(day.id);
                          return (
                            <button
                              key={day.id}
                              type="button"
                              onClick={() => {
                                if (isSelected) {
                                  if (schoolDays.length > 1) {
                                    setSchoolDays(schoolDays.filter((d) => d !== day.id));
                                  }
                                } else {
                                  setSchoolDays([...schoolDays, day.id]);
                                }
                              }}
                              className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                                isSelected
                                  ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                                  : 'bg-slate-50 dark:bg-[#0d1c38] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800'
                              }`}
                            >
                              {day.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Per-Level Duration Mode Toggle */}
                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-[#162b4d] bg-slate-50/60 dark:bg-[#0b172e] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div>
                        <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                          Lesson Duration Mode
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Use one bell for Grades 4–9, or configure editable separate durations for Upper Primary and Junior School. Start time and breaks remain schoolwide.
                        </p>
                      </div>
                      <label className="flex items-center gap-2 text-xs font-semibold text-sky-800 dark:text-sky-200 cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={levelSchedules.useLevelSpecificDurations}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setLevelSchedules((prev) => ({
                              useLevelSpecificDurations: checked,
                              lessonsPerDay: prev.lessonsPerDay ?? lessonsPerDay,
                              UPPER_PRIMARY: prev.UPPER_PRIMARY || { lessonDurationMinutes: 35, lessonsPerDay: 7, endTime },
                              JUNIOR: prev.JUNIOR || { lessonDurationMinutes: 40, lessonsPerDay: 9, endTime },
                            }));
                          }}
                          className="rounded text-sky-600 cursor-pointer"
                        />
                        <span>Separate durations by level</span>
                      </label>
                    </div>

                    {/* Direct Inputs for Start Time, Custom Lesson Duration & Lessons per Day (End Time calculated in Step 2) */}
                    {!levelSchedules.useLevelSpecificDurations ? (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                            First Lesson Start Time
                          </label>
                          <input
                            type="time"
                            value={startTime}
                            onChange={(e) => setStartTime(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b172e] text-slate-900 dark:text-slate-100 text-sm font-semibold focus:ring-2 focus:ring-sky-500"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                            Lesson Duration (Minutes)
                          </label>
                          <div className="relative">
                            <input
                              type="number"
                              min={15}
                              max={120}
                              value={lessonDurationMinutes}
                              onChange={(e) =>
                                setLessonDurationMinutes(parseInt(e.target.value, 10) || 40)
                              }
                              className="w-full px-3 py-2 pr-14 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b172e] text-slate-900 dark:text-slate-100 text-sm font-bold focus:ring-2 focus:ring-sky-500"
                              placeholder="e.g. 40"
                            />
                            <span className="absolute right-3 top-2.5 text-xs text-slate-400 font-semibold pointer-events-none">
                              Mins
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-2">
                            {[30, 35, 40, 45, 50].map((dur) => (
                              <button
                                key={dur}
                                type="button"
                                onClick={() => setLessonDurationMinutes(dur)}
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
                                  lessonDurationMinutes === dur
                                    ? 'bg-sky-600 text-white'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200'
                                }`}
                              >
                                {dur}m{dur === 40 ? ' (CBC)' : ''}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                            Lessons per Day
                          </label>
                          <div className="relative">
                            <input
                              type="number"
                              min={1}
                              max={15}
                              value={lessonsPerDay}
                              onChange={(e) => {
                                const parsed = parseInt(e.target.value, 10);
                                const next = Number.isFinite(parsed)
                                  ? Math.max(1, Math.min(15, parsed))
                                  : 1;
                                setLessonsPerDay(next);
                              }}
                              className="w-full px-3 py-2 pr-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b172e] text-slate-900 dark:text-slate-100 text-sm font-bold focus:ring-2 focus:ring-sky-500"
                              placeholder="e.g. 9"
                            />
                            <span className="absolute right-3 top-2.5 text-xs text-slate-400 font-semibold pointer-events-none">
                              Les
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-2">
                            {[7, 8, 9, 10].map((cnt) => (
                              <button
                                key={cnt}
                                type="button"
                                onClick={() => setLessonsPerDay(cnt)}
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
                                  lessonsPerDay === cnt
                                    ? 'bg-sky-600 text-white'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200'
                                }`}
                              >
                                {cnt}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div className="max-w-xs">
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                            Schoolwide First Lesson Start Time
                          </label>
                          <input
                            type="time"
                            value={startTime}
                            onChange={(e) => setStartTime(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b172e] text-slate-900 dark:text-slate-100 text-sm font-semibold focus:ring-2 focus:ring-sky-500"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          {(
                            [
                              {
                                key: 'UPPER_PRIMARY' as const,
                                title: 'Upper Primary (Grades 4–6)',
                                presets: [30, 35, 40, 45],
                                lessonPresets: [6, 7, 8, 9],
                                defaultLessons: 7,
                                cbc: 35,
                                stats: weeklySlotStatsByLevel.UPPER_PRIMARY,
                              },
                              {
                                key: 'JUNIOR' as const,
                                title: 'Junior School (Grades 7–9)',
                                presets: [35, 40, 45, 50],
                                lessonPresets: [7, 8, 9, 10],
                                defaultLessons: 9,
                                cbc: 40,
                                stats: weeklySlotStatsByLevel.JUNIOR,
                              },
                            ] as const
                          ).map((lvl) => {
                            const cfg = levelSchedules[lvl.key] || {
                              lessonDurationMinutes: lvl.cbc,
                              lessonsPerDay: lvl.defaultLessons,
                              endTime: lvl.stats.endTime,
                            };
                            const currentLessons = cfg.lessonsPerDay ?? lvl.defaultLessons;
                            return (
                              <div
                                key={lvl.key}
                                className="p-4 rounded-xl border border-sky-200/70 dark:border-sky-900/40 bg-sky-50/30 dark:bg-[#0a162b] space-y-3"
                              >
                                <h5 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                  {lvl.title}
                                </h5>

                                <div className="grid grid-cols-2 gap-3">
                                  <div className="space-y-1.5">
                                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                      Duration (Mins)
                                    </label>
                                    <div className="relative">
                                      <input
                                        type="number"
                                        min={15}
                                        max={120}
                                        value={cfg.lessonDurationMinutes}
                                        onChange={(e) => {
                                          const val = parseInt(e.target.value, 10) || lvl.cbc;
                                          setLevelSchedules((prev) => ({
                                            ...prev,
                                            [lvl.key]: {
                                              ...cfg,
                                              lessonDurationMinutes: val,
                                            },
                                          }));
                                        }}
                                        className="w-full px-2.5 py-1.5 pr-11 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#091326] text-xs font-bold"
                                      />
                                      <span className="absolute right-2.5 top-1.5 text-[10px] text-slate-400 font-semibold pointer-events-none">
                                        Mins
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1">
                                      {lvl.presets.map((dur) => (
                                        <button
                                          key={dur}
                                          type="button"
                                          onClick={() =>
                                            setLevelSchedules((prev) => ({
                                              ...prev,
                                              [lvl.key]: {
                                                ...cfg,
                                                lessonDurationMinutes: dur,
                                              },
                                            }))
                                          }
                                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                                            cfg.lessonDurationMinutes === dur
                                              ? 'bg-sky-600 text-white'
                                              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                                          }`}
                                        >
                                          {dur}m{dur === lvl.cbc ? ' (CBC)' : ''}
                                        </button>
                                      ))}
                                    </div>
                                  </div>

                                  <div className="space-y-1.5">
                                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                      Lessons / Day
                                    </label>
                                    <div className="relative">
                                      <input
                                        type="number"
                                        min={1}
                                        max={15}
                                        value={currentLessons}
                                        onChange={(e) => {
                                          const parsed = parseInt(e.target.value, 10);
                                          const val = Number.isFinite(parsed)
                                            ? Math.max(1, Math.min(15, parsed))
                                            : 1;
                                          setLevelSchedules((prev) => ({
                                            ...prev,
                                            [lvl.key]: {
                                              ...cfg,
                                              lessonsPerDay: val,
                                            },
                                          }));
                                        }}
                                        className="w-full px-2.5 py-1.5 pr-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#091326] text-xs font-bold"
                                      />
                                      <span className="absolute right-2.5 top-1.5 text-[10px] text-slate-400 font-semibold pointer-events-none">
                                        Les
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1">
                                      {lvl.lessonPresets.map((cnt) => (
                                        <button
                                          key={cnt}
                                          type="button"
                                          onClick={() =>
                                            setLevelSchedules((prev) => ({
                                              ...prev,
                                              [lvl.key]: {
                                                ...cfg,
                                                lessonsPerDay: cnt,
                                              },
                                            }))
                                          }
                                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                                            currentLessons === cnt
                                              ? 'bg-sky-600 text-white'
                                              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                                          }`}
                                        >
                                          {cnt}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          End times and weekly lesson totals are calculated in Step 2 after breaks &amp; Jummah.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* STEP 2: Breaks, Friday Jumuaa & Co-Curriculars */}
                {currentStep === 2 && (
                  <div className="space-y-6">
                    {/* Breaks Section */}
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <div>
                          <h4 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                            Daily Break Intervals
                          </h4>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Configure Morning Tea Breaks, Lunch & Dhuhr prayer breaks.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={addBreak}
                          className="px-3 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-semibold flex items-center gap-1.5 hover:bg-sky-100 transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Break
                        </button>
                      </div>

                      <div className="space-y-3">
                        {breaks.length === 0 ? (
                          <div className="py-8 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-slate-400 text-xs">
                            No break intervals added yet. Click &quot;Add Break&quot; above to schedule morning tea or lunch breaks.
                          </div>
                        ) : (
                          breaks.map((b, idx) => {
                            const isInvalidRange =
                              Boolean(b.startTime) &&
                              Boolean(b.endTime) &&
                              timeToMinutes(b.endTime) <= timeToMinutes(b.startTime);

                            return (
                              <div
                                key={b.id || `break-row-${idx}`}
                                className={`p-3.5 rounded-xl border ${
                                  isInvalidRange
                                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20'
                                    : 'border-slate-100 dark:border-[#162b4d] bg-slate-50/50 dark:bg-[#0b172e]'
                                } flex flex-col gap-2 text-xs`}
                              >
                                <div className="flex flex-col sm:flex-row items-center gap-3 w-full">
                                  <input
                                    type="text"
                                    value={b.name}
                                    onChange={(e) => updateBreak(idx, 'name', e.target.value)}
                                    placeholder="Break Name (e.g. Morning Tea Break)"
                                    className="w-full sm:w-1/3 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#091326] text-slate-800 dark:text-slate-200 font-semibold"
                                  />

                                  <div className="flex items-center gap-2 w-full sm:w-auto">
                                    <span className="text-[11px] text-slate-400">From</span>
                                    <input
                                      type="time"
                                      value={b.startTime}
                                      onChange={(e) => updateBreak(idx, 'startTime', e.target.value)}
                                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#091326] text-slate-800 dark:text-slate-200 font-mono text-xs"
                                    />
                                    <span className="text-[11px] text-slate-400">To</span>
                                    <input
                                      type="time"
                                      value={b.endTime}
                                      onChange={(e) => updateBreak(idx, 'endTime', e.target.value)}
                                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#091326] text-slate-800 dark:text-slate-200 font-mono text-xs"
                                    />
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => removeBreak(idx)}
                                    className="p-1.5 text-rose-500 hover:text-rose-700 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors ml-auto cursor-pointer"
                                    title="Delete Break"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>

                                {/* Day scoping selector for this break */}
                                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                  <span className="text-[10px] font-semibold text-slate-400 mr-1">Days:</span>
                                  {(() => {
                                    const isAll = !b.days || b.days.length === 0 || b.days.includes('ALL');
                                    return (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => updateBreak(idx, 'days', ['ALL'])}
                                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                                            isAll
                                              ? 'bg-sky-600 text-white border-sky-600'
                                              : 'bg-white dark:bg-[#091326] text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-sky-400'
                                          }`}
                                        >
                                          All Days
                                        </button>
                                        {TIMETABLE_DAYS.filter((d) => schoolDays.includes(d.id)).map((d) => {
                                          const active =
                                            !isAll &&
                                            b.days.map((x) => x.toUpperCase()).includes(d.id);
                                          return (
                                            <button
                                              key={d.id}
                                              type="button"
                                              onClick={() => {
                                                const current = isAll
                                                  ? schoolDays.map((x) => x.toUpperCase())
                                                  : b.days.map((x) => x.toUpperCase());
                                                const next = active
                                                  ? current.filter((x) => x !== d.id)
                                                  : [...new Set([...current, d.id])];
                                                if (next.length === 0) return;
                                                const allSelected = schoolDays.every((sd) =>
                                                  next.includes(sd.toUpperCase())
                                                );
                                                updateBreak(idx, 'days', allSelected ? ['ALL'] : next);
                                              }}
                                              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                                                active
                                                  ? 'bg-sky-100 dark:bg-sky-900/60 text-sky-800 dark:text-sky-200 border-sky-300 dark:border-sky-700'
                                                  : isAll
                                                  ? 'bg-white/60 dark:bg-[#091326]/60 text-slate-400 border-slate-200/70 dark:border-slate-800'
                                                  : 'bg-white dark:bg-[#091326] text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-sky-400'
                                              }`}
                                            >
                                              {d.short}
                                            </button>
                                          );
                                        })}
                                      </>
                                    );
                                  })()}
                                </div>

                                {isInvalidRange && (
                                  <div className="flex items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-400 font-medium pl-1">
                                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                    <span>End time should be after start time</span>
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Friday Jumuaa Routine */}
                    <div className="p-4 rounded-xl border border-emerald-200/80 dark:border-emerald-900/40 bg-emerald-50/30 dark:bg-[#081826]">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                            Friday Jummah Prayer Routine
                          </h4>
                        </div>
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={fridaySpecial.isSpecial}
                            onChange={(e) =>
                              setFridaySpecial({ ...fridaySpecial, isSpecial: e.target.checked })
                            }
                            className="rounded text-sky-600 cursor-pointer"
                          />
                          <span>Enable Extended Jummah Break</span>
                        </label>
                      </div>

                      {fridaySpecial.isSpecial && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3 pt-3 border-t border-emerald-100 dark:border-emerald-900/30">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                              Jummah Break Starts
                            </label>
                            <input
                              type="time"
                              value={fridaySpecial.jummahBreakStart}
                              onChange={(e) =>
                                setFridaySpecial({
                                  ...fridaySpecial,
                                  jummahBreakStart: e.target.value,
                                })
                              }
                              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#091326] text-xs font-mono"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                              Students Return Time (e.g. 2:00 PM)
                            </label>
                            <input
                              type="time"
                              value={fridaySpecial.afternoonReturnTime}
                              onChange={(e) =>
                                setFridaySpecial({
                                  ...fridaySpecial,
                                  afternoonReturnTime: e.target.value,
                                })
                              }
                              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#091326] text-xs font-mono font-bold text-sky-700 dark:text-sky-300"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                              Friday Dismissal Time
                            </label>
                            <input
                              type="time"
                              value={fridaySpecial.afternoonDismissalTime}
                              onChange={(e) =>
                                setFridaySpecial({
                                  ...fridaySpecial,
                                  afternoonDismissalTime: e.target.value,
                                })
                              }
                              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#091326] text-xs font-mono"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Calculated Schedule & Weekly Capacity Summary (after breaks & Jummah) */}
                    {!levelSchedules.useLevelSpecificDurations ? (
                      (() => {
                        const stats = weeklySlotStatsByLevel.base;
                        const exceedsLimit = timeToMinutes(stats.endTime) > 20 * 60;
                        const hasShortFriday =
                          fridaySpecial.isSpecial &&
                          schoolDays.some((d) => d.toUpperCase() === 'FRIDAY') &&
                          stats.fridayPeriods !== stats.regularDayPeriods;
                        return (
                          <div
                            className={`p-3.5 rounded-xl border space-y-1.5 text-xs ${
                              exceedsLimit
                                ? 'border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
                                : 'border-sky-200/80 dark:border-sky-900/40 bg-sky-50/40 dark:bg-[#0a162b] text-sky-900 dark:text-sky-200'
                            }`}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                {exceedsLimit ? (
                                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                                ) : (
                                  <Clock className="w-4 h-4 text-sky-600 shrink-0" />
                                )}
                                <span>
                                  <strong>Calculated Schedule (after breaks &amp; Jummah):</strong>{' '}
                                  {formatTime12h(startTime)} →{' '}
                                  <strong className={exceedsLimit ? 'text-rose-700 dark:text-rose-300' : 'text-sky-700 dark:text-sky-300'}>
                                    {formatTime12h(stats.endTime)}
                                  </strong>
                                  {exceedsLimit && (
                                    <span className="ml-1.5 font-semibold text-rose-600 dark:text-rose-400">
                                      (exceeds 8:00 PM limit)
                                    </span>
                                  )}
                                </span>
                              </div>
                              <span
                                className={`font-bold px-2.5 py-1 rounded-lg shrink-0 w-fit ${
                                  exceedsLimit
                                    ? 'bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200'
                                    : 'bg-sky-100 dark:bg-sky-900/60 text-sky-800 dark:text-sky-300'
                                }`}
                              >
                                {stats.regularDayPeriods} / day • {stats.totalWeeklySlots} / week
                                {hasShortFriday ? ` (Fri: ${stats.fridayPeriods})` : ''}
                              </span>
                            </div>
                            {coCurriculars.length > 0 && (
                              <p className="text-[11px] opacity-80">
                                Fixed co-curricular reservations below are deducted per class in Step 3.
                              </p>
                            )}
                          </div>
                        );
                      })()
                    ) : (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {(
                            [
                              {
                                key: 'UPPER_PRIMARY' as const,
                                title: 'Upper Primary (Grades 4–6)',
                                duration: levelSchedules.UPPER_PRIMARY?.lessonDurationMinutes ?? 35,
                                stats: weeklySlotStatsByLevel.UPPER_PRIMARY,
                              },
                              {
                                key: 'JUNIOR' as const,
                                title: 'Junior School (Grades 7–9)',
                                duration: levelSchedules.JUNIOR?.lessonDurationMinutes ?? 40,
                                stats: weeklySlotStatsByLevel.JUNIOR,
                              },
                            ] as const
                          ).map((lvl) => {
                            const exceedsLimit = timeToMinutes(lvl.stats.endTime) > 20 * 60;
                            const hasShortFriday =
                              fridaySpecial.isSpecial &&
                              schoolDays.some((d) => d.toUpperCase() === 'FRIDAY') &&
                              lvl.stats.fridayPeriods !== lvl.stats.regularDayPeriods;
                            return (
                              <div
                                key={lvl.key}
                                className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                                  exceedsLimit
                                    ? 'border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
                                    : 'border-sky-200/80 dark:border-sky-900/40 bg-sky-50/40 dark:bg-[#0a162b] text-sky-900 dark:text-sky-200'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-slate-900 dark:text-slate-100">
                                    {lvl.title}
                                  </span>
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/80 dark:bg-[#091326] border border-sky-200/70 dark:border-sky-900/50 text-sky-700 dark:text-sky-300">
                                    {lvl.duration}m
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="flex items-center gap-1.5 font-semibold">
                                    {exceedsLimit ? (
                                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                    ) : (
                                      <Clock className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                                    )}
                                    {formatTime12h(startTime)} →{' '}
                                    <strong className={exceedsLimit ? 'text-rose-700 dark:text-rose-300' : 'text-sky-700 dark:text-sky-300'}>
                                      {formatTime12h(lvl.stats.endTime)}
                                    </strong>
                                  </span>
                                  <span
                                    className={`font-bold px-2 py-0.5 rounded-lg text-[11px] ${
                                      exceedsLimit
                                        ? 'bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200'
                                        : 'bg-sky-100 dark:bg-sky-900/60 text-sky-800 dark:text-sky-300'
                                    }`}
                                  >
                                    {lvl.stats.regularDayPeriods} / day • {lvl.stats.totalWeeklySlots} / week
                                    {hasShortFriday ? ` (Fri: ${lvl.stats.fridayPeriods})` : ''}
                                  </span>
                                </div>
                                {exceedsLimit && (
                                  <p className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                                    Calculated end time exceeds 8:00 PM limit.
                                  </p>
                                )}
                                {!exceedsLimit && (lvl.stats.maxDeadGapMinutes >= 10 || (lvl.stats.fridayEndTime && timeToMinutes(lvl.stats.fridayEndTime) > timeToMinutes(lvl.stats.endTime))) && (
                                  <div className="space-y-0.5 text-[10px] text-amber-700 dark:text-amber-300/90">
                                    {lvl.stats.maxDeadGapMinutes >= 10 && (
                                      <p className="flex items-center gap-1">
                                        <Info className="w-3 h-3 shrink-0" />
                                        Fixed break leaves a {lvl.stats.maxDeadGapMinutes}m gap before a break.
                                      </p>
                                    )}
                                    {lvl.stats.fridayEndTime && timeToMinutes(lvl.stats.fridayEndTime) > timeToMinutes(lvl.stats.endTime) && (
                                      <p className="flex items-center gap-1">
                                        <Info className="w-3 h-3 shrink-0" />
                                        Friday ends later ({formatTime12h(lvl.stats.fridayEndTime)}) than Mon–Thu ({formatTime12h(lvl.stats.endTime)}).
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                        {coCurriculars.length > 0 && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Fixed co-curricular reservations below are deducted per class in Step 3.
                          </p>
                        )}
                      </div>
                    )}

                    {/* Co-Curricular / Fixed Activity Slots Editor */}
                    <div className="p-4 rounded-xl border border-indigo-200/70 dark:border-indigo-900/40 bg-indigo-50/30 dark:bg-[#0b152a]">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div>
                          <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                            Co-Curricular / Fixed Activity Slots
                          </h4>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Reserve fixed periods (e.g. Games, Clubs, Assembly) that are deducted from each selected class's weekly lesson capacity.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const fallbackDay = schoolDays.includes('THURSDAY')
                              ? 'THURSDAY'
                              : schoolDays[schoolDays.length - 1] || 'THURSDAY';
                            const defaultPeriod = levelSchedules.useLevelSpecificDurations
                              ? Math.min(
                                  weeklySlotStatsByLevel.UPPER_PRIMARY.regularDayPeriods,
                                  weeklySlotStatsByLevel.JUNIOR.regularDayPeriods
                                )
                              : weeklySlotStatsByLevel.base.regularDayPeriods;
                            setCoCurriculars((prev) => [
                              ...prev,
                              {
                                id: `cocurr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                                name: 'Games & Sports',
                                day: fallbackDay,
                                days: [fallbackDay],
                                periodIndex: defaultPeriod || 1,
                                classIds: classesList.map((c: any) => c.id),
                              },
                            ]);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-xs font-semibold flex items-center gap-1.5 hover:bg-indigo-100 transition-colors cursor-pointer shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Activity
                        </button>
                      </div>

                      {coCurriculars.length === 0 ? (
                        <div className="py-5 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-slate-400 text-xs mt-2">
                          No fixed co-curricular slots reserved. All teaching periods are open for academic subjects.
                        </div>
                      ) : (
                        <div className="space-y-3 mt-3">
                          {coCurriculars.map((cc, idx) => {
                            const allClassIds = classesList.map((c: any) => c.id);
                            const allSelected =
                              allClassIds.length > 0 &&
                              allClassIds.every((id: string) => (cc.classIds || []).includes(id));

                            return (
                              <div
                                key={cc.id || `cc-${idx}`}
                                className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#091326] space-y-2.5 text-xs"
                              >
                                <div className="flex flex-col sm:flex-row items-center gap-2.5">
                                  <input
                                    type="text"
                                    value={cc.name}
                                    onChange={(e) =>
                                      setCoCurriculars((prev) =>
                                        prev.map((item, i) =>
                                          i === idx ? { ...item, name: e.target.value } : item
                                        )
                                      )
                                    }
                                    placeholder="Activity name (e.g. Games & Sports)"
                                    className="w-full sm:flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b172e] font-semibold"
                                  />
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[11px] text-slate-400 mr-0.5">Days:</span>
                                    {TIMETABLE_DAYS.filter((d) => schoolDays.includes(d.id)).map((d) => {
                                      const activeDays = getCoCurricularDays(cc);
                                      const isSelected = activeDays.includes(d.id);
                                      return (
                                        <button
                                          key={d.id}
                                          type="button"
                                          onClick={() => {
                                            setCoCurriculars((prev) =>
                                              prev.map((item, i) => {
                                                if (i !== idx) return item;
                                                const cur = getCoCurricularDays(item);
                                                const next = isSelected
                                                  ? cur.filter((x) => x !== d.id)
                                                  : [...new Set([...cur, d.id])];
                                                if (next.length === 0) return item;
                                                return { ...item, days: next, day: next[0] };
                                              })
                                            );
                                          }}
                                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer transition-colors ${
                                            isSelected
                                              ? 'bg-sky-600 text-white border-sky-600'
                                              : 'bg-white dark:bg-[#0b172e] text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-sky-400'
                                          }`}
                                        >
                                          {d.short}
                                        </button>
                                      );
                                    })}
                                  </div>
                                  <div className="flex items-center gap-1.5 w-full sm:w-auto">
                                    <span className="text-[11px] text-slate-400">Period</span>
                                    <input
                                      type="number"
                                      min={1}
                                      max={weeklySlotStats.maxDailyPeriods}
                                      value={cc.periodIndex}
                                      onChange={(e) =>
                                        setCoCurriculars((prev) =>
                                          prev.map((item, i) =>
                                            i === idx
                                              ? {
                                                  ...item,
                                                  periodIndex: Math.max(
                                                    1,
                                                    Math.min(
                                                      weeklySlotStats.maxDailyPeriods,
                                                      parseInt(e.target.value, 10) || 1
                                                    )
                                                  ),
                                                }
                                              : item
                                          )
                                        )
                                      }
                                      className="w-16 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b172e] font-mono text-center"
                                    />
                                    {levelSchedules.useLevelSpecificDurations && (() => {
                                      const ccDays = getCoCurricularDays(cc).filter((d) => schoolDays.includes(d));
                                      const sampleDay = (ccDays[0] || schoolDays[0] || 'MONDAY').toUpperCase();
                                      const upTime = weeklySlotStatsByLevel.UPPER_PRIMARY.periodTimesByDay[sampleDay]?.[cc.periodIndex];
                                      const jssTime = weeklySlotStatsByLevel.JUNIOR.periodTimesByDay[sampleDay]?.[cc.periodIndex];
                                      return (
                                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                          UP: {upTime ? `${upTime.startTime}–${upTime.endTime}` : 'N/A'} · JSS: {jssTime ? `${jssTime.startTime}–${jssTime.endTime}` : 'N/A'}
                                        </span>
                                      );
                                    })()}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCoCurriculars((prev) => prev.filter((_, i) => i !== idx))
                                    }
                                    className="p-1.5 text-rose-500 hover:text-rose-700 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer ml-auto"
                                    title="Remove Activity"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>

                                {(() => {
                                  const ccDays = getCoCurricularDays(cc).filter((d) => schoolDays.includes(d));
                                  const outOfRangeClasses = classesList.filter((cls: any) => {
                                    if (!(cc.classIds || []).includes(cls.id)) return false;
                                    const clsStats = getStatsForClass(cls.id);
                                    return ccDays.some((d) => {
                                      const validPeriods = clsStats.slotsByDay[d.toUpperCase()] || [];
                                      return !validPeriods.includes(Number(cc.periodIndex));
                                    });
                                  });
                                  if (outOfRangeClasses.length === 0) return null;
                                  const previewNames = outOfRangeClasses.slice(0, 4).map((c: any) => c.name).join(', ');
                                  const extraCount = outOfRangeClasses.length > 4 ? ` +${outOfRangeClasses.length - 4} more` : '';
                                  return (
                                    <p className="flex items-center gap-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-lg px-2 py-1">
                                      <AlertTriangle className="w-3 h-3 shrink-0" />
                                      Period {cc.periodIndex} exceeds the daily schedule for {previewNames}{extraCount} on one or more selected days — it will be skipped for those classes/days.
                                    </p>
                                  );
                                })()}

                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[10px] font-semibold text-slate-400 mr-1">Classes:</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCoCurriculars((prev) =>
                                        prev.map((item, i) =>
                                          i === idx
                                            ? { ...item, classIds: allSelected ? [] : allClassIds }
                                            : item
                                        )
                                      )
                                    }
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer ${
                                      allSelected
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-slate-50 dark:bg-[#0b172e] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                                    }`}
                                  >
                                    All Grades 4–9
                                  </button>
                                  {classesList.map((cls: any) => {
                                    const selected = (cc.classIds || []).includes(cls.id);
                                    return (
                                      <button
                                        key={cls.id}
                                        type="button"
                                        onClick={() =>
                                          setCoCurriculars((prev) =>
                                            prev.map((item, i) => {
                                              if (i !== idx) return item;
                                              const nextIds = selected
                                                ? (item.classIds || []).filter((id: string) => id !== cls.id)
                                                : [...(item.classIds || []), cls.id];
                                              return { ...item, classIds: nextIds };
                                            })
                                          )
                                        }
                                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer ${
                                          selected
                                            ? 'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 border-indigo-300 dark:border-indigo-700'
                                            : 'bg-white dark:bg-[#0b172e] text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                                        }`}
                                      >
                                        {cls.name}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* STEP 3: Subject Lessons & Double Periods (Minimalistic 2-Column Grid) */}
                {currentStep === 3 && (
                  <div className="space-y-3.5">
                    {/* Header Strip: Grade Selector Pills + Level Info */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2 border-b border-slate-100 dark:border-[#162b4d]">
                      {/* Grade Selector Tabs */}
                      <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
                        {classesList.map((cls) => {
                          const isSelected = currentSelectedClass?.id === cls.id;
                          const clsSubjects = subjectsList.filter((s: any) => s.levelCategory === cls.levelCategory);
                          let clsLessons = 0;
                          for (const sub of clsSubjects) {
                            const req = getSubjectReq(cls.id, sub);
                            clsLessons += req.lessons;
                          }
                          const clsAvailable = getClassAvailableSlots(cls.id);
                          const isClsBalanced = clsLessons === clsAvailable;
                          const isClsOver = clsLessons > clsAvailable;

                          return (
                            <button
                              key={cls.id}
                              type="button"
                              onClick={() => setSelectedClassTab(cls.id)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 shrink-0 ${
                                isSelected
                                  ? 'bg-sky-600 text-white shadow-xs ring-1 ring-sky-400'
                                  : 'bg-slate-100 dark:bg-[#0d1c38] text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
                              }`}
                            >
                              <span>{cls.name}</span>
                              <span
                                className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold ${
                                  isSelected
                                    ? isClsBalanced
                                      ? 'bg-emerald-500/80 text-white'
                                      : isClsOver
                                      ? 'bg-rose-500/80 text-white'
                                      : 'bg-amber-400 text-slate-900'
                                    : isClsBalanced
                                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                    : isClsOver
                                    ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                    : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {clsLessons}/{clsAvailable}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Grade Info Label */}
                      <div className="text-right shrink-0 hidden sm:block">
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          {currentSelectedClass?.name}
                        </span>
                        <span className="text-[11px] text-slate-400 dark:text-slate-500 ml-1.5">
                          ({filteredClassSubjects.length} curriculum subjects)
                        </span>
                      </div>
                    </div>

                    {/* Compact Real-Time Capacity Alert Banner */}
                    <div
                      className={`p-2.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-all text-xs ${
                        isOverCapacity
                          ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-300 dark:border-rose-900/60'
                          : isBalanced
                          ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-900/60'
                          : 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-300 dark:border-amber-900/60'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        {isOverCapacity ? (
                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                        ) : isBalanced ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        )}
                        <div>
                          <strong className="text-slate-900 dark:text-slate-100">
                            {currentSelectedClass?.name} Weekly Capacity:{' '}
                          </strong>
                          {isOverCapacity ? (
                            <span className="text-rose-700 dark:text-rose-300 font-semibold">
                              Exceeds schedule! {totalClassLessons} allocated / {currentClassAvailableSlots} available
                              {currentClassReservedSlots > 0 ? ` (${currentClassReservedSlots} reserved for co-curriculars)` : ''}{' '}
                              ({excessSlots} over limit). Please reduce lessons.
                            </span>
                          ) : isBalanced ? (
                            <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                              100% Balanced ({totalClassLessons} / {currentClassAvailableSlots} slots scheduled
                              {currentClassReservedSlots > 0 ? `, ${currentClassReservedSlots} co-curricular` : ''} — 0 free periods).
                            </span>
                          ) : (
                            <span className="text-amber-800 dark:text-amber-300 font-semibold">
                              Incomplete ({totalClassLessons} of {currentClassAvailableSlots} lessons
                              {currentClassReservedSlots > 0 ? `, ${currentClassReservedSlots} co-curricular` : ''}). If students are not required to have free time, please allocate {remainingSlots} more lessons.
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                        <div className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#091326] border border-slate-200 dark:border-slate-800 text-right">
                          <span className="text-[10px] text-slate-400 block font-medium uppercase tracking-wider">
                            Total Lessons
                          </span>
                          <span
                            className={`text-xs font-extrabold ${
                              isOverCapacity
                                ? 'text-rose-600 dark:text-rose-400'
                                : isBalanced
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-sky-600 dark:text-sky-400'
                            }`}
                          >
                            {totalClassLessons} / {currentClassAvailableSlots}
                          </span>
                        </div>

                        <div className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#091326] border border-slate-200 dark:border-slate-800 text-right">
                          <span className="text-[10px] text-slate-400 block font-medium uppercase tracking-wider">
                            Double Lessons
                          </span>
                          <span className="text-xs font-extrabold text-indigo-600 dark:text-indigo-400">
                            {totalClassDoubles} ({totalClassDoubles * 2} les)
                          </span>
                        </div>

                        <div className="px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800/60 text-right">
                          <span className="text-[10px] text-sky-600 dark:text-sky-400 block font-medium uppercase tracking-wider">
                            Auto Dismissal
                          </span>
                          <span className="text-xs font-extrabold text-sky-800 dark:text-sky-200">
                            {formatTime12h(getStatsForClass(currentSelectedClass?.id).endTime)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Minimalistic 2-Column Grid (Zero to minimal scrolling) */}
                    {currentSelectedClass && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[460px] overflow-y-auto pr-1">
                        {filteredClassSubjects.length === 0 ? (
                          <div className="col-span-2 py-8 text-center text-slate-400 text-xs">
                            No subjects allocated for {currentSelectedClass.name}.
                          </div>
                        ) : (
                          filteredClassSubjects.map((sub) => {
                            const req = getSubjectReq(currentSelectedClass.id, sub);

                            // Find allocated teacher for this subject in this specific class
                            const allocation = allocationsList.find(
                              (a: any) =>
                                (a.classId === currentSelectedClass.id || a.class?.id === currentSelectedClass.id) &&
                                (a.subjectId === sub.id || a.subject?.id === sub.id)
                            );
                            const teacherName = allocation?.teacher
                              ? `${allocation.teacher.firstName} ${allocation.teacher.lastName}`
                              : allocation?.teacherFirstName
                              ? `${allocation.teacherFirstName} ${allocation.teacherLastName}`
                              : null;

                            return (
                              <div
                                key={sub.id}
                                className="px-3 py-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0c182d] flex items-center justify-between gap-2 shadow-xs hover:border-sky-300 dark:hover:border-sky-800 transition-colors"
                              >
                                {/* Left: Subject info */}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 truncate">
                                    <span className="font-bold text-xs text-slate-800 dark:text-slate-100 truncate">
                                      {sub.name}
                                    </span>
                                    <span className="text-[10px] font-mono px-1 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 font-semibold shrink-0">
                                      {sub.code}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                    <User className="w-3 h-3 text-slate-400 shrink-0" />
                                    <span className="truncate">
                                      {teacherName ? (
                                        <strong className="text-slate-700 dark:text-slate-300 font-medium">
                                          {teacherName}
                                        </strong>
                                      ) : (
                                        <span className="text-amber-500 italic">Unassigned</span>
                                      )}
                                    </span>
                                  </div>
                                </div>

                                {/* Right: Controls */}
                                <div className="flex items-center gap-2 shrink-0">
                                  {/* Single Stepper */}
                                  <div className="text-center">
                                    <span className="block text-[9px] uppercase tracking-wider text-slate-400 font-semibold">
                                      Single (1x)
                                    </span>
                                    <div className="flex items-center mt-0.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateSubjectLessons(
                                            currentSelectedClass.id,
                                            sub.id,
                                            sub.code,
                                            Math.max(0, req.singleCount - 1),
                                            req.doubleCount
                                          )
                                        }
                                        className="w-5 h-5 flex items-center justify-center rounded-l border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-bold cursor-pointer"
                                      >
                                        -
                                      </button>
                                      <span className="w-5 text-center font-bold text-xs text-slate-800 dark:text-slate-200">
                                        {req.singleCount}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateSubjectLessons(
                                            currentSelectedClass.id,
                                            sub.id,
                                            sub.code,
                                            req.singleCount + 1,
                                            req.doubleCount
                                          )
                                        }
                                        className="w-5 h-5 flex items-center justify-center rounded-r border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-bold cursor-pointer"
                                      >
                                        +
                                      </button>
                                    </div>
                                  </div>

                                  {/* Double Stepper (2x) */}
                                  <div className="text-center">
                                    <span
                                      className="block text-[9px] uppercase tracking-wider text-indigo-500 font-semibold"
                                      title="Double lesson counts as 2 periods"
                                    >
                                      Double (2x)
                                    </span>
                                    <div className="flex items-center mt-0.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateSubjectLessons(
                                            currentSelectedClass.id,
                                            sub.id,
                                            sub.code,
                                            req.singleCount,
                                            Math.max(0, req.doubleCount - 1)
                                          )
                                        }
                                        className="w-5 h-5 flex items-center justify-center rounded-l border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-bold cursor-pointer"
                                      >
                                        -
                                      </button>
                                      <span className="w-5 text-center font-bold text-xs text-indigo-600 dark:text-indigo-400">
                                        {req.doubleCount}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateSubjectLessons(
                                            currentSelectedClass.id,
                                            sub.id,
                                            sub.code,
                                            req.singleCount,
                                            Math.min(3, req.doubleCount + 1)
                                          )
                                        }
                                        className="w-5 h-5 flex items-center justify-center rounded-r border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-bold cursor-pointer"
                                      >
                                        +
                                      </button>
                                    </div>
                                  </div>

                                  {/* Total Badge */}
                                  <div className="text-right pl-1 min-w-[42px]">
                                    <span className="block text-[9px] uppercase tracking-wider text-slate-400 font-semibold">
                                      Total
                                    </span>
                                    <span className="text-xs font-extrabold text-sky-600 dark:text-sky-400">
                                      {req.lessons}{' '}
                                      <span className="text-[10px] font-normal text-slate-400">/wk</span>
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* STEP 4: Constraints & Generate */}
                {currentStep === 4 && (
                  <div className="space-y-6">
                    {/* Section A: Teaching Rest Constraint */}
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-sky-600" />
                        <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          Teaching Rest Constraint
                        </h4>
                      </div>

                      <div className="p-4 rounded-2xl border border-slate-200/80 dark:border-[#162b4d] bg-slate-50/50 dark:bg-[#0b172e] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1 max-w-md">
                          <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                            Max Consecutive Lessons
                          </label>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Maximum back-to-back lessons a teacher can teach without a break or free period.
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                            {[
                              { value: 2, label: '2' },
                              { value: 3, label: '3 (Recommended)' },
                              { value: 4, label: '4' },
                            ].map((preset) => (
                              <button
                                key={preset.value}
                                type="button"
                                onClick={() => setMaxConsecutiveLessons(preset.value)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                                  maxConsecutiveLessons === preset.value
                                    ? 'bg-sky-600 text-white border-sky-600'
                                    : 'bg-white dark:bg-[#091326] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-sky-400'
                                }`}
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="relative shrink-0 w-28">
                          <input
                            type="number"
                            min={1}
                            max={6}
                            value={maxConsecutiveLessons}
                            onChange={(e) => {
                              const parsed = parseInt(e.target.value, 10);
                              const next = Number.isFinite(parsed)
                                ? Math.max(1, Math.min(6, parsed))
                                : 1;
                              setMaxConsecutiveLessons(next);
                            }}
                            className="w-full px-3 py-2 pr-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#091326] text-slate-900 dark:text-slate-100 text-base font-bold text-center focus:ring-2 focus:ring-sky-500"
                          />
                          <span className="absolute right-3 top-2.5 text-xs text-slate-400 font-semibold pointer-events-none">
                            Les
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Section B: Pre-Generation Summary */}
                    <div className="p-4 sm:p-5 rounded-2xl border border-sky-200/70 dark:border-sky-900/40 bg-sky-50/30 dark:bg-[#0a162b] space-y-4">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <Sparkles className="w-4 h-4 text-sky-600" />
                          <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            Pre-Generation Summary
                          </h4>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCurrentStep(3)}
                          className="inline-flex items-center gap-1 text-xs font-bold text-sky-600 hover:text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                        >
                          Review in Step 3
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div className="p-3 rounded-xl bg-white dark:bg-[#091326] border border-slate-200/70 dark:border-slate-800 space-y-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                            Schedule
                          </span>
                          {!levelSchedules.useLevelSpecificDurations ? (
                            <p className="font-semibold text-slate-800 dark:text-slate-100">
                              {formatTime12h(startTime)} → {formatTime12h(weeklySlotStatsByLevel.base.endTime)} •{' '}
                              {lessonDurationMinutes}m • {weeklySlotStatsByLevel.base.regularDayPeriods}/day •{' '}
                              {weeklySlotStatsByLevel.base.totalWeeklySlots}/wk
                            </p>
                          ) : (
                            <div className="space-y-1 text-slate-800 dark:text-slate-100 font-semibold">
                              <p>
                                UP (4–6): {formatTime12h(startTime)} → {formatTime12h(weeklySlotStatsByLevel.UPPER_PRIMARY.endTime)} •{' '}
                                {levelSchedules.UPPER_PRIMARY?.lessonDurationMinutes ?? 35}m •{' '}
                                {weeklySlotStatsByLevel.UPPER_PRIMARY.regularDayPeriods}/day •{' '}
                                {weeklySlotStatsByLevel.UPPER_PRIMARY.totalWeeklySlots}/wk
                              </p>
                              <p>
                                JSS (7–9): {formatTime12h(startTime)} → {formatTime12h(weeklySlotStatsByLevel.JUNIOR.endTime)} •{' '}
                                {levelSchedules.JUNIOR?.lessonDurationMinutes ?? 40}m •{' '}
                                {weeklySlotStatsByLevel.JUNIOR.regularDayPeriods}/day •{' '}
                                {weeklySlotStatsByLevel.JUNIOR.totalWeeklySlots}/wk
                              </p>
                            </div>
                          )}
                        </div>

                        <div className="p-3 rounded-xl bg-white dark:bg-[#091326] border border-slate-200/70 dark:border-slate-800 space-y-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                            Routines
                          </span>
                          <p className="font-semibold text-slate-800 dark:text-slate-100">
                            {breaks.length} break{breaks.length === 1 ? '' : 's'} • Friday Jummah:{' '}
                            <span className={fridaySpecial.isSpecial ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}>
                              {fridaySpecial.isSpecial ? 'Active' : 'Off'}
                            </span>{' '}
                            • {coCurriculars.length} co-curricular{coCurriculars.length === 1 ? '' : 's'}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                          Classes Readiness
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {classesList.map((cls) => {
                            const clsSubjects = subjectsList.filter((s: any) => s.levelCategory === cls.levelCategory);
                            let clsLessons = 0;
                            for (const sub of clsSubjects) {
                              clsLessons += getSubjectReq(cls.id, sub).lessons;
                            }
                            const clsAvailable = getClassAvailableSlots(cls.id);
                            const isClsBalanced = clsLessons === clsAvailable;
                            const isClsOver = clsLessons > clsAvailable;

                            return (
                              <button
                                key={cls.id}
                                type="button"
                                onClick={() => {
                                  setSelectedClassTab(cls.id);
                                  setCurrentStep(3);
                                }}
                                className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                                  isClsBalanced
                                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                    : isClsOver
                                    ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                    : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                }`}
                              >
                                <span>{cls.name}</span>
                                <span className="font-mono text-[11px]">
                                  {clsLessons}/{clsAvailable}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Modal Footer Controls */}
          <div className="p-4 sm:p-5 border-t border-slate-100 dark:border-[#162b4d] bg-slate-50/70 dark:bg-[#0b172e] flex items-center justify-between gap-3 shrink-0">
            <div>
              {currentStep > 1 && (
                <button
                  type="button"
                  onClick={() => setCurrentStep(currentStep - 1)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-[#112038] flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Back
                </button>
              )}
            </div>

            <div className="flex items-center gap-3">
              {currentStep < 4 ? (
                <button
                  type="button"
                  onClick={handleNextStep}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900 text-xs font-bold flex items-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer shadow-xs"
                >
                  Next Step
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleSaveSettingsOnly}
                    disabled={isSavingSettings || isGenerating || isAuthorizing}
                    className="px-4 py-2 rounded-xl border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-200 text-xs font-bold flex items-center gap-2 hover:bg-sky-100 dark:hover:bg-sky-900/50 transition-colors cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Save className="w-4 h-4" />
                    {isSavingSettings ? 'Saving Settings...' : 'Save Settings'}
                  </button>

                  <button
                    type="button"
                    onClick={handleGenerateTimetable}
                    disabled={isSavingSettings || isGenerating || isAuthorizing}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-blue-600 hover:from-sky-700 hover:to-blue-700 text-white text-xs font-bold flex items-center gap-2 shadow-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Zap className="w-4 h-4" />
                    {isGenerating || isAuthorizing ? 'Generating...' : 'Generate Timetable'}
                  </button>
                </>
              )}
            </div>
          </div>
        </motion.div>
      </div>
        )}
      </AnimatePresence>

      <PasswordConfirmModal
        isOpen={isPasswordModalOpen}
        onClose={() => setIsPasswordModalOpen(false)}
        onConfirm={handleAuthorizeAndGenerate}
        isSubmitting={isAuthorizing}
        title="Authorize School Timetable Generation"
        warningMessage="Authorization is required before generating the timetable."
      />

      {/* PRE-GENERATION FREE TIME WARNING MODAL */}
      <AnimatePresence>
        {underAllocatedModalData.isOpen && (
          <div key="under-allocated-modal-wrapper" className="fixed inset-0 z-70 flex items-center justify-center p-4">
            <motion.div
              key="under-allocated-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setUnderAllocatedModalData({ isOpen: false, classes: [] })}
              className="fixed inset-0 bg-slate-900/60 dark:bg-black/75 backdrop-blur-xs"
            />
            <motion.div
              key="under-allocated-dialog"
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative w-full max-w-md rounded-2xl bg-white dark:bg-[#0c182d] border border-amber-200 dark:border-amber-900/60 shadow-xl overflow-hidden p-5 space-y-4 z-10"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-800 flex items-center justify-center text-amber-700 dark:text-amber-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Free Time Warning: Incomplete Allocation
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                    Students are not supposed to have free periods. The following classes currently have unallocated slots:
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-black/20 border border-amber-200/60 dark:border-amber-900/40 divide-y divide-amber-100 dark:divide-amber-950 text-xs">
                {underAllocatedModalData.classes.map((c) => (
                  <div key={c.id} className="py-1.5 first:pt-0 last:pb-0 flex items-center justify-between">
                    <span className="font-bold text-slate-800 dark:text-slate-200">{c.name}</span>
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">
                      {c.count} / {c.available} lessons ({c.missing} free periods)
                    </span>
                  </div>
                ))}
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Would you like to return to Step 3 to allocate the remaining lessons across subjects, or proceed to generate with free periods?
              </p>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    const firstClassId = underAllocatedModalData.classes[0]?.id;
                    setUnderAllocatedModalData({ isOpen: false, classes: [] });
                    setCurrentStep(3);
                    if (firstClassId) setSelectedClassTab(firstClassId);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
                >
                  Allocate Missing Lessons
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUnderAllocatedModalData({ isOpen: false, classes: [] });
                    setIsPasswordModalOpen(true);
                  }}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold text-xs hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Proceed Anyway
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* POST-GENERATION REPORT MODAL (When unplaced periods or scheduling warnings exist) */}
      <AnimatePresence>
        {generationReportData.isOpen && (
          <div key="generation-report-modal-wrapper" className="fixed inset-0 z-70 flex items-center justify-center p-4">
            <motion.div
              key="generation-report-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setGenerationReportData((prev) => ({ ...prev, isOpen: false }));
              }}
              className="fixed inset-0 bg-slate-900/60 dark:bg-black/75 backdrop-blur-xs"
            />
            <motion.div
              key="generation-report-dialog"
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl bg-white dark:bg-[#0c182d] border border-amber-200 dark:border-amber-900/60 shadow-xl overflow-hidden p-5 space-y-4 z-10"
            >
              <div className="flex items-start gap-3 shrink-0">
                <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-800 flex items-center justify-center text-amber-700 dark:text-amber-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {generationReportData.unplacedPeriodsCount > 0
                      ? 'Timetable Generated With Unplaced Periods'
                      : 'Timetable Generated With Scheduling Notices'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                    Placed <strong>{generationReportData.totalSlots}</strong> of{' '}
                    <strong>{generationReportData.totalRequired || generationReportData.totalSlots}</strong> required periods
                    {generationReportData.unplacedPeriodsCount > 0 ? (
                      <>
                        {' '}— <strong>{generationReportData.unplacedPeriodsCount} period(s)</strong> could not be scheduled due to constraints.
                      </>
                    ) : (
                      <> — all periods placed with {generationReportData.warnings.length} notice(s).</>
                    )}
                  </p>
                </div>
              </div>

              <div className="overflow-y-auto space-y-3 pr-1">
                {generationReportData.unplacedLessons.length > 0 && (
                  <div>
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400 mb-1.5">
                      Unplaced Periods ({generationReportData.unplacedPeriodsCount})
                    </h4>
                    <div className="rounded-xl bg-slate-50 dark:bg-black/20 border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {generationReportData.unplacedLessons.map((item, i) => (
                        <div key={i} className="p-2.5">
                          <div className="flex items-center justify-between font-bold text-slate-800 dark:text-slate-200 gap-2">
                            <span>
                              {item.className} • {item.subjectName}
                              {item.periodsCount && item.periodsCount > 1 ? ` (${item.periodsCount} periods)` : ''}
                            </span>
                            <span className="text-[11px] font-medium text-slate-500">{item.teacherName}</span>
                          </div>
                          <p className="text-[10px] text-amber-700 dark:text-amber-400 mt-0.5">
                            {item.reason}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {generationReportData.warnings.length > 0 && (
                  <div>
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-1.5">
                      Scheduling Notices ({generationReportData.warnings.length})
                    </h4>
                    <div className="rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 divide-y divide-amber-100 dark:divide-amber-900/40 text-xs">
                      {generationReportData.warnings.map((item, i) => (
                        <div key={i} className="p-2.5">
                          <div className="flex items-center justify-between font-bold text-slate-800 dark:text-slate-200 gap-2">
                            <span>{item.className} • {item.subjectName}</span>
                            <span className="text-[11px] font-medium text-slate-500">{item.teacherName}</span>
                          </div>
                          <p className="text-[10px] text-amber-800 dark:text-amber-300 mt-0.5">
                            {item.reason}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {generationReportData.teacherSummaries.length > 0 && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        setGenerationReportData((prev) => ({
                          ...prev,
                          showSummaries: !prev.showSummaries,
                        }))
                      }
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0b172e] flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <span>Teacher Load & Fairness Summary ({generationReportData.teacherSummaries.length} teachers)</span>
                      <span className="text-[11px] text-sky-600 dark:text-sky-400">
                        {generationReportData.showSummaries ? 'Hide' : 'Show'}
                      </span>
                    </button>
                    {generationReportData.showSummaries && (
                      <div className="overflow-x-auto p-2">
                        <table className="w-full text-[11px] border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                              <th className="py-1.5 pr-2 font-bold">Teacher</th>
                              <th className="py-1.5 px-1.5 text-center font-bold">Total</th>
                              <th className="py-1.5 px-1.5 text-center font-bold">Free</th>
                              <th className="py-1.5 px-1.5 text-center font-bold">Early</th>
                              <th className="py-1.5 px-1.5 text-center font-bold">Mid</th>
                              <th className="py-1.5 px-1.5 text-center font-bold">Aft</th>
                              <th className="py-1.5 pl-1.5 text-center font-bold">Max Run</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {generationReportData.teacherSummaries.map((ts) => (
                              <tr key={ts.teacherId}>
                                <td className="py-1.5 pr-2 font-semibold text-slate-800 dark:text-slate-200">{ts.teacherName}</td>
                                <td className="py-1.5 px-1.5 text-center font-bold text-sky-700 dark:text-sky-400">{ts.totalLessons}</td>
                                <td className="py-1.5 px-1.5 text-center">{ts.freePeriods ?? '—'}</td>
                                <td className="py-1.5 px-1.5 text-center">{ts.earlyMorning}</td>
                                <td className="py-1.5 px-1.5 text-center">{ts.midMorning}</td>
                                <td className="py-1.5 px-1.5 text-center">{ts.afternoon}</td>
                                <td className="py-1.5 pl-1.5 text-center font-semibold">{ts.maxConsecutiveExperienced}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end pt-2 border-t border-slate-100 dark:border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setGenerationReportData((prev) => ({ ...prev, isOpen: false }));
                  }}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
                >
                  Close & View Timetable
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};
