import { FormEvent, useMemo, useState } from 'react';
import {
  ActiveView,
  AppLang,
  CompanySettings,
  Designation,
  MonthlySalaryData,
  StaffMember,
  calculatePayrollRow,
  compareCardSeniority,
  formatAmount,
  formatAmountOrEmpty,
} from '../types/payroll';
import {
  formatMonthYearByLang,
  formatSerialNumber,
  getActiveSignatures,
  getDesignationLabel,
  getFilterDesignations,
  getLocalizedCompanySettings,
  getLocalizedSampleText,
  getLocalizedSignatureLabel,
  getSignatureGridClass,
  resolveSignatureOptions,
} from '../utils/i18n';
import { exportPayrollCsv, exportPayrollPdfFast } from '../utils/pdfExport';
import {
  ArrowLeft,
  Download,
  FileDown,
  PenLine,
  Plus,
  Printer,
  Settings2,
  Trash2,
} from 'lucide-react';
import MonthNavigator from './MonthNavigator';

interface PdfPreviewSheetProps {
  staff: StaffMember[];
  monthKey: string;
  onChangeMonth: (monthKey: string) => void;
  monthlyEntries: Record<string, MonthlySalaryData>;
  companySettings: CompanySettings;
  onUpdateCompanySettings: (patch: Partial<CompanySettings>) => void;
  onNavigate: (view: ActiveView) => void;
  lang?: AppLang;
}

