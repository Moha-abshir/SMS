import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { FileText, Printer, Plus, Trash2, Eye, Pencil } from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { formatDate } from '../../lib/formatters';
import { Modal } from '../../components/Modal';
import { printElement } from '../../lib/printElement';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';
import { hasVisibleLetterText, safeSetLetterHtml } from './letterHtml';
import { RichTextLetterEditor } from './RichTextLetterEditor';

const SafeLetterBody: React.FC<{ html: string }> = ({ html }) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    void safeSetLetterHtml(el, html);
  }, [html]);

  return (
    <div
      ref={ref}
      className="letter-rich-content text-xs sm:text-sm leading-relaxed text-slate-900 min-h-[220px] py-2"
    />
  );
};

interface LetterItem {
  id: string;
  title: string;
  recipientName?: string;
  recipientAddress?: string;
  body: string;
  letterDate: string;
  status: string;
}

export const OfficialLetterView: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [letters, setLetters] = useState<LetterItem[]>([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingLetter, setEditingLetter] = useState<LetterItem | null>(null);
  const [printModalData, setPrintModalData] = useState<{ letter: LetterItem; settings: any } | null>(null);

  const [form, setForm] = useState({
    title: '',
    recipientName: '',
    recipientAddress: '',
    body: '',
  });

  const [submitting, setSubmitting] = useState(false);
  const [bodyError, setBodyError] = useState<string | null>(null);
  const [editorSession, setEditorSession] = useState(0);
  const [deletingLetterId, setDeletingLetterId] = useState<string | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);

  const fetchLetters = async () => {
    try {
      setLoading(true);
      const res = await apiClient.get('/api/official-letters');
      setLetters(res.data.data || []);
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to load official letters');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLetters();
  }, []);

  const handleCloseLetterModal = () => {
    setShowCreateModal(false);
    setEditingLetter(null);
    setBodyError(null);
    setForm({ title: '', recipientName: '', recipientAddress: '', body: '' });
  };

  const handleOpenCreateModal = () => {
    setEditingLetter(null);
    setBodyError(null);
    setForm({ title: '', recipientName: '', recipientAddress: '', body: '' });
    setEditorSession((s) => s + 1);
    setShowCreateModal(true);
  };

  const handleOpenEditModal = (letter: LetterItem) => {
    setEditingLetter(letter);
    setBodyError(null);
    setForm({
      title: letter.title,
      recipientName: letter.recipientName || '',
      recipientAddress: letter.recipientAddress || '',
      body: letter.body,
    });
    setEditorSession((s) => s + 1);
    setShowCreateModal(true);
  };

  const handleSaveLetter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!hasVisibleLetterText(form.body)) {
      setBodyError('Please enter the official letter body.');
      return;
    }
    setBodyError(null);
    try {
      setSubmitting(true);
      if (editingLetter) {
        await apiClient.put(`/api/official-letters/${editingLetter.id}`, form);
        toast.success('Official letter updated');
      } else {
        await apiClient.post('/api/official-letters', form);
        toast.success('Official letter generated and archived');
      }
      handleCloseLetterModal();
      fetchLetters();
    } catch (error: any) {
      toast.error(error.response?.data?.message || (editingLetter ? 'Failed to update letter' : 'Failed to generate letter'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenPrintPreview = async (letterId: string) => {
    if (loadingPreviewId) return;
    try {
      setLoadingPreviewId(letterId);
      const res = await apiClient.get(`/api/official-letters/${letterId}/print`);
      setPrintModalData(res.data.data);
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to prepare print preview');
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleDeleteLetter = async (id: string) => {
    if (deletingLetterId) return;
    if (!confirm('Are you sure you want to delete this letter?')) return;
    try {
      setDeletingLetterId(id);
      await apiClient.delete(`/api/official-letters/${id}`);
      toast.success('Letter deleted');
      await fetchLetters();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to delete letter');
    } finally {
      setDeletingLetterId(null);
    }
  };

  const triggerPrint = () => {
    printElement('official-letter-paper', printModalData?.letter.title || 'Official Letter');
  };

  return (
    <PageLoadingWrapper
      isLoading={loading}
      title="Official Academy Communications"
      subtitle="Loading official letter templates, school branding, and correspondence records..."
      icon={FileText}
    >
      <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="workspace-page max-w-5xl mx-auto"
    >
      {/* Header Banner */}
      <WorkspaceHeader icon={FileText} title="Official Letters" description="Draft school letters and browse saved correspondence.">
        <button
          onClick={handleOpenCreateModal}
          className="w-full sm:w-auto justify-center min-h-[42px] px-4 py-2.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-sm transition-all shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Generate New Letter
        </button>
      </WorkspaceHeader>

      {/* Letters List Table */}
      <div className="workspace-panel space-y-4 min-w-0">
        <h3 className="text-sm font-bold text-slate-700 flex items-center gap-2">
          <FileText className="w-4 h-4 text-sky-600" />
          Archived Official Letters ({letters.length})
        </h3>

        <div className="overflow-x-auto max-w-full overscroll-x-contain workspace-table-scroll" role="region" aria-label="Scrollable table" tabIndex={0}>
          <table className="w-full text-left text-xs min-w-[640px]">
            <thead className="bg-sky-50/80 text-sky-900 font-bold uppercase tracking-wider border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-4">Subject Title</th>
                <th className="py-2.5 px-4">Recipient Name</th>
                <th className="py-2.5 px-4">Recipient Address</th>
                <th className="py-2.5 px-4 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {letters.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400 italic">
                    No official letters generated yet. Click "Generate New Letter" to create your first letterhead.
                  </td>
                </tr>
              ) : (
                letters.map((letItem) => (
                  <tr key={letItem.id} className="hover:bg-sky-50/40 transition-colors">
                    <td className="py-2.5 px-4 font-semibold text-slate-500 font-mono">
                      {formatDate(letItem.letterDate)}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-slate-800">
                      {letItem.title}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-slate-700">
                      {letItem.recipientName || 'N/A'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500">
                      {letItem.recipientAddress || 'N/A'}
                    </td>
                    <td className="py-2.5 px-4 text-center">
                      <div className="flex items-center justify-center gap-2">
                        <button
                          onClick={() => handleOpenPrintPreview(letItem.id)}
                          disabled={loadingPreviewId === letItem.id}
                          className="px-3 py-1.5 bg-sky-50 text-sky-700 border border-slate-200 hover:bg-sky-100 font-bold text-[11px] rounded-xl transition-colors flex items-center gap-1 shadow-xs disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                          {loadingPreviewId === letItem.id ? (
                            <div className="w-3.5 h-3.5 border-2 border-sky-600 border-t-transparent rounded-full animate-spin shrink-0" />
                          ) : (
                            <Eye className="w-3.5 h-3.5 text-sky-600" />
                          )}
                          {loadingPreviewId === letItem.id ? 'Loading...' : 'Preview / Print'}
                        </button>
                        <button
                          onClick={() => handleOpenEditModal(letItem)}
                          className="p-1.5 text-slate-400 hover:text-sky-600 rounded-lg transition-colors cursor-pointer"
                          title="Edit Letter"
                          aria-label={`Edit ${letItem.title}`}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDeleteLetter(letItem.id)}
                          disabled={deletingLetterId === letItem.id}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          title="Delete Letter"
                        >
                          {deletingLetterId === letItem.id ? (
                            <div className="w-4 h-4 border-2 border-red-500 border-t-transparent rounded-full animate-spin shrink-0" />
                          ) : (
                            <Trash2 className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Generate / Edit Letter Modal */}
      <Modal
        isOpen={showCreateModal}
        onClose={handleCloseLetterModal}
        title={editingLetter ? 'Edit Official Letter' : 'Generate Official Letter'}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSaveLetter} className="workspace-page">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Letter Title / Subject Line *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Official Recommendation Letter for Learner Transfer"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Recipient Name
              </label>
              <input
                type="text"
                placeholder="e.g. Mr. John Doe / To Whom It May Concern"
                value={form.recipientName}
                onChange={(e) => setForm({ ...form, recipientName: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Recipient Address / Institution
              </label>
              <input
                type="text"
                placeholder="e.g. Ministry of Education / Eldoret"
                value={form.recipientAddress}
                onChange={(e) => setForm({ ...form, recipientAddress: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs text-slate-800 outline-none focus:border-sky-500 transition-colors"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="official-letter-body-editor"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Official Letter Content / Body *
            </label>
            <RichTextLetterEditor
              editorId="official-letter-body-editor"
              resetKey={`${editingLetter?.id || 'new'}-${editorSession}`}
              value={form.body}
              onChange={(html) => {
                setForm((prev) => ({ ...prev, body: html }));
                if (bodyError && hasVisibleLetterText(html)) {
                  setBodyError(null);
                }
              }}
              error={bodyError}
              placeholder="Write the official body text of the letter here..."
            />
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={handleCloseLetterModal}
              className="px-4 py-2 bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 font-bold text-xs rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {submitting && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0" />}
              {submitting ? (editingLetter ? 'Saving...' : 'Generating...') : (editingLetter ? 'Save Changes' : 'Generate & Archive')}
            </button>
          </div>
        </form>
      </Modal>

      {/* Printable A4 Letterhead Preview Modal */}
      {printModalData && (
        <Modal isOpen={!!printModalData} onClose={() => setPrintModalData(null)} title="Official Letterhead Preview" maxWidth="max-w-3xl">
          <div id="official-letter-print-root" className="space-y-3">
            <div className="no-print flex justify-end pb-1">
              <button
                onClick={triggerPrint}
                className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <Printer className="w-4 h-4" /> Print A4 Letter
              </button>
            </div>

            {/* Pure A4 Letter Paper Canvas on Desk Backdrop */}
            <div className="overflow-x-auto p-3 sm:p-4 bg-slate-200/70 dark:bg-[#060c18] rounded-lg max-w-full overscroll-x-contain">
              <div
                id="official-letter-paper"
                className="physical-paper-document min-w-[580px] max-w-[760px] p-6 sm:p-12 md:p-14 bg-white text-black rounded-sm border border-slate-300 shadow-2xl shadow-black/40 space-y-6 mx-auto select-text"
                style={{
                  backgroundColor: '#ffffff',
                  color: '#000000',
                  fontFamily: "'Times New Roman', Times, serif",
                  lineHeight: '1.6',
                  boxSizing: 'border-box',
                }}
              >
                {/* Header Letterhead */}
                <div className="flex items-center gap-4 sm:gap-5 border-b-2 border-slate-900 pb-4 text-left">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 shrink-0 flex items-center justify-center">
                    <img
                      src={printModalData.settings.logoUrl || '/logo.svg'}
                      alt={`${printModalData.settings.schoolName || 'School'} Logo`}
                      className="w-full h-full object-contain"
                      onError={(e) => {
                        if (!e.currentTarget.src.endsWith('/logo.svg')) {
                          e.currentTarget.src = '/logo.svg';
                        }
                      }}
                    />
                  </div>
                  <div className="flex-1">
                    <h1 className="text-lg sm:text-2xl font-black uppercase tracking-wider text-slate-900 leading-tight">
                      {printModalData.settings.schoolName || 'ELDORET MUSLIM ACADEMY'}
                    </h1>
                    {printModalData.settings.schoolMotto && (
                      <p className="text-xs font-bold italic text-slate-700 mt-0.5">
                        "{printModalData.settings.schoolMotto}"
                      </p>
                    )}
                    <p className="text-[10px] sm:text-[11px] text-slate-700 pt-1">
                      {printModalData.settings.poBox ? printModalData.settings.poBox : 'P.O. Box 7768 – 30100, Eldoret'}
                      {printModalData.settings.county ? ` | ${printModalData.settings.county}` : ' | Eldoret, Uasin Gishu'}
                    </p>
                    <p className="text-[10px] sm:text-[11px] text-slate-700">
                      Tel: {printModalData.settings.contactPhone || '+254 714731331'} | Email: {printModalData.settings.contactEmail || 'eldoretmuslimacademy@gmail.com'}
                    </p>
                  </div>
                </div>

                {/* Date & Recipient */}
                <div className="flex justify-between text-xs font-semibold text-slate-800 pt-2">
                  <div>
                    <p className="font-bold text-slate-900 text-xs">To:</p>
                    <p className="font-bold text-sm text-slate-900">{printModalData.letter.recipientName || 'To Whom It May Concern'}</p>
                    {printModalData.letter.recipientAddress && <p className="text-slate-700 text-xs">{printModalData.letter.recipientAddress}</p>}
                  </div>
                  <div className="text-right text-xs">
                    <p><span className="font-bold">Date:</span> {formatDate(printModalData.letter.letterDate)}</p>
                    <p><span className="font-bold">Ref:</span> EMA/HT/{printModalData.letter.id.substring(0, 6).toUpperCase()}</p>
                  </div>
                </div>

              {/* Subject Title */}
              <div className="text-center py-2.5 border-y-2 border-slate-300 font-extrabold uppercase tracking-wider text-xs sm:text-sm text-slate-900">
                RE: {printModalData.letter.title}
              </div>

              {/* Letter Body */}
              <SafeLetterBody html={printModalData.letter.body} />

              {/* Footer Signature & School Stamp Block */}
              <div className="signature-block pt-8 border-t border-slate-200 grid grid-cols-2 gap-6 text-xs text-slate-900">
                <div className="space-y-1">
                  <p className="font-semibold">Yours faithfully,</p>
                  <div className="pt-8">
                    <div className="border-b border-slate-800 w-44 mb-1" />
                    <p className="font-bold text-slate-900 uppercase text-[11px]">Headteacher's Signature</p>
                    <p className="text-slate-600 text-[11px] font-medium">{printModalData.settings.schoolName || 'Eldoret Muslim Academy'}</p>
                    <p className="text-[10px] text-slate-500 pt-2">Date: ________________________</p>
                  </div>
                </div>

                <div className="flex flex-col items-end justify-end">
                  {/* Clean Empty Dashed Box for Physical Rubber Stamp */}
                  <div className="w-36 h-24 border-2 border-dashed border-slate-400 rounded-xl bg-transparent" />
                </div>
              </div>
            </div>
            </div>
          </div>
        </Modal>
      )}
      </motion.div>
    </PageLoadingWrapper>
  );
};
