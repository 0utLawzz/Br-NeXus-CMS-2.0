import { useMemo, useState } from 'react';
import { Printer, X, FileCheck2 } from 'lucide-react';
import { CaseRecord, ClientRecord, SystemSettings } from '../types/cms';
import { formatShortDate } from '../lib/workflow';
import { BrandMark } from './BrandMark';

export type TmTemplateCode = 'TM-1' | 'TM-48';

interface TmTemplateModalProps {
  initialTemplate?: TmTemplateCode;
  caseData?: Partial<CaseRecord>;
  client?: ClientRecord | null;
  settings: SystemSettings;
  onClose: () => void;
}

export function TmTemplateModal({
  initialTemplate = 'TM-1',
  caseData,
  client,
  settings,
  onClose,
}: TmTemplateModalProps) {
  const [template, setTemplate] = useState<TmTemplateCode>(initialTemplate);
  const [markName, setMarkName] = useState(caseData?.markName || '');
  const [niceClass, setNiceClass] = useState(caseData?.niceClass || '');
  const [tmNumber, setTmNumber] = useState(caseData?.tmNumber || 'Pending Filing');
  const [caseRef, setCaseRef] = useState(caseData?.caseRef || 'DRAFT');
  const [applicantName, setApplicantName] = useState(
    client?.companyName || client?.name || caseData?.clientName || ''
  );
  const [applicantAddress, setApplicantAddress] = useState(
    [client?.address, client?.city, client?.country || 'Pakistan'].filter(Boolean).join(', ')
  );
  const [goodsDescription, setGoodsDescription] = useState('');
  const [userSince, setUserSince] = useState('Proposed to be used');
  const [registryCity, setRegistryCity] = useState(caseData?.city || 'Lahore');
  const [executionDate, setExecutionDate] = useState(new Date().toISOString().slice(0, 10));

  const title = useMemo(
    () =>
      template === 'TM-1'
        ? 'FORM TM-1 — Application for Registration of a Trademark'
        : 'FORM TM-48 — Authorization of Agent (Power of Attorney)',
    [template]
  );

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-start justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0">
      <div className="w-full max-w-4xl bg-white text-[#1A1324] rounded-2xl shadow-2xl overflow-hidden my-4 print:shadow-none print:rounded-none print:my-0">
        {/* Controls (hidden in print) */}
        <div className="no-print px-5 py-3.5 bg-[#20132E] text-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-[#FF6418]" />
            <span className="font-display text-sm font-bold">IPO Pakistan Filing Template</span>
            <div className="ml-2 flex items-center rounded-lg bg-white/10 p-0.5 text-xs">
              {(['TM-1', 'TM-48'] as TmTemplateCode[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setTemplate(code)}
                  className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                    template === code ? 'bg-[#FF6418] text-white' : 'text-white/75 hover:text-white'
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#FF6418] hover:bg-[#e55612] text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
              aria-label="Close template"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Editable fields strip (hidden in print) */}
        <div className="no-print px-6 py-4 bg-[#FAF8F5] border-b border-gray-200 space-y-3 text-xs">
          <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Editable draft integrated into Nexus using standard Pakistan IPO TM-1 / TM-48 structure. Review legal clauses against your finalized Brandex-Workflow master wording before filing.
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input value={applicantName} onChange={(e) => setApplicantName(e.target.value)} placeholder="Applicant / Company Name" className="px-2.5 py-1.5 rounded border border-gray-300 bg-white" />
            <input value={markName} onChange={(e) => setMarkName(e.target.value)} placeholder="Mark / Trademark Name" className="px-2.5 py-1.5 rounded border border-gray-300 bg-white" />
            <input value={niceClass} onChange={(e) => setNiceClass(e.target.value)} placeholder="Nice Class" className="px-2.5 py-1.5 rounded border border-gray-300 bg-white font-mono" />
            <input value={applicantAddress} onChange={(e) => setApplicantAddress(e.target.value)} placeholder="Applicant Full Address" className="px-2.5 py-1.5 rounded border border-gray-300 bg-white sm:col-span-2" />
            <input value={registryCity} onChange={(e) => setRegistryCity(e.target.value)} placeholder="Registry City" className="px-2.5 py-1.5 rounded border border-gray-300 bg-white" />
            {template === 'TM-1' && (
              <>
                <input value={goodsDescription} onChange={(e) => setGoodsDescription(e.target.value)} placeholder="Specification of goods / services" className="px-2.5 py-1.5 rounded border border-gray-300 bg-white sm:col-span-2" />
                <input value={userSince} onChange={(e) => setUserSince(e.target.value)} placeholder="User claim (e.g. Proposed to be used)" className="px-2.5 py-1.5 rounded border border-gray-300 bg-white" />
              </>
            )}
            <input value={caseRef} onChange={(e) => setCaseRef(e.target.value)} placeholder="Case Ref" className="px-2.5 py-1.5 rounded border border-gray-300 bg-white font-mono" />
            <input value={tmNumber} onChange={(e) => setTmNumber(e.target.value)} placeholder="TM Number" className="px-2.5 py-1.5 rounded border border-gray-300 bg-white font-mono" />
            <input type="date" value={executionDate} onChange={(e) => setExecutionDate(e.target.value)} className="px-2.5 py-1.5 rounded border border-gray-300 bg-white font-mono" />
          </div>
        </div>

        {/* Printable A4 Sheet */}
        <div className="p-8 sm:p-12 space-y-6 text-[13px] leading-relaxed font-serif">
          <div className="flex items-start justify-between gap-4 border-b-2 border-[#351354] pb-4">
            <div>
              <BrandMark size="sm" variant="banner" showWordmark showTagline={false} />
              <div className="mt-2 font-sans text-xs font-bold tracking-wide text-[#351354]">
                {settings.firmName || 'BRANDEX LAW ASSOCIATE'}
              </div>
              <div className="font-sans text-[11px] text-gray-600">
                Intellectual Property Attorneys &amp; Corporate Consultants
              </div>
            </div>
            <div className="text-right font-sans text-[11px] text-gray-700 space-y-0.5">
              <div className="font-mono font-bold text-[#351354]">Ref: {caseRef || 'DRAFT'}</div>
              <div className="font-mono">TM No: {tmNumber || 'Pending'}</div>
              <div>Date: {formatShortDate(executionDate)}</div>
            </div>
          </div>

          <div className="text-center space-y-1">
            <div className="font-sans text-xs uppercase tracking-widest text-gray-600">
              Trade Marks Ordinance, 2001 · Trade Marks Rules, 2004
            </div>
            <h1 className="font-sans text-lg font-bold text-[#20132E]">{title}</h1>
            <div className="font-sans text-xs text-gray-600">
              Before the Registrar of Trade Marks, Trade Marks Registry, {registryCity || 'Pakistan'}
            </div>
          </div>

          {template === 'TM-1' ? (
            <div className="space-y-4">
              <p>
                Application is hereby made for Registration in Part / Register of Trade Marks of the accompanying mark
                in <strong>Class {niceClass || '____'}</strong> in the name of:
              </p>
              <table className="w-full border border-gray-300 text-xs font-sans">
                <tbody>
                  <tr className="border-b border-gray-300">
                    <td className="w-48 p-3 bg-gray-50 font-semibold">Applicant / Proprietor</td>
                    <td className="p-3 font-medium">{applicantName || '______________________________'}</td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-3 bg-gray-50 font-semibold">Business Address</td>
                    <td className="p-3">{applicantAddress || '______________________________'}</td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-3 bg-gray-50 font-semibold">Trademark / Word / Device</td>
                    <td className="p-3 font-bold text-[#351354]">{markName || '______________________________'}</td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-3 bg-gray-50 font-semibold">Nice Classification</td>
                    <td className="p-3 font-mono">Class {niceClass || '____'}</td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-3 bg-gray-50 font-semibold">Goods / Services</td>
                    <td className="p-3">{goodsDescription || 'As per Nice Classification schedule attached / specified on filing.'}</td>
                  </tr>
                  <tr>
                    <td className="p-3 bg-gray-50 font-semibold">User Claim</td>
                    <td className="p-3">{userSince || 'Proposed to be used'}</td>
                  </tr>
                </tbody>
              </table>
              <p>
                The Applicant claims to be the true and lawful proprietor of the said trademark. All communications
                relating to this application may be sent to the authorized address for service at{' '}
                <strong>{settings.firmName || 'BRANDEX LAW ASSOCIATE'}</strong>.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <p>
                I / We, <strong>{applicantName || '______________________________'}</strong>, having principal place of
                business at <strong>{applicantAddress || '______________________________'}</strong>, do hereby appoint
                and authorize <strong>EHTASHAM UD DIN SIDDIQUI</strong>, Advocate (IP Attorney),{' '}
                <strong>{settings.firmName || 'BRANDEX LAW ASSOCIATE'}</strong>, to act as our lawful agent/attorney
                for the purpose of filing, prosecuting, amending, defending oppositions, receiving notices, and obtaining
                registration certificates in respect of:
              </p>
              <table className="w-full border border-gray-300 text-xs font-sans">
                <tbody>
                  <tr className="border-b border-gray-300">
                    <td className="w-48 p-3 bg-gray-50 font-semibold">Trademark / Work</td>
                    <td className="p-3 font-bold text-[#351354]">{markName || '______________________________'}</td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-3 bg-gray-50 font-semibold">Class &amp; Reference</td>
                    <td className="p-3 font-mono">Class {niceClass || '____'} · Ref {caseRef || 'DRAFT'} · TM {tmNumber || 'Pending'}</td>
                  </tr>
                  <tr>
                    <td className="p-3 bg-gray-50 font-semibold">Registry Jurisdiction</td>
                    <td className="p-3">Trade Marks Registry, {registryCity || 'Pakistan'}</td>
                  </tr>
                </tbody>
              </table>
              <p>
                All communications, official letters, examination reports, hearing notices, and certificates may be
                forwarded to the said agent, and I/we hereby ratify all lawful acts done under this authorization.
              </p>
            </div>
          )}

          <div className="pt-10 grid grid-cols-2 gap-12 font-sans text-xs">
            <div className="space-y-1">
              <div className="border-b border-gray-400 h-12" />
              <div className="font-bold pt-1">{applicantName || 'Applicant Signature'}</div>
              <div className="text-gray-600">Signature / Stamp of Applicant · Date: {formatShortDate(executionDate)}</div>
            </div>
            <div className="space-y-1">
              <div className="border-b border-gray-400 h-12" />
              <div className="font-bold pt-1 text-[#351354]">EHTASHAM UD DIN SIDDIQUI</div>
              <div className="text-gray-600">Advocate (IP Attorney)</div>
              <div className="text-gray-600">{settings.firmName || 'BRANDEX LAW ASSOCIATE'} · CEO / DIRECTOR</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
