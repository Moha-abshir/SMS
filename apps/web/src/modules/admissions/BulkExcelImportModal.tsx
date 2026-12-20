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

const BATCH_SIZE = 20;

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
  const [parsedRows, setParsedRows] = useState<ImportRow[]>([]);
  const [previewRows, setPreviewRows] = useState<ImportRow[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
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
    setParsedRows([]);
    setPreviewRows([]);
    setWarnings([]);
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
      setParsedRows(Array.isArray(data?.rows) ? data.rows : []);
      setPreviewRows(Array.isArray(data?.previewRows) ? data.previewRows : []);
      setWarnings(Array.isArray(data?.warnings) ? data.warnings : []);
      toast.success(`Loaded ${data?.totalRows ?? 0} learner row(s) from ${file.name}`);
    } catch (error: any) {
      setFileName('');
      toast.error(error.response?.data?.message || 'Could not read the Excel workbook.');
    } finally {
      setParsing(false);
      event.target.value = '';
    }
  };

  const handleStartImport = async () => {
    if (importing || parsedRows.length === 0) return;

    setImporting(true);
    setProcessedCount(0);
    setInsertedCount(0);
    setSkippedCount(0);
    setSummary(null);

    let totalInserted = 0;
    let totalSkipped = 0;
    let processed = 0;
    const allErrors: string[] = [];

    try {
      for (let offset = 0; offset < parsedRows.length; offset += BATCH_SIZE) {
        const batch = parsedRows.slice(offset, offset + BATCH_SIZE);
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
          // Offset row numbers in error messages so they reflect Excel row positions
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

        processed += batch.length;
        setProcessedCount(processed);
        setInsertedCount(totalInserted);
        setSkippedCount(totalSkipped);
      }

      setSummary({
        totalRows: parsedRows.length,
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
    parsedRows.length > 0 ? Math.min(100, Math.round((processedCount / parsedRows.length) * 100)) : 0;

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
                title: 'Fill in learner & parent details',
                body: 'Open in Excel, delete the blue sample rows, and repeat the same Guardian ID for siblings.',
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
                Choose Excel File (.xlsx)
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
              {!parsing && fileName && (
                <p className="mt-1.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                  Loaded: {fileName} ({parsedRows.length} learner row{parsedRows.length === 1 ? '' : 's'})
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

          {/* Preview Table */}
          {!summary && !importing && previewRows.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Data Preview (First {previewRows.length} of {parsedRows.length} Rows)
              </h4>
              <div
                className="workspace-table-scroll max-h-48 max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#091326]"
                role="region"
                aria-label="Scrollable preview table"
                tabIndex={0}
              >
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-sky-50 font-bold text-sky-900 dark:bg-sky-950/60 dark:text-sky-200">
                    <tr>
                      <th className="p-2">Assessment No</th>
                      <th className="p-2">Name</th>
                      <th className="p-2">Class</th>
                      <th className="p-2">Guardian</th>
                      <th className="p-2">Phone</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {previewRows.map((row, index) => (
                      <tr key={index}>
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
                Processed <strong>{processedCount}</strong> of <strong>{parsedRows.length}</strong> rows ·{' '}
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
                  disabled={importing || parsing || parsedRows.length === 0}
                  className="workspace-button-primary disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {importing ? (
                    <div className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {importing ? 'Importing…' : `Start Import (${parsedRows.length})`}
                </button>
              </>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
};
