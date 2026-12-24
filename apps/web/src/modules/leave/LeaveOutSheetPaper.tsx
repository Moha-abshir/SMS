import React from 'react';
import { formatDate } from '../../lib/formatters';

export interface LeaveSlipData {
  request: any;
  teacher: {
    id?: string;
    firstName: string;
    lastName: string;
    email?: string | null;
  };
  standingInTeacher?: {
    id?: string;
    firstName: string;
    lastName: string;
    email?: string | null;
    phoneNumber?: string | null;
  } | null;
  settings?: {
    schoolName?: string;
    postalAddress?: string;
    city?: string;
    logoUrl?: string | null;
  } | null;
  classTeacherOf?: { id?: string; name: string } | null;
  isReturned?: boolean;
  returnedAt?: string | null;
}

/** Pure-white A4 printable official Teaching Staff Leave Out Sheet. */
export const LeaveOutSheetPaper: React.FC<{ data: LeaveSlipData }> = ({ data }) => {
  const showStandIn = Boolean(data.classTeacherOf || data.standingInTeacher);

  return (
    <div
      id="leave-slip-printable"
      className="physical-paper-document mx-auto w-full max-w-[760px] shadow-2xl shadow-black/40 border border-slate-300 p-8 sm:p-14 select-text"
      style={{
        backgroundColor: '#ffffff',
        color: '#000000',
        fontFamily: "'Times New Roman', Times, serif",
        boxSizing: 'border-box',
      }}
    >
      {/* 1. Official Centered Header */}
      <div style={{ textAlign: 'center', fontWeight: 'bold', marginBottom: '28px', color: '#000000' }}>
        <div style={{ textDecoration: 'underline', fontSize: '15pt', letterSpacing: '0.5px' }}>
          {(data.settings?.schoolName || 'Eldoret Muslim Academy').toUpperCase()}
        </div>
        <div style={{ textDecoration: 'underline', fontSize: '12pt', marginTop: '4px' }}>
          {data.settings?.postalAddress || 'P.O BOX 5080-30100'}
        </div>
        <div style={{ fontSize: '12pt', marginTop: '2px' }}>
          {data.settings?.city || 'ELDORET.'}
        </div>
        <div style={{ textDecoration: 'underline', fontSize: '13pt', marginTop: '18px', letterSpacing: '0.5px' }}>
          TEACHING STAFF LEAVE OUT SHEET
        </div>
      </div>

      {/* 2. First sentence */}
      <div style={{ fontSize: '12pt', lineHeight: '2.2', marginTop: '14px', color: '#000000' }}>
        <span>I &nbsp;MR/MRS/MISS</span>
        <span
          style={{
            borderBottom: '1.5px dotted #000',
            padding: '0 12px',
            fontWeight: 600,
            minWidth: '280px',
            display: 'inline-block',
            textAlign: 'center',
          }}
        >
          {data.teacher.firstName} {data.teacher.lastName}
        </span>
        <span>Wish to apply for permission off my duties and responsibility.</span>
      </div>

      {/* 3. Second sentence (Date, Departure Time, Duration) */}
      <div style={{ fontSize: '12pt', lineHeight: '2.2', marginTop: '10px', color: '#000000' }}>
        <span>Date</span>
        <span
          style={{
            borderBottom: '1.5px dotted #000',
            padding: '0 10px',
            fontWeight: 600,
            minWidth: '140px',
            display: 'inline-block',
            textAlign: 'center',
          }}
        >
          {formatDate(data.request.startDate)}
        </span>
        <span>at</span>
        <span
          style={{
            borderBottom: '1.5px dotted #000',
            padding: '0 10px',
            fontWeight: 600,
            minWidth: '110px',
            display: 'inline-block',
            textAlign: 'center',
          }}
        >
          {data.request.departureTime || '08:30 AM'}
        </span>
        <span>I shall be away for</span>
        <span
          style={{
            borderBottom: '1.5px dotted #000',
            padding: '0 10px',
            fontWeight: 600,
            minWidth: '110px',
            display: 'inline-block',
            textAlign: 'center',
          }}
        >
          {data.request.duration || '2 Hours'}
        </span>
        <span>(hours/days).Reasons for seeking permission ;</span>
      </div>

      {/* 4. Three Numbered Reasons with Dotted Lines */}
      <div style={{ fontSize: '12pt', lineHeight: '2.4', marginTop: '12px', marginBottom: '16px', color: '#000000' }}>
        <div style={{ display: 'flex', alignItems: 'baseline' }}>
          <span style={{ fontWeight: 'bold', width: '28px' }}>1.</span>
          <span style={{ borderBottom: '1.5px dotted #000', flex: 1, padding: '0 8px', fontWeight: 500 }}>
            {data.request.reasons?.[0] || ''}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', marginTop: '4px' }}>
          <span style={{ fontWeight: 'bold', width: '28px' }}>2.</span>
          <span style={{ borderBottom: '1.5px dotted #000', flex: 1, padding: '0 8px', fontWeight: 500 }}>
            {data.request.reasons?.[1] || ''}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', marginTop: '4px' }}>
          <span style={{ fontWeight: 'bold', width: '28px' }}>3.</span>
          <span style={{ borderBottom: '1.5px dotted #000', flex: 1, padding: '0 8px', fontWeight: 500 }}>
            {data.request.reasons?.[2] || ''}
          </span>
        </div>
      </div>

      {/* 5. Stand-in Teacher Section (ONLY for Class Teachers) */}
      {showStandIn && (
        <div style={{ fontSize: '12pt', lineHeight: '2.2', marginTop: '14px', color: '#000000' }}>
          <span>In my absence MR/MRS/MISS</span>
          <span
            style={{
              borderBottom: '1.5px dotted #000',
              padding: '0 12px',
              fontWeight: 600,
              minWidth: '260px',
              display: 'inline-block',
              textAlign: 'center',
            }}
          >
            {data.standingInTeacher
              ? `${data.standingInTeacher.firstName} ${data.standingInTeacher.lastName}`
              : ''}
          </span>
          <span>will be standing in my position.</span>
        </div>
      )}

      {/* 6. Signatures Section (Stand-in signature ONLY for Class Teachers) */}
      <div style={{ fontSize: '12pt', lineHeight: '2.4', marginTop: '20px', color: '#000000' }}>
        <div style={{ display: 'flex', alignItems: 'baseline' }}>
          <span style={{ minWidth: '280px' }}>Teacher seeking permission signature</span>
          <span style={{ borderBottom: '1.5px dotted #000', flex: 1 }} />
        </div>
        {showStandIn && (
          <div style={{ display: 'flex', alignItems: 'baseline', marginTop: '8px' }}>
            <span style={{ minWidth: '280px' }}>Teacher requested to stand in signature</span>
            <span style={{ borderBottom: '1.5px dotted #000', flex: 1 }} />
          </div>
        )}
      </div>

      {/* 7. Deputy / Headteacher Approval Section */}
      <div style={{ borderTop: '1px solid #000', marginTop: '28px', paddingTop: '16px', fontSize: '11.5pt', lineHeight: '2.2', color: '#000000' }}>
        <div style={{ fontWeight: 'bold', textTransform: 'uppercase' }}>
          DEPUTY/ HEADTEACHER'S ( <span style={{ textDecoration: 'underline' }}>Approved</span>/Not approved )
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', marginTop: '6px' }}>
          <span style={{ minWidth: '80px' }}>Reason(s)</span>
          <span style={{ borderBottom: '1.5px dotted #000', flex: 1, padding: '0 8px', fontWeight: 500 }}>
            {data.request.deputyReason || 'Approved official leave request'}
          </span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', flex: 1, marginRight: '24px' }}>
            <span style={{ whiteSpace: 'nowrap' }}>HEAD TEACHER'S SIGNATURE</span>
            <span style={{ borderBottom: '1.5px dotted #000', flex: 1, marginLeft: '6px' }} />
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', width: '220px' }}>
            <span style={{ marginRight: '6px' }}>DATE</span>
            <span style={{ borderBottom: '1.5px dotted #000', flex: 1, padding: '0 6px', fontWeight: 500, textAlign: 'center' }}>
              {formatDate(data.request.createdAt || new Date())}
            </span>
          </div>
        </div>
      </div>

      {/* 8. Headteacher / Director Section */}
      <div style={{ borderTop: '1px solid #000', marginTop: '24px', paddingTop: '16px', fontSize: '11.5pt', color: '#000000' }}>
        <div style={{ fontWeight: 'bold', textTransform: 'uppercase' }}>
          HEADTEACHER ( Approved/Not approved )
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', marginTop: '6px' }}>
          <span style={{ minWidth: '80px' }}>Reason(s)</span>
          <span style={{ borderBottom: '1.5px dotted #000', flex: 1, padding: '0 8px', fontWeight: 500 }}>
            {data.request.headTeacherReason || 'Approved'}
          </span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', flex: 1, marginRight: '24px' }}>
            <span style={{ whiteSpace: 'nowrap' }}>DIRECTOR'S SIGNATURE</span>
            <span style={{ borderBottom: '1.5px dotted #000', flex: 1, marginLeft: '6px' }} />
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', width: '220px' }}>
            <span style={{ marginRight: '6px' }}>DATE</span>
            <span style={{ borderBottom: '1.5px dotted #000', flex: 1, padding: '0 6px', fontWeight: 500, textAlign: 'center' }}>
              {formatDate(data.request.createdAt || new Date())}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
