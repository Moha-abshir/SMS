import React, { useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Printer, X, School } from 'lucide-react';
import { getCoCurricularDays } from '@school/shared/types';
import { printElement } from '../../lib/printElement';

interface TimetableSlotItem {
  id: string;
  dayOfWeek: string;
  periodIndex: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  subjectCode: string;
  teacherFirstName?: string;
  teacherLastName?: string;
  className?: string;
  classId?: string;
  isDoubleLesson?: boolean;
  doubleLessonPart?: number | null;
}

interface PeriodGridDef {
  periodIndex: number;
  startTime: string;
  endTime: string;
  isBreak?: boolean;
  breakName?: string;
}

interface TimetablePrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  schoolName: string;
  logoUrl?: string | null;
  academicYear: number;
  term: number;
  periodsGrid: Record<string, PeriodGridDef[]>;
  periodsGridByLevel?: {
    UPPER_PRIMARY?: Record<string, PeriodGridDef[]>;
    JUNIOR?: Record<string, PeriodGridDef[]>;
  };
  slots: TimetableSlotItem[];
  schoolDays?: string[];
  viewType: 'class' | 'teacher' | 'master';
  classes?: Array<{ id: string; name: string; levelCategory?: string }>;
  isMixedLevelSchedule?: boolean;
  coCurriculars?: Array<{
    id?: string;
    name: string;
    day?: string;
    days?: string[];
    periodIndex: number;
    classIds?: string[];
  }>;
  selectedClassId?: string;
}

