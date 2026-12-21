import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lock,
  Upload,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { Modal } from '../../components/Modal';
import { apiClient } from '../../lib/apiClient';

interface ImportRow {
  assessmentNumber?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  gender?: string;
  className?: string;
  admissionDate?: string;
  previousGrade?: string;
  guardianFullName?: string;
  guardianPhoneNumber?: string;
  guardianIdNumber?: string;
  guardianRelationship?: string;
  guardianAddress?: string;
  emergencyContact?: string;
}

interface ImportSummary {
  totalRows: number;
  insertedCount: number;
  skippedCount: number;
  errors: string[];
}

const MIN_BULK_IMPORT_STUDENTS = 20;
const BATCH_SIZE = 20;

function partitionImportBatches<T>(items: T[], batchSize = BATCH_SIZE): T[][] {
  if (items.length === 0) return [];
  if (items.length < batchSize * 2) return [items];
  const batches: T[][] = [];
  let offset = 0;
  while (items.length - offset >= batchSize * 2) {
    batches.push(items.slice(offset, offset + batchSize));
    offset += batchSize;
  }
  batches.push(items.slice(offset));
  return batches;
}

export async function downloadExcelAdmissionTemplate() {
  const res = await apiClient.get('/api/admissions/template.xlsx', {
    responseType: 'blob',
  });
  const url = window.URL.createObjectURL(
    new Blob([res.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', 'student_admission_template.xlsx');
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

export const BulkExcelImportModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  onCompleted: () => void;
}> = ({ isOpen, onClose, onCompleted }) => {
  const [downloading, setDownloading] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [fileName, setFileName] = useState('');
  const [totalFileRows, setTotalFileRows] = useState(0);
  const [validRows, setValidRows] = useState<ImportRow[]>([]);
  const [allPreviewRows, setAllPreviewRows] = useState<ImportRow[]>([]);
  const [visiblePreviewCount, setVisiblePreviewCount] = useState(10);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [guardianWarnings, setGuardianWarnings] = useState<string[]>([]);
  const [acknowledgedGuardianWarnings, setAcknowledgedGuardianWarnings] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [processedCount, setProcessedCount] = useState(0);
  const [insertedCount, setInsertedCount] = useState(0);
  const [skippedCount, setSkippedCount] = useState(0);
  const [summary, setSummary] = useState<ImportSummary | null>(null);

  useEffect(() => {
    if (!importing) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [importing]);

  const resetState = () => {
    setFileName('');
    setTotalFileRows(0);
    setValidRows([]);
    setAllPreviewRows([]);
    setVisiblePreviewCount(10);
    setWarnings([]);
    setGuardianWarnings([]);
    setAcknowledgedGuardianWarnings(false);
    setParseError(null);
    setProcessedCount(0);
    setInsertedCount(0);
    setSkippedCount(0);
    setSummary(null);
  };

  const handleClose = () => {
    if (importing) return;
    resetState();
    onClose();
  };

  const handleDownload = async () => {
    if (downloading || importing) return;
    try {
      setDownloading(true);
      await downloadExcelAdmissionTemplate();
      toast.success('Excel template downloaded successfully');
    } catch {
      toast.error('Failed to download Excel template');
    } finally {
      setDownloading(false);
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || importing) return;
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      toast.error('Please upload an Excel (.xlsx) file.');
      event.target.value = '';
      return;
    }

    resetState();
    setFileName(file.name);
    setParsing(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiClient.post('/api/admissions/bulk-import/parse', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const data = res.data?.data;
      const loadedRows: ImportRow[] = Array.isArray(data?.rows) ? data.rows : [];
      const loadedValidRows: ImportRow[] = Array.isArray(data?.validRows) ? data.validRows : loadedRows;
      setTotalFileRows(Number(data?.totalRows ?? loadedRows.length));
      setValidRows(loadedValidRows);
      setAllPreviewRows(loadedRows.length > 0 ? loadedRows : (Array.isArray(data?.previewRows) ? data.previewRows : []));
      setVisiblePreviewCount(10);
      setWarnings(Array.isArray(data?.warnings) ? data.warnings : []);
      setGuardianWarnings(Array.isArray(data?.guardianWarnings) ? data.guardianWarnings : []);
      setAcknowledgedGuardianWarnings(false);
      toast.success(`Loaded ${loadedValidRows.length} valid learner row(s) from ${file.name}`);
    } catch (error: any) {
      const message = error.response?.data?.message || 'Could not read the Excel workbook.';
      setFileName('');
      setParseError(message);
      toast.error(message);
    } finally {
      setParsing(false);
      event.target.value = '';
    }
  };

  const handleStartImport = async () => {
    if (
      importing ||
      validRows.length < MIN_BULK_IMPORT_STUDENTS ||
      (guardianWarnings.length > 0 && !acknowledgedGuardianWarnings)
    ) return;

    setImporting(true);
    setProcessedCount(0);
    setInsertedCount(0);
    setSkippedCount(warnings.length);
    setSummary(null);

    let totalInserted = 0;
    let totalSkipped = warnings.length;
    let processed = 0;
    const allErrors: string[] = [...warnings];
    const batches = partitionImportBatches(validRows, BATCH_SIZE);

    try {
      let offset = 0;
      for (const batch of batches) {
        try {
          const res = await apiClient.post('/api/admissions/bulk-import', {
            rows: batch,
          });
          const data = res.data?.data;
          const batchInserted = Number(data?.insertedCount ?? 0);
          const batchErrors: string[] = Array.isArray(data?.errors) ? data.errors : [];
          const batchSkipped = Number(data?.skippedCount ?? batchErrors.length);

          totalInserted += batchInserted;
          totalSkipped += batchSkipped;
          // Offset row numbers in error messages so they reflect batch positions
          batchErrors.forEach((err) => {
            allErrors.push(
              err.replace(/^Row\s+(\d+):/i, (_, n) => `Row ${offset + Number(n) + 1}:`),
            );
          });
        } catch (batchErr: any) {
          totalSkipped += batch.length;
          allErrors.push(
            `Rows ${offset + 2}–${offset + batch.length + 1}: ${
              batchErr.response?.data?.message || 'Batch import failed'
            }`,
          );
        }

        offset += batch.length;
        processed += batch.length;
        setProcessedCount(processed);
        setInsertedCount(totalInserted);
        setSkippedCount(totalSkipped);
      }

      setSummary({
        totalRows: totalFileRows || validRows.length,
        insertedCount: totalInserted,
        skippedCount: totalSkipped,
        errors: allErrors,
      });

      if (totalInserted > 0) {
        toast.success(
          `Imported ${totalInserted} learner(s)${totalSkipped ? ` (${totalSkipped} skipped)` : ''}`,
        );
      } else {
        toast.warning('No learners were imported. Review the skipped row details below.');
      }
    } finally {
      setImporting(false);
    }
  };

  const handleDone = () => {
    resetState();
    onCompleted();
    onClose();
  };

  const progressPct =
    validRows.length > 0 ? Math.min(100, Math.round((processedCount / validRows.length) * 100)) : 0;
  const shownPreviewRows = allPreviewRows.slice(0, visiblePreviewCount);
  const remainingPreviewRows = Math.max(0, allPreviewRows.length - shownPreviewRows.length);
  const nextBatchCount = Math.min(10, remainingPreviewRows);

  return (
    <>
      {importing && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[45] cursor-wait pointer-events-auto"
        />
      )}
      <Modal
        isOpen={isOpen}
        onClose={handleClose}
        preventClose={importing}
        title="Bulk Excel (.xlsx) Learner Import"
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4 min-w-0">
          {/* 4-Step Guide */}
          <ol className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {[
              {
                step: 1,
                title: 'Download the Excel template',
                body: 'Get the official .xlsx workbook with dropdowns and an Instructions sheet.',
              },
              {
                step: 2,
                title: 'Fill in at least 20 valid learners',
                body: 'Delete the blue sample rows, repeat the same Guardian ID for siblings, and use single Admit Learner for fewer than 20.',
              },
              {
                step: 3,
                title: 'Save as .xlsx & upload below',
                body: 'Keep row 1 headers unchanged, upload the workbook, and preview your records.',
              },
              {
                step: 4,
                title: 'Start import & wait to finish',
                body: 'All other actions stay locked while the progress bar imports learners into the school.',
              },
            ].map((item) => (
              <li
                key={item.step}
                className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/50"
              >
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-sky-600 text-[10px] font-bold text-white">
                  {item.step}
                </span>
                <div className="min-w-0">
                  <p className="font-bold text-slate-800 dark:text-slate-100">{item.title}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                    {item.body}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          {/* Template Download Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-sky-50/70 p-3 dark:border-slate-800 dark:bg-sky-950/30">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <FileSpreadsheet className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <span>Need the standardized Excel (.xlsx) template?</span>
            </div>
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading || importing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-xs font-bold text-sky-700 transition-colors hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-sky-800 dark:bg-[#0c1830] dark:text-sky-300"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading ? 'Downloading…' : 'Download .xlsx Template'}
            </button>
          </div>

          {/* File Upload */}
          {!summary && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Choose Excel File (.xlsx) — minimum {MIN_BULK_IMPORT_STUDENTS} valid learners
              </label>
              <input
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={handleFileChange}
                disabled={parsing || importing}
                className="w-full cursor-pointer rounded-xl border border-slate-200 bg-white p-2 text-xs text-slate-600 file:mr-3 file:cursor-pointer file:rounded-xl file:border-0 file:bg-sky-500 file:px-4 file:py-2 file:text-xs file:font-bold file:text-white hover:file:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-[#091326] dark:text-slate-300"
              />
              {parsing && (
                <p role="status" className="mt-1.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                  Reading Excel workbook…
                </p>
              )}
              {!parsing && parseError && (
                <div
                  role="alert"
                  className="mt-2 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/90 p-3 text-xs text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/30 dark:text-rose-200"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span>{parseError}</span>
                </div>
              )}
              {!parsing && fileName && (
                <p className="mt-1.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                  Loaded: {fileName} ({validRows.length} valid learner row{validRows.length === 1 ? '' : 's'}
                  {totalFileRows > validRows.length ? ` of ${totalFileRows}` : ''})
                </p>
              )}
            </div>
          )}

          {/* Warnings from parse */}
          {!summary && warnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
              <p className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                {warnings.length} validation warning{warnings.length === 1 ? '' : 's'} detected (those rows will be skipped during import)
              </p>
              <ul className="mt-1.5 max-h-24 list-disc space-y-0.5 overflow-y-auto pl-5 text-[11px]">
                {warnings.slice(0, 15).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
                {warnings.length > 15 && <li>…and {warnings.length - 15} more</li>}
              </ul>
            </div>
          )}

          {/* Guardian conflict warnings from parse */}
          {!summary && !importing && guardianWarnings.length > 0 && (
            <div
              role="alert"
              className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-700/80 dark:bg-amber-950/40 dark:text-amber-100"
            >
              <p className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                {guardianWarnings.length} potential guardian conflict{guardianWarnings.length === 1 ? '' : 's'} detected
              </p>
              <p className="text-[11px] leading-snug text-amber-900/90 dark:text-amber-200/90">
                Check for misspelled parent names, wrong phone numbers, or mistyped ID numbers before importing.
              </p>
              <ul className="max-h-32 list-disc space-y-1 overflow-y-auto pl-5 text-[11px]">
                {guardianWarnings.slice(0, 25).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
                {guardianWarnings.length > 25 && (
                  <li>…and {guardianWarnings.length - 25} more</li>
                )}
              </ul>
              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-amber-300/80 bg-white/80 p-2 text-[11px] font-semibold text-slate-800 dark:border-amber-700/60 dark:bg-[#091326] dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={acknowledgedGuardianWarnings}
                  onChange={(e) => setAcknowledgedGuardianWarnings(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-amber-600"
                />
                <span>I have reviewed the guardian conflict warnings and want to proceed anyway.</span>
              </label>
            </div>
          )}

          {/* Preview Table */}
          {!summary && !importing && shownPreviewRows.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Data Preview (Showing {shownPreviewRows.length} of {allPreviewRows.length} Rows)
              </h4>
              <div
                className="workspace-table-scroll max-h-60 max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#091326]"
                role="region"
                aria-label="Scrollable preview table"
                tabIndex={0}
              >
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 bg-sky-50 font-bold text-sky-900 dark:bg-sky-950 dark:text-sky-200">
                    <tr>
                      <th className="p-2">Row</th>
                      <th className="p-2">Assessment No</th>
                      <th className="p-2">Name</th>
                      <th className="p-2">Class</th>
                      <th className="p-2">Guardian</th>
                      <th className="p-2">Phone</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {shownPreviewRows.map((row, index) => (
                      <tr key={index}>
                        <td className="p-2 font-mono text-slate-500 dark:text-slate-400">
                          {index + 2}
                        </td>
                        <td className="p-2 font-mono text-sky-700 dark:text-sky-300">
                          {row.assessmentNumber || '—'}
                        </td>
                        <td className="p-2">
                          {[row.firstName, row.middleName, row.lastName].filter(Boolean).join(' ')}
                        </td>
                        <td className="p-2">{row.className}</td>
                        <td className="p-2">{row.guardianFullName}</td>
                        <td className="p-2">{row.guardianPhoneNumber}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {allPreviewRows.length > 10 && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2">
                    {remainingPreviewRows > 0 && (
                      <button
                        type="button"
                        onClick={() => setVisiblePreviewCount((count) => count + 10)}
                        className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 font-semibold text-sky-700 transition-colors hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300 dark:hover:bg-sky-900/60"
                      >
                        Show next {nextBatchCount}
                      </button>
                    )}
                    {remainingPreviewRows > 10 && (
                      <button
                        type="button"
                        onClick={() => setVisiblePreviewCount(allPreviewRows.length)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-[#0c1830] dark:text-slate-300 dark:hover:bg-slate-800/80"
                      >
                        Show all ({allPreviewRows.length})
                      </button>
                    )}
                  </div>
                  {shownPreviewRows.length > 10 && (
                    <button
                      type="button"
                      onClick={() => setVisiblePreviewCount(10)}
                      className="font-semibold text-slate-500 underline-offset-2 hover:text-slate-700 hover:underline dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      Show first 10
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Live Progress Bar & UI Lock Indicator */}
          {importing && (
            <div
              role="status"
              aria-live="polite"
              className="space-y-2.5 rounded-xl border border-sky-200 bg-sky-50/70 p-4 dark:border-sky-800 dark:bg-sky-950/40"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-bold text-sky-900 dark:text-sky-200">
                  <Lock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  Importing learners — please keep this page open
                </span>
                <span className="font-mono font-bold text-sky-800 dark:text-sky-200">
                  {progressPct}%
                </span>
              </div>
              <div className="h-3 w-full overflow-hidden rounded-full bg-sky-100 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-sky-600 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Processed <strong>{processedCount}</strong> of <strong>{validRows.length}</strong> valid rows ·{' '}
                <span className="text-emerald-700 dark:text-emerald-400">{insertedCount} imported</span> ·{' '}
                <span className="text-amber-700 dark:text-amber-400">{skippedCount} skipped</span>
              </p>
            </div>
          )}

          {/* Final Summary */}
          {summary && (
            <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs dark:border-emerald-800/70 dark:bg-emerald-950/30">
              <div className="flex items-center gap-2 font-bold text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Import finished</span>
              </div>
              <p className="text-slate-700 dark:text-slate-200">
                Processed <strong>{summary.totalRows}</strong> row(s):{' '}
                <strong className="text-emerald-700 dark:text-emerald-300">{summary.insertedCount} imported</strong> and activated immediately,{' '}
                <strong className="text-amber-700 dark:text-amber-300">{summary.skippedCount} skipped</strong>.
              </p>
              {summary.errors.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-white p-2.5 dark:border-amber-800/60 dark:bg-[#091326]">
                  <p className="mb-1 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                    Skipped row details
                  </p>
                  <ul className="max-h-32 list-disc space-y-0.5 overflow-y-auto pl-5 text-[11px] text-slate-600 dark:text-slate-300">
                    {summary.errors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
            {summary ? (
              <button
                type="button"
                onClick={handleDone}
                className="workspace-button-primary"
              >
                Done
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={importing}
                  className="workspace-button-secondary disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleStartImport}
                  disabled={
                    importing ||
                    parsing ||
                    validRows.length < MIN_BULK_IMPORT_STUDENTS ||
                    (guardianWarnings.length > 0 && !acknowledgedGuardianWarnings)
                  }
                  className="workspace-button-primary disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {importing ? (
                    <div className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {importing ? 'Importing…' : `Start Import (${validRows.length})`}
                </button>
              </>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
};
