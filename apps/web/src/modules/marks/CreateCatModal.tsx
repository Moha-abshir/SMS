import React, { useEffect, useId, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { Modal } from '../../components/Modal';

interface CreateCatModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (createdCat: any) => void;
  termId?: string;
  preselectedAllocation?: {
    classId: string;
    className: string;
    subjectId: string;
    subjectName: string;
    cats: any[];
  } | null;
  allocations: Array<{
    classId: string;
    className: string;
    subjectId: string;
    subjectName: string;
    cats: any[];
  }>;
}

const NUMBERS = Array.from({ length: 10 }, (_, index) => index + 1);
const PRESET_MARKS = [20, 30, 40, 50, 100];

export const CreateCatModal: React.FC<CreateCatModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  termId,
  preselectedAllocation,
  allocations,
}) => {
  const allocationSelectId = useId();
  const catNumberSelectId = useId();
  const maxMarksInputId = useId();

  const [selectedKey, setSelectedKey] = useState<string>('');
  const [catNumber, setCatNumber] = useState<number>(1);
  const [maxMarks, setMaxMarks] = useState<number>(100);
  const [loading, setLoading] = useState(false);

  const currentAllocation = allocations.find(
    (row) => `${row.classId}::${row.subjectId}` === selectedKey,
  );
  const usedNumbers = new Set(currentAllocation?.cats.map((cat) => cat.catNumber));
  const numberAvailable = NUMBERS.some(
    (number) => number === catNumber && !usedNumbers.has(number),
  );

  useEffect(() => {
    if (!isOpen) return;
    if (preselectedAllocation) {
      setSelectedKey(`${preselectedAllocation.classId}::${preselectedAllocation.subjectId}`);
      const existingNums = preselectedAllocation.cats.map((c) => c.catNumber);
      const nextNum = NUMBERS.find((number) => !existingNums.includes(number)) ?? 0;
      setCatNumber(nextNum);
    } else if (allocations.length > 0) {
      const match = allocations.find(
        (a) => `${a.classId}::${a.subjectId}` === selectedKey,
      );
      const target = match || allocations[0];
      setSelectedKey(`${target.classId}::${target.subjectId}`);
      const existingNums = target.cats.map((c) => c.catNumber);
      const nextNum = NUMBERS.find((number) => !existingNums.includes(number)) ?? 0;
      setCatNumber(nextNum);
    }
  }, [preselectedAllocation, allocations, isOpen]);

  const handleAllocationChange = (key: string) => {
    setSelectedKey(key);
    const target = allocations.find((a) => `${a.classId}::${a.subjectId}` === key);
    if (target) {
      const existingNums = target.cats.map((c) => c.catNumber);
      const nextNum = NUMBERS.find((number) => !existingNums.includes(number)) ?? 0;
      setCatNumber(nextNum);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedKey || !numberAvailable) {
      toast.error('Choose a learning area and an available CAT number');
      return;
    }

    const [classId, subjectId] = selectedKey.split('::');
    if (!classId || !subjectId) {
      toast.error('Invalid class or subject selection');
      return;
    }

    try {
      setLoading(true);
      const res = await apiClient.post('/api/cats', {
        classId,
        subjectId,
        catNumber,
        maxMarks,
        ...(termId ? { termId } : {}),
      });

      const created = res.data?.data || res.data;
      toast.success(`CAT ${catNumber} created successfully.`);
      onCreated(created);
      onClose();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to create CAT assessment');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Create Continuous Assessment"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          National transition cohorts (Grades 3, 6, and 9).
        </p>

        <div className="space-y-1">
          <label
            htmlFor={allocationSelectId}
            className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
          >
            Class &amp; Learning Area
          </label>
          <select
            id={allocationSelectId}
            name="allocation"
            autoFocus
            value={selectedKey}
            onChange={(e) => handleAllocationChange(e.target.value)}
            className="workspace-input block w-full"
          >
            {allocations.map((alloc) => (
              <option
                key={`${alloc.classId}::${alloc.subjectId}`}
                value={`${alloc.classId}::${alloc.subjectId}`}
              >
                {alloc.className} · {alloc.subjectName}
                {alloc.cats.length > 0
                  ? ` (${alloc.cats.length} CAT${alloc.cats.length > 1 ? 's' : ''} recorded)`
                  : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label
            htmlFor={catNumberSelectId}
            className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
          >
            CAT Number
          </label>
          <select
            id={catNumberSelectId}
            name="catNumber"
            className="workspace-input block w-full"
            value={catNumber}
            onChange={(event) => setCatNumber(Number(event.target.value))}
          >
            {!catNumber && <option value={0}>No CAT numbers available this term</option>}
            {NUMBERS.map((number) => (
              <option key={number} value={number} disabled={usedNumbers.has(number)}>
                CAT {number}
                {usedNumbers.has(number) ? ' · Already created' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={maxMarksInputId}
            className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
          >
            Total / Out of Marks
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id={maxMarksInputId}
              name="maxMarks"
              type="number"
              inputMode="numeric"
              min={5}
              max={1000}
              required
              value={maxMarks}
              onChange={(e) => setMaxMarks(Number(e.target.value))}
              className="workspace-input w-24 text-center font-semibold tabular-nums"
            />
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Common maximum marks">
              {PRESET_MARKS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setMaxMarks(preset)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                    maxMarks === preset
                      ? 'border-sky-500 bg-sky-500 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-300 dark:hover:border-sky-700 dark:hover:text-sky-300'
                  }`}
                >
                  /{preset}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3 dark:border-[#162b4d]">
          <button
            type="button"
            onClick={onClose}
            className="workspace-button-secondary"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading || !numberAvailable}
            className="workspace-button-primary disabled:opacity-50"
          >
            {loading ? (
              <span>Creating…</span>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Create CAT</span>
              </>
            )}
          </button>
        </div>
      </form>
    </Modal>
  );
};