const toMinutes = (t?: string) => {
  if (!t || !/^\d{1,2}:\d{2}$/.test(t)) return 0;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

export const TimetablePrintModal: React.FC<TimetablePrintModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  schoolName,
  logoUrl,
  academicYear,
  term,
  periodsGrid,
  periodsGridByLevel,
  slots,
  schoolDays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
  viewType,
  classes = [],
  isMixedLevelSchedule = false,
  coCurriculars = [],
  selectedClassId,
}) => {
  const printAreaRef = useRef<HTMLDivElement>(null);

  const findCoCurricular = (day: string, periodIndex: number, classId?: string) => {
    if (!classId || !Array.isArray(coCurriculars) || coCurriculars.length === 0) return null;
    const dayUpper = day.toUpperCase();
    return (
      coCurriculars.find(
        (cc) =>
          cc &&
          Number(cc.periodIndex) === periodIndex &&
          Array.isArray(cc.classIds) &&
          cc.classIds.includes(classId) &&
          getCoCurricularDays(cc).includes(dayUpper)
      ) || null
    );
  };

  const handlePrint = () => {
    if (printAreaRef.current) printElement(printAreaRef.current, title, { landscape: true });
  };

  // Group slots by day and period
  // For class or teacher view: key = `${day}_${periodIndex}`
  const slotsMap = new Map<string, TimetableSlotItem>();
  // For master view: key = `${classId}_${day}_${periodIndex}`
  const masterSlotsMap = new Map<string, TimetableSlotItem>();

  slots.forEach((s) => {
    slotsMap.set(`${s.dayOfWeek}_${s.periodIndex}`, s);
    if (s.classId) {
      masterSlotsMap.set(`${s.classId}_${s.dayOfWeek}_${s.periodIndex}`, s);
    }
  });

  // Shared timeline columns (Monday preferred, otherwise the longest configured day)
  const timelineColumns: PeriodGridDef[] = (() => {
    const mondaySlots = periodsGrid['MONDAY'] || [];
    if (mondaySlots.length > 0) return mondaySlots;
    const allDays = Object.values(periodsGrid);
    if (allDays.length === 0) return [];
    return allDays.reduce((max, cur) => (cur.length > max.length ? cur : max), []);
  })();

  const dayColPct = 8.5;
  const breakColPct = 5.5;
  const breakCount = timelineColumns.filter((c) => c.isBreak).length;
  const periodCount = Math.max(1, timelineColumns.length - breakCount);
  const periodColPct = Math.max(4, (100 - dayColPct - breakCount * breakColPct) / periodCount);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto bg-slate-900/60 backdrop-blur-xs">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            className="relative w-full max-w-6xl max-h-[96vh] flex flex-col bg-white dark:bg-[#091326] rounded-2xl shadow-2xl border border-sky-100 dark:border-[#162b4d] overflow-hidden my-auto"
          >
            {/* Modal Controls Header (Hidden during Print) */}
            <div className="print:hidden flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b172e] shrink-0">
              <div className="flex items-center gap-2">
                <Printer className="w-5 h-5 text-sky-600 dark:text-sky-400" />
                <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base sm:text-lg">
                  Print Preview: Official Timetable (A4 Landscape)
                </h3>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handlePrint}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-semibold text-sm flex items-center gap-2 shadow-xs transition-colors cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  Print Timetable
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Printable Content Area */}
            <div
              id="timetable-print-sheet"
              ref={printAreaRef}
              className="physical-paper-document flex-1 overflow-y-auto p-6 sm:p-8 bg-white text-black"
            >
              {/* Official School Header */}
              <div className="border-b-2 border-black pb-3 mb-4 print:pb-2 print:mb-3 flex items-center justify-between">
                <div className="flex items-center gap-4">
                  {logoUrl ? (
                    <img src={logoUrl} alt="Logo" className="w-14 h-14 print:w-12 print:h-12 object-contain" />
                  ) : (
                    <div className="w-14 h-14 print:w-12 print:h-12 rounded-lg border border-black flex items-center justify-center bg-white">
                      <School className="w-8 h-8 text-black" />
                    </div>
                  )}
                  <div>
                    <h1 className="text-xl sm:text-2xl font-black uppercase tracking-wider text-black">
                      {schoolName}
                    </h1>
                    <div className="text-sm font-semibold text-black mt-0.5">
                      {title} {subtitle ? `— ${subtitle}` : ''}
                    </div>
                  </div>
                </div>

                <div className="text-right text-xs font-medium text-black space-y-0.5">
                  <div>
                    <span className="font-bold">Academic Year:</span> {academicYear}
                  </div>
                  <div>
                    <span className="font-bold">Term:</span> {term}
                  </div>
                  <div>
                    <span className="font-bold">Printed:</span>{' '}
                    {new Date().toLocaleDateString(undefined, {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </div>
                </div>
              </div>

              {/* Grid Rendering */}
              {viewType === 'teacher' && isMixedLevelSchedule ? (
                /* Chronological Daily Timeline for mixed-level teachers (e.g. 35m Upper Primary + 40m Junior) */
                <div className="space-y-3">
                  {schoolDays.map((day) => {
                    const dayLessons = slots
                      .filter((s) => s.dayOfWeek === day)
                      .map((s) => ({ kind: 'lesson' as const, startTime: s.startTime, endTime: s.endTime, slot: s }));
                    if (dayLessons.length === 0) return null;

                    const firstLessonStartMins = Math.min(...dayLessons.map((l) => toMinutes(l.startTime)));
                    const lastLessonEndMins = Math.max(...dayLessons.map((l) => toMinutes(l.endTime)));

                    const dayBreaks = (periodsGrid[day] || [])
                      .filter((p) => {
                        if (!p.isBreak) return false;
                        const bStart = toMinutes(p.startTime);
                        const bEnd = toMinutes(p.endTime);
                        return bStart >= firstLessonStartMins && bEnd <= lastLessonEndMins;
                      })
                      .map((b) => ({ kind: 'break' as const, startTime: b.startTime, endTime: b.endTime, breakName: b.breakName }));
                    const timeline = [...dayLessons, ...dayBreaks].sort(
                      (a, b) => toMinutes(a.startTime) - toMinutes(b.startTime)
                    );

                    return (
                      <div key={day} className="break-inside-avoid border border-black overflow-hidden">
                        <div className="bg-neutral-100 border-b border-black px-3 py-1 font-bold text-xs uppercase tracking-wide text-black">
                          {day}
                        </div>
                        <table className="w-full border-collapse text-xs text-black">
                          <tbody>
                            {timeline.map((entry, idx) =>
                              entry.kind === 'break' ? (
                                <tr key={`b-${idx}`} className="bg-neutral-100 border-b border-black last:border-b-0">
                                  <td className="p-1.5 text-[10px] text-black w-32 font-semibold">
                                    {entry.startTime} – {entry.endTime}
                                  </td>
                                  <td colSpan={2} className="p-1.5 font-bold text-black uppercase text-[10px]">
                                    {entry.breakName}
                                  </td>
                                </tr>
                              ) : (
                                <tr key={entry.slot.id} className="border-b border-black last:border-b-0">
                                  <td className="p-1.5 text-[10px] text-black w-32 font-semibold">
                                    {entry.startTime} – {entry.endTime}
                                  </td>
                                  <td className="p-1.5 font-bold text-black">
                                    {entry.slot.subjectName}
                                    {entry.slot.isDoubleLesson
                                      ? ` (Double ${entry.slot.doubleLessonPart ? `${entry.slot.doubleLessonPart}/2` : ''})`
                                      : ''}
                                  </td>
                                  <td className="p-1.5 text-black text-right w-36">{entry.slot.className}</td>
                                </tr>
                              )
                            )}
                          </tbody>
                        </table>
                      </div>
                    );
                  })}
                </div>
              ) : viewType !== 'master' ? (
                /* Class or Teacher Weekly Timetable — Monochrome Day-Column Grid matching the original view */
                <div className="overflow-x-auto print:overflow-visible">
                  <table className="tt-grid-table w-full table-fixed border-collapse border border-black text-black">
                    <colgroup>
                      <col style={{ width: `${dayColPct}%` }} />
                      {timelineColumns.map((col, idx) => (
                        <col
                          key={`col-${idx}`}
                          style={{ width: `${col.isBreak ? breakColPct : periodColPct}%` }}
                        />
                      ))}
                    </colgroup>
                    <thead>
                      <tr className="bg-neutral-100">
                        <th className="border border-black px-2 py-2 text-left text-[11px] font-black uppercase tracking-wider text-black">
                          Day
                        </th>
                        {timelineColumns.map((col, idx) => (
                          <th
                            key={`hdr-${idx}`}
                            className="border border-black px-1 py-2 text-center align-middle text-black"
                          >
                            {col.isBreak ? (
                              <div className="leading-tight">
                                <span className="block text-[9.5px] font-bold uppercase tracking-wide">
                                  {col.breakName}
                                </span>
                                <span className="block text-[8.5px] font-normal mt-0.5">
                                  {col.startTime}–{col.endTime}
                                </span>
                              </div>
                            ) : (
                              <div className="leading-tight">
                                <span className="block text-[10.5px] font-black">
                                  Period {col.periodIndex}
                                </span>
                                <span className="block text-[8.5px] font-normal mt-0.5">
                                  {col.startTime}–{col.endTime}
                                </span>
                              </div>
                            )}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {schoolDays.map((day) => {
                        const daySlots = periodsGrid[day] || [];
                        if (daySlots.length === 0) return null;

                        return (
                          <tr key={day} className="h-24 break-inside-avoid">
                            <td className="border border-black px-2 py-2 text-left align-middle bg-neutral-100 font-black text-[11px] uppercase tracking-wider text-black">
                              {day}
                            </td>
                            {timelineColumns.map((colDef, colIdx) => {
                              const colNameLower = (colDef.breakName || '').toLowerCase();
                              const isLunchCol = colNameLower.includes('lunch') || colNameLower.includes('dhuhr');
                              const slotDef = colDef.isBreak
                                ? daySlots.find((s) => {
                                    if (!s.isBreak) return false;
                                    if (s.startTime === colDef.startTime || s.breakName === colDef.breakName) {
                                      return true;
                                    }
                                    if (day.toUpperCase() === 'FRIDAY' && isLunchCol) {
                                      const sNameLower = (s.breakName || '').toLowerCase();
                                      return sNameLower.includes('jummah') || sNameLower.includes('lunch') || sNameLower.includes('dhuhr');
                                    }
                                    return false;
                                  })
                                : daySlots.find(
                                    (s) => !s.isBreak && s.periodIndex === colDef.periodIndex
                                  );

                              if (colDef.isBreak) {
                                return (
                                  <td
                                    key={`${day}-c-${colIdx}`}
                                    className="tt-break-cell border border-black px-1 py-2 text-center align-middle bg-neutral-100 text-black"
                                  >
                                    {slotDef ? (
                                      <span className="text-[9.5px] font-bold uppercase tracking-wide leading-tight block">
                                        {slotDef.breakName}
                                      </span>
                                    ) : (
                                      <span className="text-[11px]">—</span>
                                    )}
                                  </td>
                                );
                              }

                              if (!slotDef) {
                                return (
                                  <td
                                    key={`${day}-c-${colIdx}`}
                                    className="border border-black px-1 py-2 text-center align-middle text-black"
                                  >
                                    <span className="text-[11px]">—</span>
                                  </td>
                                );
                              }

                              const slot = slotsMap.get(`${day}_${slotDef.periodIndex}`);
                              const coCurr =
                                !slot && viewType === 'class'
                                  ? findCoCurricular(day, slotDef.periodIndex, selectedClassId)
                                  : null;

                              return (
                                <td
                                  key={`${day}-c-${colIdx}`}
                                  className="border border-black px-1.5 py-2 text-center align-middle bg-white text-black"
                                >
                                  {slot ? (
                                    <div className="leading-tight">
                                      <div className="font-bold text-[11px] text-black">
                                        {slot.subjectName}
                                      </div>
                                      <div className="text-[9.5px] text-black mt-1">
                                        {viewType === 'teacher'
                                          ? slot.className
                                          : `${slot.teacherFirstName || ''} ${slot.teacherLastName || ''}`.trim()}
                                      </div>
                                    </div>
                                  ) : coCurr ? (
                                    <div className="leading-tight">
                                      <div className="font-bold text-[11px] text-black">
                                        {coCurr.name}
                                      </div>
                                      <div className="text-[9.5px] text-black mt-0.5">
                                        Co-Curricular
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="text-[11px]">—</span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                /* Master Grid (Class-by-Class Table per Day; splits by level when Upper Primary & Junior bells differ) */
                <div className="space-y-6">
                  {schoolDays.map((day) => {
                    const upSlots = periodsGridByLevel?.UPPER_PRIMARY?.[day] || [];
                    const jssSlots = periodsGridByLevel?.JUNIOR?.[day] || [];
                    const levelSignature = (arr: PeriodGridDef[]) =>
                      arr.map((p) => `${p.isBreak ? 'B' : 'P'}${p.periodIndex}:${p.startTime}-${p.endTime}`).join('|');
                    const hasSeparateGrids =
                      upSlots.length > 0 &&
                      jssSlots.length > 0 &&
                      levelSignature(upSlots) !== levelSignature(jssSlots);

                    const renderMasterTable = (
                      label: string,
                      tableSlots: PeriodGridDef[],
                      tableClasses: Array<{ id: string; name: string; levelCategory?: string }>
                    ) => {
                      if (tableSlots.length === 0 || tableClasses.length === 0) return null;
                      return (
                        <div key={`${day}-${label}`} className="break-inside-avoid">
                          <div className="bg-neutral-100 border border-black border-b-0 text-black font-bold px-3 py-1.5 text-xs uppercase tracking-wider">
                            {day} Schedule — {label}
                          </div>
                          <table className="w-full border-collapse border border-black text-xs text-black">
                            <thead>
                              <tr className="bg-neutral-100 text-black font-semibold">
                                <th className="border border-black p-1.5 text-left w-24">Class</th>
                                {tableSlots.map((p) => (
                                  <th
                                    key={`${p.isBreak ? 'b' : 'p'}-${p.startTime}-${p.periodIndex}`}
                                    className="border border-black p-1 text-center text-[10px]"
                                  >
                                    {p.isBreak ? (
                                      <div>{p.breakName}</div>
                                    ) : (
                                      <>
                                        <div>Period {p.periodIndex}</div>
                                        <div className="text-[8.5px] font-normal">
                                          {p.startTime}–{p.endTime}
                                        </div>
                                      </>
                                    )}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {tableClasses.map((cls) => (
                                <tr key={cls.id}>
                                  <td className="border border-black p-1.5 font-bold text-black bg-neutral-100">
                                    {cls.name}
                                  </td>
                                  {tableSlots.map((p) => {
                                    if (p.isBreak) {
                                      return (
                                        <td
                                          key={`b-${p.startTime}`}
                                          className="border border-black p-1 text-center bg-neutral-100 text-[10px] text-black"
                                        >
                                          —
                                        </td>
                                      );
                                    }

                                    const slot = masterSlotsMap.get(`${cls.id}_${day}_${p.periodIndex}`);
                                    const coCurr = !slot ? findCoCurricular(day, p.periodIndex, cls.id) : null;

                                    return (
                                      <td
                                        key={`p-${p.startTime}-${p.periodIndex}`}
                                        className="border border-black p-1 text-center align-middle bg-white text-black"
                                      >
                                        {slot ? (
                                          <div className="leading-tight">
                                            <div className="font-semibold text-black">
                                              {slot.subjectCode || slot.subjectName}
                                            </div>
                                            <div className="text-[9px] text-black truncate mt-0.5">
                                              {slot.teacherLastName || slot.teacherFirstName}
                                            </div>
                                          </div>
                                        ) : coCurr ? (
                                          <div className="leading-tight text-black">
                                            <div className="font-semibold text-[10px]">{coCurr.name}</div>
                                            <div className="text-[8px]">Co-Curricular</div>
                                          </div>
                                        ) : (
                                          <span className="text-[10px]">—</span>
                                        )}
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    };

                    if (hasSeparateGrids) {
                      const upClasses = classes.filter((c) => c.levelCategory === 'UPPER_PRIMARY');
                      const jssClasses = classes.filter((c) => c.levelCategory === 'JUNIOR');
                      const otherClasses = classes.filter(
                        (c) => c.levelCategory !== 'UPPER_PRIMARY' && c.levelCategory !== 'JUNIOR'
                      );
                      return (
                        <div key={day} className="space-y-4">
                          {renderMasterTable('Upper Primary (Grades 4–6)', upSlots, upClasses)}
                          {renderMasterTable('Junior School (Grades 7–9)', jssSlots, [...jssClasses, ...otherClasses])}
                        </div>
                      );
                    }

                    const daySlots = periodsGrid[day] || [];
                    return renderMasterTable('Upper Primary & Junior Secondary', daySlots, classes);
                  })}
                </div>
              )}

              {/* Footer Note */}
              <div className="mt-5 pt-2.5 print:mt-3 print:pt-2 border-t border-black flex items-center justify-between text-[10px] text-black">
                <span>{schoolName || 'School'} Timetable System • Grades 4 to 9</span>
                <span>Approved by Deputy Headteacher</span>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