export default function PdfPreviewSheet({
  staff,
  monthKey,
  onChangeMonth,
  monthlyEntries,
  companySettings,
  onUpdateCompanySettings,
  onNavigate,
  lang = 'bn',
}: PdfPreviewSheetProps) {
  const isEn = lang === 'en';
  const displaySettings = useMemo(
    () => getLocalizedCompanySettings(companySettings, lang),
    [companySettings, lang]
  );

  const [roleFilter, setRoleFilter] = useState<'all' | Designation>('all');
  const [showHeaderSettings, setShowHeaderSettings] = useState(false);
  const [showSignatureSettings, setShowSignatureSettings] = useState(false);
  const [newSignatureLabel, setNewSignatureLabel] = useState('');

  const signatureOptions = useMemo(
    () => resolveSignatureOptions(companySettings),
    [companySettings]
  );

  const filterDesignations = useMemo(
    () => getFilterDesignations(staff),
    [staff]
  );

  const activeSignatures = useMemo(
    () => getActiveSignatures(companySettings, lang),
    [companySettings, lang]
  );

  const signatureGridClass = getSignatureGridClass(activeSignatures.length);

  const handleToggleSignature = (id: string, enabled: boolean) => {
    const nextOptions = signatureOptions.map((opt) =>
      opt.id === id ? { ...opt, enabled } : opt
    );
    onUpdateCompanySettings({ signatureOptions: nextOptions });
  };

  const handleDeleteSignature = (id: string) => {
    const nextOptions = signatureOptions.filter((opt) => opt.id !== id);
    onUpdateCompanySettings({ signatureOptions: nextOptions });
  };

  const handleAddSignature = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newSignatureLabel.trim();
    if (!trimmed) return;
    const nextOptions = [
      ...signatureOptions,
      {
        id: `sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: trimmed,
        enabled: true,
      },
    ];
    onUpdateCompanySettings({ signatureOptions: nextOptions });
    setNewSignatureLabel('');
  };

  const senioritySortedRows = useMemo(() => {
    return staff
      .filter((s) => roleFilter === 'all' || s.designation === roleFilter)
      .sort((a, b) => compareCardSeniority(a.cardNo, b.cardNo))
      .map((member) => calculatePayrollRow(member, monthlyEntries[member.id]));
  }, [staff, monthlyEntries, roleFilter]);

  const totals = useMemo(() => {
    return senioritySortedRows.reduce(
      (acc, r) => {
        acc.basicSalary += r.basicSalary;
        acc.overtime += r.overtime;
        acc.allowance += r.allowance;
        acc.replacementDuty += r.replacementDuty;
        acc.bonus += r.bonus;
        acc.replacementDeduction += r.replacementDeduction;
        acc.otherDeduction += r.otherDeduction;
        acc.netSalary += r.netSalary;
        return acc;
      },
      {
        basicSalary: 0,
        overtime: 0,
        allowance: 0,
        replacementDuty: 0,
        bonus: 0,
        replacementDeduction: 0,
        otherDeduction: 0,
        netSalary: 0,
      }
    );
  }, [senioritySortedRows]);

  const handlePrintPdf = () => {
    window.print();
  };

  const handleDownloadPdf = () => {
    try {
      exportPayrollPdfFast({
        rows: senioritySortedRows,
        totals,
        displaySettings,
        monthKey,
        roleFilter,
        activeSignatures,
        lang,
      });
    } catch {
      window.print();
    }
  };

  const handleDownloadCsv = () => {
    exportPayrollCsv({
      rows: senioritySortedRows,
      totals,
      displaySettings,
      monthKey,
      lang,
    });
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Control Toolbar (hidden when printing PDF) */}
      <div className="no-print space-y-4">
        <div className="flex flex-wrap items-start gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('sheet')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>{isEn ? 'Salary Sheet' : 'বেতন শীট'}</span>
            </button>

            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => setShowHeaderSettings((v) => !v)}
                aria-expanded={showHeaderSettings}
                className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-sm font-medium border rounded-md whitespace-nowrap transition-colors ${
                  showHeaderSettings
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Settings2 className="w-4 h-4" aria-hidden="true" />
                <span>{isEn ? 'Company Header' : 'কোম্পানি শিরোনাম'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSignatureSettings((v) => !v)}
                aria-expanded={showSignatureSettings}
                className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-sm font-medium border rounded-md whitespace-nowrap transition-colors ${
                  showSignatureSettings
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <PenLine className="w-4 h-4" aria-hidden="true" />
                <span>{isEn ? 'Signatures' : 'স্বাক্ষর নির্বাচন'}</span>
              </button>
            </div>

          <div className="flex items-center gap-2 w-full lg:w-auto">
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="flex-1 lg:flex-none inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 active:bg-slate-100 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" aria-hidden="true" />
              <span>{isEn ? 'Excel (CSV)' : 'এক্সেল (CSV)'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrintPdf}
              className="shrink-0 inline-flex items-center justify-center gap-1 px-2 sm:px-2.5 py-2 text-xs sm:text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 active:bg-slate-100 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" aria-hidden="true" />
              <span>{isEn ? 'Print' : 'প্রিন্ট'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              className="flex-1 lg:flex-none inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 active:bg-slate-100 whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" aria-hidden="true" />
              <span>{isEn ? 'PDF Load' : 'PDF লোড'}</span>
            </button>
          </div>
        </div>

        {/* Options Bar */}
        <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
          <MonthNavigator
            monthKey={monthKey}
            onChangeMonth={onChangeMonth}
            compact
            lang={lang}
          />

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setRoleFilter('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                roleFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isEn ? 'All' : 'সকল'}
            </button>
            {filterDesignations.map((role) => (
              <button
                key={role}
                type="button"
                onClick={() => setRoleFilter(role)}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                  roleFilter === role
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {getDesignationLabel(role, lang)}
              </button>
            ))}
          </div>
        </div>

        {/* Collapsible Company Header Settings */}
        {showHeaderSettings && (
          <div className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isEn ? 'Company Name' : 'কোম্পানির নাম'}
              </label>
              <input
                type="text"
                value={companySettings.companyName}
                onChange={(e) =>
                  onUpdateCompanySettings({ companyName: e.target.value })
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isEn ? 'Address' : 'ঠিকানা'}
              </label>
              <input
                type="text"
                value={companySettings.companyAddress}
                onChange={(e) =>
                  onUpdateCompanySettings({ companyAddress: e.target.value })
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isEn ? 'Sheet Title' : 'শীটের শিরোনাম'}
              </label>
              <input
                type="text"
                value={companySettings.sheetTitle}
                onChange={(e) =>
                  onUpdateCompanySettings({ sheetTitle: e.target.value })
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isEn ? 'Column 7 Label' : '৭ নং কলামের নাম'}
              </label>
              <input
                type="text"
                value={companySettings.col7Label}
                onChange={(e) =>
                  onUpdateCompanySettings({ col7Label: e.target.value })
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
          </div>
        )}

        {/* Collapsible Signature Visibility Settings */}
        {showSignatureSettings && (
          <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                {isEn
                  ? 'Required Signatures on Sheet'
                  : 'শীটের নিচে যাদের স্বাক্ষর থাকবে'}
              </h3>
              <span className="text-xs text-slate-500">
                {isEn
                  ? 'Check to show, uncheck to hide, or add/delete options'
                  : 'টিক দিলে নিচে দেখা যাবে, উঠিয়ে দিলে দেখা যাবে না'}
              </span>
            </div>

            {signatureOptions.length === 0 ? (
              <p className="text-xs sm:text-sm text-slate-500 py-2">
                {isEn
                  ? 'No signature options left. Add a person below.'
                  : 'কোনো স্বাক্ষরের অপশন নেই। নিচ থেকে নতুন ব্যক্তি যোগ করুন।'}
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {signatureOptions.map((item) => {
                  const displayLabel = getLocalizedSignatureLabel(
                    item.label,
                    lang
                  );
                  return (
                    <div
                      key={item.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2 border rounded-md transition-colors ${
                        item.enabled
                          ? 'bg-slate-50 border-slate-900 text-slate-900'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <label className="flex items-center gap-3 flex-1 min-w-0 cursor-pointer select-none py-0.5">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          onChange={(e) =>
                            handleToggleSignature(item.id, e.target.checked)
                          }
                          className="w-4 h-4 accent-slate-900 rounded cursor-pointer shrink-0"
                        />
                        <span className="text-sm font-semibold truncate">
                          {displayLabel}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => handleDeleteSignature(item.id)}
                        title={
                          isEn
                            ? `Delete ${displayLabel}`
                            : `${displayLabel} মুছুন`
                        }
                        aria-label={
                          isEn
                            ? `Delete ${displayLabel}`
                            : `${displayLabel} মুছুন`
                        }
                        className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors shrink-0"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <form
              onSubmit={handleAddSignature}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-3 border-t border-slate-100"
            >
              <input
                type="text"
                value={newSignatureLabel}
                onChange={(e) => setNewSignatureLabel(e.target.value)}
                placeholder={
                  isEn
                    ? 'Add new person / designation (e.g. Manager)...'
                    : 'নতুন ব্যক্তির পদবী বা নাম লিখুন (যেমন: ম্যানেজার)...'
                }
                aria-label={
                  isEn
                    ? 'New signature person title'
                    : 'নতুন স্বাক্ষরকারীর পদবী বা নাম'
                }
                className="flex-1 min-w-0 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
              <button
                type="submit"
                disabled={!newSignatureLabel.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>{isEn ? 'Add Person' : 'ব্যক্তি যোগ করুন'}</span>
              </button>
            </form>
          </div>
        )}
      </div>

      {/* A4 Landscape Printable Sheet */}
      <div className="overflow-x-auto pb-4">
        <div
          className="print-only-container bg-white border border-slate-300 rounded-md p-6 sm:p-8 min-w-[1060px] max-w-[1280px] mx-auto shadow-xs text-slate-950"
        >
          {/* Letterhead */}
          <div className="text-center border-b-2 border-slate-900 pb-3 mb-4">
            <h2 className="text-xl font-bold tracking-tight text-slate-950">
              {displaySettings.companyName}
            </h2>
            <p className="text-xs text-slate-700 mt-0.5">
              {displaySettings.companyAddress} · {isEn ? 'Phone:' : 'ফোন:'}{' '}
              {displaySettings.companyPhone}
            </p>
            <div className="mt-2 inline-block border-y border-slate-800 px-6 py-1">
              <span className="text-sm font-bold text-slate-950">
                {displaySettings.sheetTitle} —{' '}
                {formatMonthYearByLang(monthKey, lang)}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-700">
              <span>
                {isEn ? 'Order:' : 'বিন্যাস:'}{' '}
                {isEn
                  ? 'By Card No. Seniority'
                  : 'কার্ড নং সিনিয়রিটি অনুযায়ী'}
                {roleFilter !== 'all'
                  ? ` (${getDesignationLabel(roleFilter, lang)})`
                  : ''}
              </span>
              <span>
                {isEn ? 'Total Staff:' : 'মোট সদস্য:'}{' '}
                <strong className="font-numeric">
                  {senioritySortedRows.length}
                </strong>{' '}
                {isEn ? '' : 'জন '}·{' '}
                {isEn ? 'Total Payable:' : 'সর্বমোট প্রদেয়:'}{' '}
                <strong className="font-numeric">
                  ৳ {formatAmount(totals.netSalary)}
                </strong>
              </span>
            </div>
          </div>

          {/* 14-Column Official Audit Table */}
          <table className="print-table w-full border-collapse text-[11px] leading-tight">
            <thead>
              <tr className="bg-slate-100 text-slate-950 font-bold">
                <th className="border border-slate-700 py-1.5 px-1.5 text-center w-10">
                  {isEn ? 'SL' : 'ক্র/নং'}
                </th>
                <th className="border border-slate-700 py-1.5 px-1.5 text-center w-16">
                  {isEn ? 'Card No.' : 'কার্ড নং'}
                </th>
                <th className="border border-slate-700 py-1.5 px-2 text-left w-28">
                  {isEn ? 'Designation' : 'পদবী'}
                </th>
                <th className="border border-slate-700 py-1.5 px-2 text-left min-w-[125px]">
                  {isEn ? 'Name' : 'নাম'}
                </th>
                <th className="border border-slate-700 py-1.5 px-1.5 text-right w-20">
                  {isEn ? 'Basic Salary' : 'বেসিক বেতন'}
                </th>
                <th className="border border-slate-700 py-1.5 px-1.5 text-right w-18">
                  {isEn ? 'Overtime' : 'ওভারটাইম'}
                </th>
                <th className="border border-slate-700 py-1.5 px-1.5 text-right w-16">
                  {displaySettings.col7Label}
                </th>
                <th className="border border-slate-700 py-1.5 px-1.5 text-right w-18">
                  {isEn ? 'Rep. Duty' : 'বদলি ডিউটি'}
                </th>
                <th className="border border-slate-700 py-1.5 px-1.5 text-right w-16">
                  {isEn ? 'Bonus' : 'বোনাস'}
                </th>
                <th className="border border-slate-700 py-1.5 px-1.5 text-right w-18">
                  {isEn ? 'Rep. Ded.' : 'বদলি কর্তন'}
                </th>
                <th className="border border-slate-700 py-1.5 px-1.5 text-right w-18">
                  {isEn ? 'Other Ded.' : 'অন্যান্য কর্তন'}
                </th>
                <th className="border border-slate-700 py-1.5 px-2 text-right w-22 bg-slate-200">
                  {isEn ? 'Net Salary' : 'মোট বেতন'}
                </th>
                <th className="border border-slate-700 py-1.5 px-2 text-center w-24">
                  {isEn ? 'Signature' : 'স্বাক্ষর'}
                </th>
                <th className="border border-slate-700 py-1.5 px-2 text-left min-w-[100px]">
                  {isEn ? 'Remarks' : 'মন্তব্য'}
                </th>
              </tr>
            </thead>

            <tbody>
              {senioritySortedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={14}
                    className="border border-slate-700 py-8 text-center text-slate-500"
                  >
                    {isEn
                      ? 'No members found to display.'
                      : 'প্রকাশ করার মতো কোনো সদস্য পাওয়া যায়নি।'}
                  </td>
                </tr>
              ) : (
                senioritySortedRows.map((row, idx) => (
                  <tr key={row.id} className="even:bg-slate-50/60">
                    <td
                      className={`border border-slate-700 py-1 px-1.5 text-center ${
                        isEn ? 'font-numeric' : 'tabular-nums'
                      } font-semibold text-slate-950`}
                    >
                      {formatSerialNumber(idx + 1, lang)}
                    </td>
                    <td className="border border-slate-700 py-1 px-1.5 text-center font-numeric font-bold">
                      {row.cardNo}
                    </td>
                    <td className="border border-slate-700 py-1 px-2 text-left">
                      {getDesignationLabel(row.designation, lang)}
                    </td>
                    <td className="border border-slate-700 py-1 px-2 text-left font-medium">
                      {getLocalizedSampleText(row.name, lang)}
                    </td>
                    <td className="border border-slate-700 py-1 px-1.5 text-right font-numeric">
                      {formatAmountOrEmpty(row.basicSalary)}
                    </td>
                    <td className="border border-slate-700 py-1 px-1.5 text-right font-numeric">
                      {formatAmountOrEmpty(row.overtime)}
                    </td>
                    <td className="border border-slate-700 py-1 px-1.5 text-right font-numeric">
                      {formatAmountOrEmpty(row.allowance)}
                    </td>
                    <td className="border border-slate-700 py-1 px-1.5 text-right font-numeric">
                      {formatAmountOrEmpty(row.replacementDuty)}
                    </td>
                    <td className="border border-slate-700 py-1 px-1.5 text-right font-numeric">
                      {formatAmountOrEmpty(row.bonus)}
                    </td>
                    <td className="border border-slate-700 py-1 px-1.5 text-right font-numeric">
                      {formatAmountOrEmpty(row.replacementDeduction)}
                    </td>
                    <td className="border border-slate-700 py-1 px-1.5 text-right font-numeric">
                      {formatAmountOrEmpty(row.otherDeduction)}
                    </td>
                    <td className="border border-slate-700 py-1 px-2 text-right font-numeric font-bold bg-slate-100">
                      {formatAmountOrEmpty(row.netSalary)}
                    </td>
                    <td className="border border-slate-700 py-1 px-2 text-center text-[10px] text-slate-600">
                      {row.signatureText || ''}
                    </td>
                    <td className="border border-slate-700 py-1 px-2 text-left">
                      {getLocalizedSampleText(row.remarks, lang)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>

            <tfoot>
              <tr className="bg-slate-100 font-bold text-slate-950">
                <td
                  colSpan={4}
                  className="border border-slate-700 py-1.5 px-2 text-right"
                >
                  {isEn
                    ? `Grand Total (${senioritySortedRows.length} Staff) :`
                    : `সর্বমোট (${senioritySortedRows.length} জন) :`}
                </td>
                <td className="border border-slate-700 py-1.5 px-1.5 text-right font-numeric">
                  {formatAmountOrEmpty(totals.basicSalary)}
                </td>
                <td className="border border-slate-700 py-1.5 px-1.5 text-right font-numeric">
                  {formatAmountOrEmpty(totals.overtime)}
                </td>
                <td className="border border-slate-700 py-1.5 px-1.5 text-right font-numeric">
                  {formatAmountOrEmpty(totals.allowance)}
                </td>
                <td className="border border-slate-700 py-1.5 px-1.5 text-right font-numeric">
                  {formatAmountOrEmpty(totals.replacementDuty)}
                </td>
                <td className="border border-slate-700 py-1.5 px-1.5 text-right font-numeric">
                  {formatAmountOrEmpty(totals.bonus)}
                </td>
                <td className="border border-slate-700 py-1.5 px-1.5 text-right font-numeric">
                  {formatAmountOrEmpty(totals.replacementDeduction)}
                </td>
                <td className="border border-slate-700 py-1.5 px-1.5 text-right font-numeric">
                  {formatAmountOrEmpty(totals.otherDeduction)}
                </td>
                <td className="border border-slate-700 py-1.5 px-2 text-right font-numeric bg-slate-200 text-xs">
                  ৳ {formatAmount(totals.netSalary)}
                </td>
                <td colSpan={2} className="border border-slate-700 py-1.5 px-2" />
              </tr>
            </tfoot>
          </table>

          {/* Official Signature Footer */}
          {activeSignatures.length > 0 && (
            <div
              className={`print-signature-block mt-12 pt-4 grid ${signatureGridClass} gap-8 text-center text-xs text-slate-800`}
            >
              {activeSignatures.map((sig) => (
                <div key={sig.key}>
                  <div className="border-t border-slate-700 pt-1.5 mx-4 font-semibold">
                    {sig.label}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
