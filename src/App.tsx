import { useCallback, useEffect, useRef, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import AuthGate from './components/AuthGate';
import DutyEntryView from './components/DutyEntryView';
import FormerMembersView from './components/FormerMembersView';
import LeaveView from './components/LeaveView';
import NewMemberEntry from './components/NewMemberEntry';
import PayrollSheet from './components/PayrollSheet';
import PdfPreviewSheet from './components/PdfPreviewSheet';
import TopNav from './components/TopNav';
import {
  DEFAULT_COMPANY_SETTINGS,
  getInitialMonthKey,
} from './data/defaultData';
import { auth, testConnection } from './firebase';
import {
  addLeaveInFirestore,
  addStaffMemberToFirestore,
  archiveAndDeleteStaffInFirestore,
  batchUpsertMonthlyEntriesInFirestore,
  deleteLeaveInFirestore,
  ensureUserWorkspace,
  permanentDeleteFormerStaffInFirestore,
  restoreFormerMemberInFirestore,
  saveWorkLogUpdateInFirestore,
  seedSampleMembersExplicit,
  signInWithGooglePopup,
  signOutFirebase,
  subscribeToWorkspace,
  updateFormerStaffInFirestore,
  updateLeaveInFirestore,
  updateStaffMemberInFirestore,
  upsertCompanySettingsInFirestore,
  upsertMonthlySalaryEntryInFirestore,
} from './services/payrollFirestore';
import {
  ActiveView,
  AppLang,
  CompanySettings,
  FormerStaffMember,
  LeaveRecord,
  MonthlyEntriesMap,
  MonthlySalaryData,
  StaffMember,
  WorkDutyEntry,
  WorkLogsStore,
  WorkPeriod,
  calculateSalaryFromDuty,
  computeMonthlyDutySplitForStaff,
  getCurrentMonthKey,
  shiftMonthKey,
} from './types/payroll';
import { resolveNonConflictingCardNo } from './utils/cardNumber';
import { getLocalizedCompanySettings } from './utils/i18n';
import { getTodayDateKey, shiftDateKey } from './utils/period';

const UI_STORAGE_KEYS = {
  lang: 'security_payroll_lang_v1',
  legacyActiveView: 'security_payroll_active_view_v1',
};

const SAVE_DEBOUNCE_MS = 1000;

export default function App() {
  const [initialMonth] = useState<string>(() => getInitialMonthKey());

  const [activeView, setActiveView] = useState<ActiveView>('duty-entry');

  const [nominalResetKey, setNominalResetKey] = useState(0);
  const [monthKey, setMonthKey] = useState<string>(initialMonth);
  const [workPeriod, setWorkPeriod] = useState<WorkPeriod>('daily');
  const [selectedWorkDate, setSelectedWorkDate] = useState<string>(() =>
    getTodayDateKey()
  );
  const [lang, setLang] = useState<AppLang>(() => {
    try {
      const saved = localStorage.getItem(UI_STORAGE_KEYS.lang);
      return saved === 'en' ? 'en' : 'bn';
    } catch {
      return 'bn';
    }
  });

  // Firebase Auth & Workspace State
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [seededDefaults, setSeededDefaults] = useState(true);
  const [seedingSamples, setSeedingSamples] = useState(false);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  // Cloud-Backed Payroll Data State
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [formerStaff, setFormerStaff] = useState<FormerStaffMember[]>([]);
  const [monthlyEntries, setMonthlyEntries] = useState<MonthlyEntriesMap>({});
  const [workLogs, setWorkLogs] = useState<WorkLogsStore>({
    daily: {},
    weekly: {},
    monthly: {},
  });
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [companySettings, setCompanySettings] = useState<CompanySettings>(
    DEFAULT_COMPANY_SETTINGS
  );

  // Known Firestore document IDs (for clean create vs update)
  const knownSalaryIdsRef = useRef<Set<string>>(new Set());
  const knownWorkLogIdsRef = useRef<Set<string>>(new Set());
  const settingsExistsRef = useRef<boolean>(false);

  // Dirty buffers for debounced keystroke writes (prevents onSnapshot clobbering)
  const dirtySalaryRef = useRef<
    Map<string, { monthKey: string; staffId: string; entry: MonthlySalaryData }>
  >(new Map());
  const dirtyWorkLogRef = useRef<
    Map<
      string,
      {
        period: WorkPeriod;
        periodKey: string;
        staffId: string;
        entry: WorkDutyEntry;
        deleteLogIds: string[];
        salaryUpdates: Array<{ monthKey: string; entry: MonthlySalaryData }>;
      }
    >
  >(new Map());
  const dirtyFormerRef = useRef<
    Map<string, Partial<Pick<FormerStaffMember, 'departureReason' | 'otherNote'>>>
  >(new Map());
  const dirtyLeavesRef = useRef<Map<string, LeaveRecord>>(new Map());
  const dirtySettingsRef = useRef<CompanySettings | null>(null);

  const timersRef = useRef<Map<string, number>>(new Map());
  const userRef = useRef<User | null>(null);
  userRef.current = user;

  const staffRef = useRef<StaffMember[]>(staff);
  staffRef.current = staff;
  const monthlyEntriesRef = useRef<MonthlyEntriesMap>(monthlyEntries);
  monthlyEntriesRef.current = monthlyEntries;
  const workLogsRef = useRef<WorkLogsStore>(workLogs);
  workLogsRef.current = workLogs;
  const leaveRecordsRef = useRef<LeaveRecord[]>(leaveRecords);
  leaveRecordsRef.current = leaveRecords;
  const companySettingsRef = useRef<CompanySettings>(companySettings);
  companySettingsRef.current = companySettings;

  const surfaceAsyncError = useCallback((err: unknown) => {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    setFatalError(errorObj);
  }, []);

  const flushSalaryKey = useCallback(
    async (uid: string, entryId: string) => {
      const pending = dirtySalaryRef.current.get(entryId);
      if (!pending) return;
      try {
        await upsertMonthlySalaryEntryInFirestore(
          uid,
          pending.monthKey,
          pending.staffId,
          pending.entry,
          knownSalaryIdsRef.current.has(entryId)
        );
        knownSalaryIdsRef.current.add(entryId);
        dirtySalaryRef.current.delete(entryId);
      } catch (err) {
        surfaceAsyncError(err);
      }
    },
    [surfaceAsyncError]
  );

  const flushWorkLogKey = useCallback(
    async (uid: string, logId: string) => {
      const pending = dirtyWorkLogRef.current.get(logId);
      if (!pending) return;
      try {
        await saveWorkLogUpdateInFirestore(
          uid,
          pending.period,
          pending.periodKey,
          pending.staffId,
          pending.entry,
          knownWorkLogIdsRef.current,
          pending.deleteLogIds,
          pending.salaryUpdates,
          knownSalaryIdsRef.current
        );
        knownWorkLogIdsRef.current.add(logId);
        pending.deleteLogIds.forEach((id) =>
          knownWorkLogIdsRef.current.delete(id)
        );
        pending.salaryUpdates.forEach(({ monthKey: mKey }) => {
          knownSalaryIdsRef.current.add(`${mKey}__${pending.staffId}`);
        });
        dirtyWorkLogRef.current.delete(logId);
      } catch (err) {
        surfaceAsyncError(err);
      }
    },
    [surfaceAsyncError]
  );

  const flushFormerKey = useCallback(
    async (uid: string, formerId: string) => {
      const patch = dirtyFormerRef.current.get(formerId);
      if (!patch) return;
      try {
        await updateFormerStaffInFirestore(uid, formerId, patch);
        dirtyFormerRef.current.delete(formerId);
      } catch (err) {
        surfaceAsyncError(err);
      }
    },
    [surfaceAsyncError]
  );

  const flushLeaveKey = useCallback(
    async (uid: string, leaveId: string) => {
      const record = dirtyLeavesRef.current.get(leaveId);
      if (!record) return;
      try {
        await updateLeaveInFirestore(uid, leaveId, record);
        dirtyLeavesRef.current.delete(leaveId);
      } catch (err) {
        surfaceAsyncError(err);
      }
    },
    [surfaceAsyncError]
  );

  const flushSettings = useCallback(
    async (uid: string) => {
      const pending = dirtySettingsRef.current;
      if (!pending) return;
      try {
        await upsertCompanySettingsInFirestore(
          uid,
          pending,
          settingsExistsRef.current
        );
        settingsExistsRef.current = true;
        dirtySettingsRef.current = null;
      } catch (err) {
        surfaceAsyncError(err);
      }
    },
    [surfaceAsyncError]
  );

  const flushAllPendingWrites = useCallback(async () => {
    const uid = userRef.current?.uid;
    timersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    timersRef.current.clear();
    if (!uid) return;

    const tasks: Array<Promise<void>> = [];
    Array.from(dirtySalaryRef.current.keys()).forEach((entryId) => {
      tasks.push(flushSalaryKey(uid, entryId));
    });
    Array.from(dirtyWorkLogRef.current.keys()).forEach((logId) => {
      tasks.push(flushWorkLogKey(uid, logId));
    });
    Array.from(dirtyFormerRef.current.keys()).forEach((formerId) => {
      tasks.push(flushFormerKey(uid, formerId));
    });
    Array.from(dirtyLeavesRef.current.keys()).forEach((leaveId) => {
      tasks.push(flushLeaveKey(uid, leaveId));
    });
    if (dirtySettingsRef.current) {
      tasks.push(flushSettings(uid));
    }
    await Promise.all(tasks);
  }, [
    flushFormerKey,
    flushLeaveKey,
    flushSalaryKey,
    flushSettings,
    flushWorkLogKey,
  ]);

  const scheduleDebounced = useCallback(
    (timerKey: string, task: () => Promise<void>) => {
      const existing = timersRef.current.get(timerKey);
      if (existing !== undefined) {
        window.clearTimeout(existing);
      }
      const nextTimer = window.setTimeout(() => {
        timersRef.current.delete(timerKey);
        void task();
      }, SAVE_DEBOUNCE_MS);
      timersRef.current.set(timerKey, nextTimer);
    },
    []
  );

  // Test Firestore connectivity once on boot
  useEffect(() => {
    void testConnection();
  }, []);

  // Flush pending writes when page hides/unloads, and return to default view on bfcache restore
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void flushAllPendingWrites();
      }
    };
    const handlePageHide = () => {
      void flushAllPendingWrites();
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setActiveView('duty-entry');
        setNominalResetKey((prev) => prev + 1);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [flushAllPendingWrites]);

  // Listen to Firebase Auth state
  useEffect(() => {
    const fallbackTimer = window.setTimeout(() => {
      setAuthReady(true);
    }, 4000);

    const unsubscribe = onAuthStateChanged(
      auth,
      async (nextUser) => {
        window.clearTimeout(fallbackTimer);
        setUser(nextUser);
        setAuthReady(true);

        if (!nextUser) {
          setWorkspaceReady(false);
          setActiveView('duty-entry');
          setNominalResetKey((prev) => prev + 1);
          setStaff([]);
          setFormerStaff([]);
          setMonthlyEntries({});
          setWorkLogs({ daily: {}, weekly: {}, monthly: {} });
          setLeaveRecords([]);
          setCompanySettings(DEFAULT_COMPANY_SETTINGS);
          knownSalaryIdsRef.current = new Set();
          knownWorkLogIdsRef.current = new Set();
          settingsExistsRef.current = false;
          dirtySalaryRef.current.clear();
          dirtyWorkLogRef.current.clear();
          dirtyFormerRef.current.clear();
          dirtyLeavesRef.current.clear();
          dirtySettingsRef.current = null;
          return;
        }

        setWorkspaceReady(false);
        try {
          const meta = await ensureUserWorkspace(nextUser);
          setSeededDefaults(meta.seededDefaults);
          setWorkspaceReady(true);
        } catch (err) {
          surfaceAsyncError(err);
        }
      },
      (err) => {
        window.clearTimeout(fallbackTimer);
        setAuthReady(true);
        surfaceAsyncError(err);
      }
    );
    return () => {
      window.clearTimeout(fallbackTimer);
      unsubscribe();
    };
  }, [surfaceAsyncError]);

  // Subscribe to Firestore collections only when authenticated & workspace initialized
  useEffect(() => {
    if (!authReady || !user || !workspaceReady) return;

    const uid = user.uid;
    const unsubscribe = subscribeToWorkspace(uid, {
      onWorkspaceMeta: (meta) => {
        setSeededDefaults(meta.seededDefaults);
      },
      onSettings: (nextSettings, existsInDb) => {
        settingsExistsRef.current = existsInDb;
        if (dirtySettingsRef.current) return;
        setCompanySettings(nextSettings);
      },
      onStaff: (list) => {
        setStaff(list);
      },
      onFormerStaff: (list) => {
        setFormerStaff(
          list.map((item) => {
            const pendingPatch = dirtyFormerRef.current.get(item.id);
            return pendingPatch ? { ...item, ...pendingPatch } : item;
          })
        );
      },
      onMonthlyEntries: (serverMap, docIds) => {
        knownSalaryIdsRef.current = docIds;
        const merged: MonthlyEntriesMap = {};
        for (const [mKey, map] of Object.entries(serverMap)) {
          merged[mKey] = { ...map };
        }
        dirtySalaryRef.current.forEach((pending) => {
          if (!merged[pending.monthKey]) merged[pending.monthKey] = {};
          merged[pending.monthKey][pending.staffId] = pending.entry;
        });
        setMonthlyEntries(merged);
      },
      onWorkLogs: (serverLogs, docIds) => {
        knownWorkLogIdsRef.current = docIds;
        const merged: WorkLogsStore = {
          daily: { ...serverLogs.daily },
          weekly: { ...serverLogs.weekly },
          monthly: { ...serverLogs.monthly },
        };
        dirtyWorkLogRef.current.forEach((pending) => {
          merged[pending.period] = {
            ...merged[pending.period],
            [pending.periodKey]: {
              ...(merged[pending.period][pending.periodKey] ?? {}),
              [pending.staffId]: pending.entry,
            },
          };
          pending.deleteLogIds.forEach((delId) => {
            const [p, pKey, sId] = delId.split('__') as [
              WorkPeriod,
              string,
              string,
            ];
            if (merged[p]?.[pKey]?.[sId]) {
              const copy = { ...merged[p][pKey] };
              delete copy[sId];
              merged[p] = { ...merged[p], [pKey]: copy };
            }
          });
        });
        setWorkLogs(merged);
      },
      onLeaves: (list) => {
        setLeaveRecords(
          list.map((rec) => dirtyLeavesRef.current.get(rec.id) ?? rec)
        );
      },
    });

    return unsubscribe;
  }, [authReady, user, workspaceReady]);

  useEffect(() => {
    try {
      localStorage.removeItem(UI_STORAGE_KEYS.legacyActiveView);
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(UI_STORAGE_KEYS.lang, lang);
    } catch {
      // Ignore storage quota errors
    }
    document.documentElement.lang = lang;
  }, [lang]);

  if (fatalError) {
    throw fatalError;
  }

  const handleToggleLang = () => {
    setLang((prev) => (prev === 'bn' ? 'en' : 'bn'));
  };

  const handleSignIn = async () => {
    await signInWithGooglePopup();
  };

  const handleSignOut = async () => {
    await flushAllPendingWrites();
    await signOutFirebase();
  };

  const handleSeedSamples = async () => {
    if (!user || seedingSamples) return;
    setSeedingSamples(true);
    try {
      await seedSampleMembersExplicit(user.uid);
    } catch (err) {
      surfaceAsyncError(err);
    } finally {
      setSeedingSamples(false);
    }
  };

  const buildSalarySyncPatchForStaff = (
    nextWorkLogs: WorkLogsStore,
    staffId: string,
    targetMonths: string[],
    basicSalaryOverride?: number
  ): Array<{ monthKey: string; entry: MonthlySalaryData }> => {
    const member = staffRef.current.find((s) => s.id === staffId);
    const defaultBasic = basicSalaryOverride ?? member?.defaultBasicSalary ?? 0;
    const updates: Array<{ monthKey: string; entry: MonthlySalaryData }> = [];

    for (const mKey of targetMonths) {
      const dutySplit = computeMonthlyDutySplitForStaff(
        nextWorkLogs,
        mKey,
        staffId
      );
      const existing: MonthlySalaryData = monthlyEntriesRef.current[mKey]?.[
        staffId
      ] ?? {
        basicSalary: defaultBasic,
        overtime: 0,
        allowance: 0,
        replacementDuty: 0,
        bonus: 0,
        replacementDeduction: 0,
        otherDeduction: 0,
        remarks: '',
      };
      const rateBasic =
        basicSalaryOverride ?? (defaultBasic || existing.basicSalary || 0);
      const salaryPatch = calculateSalaryFromDuty(rateBasic, dutySplit);

      updates.push({
        monthKey: mKey,
        entry: {
          ...existing,
          ...salaryPatch,
          basicSalary:
            dutySplit.mainDuty > 0
              ? salaryPatch.basicSalary
              : basicSalaryOverride ?? existing.basicSalary,
        },
      });
    }

    return updates;
  };

  const handleUpdateWorkLog = (
    period: WorkPeriod,
    periodKey: string,
    staffId: string,
    nextEntry: WorkDutyEntry
  ) => {
    if (!user) return;
    const todayKey = getTodayDateKey();
    const currentMonthKey = getCurrentMonthKey();
    if (
      (period === 'daily' && periodKey > todayKey) ||
      (period === 'weekly' && shiftDateKey(periodKey, 6) > todayKey) ||
      (period === 'monthly' && periodKey > currentMonthKey)
    ) {
      return;
    }
    const uid = user.uid;
    const targetMonthKey =
      period === 'monthly' ? periodKey : periodKey.slice(0, 7);
    const affectedMonths = new Set<string>([targetMonthKey]);
    const deleteLogIds: string[] = [];

    const currentLogs = workLogsRef.current;
    const nextWorkLogs: WorkLogsStore = {
      daily: { ...currentLogs.daily },
      weekly: { ...currentLogs.weekly },
      monthly: { ...currentLogs.monthly },
    };

    nextWorkLogs[period] = {
      ...nextWorkLogs[period],
      [periodKey]: {
        ...(nextWorkLogs[period][periodKey] ?? {}),
        [staffId]: nextEntry,
      },
    };

    if (period === 'daily') {
      for (const wStart of Object.keys(nextWorkLogs.weekly)) {
        if (!nextWorkLogs.weekly[wStart]?.[staffId]) continue;
        const wEnd = shiftDateKey(wStart, 6);
        if (periodKey >= wStart && periodKey <= wEnd) {
          const nextWeekMap = { ...nextWorkLogs.weekly[wStart] };
          delete nextWeekMap[staffId];
          nextWorkLogs.weekly[wStart] = nextWeekMap;
          affectedMonths.add(wStart.slice(0, 7));
          affectedMonths.add(wEnd.slice(0, 7));
          deleteLogIds.push(`weekly__${wStart}__${staffId}`);
        }
      }
      if (nextWorkLogs.monthly[targetMonthKey]?.[staffId]) {
        const nextMonthMap = { ...nextWorkLogs.monthly[targetMonthKey] };
        delete nextMonthMap[staffId];
        nextWorkLogs.monthly[targetMonthKey] = nextMonthMap;
        deleteLogIds.push(`monthly__${targetMonthKey}__${staffId}`);
      }
    } else if (period === 'weekly') {
      const weekEnd = shiftDateKey(periodKey, 6);
      affectedMonths.add(weekEnd.slice(0, 7));
      for (const wStart of Object.keys(nextWorkLogs.weekly)) {
        if (wStart === periodKey || !nextWorkLogs.weekly[wStart]?.[staffId]) {
          continue;
        }
        const otherEnd = shiftDateKey(wStart, 6);
        if (wStart <= weekEnd && otherEnd >= periodKey) {
          const nextWeekMap = { ...nextWorkLogs.weekly[wStart] };
          delete nextWeekMap[staffId];
          nextWorkLogs.weekly[wStart] = nextWeekMap;
          affectedMonths.add(wStart.slice(0, 7));
          affectedMonths.add(otherEnd.slice(0, 7));
          deleteLogIds.push(`weekly__${wStart}__${staffId}`);
        }
      }
      for (const mKey of affectedMonths) {
        if (nextWorkLogs.monthly[mKey]?.[staffId]) {
          const nextMonthMap = { ...nextWorkLogs.monthly[mKey] };
          delete nextMonthMap[staffId];
          nextWorkLogs.monthly[mKey] = nextMonthMap;
          deleteLogIds.push(`monthly__${mKey}__${staffId}`);
        }
      }
    }

    const salaryUpdates = buildSalarySyncPatchForStaff(
      nextWorkLogs,
      staffId,
      Array.from(affectedMonths)
    );

    setWorkLogs(nextWorkLogs);
    setMonthlyEntries((prevEntries) => {
      const updatedEntries: MonthlyEntriesMap = { ...prevEntries };
      for (const { monthKey: mKey, entry } of salaryUpdates) {
        updatedEntries[mKey] = {
          ...(updatedEntries[mKey] ?? {}),
          [staffId]: entry,
        };
      }
      return updatedEntries;
    });

    const logId = `${period}__${periodKey}__${staffId}`;
    dirtyWorkLogRef.current.set(logId, {
      period,
      periodKey,
      staffId,
      entry: nextEntry,
      deleteLogIds,
      salaryUpdates,
    });
    scheduleDebounced(`worklog:${logId}`, () => flushWorkLogKey(uid, logId));
  };

  const currentMonthEntries = monthlyEntries[monthKey] ?? {};

  const handleUpdateEntry = (
    staffId: string,
    patch: Partial<MonthlySalaryData>
  ) => {
    if (!user) return;
    const uid = user.uid;
    const member = staffRef.current.find((s) => s.id === staffId);
    const existing: MonthlySalaryData = monthlyEntriesRef.current[monthKey]?.[
      staffId
    ] ?? {
      basicSalary: member?.defaultBasicSalary ?? 0,
      overtime: 0,
      allowance: 0,
      replacementDuty: 0,
      bonus: 0,
      replacementDeduction: 0,
      otherDeduction: 0,
      remarks: '',
    };
    const nextEntry: MonthlySalaryData = {
      ...existing,
      ...patch,
    };

    setMonthlyEntries((prev) => ({
      ...prev,
      [monthKey]: {
        ...(prev[monthKey] ?? {}),
        [staffId]: nextEntry,
      },
    }));

    const entryId = `${monthKey}__${staffId}`;
    dirtySalaryRef.current.set(entryId, {
      monthKey,
      staffId,
      entry: nextEntry,
    });
    scheduleDebounced(`salary:${entryId}`, () => flushSalaryKey(uid, entryId));
  };

  const handleAddMember = (
    newMemberData: Omit<StaffMember, 'id'>,
    initialMonthEntry: MonthlySalaryData
  ) => {
    if (!user) return;
    const uid = user.uid;
    const id = `staff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const created: StaffMember = {
      ...newMemberData,
      id,
    };

    setStaff((prev) => [...prev, created]);
    setMonthlyEntries((prev) => ({
      ...prev,
      [monthKey]: {
        ...(prev[monthKey] ?? {}),
        [id]: initialMonthEntry,
      },
    }));
    knownSalaryIdsRef.current.add(`${monthKey}__${id}`);

    void addStaffMemberToFirestore(
      uid,
      created,
      monthKey,
      initialMonthEntry
    ).catch(surfaceAsyncError);
  };

  const handleUpdateStaff = (
    id: string,
    patch: Partial<Omit<StaffMember, 'id'>>
  ) => {
    if (!user) return;
    const uid = user.uid;
    const currentMember = staffRef.current.find((m) => m.id === id);
    if (!currentMember) return;
    const nextMember: StaffMember = { ...currentMember, ...patch };

    setStaff((prev) =>
      prev.map((member) => (member.id === id ? nextMember : member))
    );

    void updateStaffMemberInFirestore(uid, id, nextMember).catch(
      surfaceAsyncError
    );

    if (patch.defaultBasicSalary !== undefined) {
      const loggedMonths = new Set<string>();
      for (const [dateKey, map] of Object.entries(workLogsRef.current.daily)) {
        if (map?.[id]) loggedMonths.add(dateKey.slice(0, 7));
      }
      for (const [weekStart, map] of Object.entries(workLogsRef.current.weekly)) {
        if (map?.[id]) loggedMonths.add(weekStart.slice(0, 7));
      }
      for (const [mKey, map] of Object.entries(workLogsRef.current.monthly)) {
        if (map?.[id]) loggedMonths.add(mKey);
      }
      if (loggedMonths.size > 0) {
        const updates = buildSalarySyncPatchForStaff(
          workLogsRef.current,
          id,
          Array.from(loggedMonths),
          patch.defaultBasicSalary
        );
        setMonthlyEntries((prevEntries) => {
          const next = { ...prevEntries };
          for (const { monthKey: mKey, entry } of updates) {
            next[mKey] = {
              ...(next[mKey] ?? {}),
              [id]: entry,
            };
          }
          return next;
        });
        for (const { monthKey: mKey, entry } of updates) {
          const entryId = `${mKey}__${id}`;
          void upsertMonthlySalaryEntryInFirestore(
            uid,
            mKey,
            id,
            entry,
            knownSalaryIdsRef.current.has(entryId)
          )
            .then(() => {
              knownSalaryIdsRef.current.add(entryId);
            })
            .catch(surfaceAsyncError);
        }
      }
    }
  };

  const handleDeleteStaff = (id: string) => {
    if (!user) return;
    const uid = user.uid;
    const memberToArchive = staffRef.current.find((member) => member.id === id);
    if (!memberToArchive) return;

    const now = new Date();
    const archivedDate = `${now.getFullYear()}-${String(
      now.getMonth() + 1
    ).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    const archiveId = formerStaff.some((f) => f.id === memberToArchive.id)
      ? `${memberToArchive.id}-${Date.now()}`
      : memberToArchive.id;

    const archiveRecord: FormerStaffMember = {
      ...memberToArchive,
      id: archiveId,
      archivedDate,
      departureReason: 'resigned',
    };

    const leaveIdsToDelete = leaveRecordsRef.current
      .filter((rec) => rec.staffId === id)
      .map((rec) => rec.id);

    const monthlyEntryIdsToDelete: string[] = [];
    for (const [mKey, monthMap] of Object.entries(monthlyEntriesRef.current)) {
      if (monthMap?.[id]) {
        monthlyEntryIdsToDelete.push(`${mKey}__${id}`);
      }
    }

    const workLogIdsToDelete: string[] = [];
    const periods: WorkPeriod[] = ['daily', 'weekly', 'monthly'];
    for (const period of periods) {
      for (const [pKey, map] of Object.entries(workLogsRef.current[period])) {
        if (map?.[id]) {
          workLogIdsToDelete.push(`${period}__${pKey}__${id}`);
        }
      }
    }

    // Clear any pending debounced writes for this deleted member
    monthlyEntryIdsToDelete.forEach((entryId) => {
      dirtySalaryRef.current.delete(entryId);
      const t = timersRef.current.get(`salary:${entryId}`);
      if (t !== undefined) {
        window.clearTimeout(t);
        timersRef.current.delete(`salary:${entryId}`);
      }
    });
    workLogIdsToDelete.forEach((logId) => {
      dirtyWorkLogRef.current.delete(logId);
      const t = timersRef.current.get(`worklog:${logId}`);
      if (t !== undefined) {
        window.clearTimeout(t);
        timersRef.current.delete(`worklog:${logId}`);
      }
    });
    leaveIdsToDelete.forEach((leaveId) => {
      dirtyLeavesRef.current.delete(leaveId);
    });

    setFormerStaff((prev) => [archiveRecord, ...prev]);
    setStaff((prev) => prev.filter((member) => member.id !== id));
    setLeaveRecords((prev) => prev.filter((rec) => rec.staffId !== id));
    setMonthlyEntries((prev) => {
      const updated: MonthlyEntriesMap = {};
      for (const [mKey, monthMap] of Object.entries(prev)) {
        const nextMonthMap = { ...monthMap };
        delete nextMonthMap[id];
        updated[mKey] = nextMonthMap;
      }
      return updated;
    });
    setWorkLogs((prev) => {
      const stripStaff = (
        bucket: Record<string, Record<string, WorkDutyEntry>>
      ) => {
        const next: Record<string, Record<string, WorkDutyEntry>> = {};
        for (const [k, map] of Object.entries(bucket)) {
          if (map[id]) {
            const copy = { ...map };
            delete copy[id];
            next[k] = copy;
          } else {
            next[k] = map;
          }
        }
        return next;
      };
      return {
        daily: stripStaff(prev.daily),
        weekly: stripStaff(prev.weekly),
        monthly: stripStaff(prev.monthly),
      };
    });

    void archiveAndDeleteStaffInFirestore(
      uid,
      memberToArchive,
      archiveRecord,
      leaveIdsToDelete,
      monthlyEntryIdsToDelete,
      workLogIdsToDelete
    ).catch(surfaceAsyncError);
  };

  const handleUpdateFormerStaff = (
    id: string,
    patch: Partial<Pick<FormerStaffMember, 'departureReason' | 'otherNote'>>
  ) => {
    if (!user) return;
    const uid = user.uid;
    setFormerStaff((prev) =>
      prev.map((member) =>
        member.id === id ? { ...member, ...patch } : member
      )
    );

    const prevDirty = dirtyFormerRef.current.get(id) ?? {};
    dirtyFormerRef.current.set(id, { ...prevDirty, ...patch });
    scheduleDebounced(`former:${id}`, () => flushFormerKey(uid, id));
  };

  const handlePermanentDeleteFormerStaff = (id: string) => {
    if (!user) return;
    const uid = user.uid;
    dirtyFormerRef.current.delete(id);
    const t = timersRef.current.get(`former:${id}`);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(`former:${id}`);
    }
    setFormerStaff((prev) => prev.filter((member) => member.id !== id));
    void permanentDeleteFormerStaffInFirestore(uid, id).catch(surfaceAsyncError);
  };

  const handleRestoreFormerMember = (formerId: string): StaffMember | null => {
    if (!user) return null;
    const uid = user.uid;
    const former = formerStaff.find((f) => f.id === formerId);
    if (!former) return null;

    const {
      archivedDate: _archivedDate,
      departureReason: _departureReason,
      ...memberFields
    } = former;
    const restoredId = `staff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const resolvedCardNo = resolveNonConflictingCardNo(
      former.cardNo,
      former.designation,
      staff
    );

    const restoredMember: StaffMember = {
      ...memberFields,
      id: restoredId,
      cardNo: resolvedCardNo,
    };

    const initialSalary: MonthlySalaryData = {
      basicSalary: restoredMember.defaultBasicSalary || 0,
      overtime: 0,
      allowance: 0,
      replacementDuty: 0,
      bonus: 0,
      replacementDeduction: 0,
      otherDeduction: 0,
      remarks: '',
    };

    dirtyFormerRef.current.delete(formerId);
    setStaff((prev) => [...prev, restoredMember]);
    setMonthlyEntries((prev) => ({
      ...prev,
      [monthKey]: {
        ...(prev[monthKey] ?? {}),
        [restoredId]: initialSalary,
      },
    }));
    setFormerStaff((prev) => prev.filter((f) => f.id !== formerId));
    knownSalaryIdsRef.current.add(`${monthKey}__${restoredId}`);

    void restoreFormerMemberInFirestore(
      uid,
      formerId,
      restoredMember,
      monthKey,
      initialSalary
    ).catch(surfaceAsyncError);

    return restoredMember;
  };

  const handleAddLeave = (record: Omit<LeaveRecord, 'id'>) => {
    if (!user) return;
    const uid = user.uid;
    const id = `leave-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextRecord: LeaveRecord = { ...record, id };
    setLeaveRecords((prev) => [...prev, nextRecord]);
    void addLeaveInFirestore(uid, nextRecord).catch(surfaceAsyncError);
  };

  const handleUpdateLeave = (
    id: string,
    patch: Partial<Omit<LeaveRecord, 'id'>>
  ) => {
    if (!user) return;
    const uid = user.uid;
    const existing = leaveRecordsRef.current.find((r) => r.id === id);
    if (!existing) return;
    const updated: LeaveRecord = { ...existing, ...patch };
    setLeaveRecords((prev) =>
      prev.map((rec) => (rec.id === id ? updated : rec))
    );
    dirtyLeavesRef.current.set(id, updated);
    scheduleDebounced(`leave:${id}`, () => flushLeaveKey(uid, id));
  };

  const handleDeleteLeave = (id: string) => {
    if (!user) return;
    const uid = user.uid;
    dirtyLeavesRef.current.delete(id);
    const t = timersRef.current.get(`leave:${id}`);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(`leave:${id}`);
    }
    setLeaveRecords((prev) => prev.filter((rec) => rec.id !== id));
    void deleteLeaveInFirestore(uid, id).catch(surfaceAsyncError);
  };

  const handleResetMonthVariables = () => {
    if (!user) return;
    const uid = user.uid;
    const resetMap: Record<string, MonthlySalaryData> = {};
    staffRef.current.forEach((member) => {
      resetMap[member.id] = {
        basicSalary: member.defaultBasicSalary,
        overtime: 0,
        allowance: 0,
        replacementDuty: 0,
        bonus: 0,
        replacementDeduction: 0,
        otherDeduction: 0,
        remarks: '',
        signatureText: '',
      };
      dirtySalaryRef.current.delete(`${monthKey}__${member.id}`);
    });

    setMonthlyEntries((prev) => ({
      ...prev,
      [monthKey]: resetMap,
    }));

    void batchUpsertMonthlyEntriesInFirestore(
      uid,
      monthKey,
      resetMap,
      knownSalaryIdsRef.current
    )
      .then(() => {
        Object.keys(resetMap).forEach((sId) =>
          knownSalaryIdsRef.current.add(`${monthKey}__${sId}`)
        );
      })
      .catch(surfaceAsyncError);
  };

  const prevMonthKey = shiftMonthKey(monthKey, -1);
  const hasPrevMonthData = Boolean(
    monthlyEntries[prevMonthKey] &&
      Object.keys(monthlyEntries[prevMonthKey]).length > 0
  );

  const handleCopyFromPrevMonth = () => {
    if (!user) return;
    const uid = user.uid;
    const sourceMap = monthlyEntriesRef.current[prevMonthKey];
    if (!sourceMap) return;

    const copiedMap: Record<string, MonthlySalaryData> = {};
    staffRef.current.forEach((member) => {
      if (sourceMap[member.id]) {
        copiedMap[member.id] = {
          ...sourceMap[member.id],
          signatureText: '',
        };
        dirtySalaryRef.current.delete(`${monthKey}__${member.id}`);
      }
    });

    setMonthlyEntries((prev) => ({
      ...prev,
      [monthKey]: copiedMap,
    }));

    void batchUpsertMonthlyEntriesInFirestore(
      uid,
      monthKey,
      copiedMap,
      knownSalaryIdsRef.current
    )
      .then(() => {
        Object.keys(copiedMap).forEach((sId) =>
          knownSalaryIdsRef.current.add(`${monthKey}__${sId}`)
        );
      })
      .catch(surfaceAsyncError);
  };

  const handleUpdateCompanySettings = (patch: Partial<CompanySettings>) => {
    if (!user) return;
    const uid = user.uid;
    const nextSettings: CompanySettings = {
      ...companySettingsRef.current,
      ...patch,
    };
    setCompanySettings(nextSettings);
    dirtySettingsRef.current = nextSettings;
    scheduleDebounced('settings:company', () => flushSettings(uid));
  };

  const handleChangeMonth = (nextMonth: string) => {
    const currentMonthKey = getCurrentMonthKey();
    setMonthKey(nextMonth > currentMonthKey ? currentMonthKey : nextMonth);
  };

  const handleChangeWorkDate = (nextDate: string) => {
    const todayKey = getTodayDateKey();
    setSelectedWorkDate(nextDate > todayKey ? todayKey : nextDate);
  };

  const handleChangeView = (nextView: ActiveView) => {
    if (nextView === 'duty-entry') {
      setNominalResetKey((prev) => prev + 1);
    }
    setActiveView(nextView);
  };

  const isEn = lang === 'en';

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-600">
          {isEn ? 'Connecting to database...' : 'ডাটাবেস সংযোগ হচ্ছে...'}
        </p>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        lang={lang}
        onToggleLang={handleToggleLang}
        onSignIn={handleSignIn}
      />
    );
  }

  if (!workspaceReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-600">
          {isEn ? 'Loading your records...' : 'আপনার তথ্য লোড হচ্ছে...'}
        </p>
      </div>
    );
  }

  const displaySettings = getLocalizedCompanySettings(companySettings, lang);
  const showSampleSeedBanner =
    !seededDefaults && staff.length === 0 && formerStaff.length === 0;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopNav
        activeView={activeView}
        onChangeView={handleChangeView}
        lang={lang}
        onToggleLang={handleToggleLang}
        userEmail={user.email}
        onSignOut={handleSignOut}
      />

      <main className="flex-1">
        {showSampleSeedBanner && (
          <div className="no-print max-w-[1440px] mx-auto px-4 sm:px-6 pt-4">
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs sm:text-sm text-slate-700">
                {isEn
                  ? 'Your cloud database is ready. Add your own members directly, or load sample records to explore.'
                  : 'আপনার স্থায়ী ডাটাবেস প্রস্তুত। সরাসরি নতুন সদস্য যোগ করতে পারেন অথবা নমুনা তালিকা লোড করতে পারেন।'}
              </p>
              <button
                type="button"
                disabled={seedingSamples}
                onClick={handleSeedSamples}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {seedingSamples
                  ? isEn
                    ? 'Loading...'
                    : 'লোড হচ্ছে...'
                  : isEn
                  ? 'Load Sample Members'
                  : 'নমুনা সদস্য লোড করুন'}
              </button>
            </div>
          </div>
        )}

        {activeView === 'sheet' && (
          <PayrollSheet
            staff={staff}
            monthKey={monthKey}
            onChangeMonth={handleChangeMonth}
            monthlyEntries={currentMonthEntries}
            hasPrevMonthData={hasPrevMonthData}
            onCopyFromPrevMonth={handleCopyFromPrevMonth}
            onUpdateEntry={handleUpdateEntry}
            onResetMonthVariables={handleResetMonthVariables}
            onNavigate={handleChangeView}
            companySettings={companySettings}
            workLogs={workLogs}
            period={workPeriod}
            onChangePeriod={setWorkPeriod}
            selectedDate={selectedWorkDate}
            onChangeSelectedDate={handleChangeWorkDate}
            lang={lang}
          />
        )}

        {activeView === 'duty-entry' && (
          <DutyEntryView
            key={`nominal-${nominalResetKey}`}
            mode="nominal"
            staff={staff}
            formerStaff={formerStaff}
            companySettings={companySettings}
            onUpdateStaff={handleUpdateStaff}
            onDeleteStaff={handleDeleteStaff}
            onAddMember={handleAddMember}
            onRestoreFormerMember={handleRestoreFormerMember}
            lang={lang}
          />
        )}

        {activeView === 'work-summary' && (
          <DutyEntryView
            key="work-summary"
            mode="work-summary"
            staff={staff}
            companySettings={companySettings}
            onUpdateStaff={handleUpdateStaff}
            workLogs={workLogs}
            onUpdateWorkLog={handleUpdateWorkLog}
            workPeriod={workPeriod}
            onChangeWorkPeriod={setWorkPeriod}
            selectedDate={selectedWorkDate}
            onChangeSelectedDate={handleChangeWorkDate}
            selectedMonth={monthKey}
            onChangeSelectedMonth={handleChangeMonth}
            lang={lang}
          />
        )}

        {activeView === 'new-member' && (
          <NewMemberEntry
            existingStaff={staff}
            formerStaff={formerStaff}
            monthKey={monthKey}
            onChangeMonth={handleChangeMonth}
            companySettings={companySettings}
            onAddMember={handleAddMember}
            onRestoreFormerMember={handleRestoreFormerMember}
            onNavigate={handleChangeView}
            lang={lang}
          />
        )}

        {activeView === 'pdf' && (
          <PdfPreviewSheet
            staff={staff}
            monthKey={monthKey}
            onChangeMonth={handleChangeMonth}
            monthlyEntries={currentMonthEntries}
            companySettings={companySettings}
            onUpdateCompanySettings={handleUpdateCompanySettings}
            onNavigate={handleChangeView}
            lang={lang}
          />
        )}

        {activeView === 'leave' && (
          <LeaveView
            staff={staff}
            leaveRecords={leaveRecords}
            onAddLeave={handleAddLeave}
            onUpdateLeave={handleUpdateLeave}
            onDeleteLeave={handleDeleteLeave}
            companySettings={companySettings}
            lang={lang}
          />
        )}

        {activeView === 'former' && (
          <FormerMembersView
            formerStaff={formerStaff}
            onUpdateFormerStaff={handleUpdateFormerStaff}
            onDeletePermanent={handlePermanentDeleteFormerStaff}
            companySettings={companySettings}
            lang={lang}
          />
        )}
      </main>

      <footer className="no-print border-t border-slate-200 bg-white mt-10">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <span>
            {displaySettings.companyName} ·{' '}
            {isEn
              ? 'Salary & Allowance Management'
              : 'বেতন ও ভাতা হিসাব ব্যবস্থাপনা'}
          </span>
          <span>
            {isEn
              ? 'All records are permanently saved in the cloud database'
              : 'সকল হিসাব স্থায়ী ডাটাবেজে সুরক্ষিতভাবে সংরক্ষিত থাকে'}
          </span>
        </div>
      </footer>
    </div>
  );
}
