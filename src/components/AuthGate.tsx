import { useState } from 'react';
import { AppLang } from '../types/payroll';
import { LogIn, ShieldCheck } from 'lucide-react';

interface AuthGateProps {
  lang: AppLang;
  onToggleLang: () => void;
  onSignIn: () => Promise<void>;
}

export default function AuthGate({
  lang,
  onToggleLang,
  onSignIn,
}: AuthGateProps) {
  const isEn = lang === 'en';
  const [signingIn, setSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setSigningIn(true);
    try {
      await onSignIn();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user') {
        setErrorMsg(
          isEn
            ? 'Sign-in popup was closed. Please try again.'
            : 'লগইন উইন্ডোটি বন্ধ করা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
        );
      } else if (code === 'auth/popup-blocked') {
        setErrorMsg(
          isEn
            ? 'Sign-in popup was blocked by your browser. Please allow popups and try again.'
            : 'ব্রাউজার লগইন পপ-আপ ব্লক করেছে। অনুগ্রহ করে পপ-আপ অনুমতি দিয়ে আবার চেষ্টা করুন।'
        );
      } else {
        setErrorMsg(
          isEn
            ? 'Could not sign in with Google. Please try again.'
            : 'Google লগইন সম্পন্ন করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।'
        );
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between p-4 sm:p-6">
      <div className="max-w-[1440px] w-full mx-auto flex justify-end">
        <button
          type="button"
          onClick={onToggleLang}
          className="inline-flex items-center justify-center px-3.5 py-2 text-sm font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
        >
          En/বাং
        </button>
      </div>

      <div className="max-w-md w-full mx-auto bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-xs space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              {isEn ? 'Security Payroll Register' : 'নিরাপত্তা পে-রোল রেজিস্টার'}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {isEn
                ? 'Permanent Cloud Database Storage'
                : 'স্থায়ী ক্লাউড ডাটাবেস সংরক্ষণ'}
            </p>
          </div>
        </div>

        <p className="text-sm text-slate-600 leading-relaxed">
          {isEn
            ? 'Sign in with your Google account to save all member lists, work summaries, salary sheets, and leave records permanently. Your data will never be lost unless you intentionally delete it.'
            : 'সদস্য তালিকা, কর্ম বিবরণী, বেতন শীট এবং ছুটির সকল হিসাব স্থায়ীভাবে সংরক্ষণ করতে আপনার Google অ্যাকাউন্ট দিয়ে লগইন করুন। আপনি ইচ্ছে করে ডিলিট না করলে কোনো তথ্য কখনো মুছে যাবে না।'}
        </p>

        {errorMsg && (
          <div
            role="alert"
            className="p-3 text-xs sm:text-sm text-red-800 bg-red-50 border border-red-200 rounded-md"
          >
            {errorMsg}
          </div>
        )}

        <button
          type="button"
          disabled={signingIn}
          onClick={handleGoogleSignIn}
          className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-3 text-sm font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
        >
          <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>
            {signingIn
              ? isEn
                ? 'Signing in...'
                : 'লগইন হচ্ছে...'
              : isEn
              ? 'Sign in with Google'
              : 'Google দিয়ে লগইন করুন'}
          </span>
        </button>
      </div>

      <div className="text-center text-xs text-slate-500">
        {isEn
          ? 'Your records are privately secured under your Google account'
          : 'আপনার সকল হিসাব আপনার Google অ্যাকাউন্টের অধীনে নিরাপদ ও স্থায়ীভাবে সংরক্ষিত থাকে'}
      </div>
    </div>
  );
}
