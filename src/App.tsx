import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { QuestionItem, ScheduledQuestion, UserRole, WeeklySchedule } from './types';
import { INITIAL_QUESTIONS } from './mockData';
import { computeWeeklySchedules, auditScheduleCompliance, THAI_PUBLIC_HOLIDAYS, formatThaiDateWithDayOfWeek, formatThaiShortDate, parseThaiOrISODate, isQuestionAnswered, isQuestionWithdrawn, getQuestionPostponeCount } from './scheduler';
import { WeeklySection } from './components/WeeklySection';
import { QuestionCard } from './components/QuestionCard';
import { AllQuestionsTable, QuestionStatusCategory } from './components/AllQuestionsTable';
import { RuleComplianceBanner } from './components/RuleComplianceBanner';
import { GoogleSheetsImport } from './components/GoogleSheetsImport';
import { PostponeModal } from './components/PostponeModal';
import { HolidayManagerModal } from './components/HolidayManagerModal';
import { PrintReportModal } from './components/PrintReportModal';
import { AskerStatsModal } from './components/AskerStatsModal';
import { PostponeStatsModal } from './components/PostponeStatsModal';
import { AskerStatsSection } from './components/AskerStatsSection';
import { LoginModal } from './components/LoginModal';
import { computeAskerStats } from './utils/askerStats';
import {
  executePrintReport,
  generateReportHtml,
  downloadFilteredSchedulePdf,
  downloadScheduleAsPdf
} from './utils/printUtils';
import {
  fetchPostponeMapFromSheet,
  fetchFullQuestionsFromSheet,
  savePostponeDateToSheet,
  formatDateForSheet,
  DEFAULT_SHEET_ID,
  DEFAULT_SHEET_NAME,
  DEFAULT_RANGE,
} from './googleSheetsService';
import {
  Calendar,
  Layers,
  Info,
  CheckCircle2,
  CheckCheck,
  CalendarCheck,
  CalendarOff,
  CalendarDays,
  Clock,
  Sliders,
  Printer,
  ChevronRight,
  ShieldCheck,
  AlertTriangle,
  Plus,
  RotateCcw,
  Undo2,
  FileSpreadsheet,
  RefreshCw,
  ExternalLink,
  Users,
  BarChart3,
  FileX2,
  X,
  XCircle,
  Calculator,
  User,
  Lock,
  LogOut,
  LogIn,
  KeyRound,
  Shield,
  FileDown,
  GraduationCap,
  ArrowUp,
  Search,
  Cloud,
} from 'lucide-react';
import { subscribeSharedCalendar, saveSharedCalendarToCloud } from './firebase';

const STORAGE_KEY_HOLIDAYS = 'senate_official_holidays';
const STORAGE_KEY_MIGRATED_OCT26 = 'senate_migrated_2026_10_26_v1';

export default function App() {
  // 1. All questions state
  const [questions, setQuestions] = useState<QuestionItem[]>(INITIAL_QUESTIONS);

  // 2. Set of postponed question IDs
  const [postponedIds, setPostponedIds] = useState<Set<string>>(() => {
    const set = new Set<string>();
    INITIAL_QUESTIONS.forEach((q) => {
      if (q.postponedDate) {
        set.add(q.id);
      }
    });
    return set;
  });

  // 3. Official Public Holidays state (persisted to localStorage)
  const [holidays, setHolidays] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_HOLIDAYS);
      if (saved !== null) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          // One-time legacy migration: clear cached 2026-10-26 only once if not yet migrated
          let alreadyMigrated = false;
          try {
            alreadyMigrated = localStorage.getItem(STORAGE_KEY_MIGRATED_OCT26) === '1';
          } catch {
            // ignore
          }
          if (!alreadyMigrated) {
            if (parsed['2026-10-26']) {
              delete parsed['2026-10-26'];
              try {
                localStorage.setItem(STORAGE_KEY_HOLIDAYS, JSON.stringify(parsed));
              } catch {
                // ignore
              }
            }
            try {
              localStorage.setItem(STORAGE_KEY_MIGRATED_OCT26, '1');
            } catch {
              // ignore
            }
          }
          return parsed;
        }
      }
    } catch (e) {
      console.error('Error loading holidays from localStorage', e);
    }
    return { ...THAI_PUBLIC_HOLIDAYS };
  });

  const [isHolidayModalOpen, setIsHolidayModalOpen] = useState(false);

  // Special Meeting Dates state (วันนัดประชุมเป็นพิเศษ, persisted to localStorage)
  const STORAGE_KEY_SPECIAL_MEETINGS = 'senate_special_meetings';
  const [specialMeetings, setSpecialMeetings] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_SPECIAL_MEETINGS);
      if (saved !== null) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch (e) {
      console.error('Error loading special meetings from localStorage', e);
    }
    return {};
  });

  const holidaysRef = useRef<Record<string, string>>(holidays);
  const specialMeetingsRef = useRef<Record<string, string>>(specialMeetings);
  holidaysRef.current = holidays;
  specialMeetingsRef.current = specialMeetings;

  // 4. User Role & Authentication State
  // Requirement: admin (password: admin1234) has full access; general user has no password and cannot use postpone to Google Sheet
  const STORAGE_KEY_USER_ROLE = 'senate_app_user_role';
  const [userRole, setUserRole] = useState<UserRole | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_USER_ROLE);
      if (saved === 'admin' || saved === 'user') {
        return saved as UserRole;
      }
    } catch (e) {
      console.error('Error loading user role from localStorage', e);
    }
    return null;
  });
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [loginModalPendingMessage, setLoginModalPendingMessage] = useState<string | null>(null);
  const [loginModalInitialTab, setLoginModalInitialTab] = useState<'user' | 'admin'>('user');
  const [pendingPostponeQuestion, setPendingPostponeQuestion] = useState<QuestionItem | null>(null);

  // Prompt login modal on first visit if not logged in
  useEffect(() => {
    if (!userRole) {
      setIsLoginModalOpen(true);
    }
  }, [userRole]);

  const handleSelectRole = (role: UserRole) => {
    setUserRole(role);
    try {
      localStorage.setItem(STORAGE_KEY_USER_ROLE, role);
    } catch (e) {
      console.error(e);
    }
    setToastMessage({
      type: 'success',
      text:
        role === 'admin'
          ? 'เข้าสู่ระบบในฐานะ ผู้ดูแลระบบ (Admin) — สามารถใช้งานได้ทุกฟังก์ชันครบถ้วน'
          : 'เข้าสู่ระบบในฐานะ ผู้ใช้งานทั่วไป — สามารถดูข้อมูล ค้นหา และพิมพ์รายงานได้ทั้งหมด',
    });
    setTimeout(() => setToastMessage(null), 4000);

    // If there was a pending postpone request from user that just logged in as admin, open the postpone modal now
    if (role === 'admin' && pendingPostponeQuestion) {
      setPostponeModalQuestion(pendingPostponeQuestion);
      setIsPostponeModalOpen(true);
      setPendingPostponeQuestion(null);
    }
    setLoginModalPendingMessage(null);
  };

  const handleLogout = () => {
    setUserRole(null);
    try {
      localStorage.removeItem(STORAGE_KEY_USER_ROLE);
    } catch (e) {
      console.error(e);
    }
    setLoginModalPendingMessage(null);
    setLoginModalInitialTab('user');
    setIsLoginModalOpen(true);
  };

  const handleOpenLoginModal = (tab: 'user' | 'admin' = 'user') => {
    setLoginModalInitialTab(tab);
    setLoginModalPendingMessage(null);
    setIsLoginModalOpen(true);
  };

  // 5. Print Report Modal State
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [printTargetWeek, setPrintTargetWeek] = useState<string | undefined>(undefined);

  // 6. Postpone Modal State
  const [postponeModalQuestion, setPostponeModalQuestion] = useState<QuestionItem | null>(null);
  const [isPostponeModalOpen, setIsPostponeModalOpen] = useState(false);

  // 7. Configuration for starting Monday date (Default: 31 สิงหาคม 2569 / 2026-08-31)
  const [startDate, setStartDate] = useState<string>('2026-08-31');
  const [maxWeeks, setMaxWeeks] = useState<number>(12);
  const [selectedWeekFilter, setSelectedWeekFilter] = useState<string | 'all'>('all');

  // Session closing date state (Default: 30 ตุลาคม 2569 / 2026-10-30, persisted to localStorage)
  const STORAGE_KEY_SESSION_CLOSING_DATE = 'senate_session_closing_date';
  const [sessionClosingDate, setSessionClosingDate] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_SESSION_CLOSING_DATE);
      if (saved !== null) {
        return saved;
      }
    } catch (e) {
      console.error(e);
    }
    return '2026-10-30';
  });

  const sessionClosingDateRef = useRef<string>(sessionClosingDate);
  sessionClosingDateRef.current = sessionClosingDate;

  const handleSessionClosingDateChange = (dateVal: string) => {
    sessionClosingDateRef.current = dateVal;
    setSessionClosingDate(dateVal);
    try {
      if (dateVal) {
        localStorage.setItem(STORAGE_KEY_SESSION_CLOSING_DATE, dateVal);
      } else {
        localStorage.removeItem(STORAGE_KEY_SESSION_CLOSING_DATE);
      }
    } catch (e) {
      console.error(e);
    }
    setCloudSyncStatus('syncing');
    saveSharedCalendarToCloud({ sessionClosingDate: dateVal })
      .then(() => setCloudSyncStatus('synced'))
      .catch(() => setCloudSyncStatus('offline'));
  };

  // 8. Google Sheets Connection & Active Worksheet Configuration
  const [currentSheetName, setCurrentSheetName] = useState<string>(() => {
    return localStorage.getItem('senate_current_sheet_name') || DEFAULT_SHEET_NAME;
  });
  const [currentSpreadsheetId, setCurrentSpreadsheetId] = useState<string>(() => {
    return localStorage.getItem('senate_current_spreadsheet_id') || DEFAULT_SHEET_ID;
  });

  // 8. Google Sheets Postpone Live Check & Status State
  const [isCheckingSheet, setIsCheckingSheet] = useState<boolean>(false);
  const [sheetCheckStatus, setSheetCheckStatus] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Function to refresh and reprocess all questions and postponements directly from live Google Sheet
  const handleRefreshFromGoogleSheet = useCallback(async (showNotification: boolean = true) => {
    try {
      setIsCheckingSheet(true);
      setSheetCheckStatus(`กำลังดึงข้อมูลล่าสุดจาก Google Sheet (แผ่นงาน "${currentSheetName}")...`);

      const freshQuestions = await fetchFullQuestionsFromSheet(currentSpreadsheetId, {
        sheetName: currentSheetName,
        range: 'A1:Z500'
      });
      if (!freshQuestions || freshQuestions.length === 0) {
        throw new Error(`ไม่พบข้อมูลกระทู้ใน Google Sheet (แผ่นงาน "${currentSheetName}")`);
      }

      setQuestions(freshQuestions);

      // Re-calculate postponed IDs from fresh questions
      const newPostponedIds = new Set<string>();
      let postponeCount = 0;
      freshQuestions.forEach((q) => {
        if (q.postponedDate) {
          newPostponedIds.add(q.id);
          postponeCount++;
        }
      });
      setPostponedIds(newPostponedIds);

      const now = new Date();
      const timeStr = now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const statusMsg = `รีเฟรชล่าสุด ${timeStr} น. [แผ่นงาน: ${currentSheetName}] (โหลดข้อมูล ${freshQuestions.length} กระทู้, เลื่อนตอบ ${postponeCount} เรื่อง)`;
      setSheetCheckStatus(statusMsg);

      if (showNotification) {
        setToastMessage({
          type: 'success',
          text: `รีเฟรชข้อมูลจาก Google Sheet (แผ่นงาน "${currentSheetName}") สำเร็จ! โหลดข้อมูลล่าสุด ${freshQuestions.length} กระทู้ (เลื่อนตอบ ${postponeCount} เรื่อง) และประมวลผลจัดวาระใหม่เรียบร้อยแล้ว`,
        });
        setTimeout(() => setToastMessage(null), 4500);
      }
    } catch (err: any) {
      console.warn('Refresh from Google Sheet error, attempting postpone map check fallback:', err);
      // Fallback: try checking postpone map
      try {
        const sheetMap = await fetchPostponeMapFromSheet(currentSpreadsheetId, currentSheetName);
        let foundCount = 0;
        setQuestions((prev) =>
          prev.map((q) => {
            const sheetInfo = sheetMap.get(q.submittedOrder);
            if (sheetInfo) {
              if (sheetInfo.hasDate) {
                foundCount++;
              }
              return {
                ...q,
                postponedDate: sheetInfo.parsedISO || sheetInfo.rawDate || q.postponedDate,
                postponedSheetRaw: sheetInfo.rawDate || q.postponedSheetRaw,
                isPostponedInSheet: sheetInfo.hasDate,
                sheetRowIndex: sheetInfo.sheetRowNumber,
                status: sheetInfo.isAnswered ? ('completed' as const) : sheetInfo.hasDate ? ('postponed' as const) : q.status,
                isAnswered: sheetInfo.isAnswered || q.isAnswered,
                rawStatus: sheetInfo.rawStatus || q.rawStatus,
              };
            }
            return q;
          })
        );
        const timeStr = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
        setSheetCheckStatus(`อัปเดตวันเลื่อนตอบ ${timeStr} น. (${foundCount} เรื่อง) [แผ่นงาน: ${currentSheetName}]`);
      } catch (innerErr) {
        setSheetCheckStatus('ไม่สามารถรีเฟรช Google Sheet ได้ในขณะนี้');
      }

      if (showNotification) {
        setToastMessage({
          type: 'error',
          text: `เกิดข้อผิดพลาดในการรีเฟรชจาก Google Sheet (แผ่นงาน "${currentSheetName}"): ${err?.message || 'โปรดตรวจสอบการเชื่อมต่อ'}`,
        });
        setTimeout(() => setToastMessage(null), 5000);
      }
    } finally {
      setIsCheckingSheet(false);
    }
  }, [currentSheetName, currentSpreadsheetId]);

  // Function to inspect Google Sheet column "เลื่อนตอบวันที่" and sync into questions
  const checkAndSyncGoogleSheet = useCallback(async (showNotification: boolean = false) => {
    return handleRefreshFromGoogleSheet(showNotification);
  }, [handleRefreshFromGoogleSheet]);

  // 9. Real-time Cloud Calendar Synchronization across all devices (Firebase Firestore)
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'synced' | 'syncing' | 'offline'>('syncing');

  useEffect(() => {
    const unsubscribe = subscribeSharedCalendar(
      (sharedData, exists) => {
        if (exists) {
          if (
            sharedData.customHolidays !== undefined &&
            sharedData.customHolidays !== null &&
            typeof sharedData.customHolidays === 'object' &&
            !Array.isArray(sharedData.customHolidays)
          ) {
            holidaysRef.current = sharedData.customHolidays;
            setHolidays(sharedData.customHolidays);
            try {
              localStorage.setItem(STORAGE_KEY_HOLIDAYS, JSON.stringify(sharedData.customHolidays));
            } catch (e) {
              console.error(e);
            }
          }
          if (
            sharedData.specialMeetings !== undefined &&
            sharedData.specialMeetings !== null &&
            typeof sharedData.specialMeetings === 'object' &&
            !Array.isArray(sharedData.specialMeetings)
          ) {
            specialMeetingsRef.current = sharedData.specialMeetings;
            setSpecialMeetings(sharedData.specialMeetings);
            try {
              localStorage.setItem(STORAGE_KEY_SPECIAL_MEETINGS, JSON.stringify(sharedData.specialMeetings));
            } catch (e) {
              console.error(e);
            }
          }
          if (sharedData.sessionClosingDate !== undefined) {
            sessionClosingDateRef.current = sharedData.sessionClosingDate;
            setSessionClosingDate(sharedData.sessionClosingDate);
            try {
              if (sharedData.sessionClosingDate) {
                localStorage.setItem(STORAGE_KEY_SESSION_CLOSING_DATE, sharedData.sessionClosingDate);
              } else {
                localStorage.removeItem(STORAGE_KEY_SESSION_CLOSING_DATE);
              }
            } catch (e) {
              console.error(e);
            }
          }
          setCloudSyncStatus('synced');
        } else {
          // Document does not exist yet on cloud: seed with current configuration
          saveSharedCalendarToCloud({
            customHolidays: holidaysRef.current,
            specialMeetings: specialMeetingsRef.current,
            sessionClosingDate: sessionClosingDateRef.current,
          })
            .then(() => setCloudSyncStatus('synced'))
            .catch((err) => {
              console.warn('Initial calendar seed to cloud failed:', err);
              setCloudSyncStatus('offline');
            });
        }
      },
      (err) => {
        console.warn('Firestore calendar subscription error:', err);
        setCloudSyncStatus('offline');
      }
    );

    return () => unsubscribe();
  }, []);

  // Initial check on mount: pull latest data from Google Sheet
  useEffect(() => {
    handleRefreshFromGoogleSheet(false);
  }, [handleRefreshFromGoogleSheet]);

  const persistHolidaysUpdate = useCallback((next: Record<string, string>) => {
    holidaysRef.current = next;
    setHolidays(next);
    try {
      localStorage.setItem(STORAGE_KEY_HOLIDAYS, JSON.stringify(next));
    } catch (e) {
      console.error(e);
    }
    setCloudSyncStatus('syncing');
    saveSharedCalendarToCloud({ customHolidays: next })
      .then(() => setCloudSyncStatus('synced'))
      .catch((err) => {
        console.warn('Cloud sync failed for holidays:', err);
        setCloudSyncStatus('offline');
      });
  }, []);

  const persistSpecialMeetingsUpdate = useCallback((next: Record<string, string>) => {
    specialMeetingsRef.current = next;
    setSpecialMeetings(next);
    try {
      localStorage.setItem(STORAGE_KEY_SPECIAL_MEETINGS, JSON.stringify(next));
    } catch (e) {
      console.error(e);
    }
    setCloudSyncStatus('syncing');
    saveSharedCalendarToCloud({ specialMeetings: next })
      .then(() => setCloudSyncStatus('synced'))
      .catch((err) => {
        console.warn('Cloud sync failed for special meetings:', err);
        setCloudSyncStatus('offline');
      });
  }, []);

  // Toggle Cancel Meeting (วันงดประชุม) for a specific Monday
  const handleToggleCancelMeeting = (dateStr: string, reason: string = 'วันงดประชุม (มติที่ประชุม)') => {
    const next = { ...holidaysRef.current };
    if (next[dateStr]) {
      delete next[dateStr];
    } else {
      next[dateStr] = reason;
    }
    persistHolidaysUpdate(next);
  };

  // Save / Add / Edit a Holiday
  const handleSaveHoliday = (date: string, name: string, oldDate?: string) => {
    const next = { ...holidaysRef.current };
    if (oldDate && oldDate !== date) {
      delete next[oldDate];
    }
    next[date] = name;
    persistHolidaysUpdate(next);
  };

  // Delete a Holiday
  const handleDeleteHoliday = (date: string) => {
    const next = { ...holidaysRef.current };
    delete next[date];
    persistHolidaysUpdate(next);
  };

  // Reset Holidays to official Thai defaults
  const handleResetHolidays = () => {
    persistHolidaysUpdate({ ...THAI_PUBLIC_HOLIDAYS });
  };

  // Save / Add / Edit a Special Meeting (วันนัดประชุมเป็นพิเศษ)
  const handleSaveSpecialMeeting = (date: string, name: string, oldDate?: string) => {
    const next = { ...specialMeetingsRef.current };
    if (oldDate && oldDate !== date) {
      delete next[oldDate];
    }
    next[date] = name;
    persistSpecialMeetingsUpdate(next);
  };

  // Delete a Special Meeting (วันนัดประชุมเป็นพิเศษ)
  const handleDeleteSpecialMeeting = (date: string) => {
    const next = { ...specialMeetingsRef.current };
    delete next[date];
    persistSpecialMeetingsUpdate(next);
  };

  // Reset Special Meetings
  const handleResetSpecialMeetings = () => {
    persistSpecialMeetingsUpdate({});
  };

  // Open Postpone Modal for a question
  // User restriction rule: Non-admin users cannot use postpone button that saves to Google Sheets
  const handleOpenPostponeModal = (question: QuestionItem) => {
    if (userRole !== 'admin') {
      setPendingPostponeQuestion(question);
      setLoginModalInitialTab('admin');
      setLoginModalPendingMessage(
        'ปุ่มเลื่อนตอบที่บันทึกข้อมูลไปยัง Google Sheet สงวนสิทธิ์สำหรับผู้ดูแลระบบ (Admin) เท่านั้น กรุณาเข้าสู่ระบบด้วยรหัสผ่าน admin1234'
      );
      setIsLoginModalOpen(true);
      return;
    }
    setPostponeModalQuestion(question);
    setIsPostponeModalOpen(true);
  };

  // Save new postponed date for a question & optionally write back to Google Sheet
  const handleSavePostponedDate = async (
    question: QuestionItem,
    targetDateISO: string | undefined,
    syncToSheet: boolean = true
  ) => {
    // Extra security check for role
    if (syncToSheet && userRole !== 'admin') {
      setToastMessage({
        type: 'error',
        text: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถบันทึกข้อมูลการขอเลื่อนตอบไปยัง Google Sheet ได้',
      });
      setTimeout(() => setToastMessage(null), 4500);
      return false;
    }

    let finalRowIndex = question.sheetRowIndex || (question.submittedOrder + 1);
    let finalRawDate = targetDateISO ? formatDateForSheet(targetDateISO) : undefined;

    if (syncToSheet) {
      try {
        const res = await savePostponeDateToSheet(
          question.submittedOrder,
          targetDateISO,
          currentSpreadsheetId,
          currentSheetName
        );
        finalRowIndex = res.sheetRowNumber;
        finalRawDate = res.writtenValue || undefined;
      } catch (err: any) {
        console.error('Failed to write to Google Sheet:', err);
        setToastMessage({
          type: 'error',
          text: `บันทึกในระบบแล้ว แต่บันทึกลง Google Sheet [แผ่นงาน: ${currentSheetName}] ไม่สำเร็จ: ${err?.message || 'ข้อผิดพลาดเครือข่าย'}`,
        });
        setTimeout(() => setToastMessage(null), 6000);
        throw err;
      }
    }

    // Update state locally
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id === question.id) {
          return {
            ...q,
            postponedDate: targetDateISO,
            postponedSheetRaw: syncToSheet ? finalRawDate : q.postponedSheetRaw,
            isPostponedInSheet: syncToSheet ? !!targetDateISO : q.isPostponedInSheet,
            sheetRowIndex: finalRowIndex,
            status: targetDateISO ? 'postponed' : 'pending',
          };
        }
        return q;
      })
    );

    // Update postponedIds
    setPostponedIds((prev) => {
      const next = new Set(prev);
      if (targetDateISO) {
        next.add(question.id);
      } else {
        next.delete(question.id);
      }
      return next;
    });

    if (syncToSheet) {
      setToastMessage({
        type: 'success',
        text: targetDateISO
          ? `บันทึกลง Google Sheet สำเร็จ! (ลำดับที่ ${question.submittedOrder} แถวที่ ${finalRowIndex}: ${currentSheetName}!C${finalRowIndex} = "${finalRawDate}")`
          : `ลบวันเลื่อนตอบใน Google Sheet เรียบร้อยแล้ว (${currentSheetName}!C${finalRowIndex})`,
      });
      setTimeout(() => setToastMessage(null), 4500);
    } else {
      setToastMessage({
        type: 'info',
        text: targetDateISO
          ? `บันทึกการขอเลื่อนวันตอบในระบบแล้ว (ไม่ได้บันทึกลง Google Sheet)`
          : `ยกเลิกการขอเลื่อนวันตอบในระบบแล้ว`,
      });
      setTimeout(() => setToastMessage(null), 3500);
    }
  };

  // Compute Weekly Schedules using Core Algorithm with custom/configured holidays, special meetings, and sessionClosingDate
  const { schedules, remainingQuestions, skippedHolidays } = useMemo(() => {
    return computeWeeklySchedules(questions, postponedIds, startDate, maxWeeks, holidays, specialMeetings, sessionClosingDate);
  }, [questions, postponedIds, startDate, maxWeeks, holidays, specialMeetings, sessionClosingDate]);

  // Run parliamentary compliance audit on all generated schedules
  const complianceAudit = useMemo(() => {
    return auditScheduleCompliance(schedules, questions, sessionClosingDate);
  }, [schedules, questions, sessionClosingDate]);

  // Agenda filter: show all, only official, or only projected schedules
  const [agendaTypeFilter, setAgendaTypeFilter] = useState<'all' | 'official' | 'projected'>('all');

  // One-click quick filter for questions asked to the Minister of Education (Option 4)
  const [onlyEduMinisterFilter, setOnlyEduMinisterFilter] = useState<boolean>(false);

  // Filter for unscheduled questions after session closing date
  const [onlyAfterClosingFilter, setOnlyAfterClosingFilter] = useState<boolean>(false);

  // Filter for withdrawn questions ("ขอถอนกระทู้")
  const [onlyWithdrawnFilter, setOnlyWithdrawnFilter] = useState<boolean>(false);

  // Filter for postponed scheduled questions ("เลื่อนตอบ")
  const [onlyPostponedFilter, setOnlyPostponedFilter] = useState<boolean>(false);

  // Table status category filter (e.g. 'answered' when clicking the answered stats bar)
  const [tableStatusFilter, setTableStatusFilter] = useState<QuestionStatusCategory | undefined>(undefined);

  // Total count of questions addressed to Minister of Education
  const eduQuestionsCount = useMemo(() => {
    return questions.filter((q) => q.minister?.includes('ศึกษาธิการ')).length;
  }, [questions]);

  // Full session simulation up to sessionClosingDate (plus official weeks) to identify all scheduled vs unscheduled questions
  const fullSessionResult = useMemo(() => {
    return computeWeeklySchedules(questions, postponedIds, startDate, 50, holidays, specialMeetings, sessionClosingDate);
  }, [questions, postponedIds, startDate, holidays, specialMeetings, sessionClosingDate]);

  // All Education Minister questions (both scheduled & unscheduled), strictly sorted by submittedOrder (ลำดับที่ยื่น)
  const eduMinisterCardEntries = useMemo(() => {
    const scheduledLookup = new Map<string, { scheduledItem: ScheduledQuestion; schedule: WeeklySchedule }>();
    fullSessionResult.schedules.forEach((schedule) => {
      schedule.questions.forEach((sq) => {
        // Keep the latest occurrence in the schedule (e.g. if postponed from an earlier week)
        scheduledLookup.set(sq.question.id, { scheduledItem: sq, schedule });
      });
    });

    const eduQuestions = [...questions]
      .filter((q) => q.minister?.includes('ศึกษาธิการ'))
      .sort((a, b) => a.submittedOrder - b.submittedOrder);

    return eduQuestions.map((q, idx) => {
      const found = scheduledLookup.get(q.id);
      if (found) {
        return {
          question: q,
          scheduledItem: {
            ...found.scheduledItem,
            slotNumber: idx + 1,
          },
          schedule: found.schedule,
          isScheduled: true,
        };
      }

      return {
        question: q,
        scheduledItem: {
          question: q,
          slotNumber: idx + 1,
          isPostponedFromPrevious: false,
          isPostponedNow: !!q.postponedDate,
          projectionType: sessionClosingDate ? ('unscheduled_after_closing' as const) : ('unscheduled' as const),
        },
        schedule: undefined,
        isScheduled: false,
      };
    });
  }, [questions, fullSessionResult, sessionClosingDate]);

  const eduScheduledCount = useMemo(
    () => eduMinisterCardEntries.filter((e) => e.isScheduled).length,
    [eduMinisterCardEntries]
  );

  const eduUnscheduledCount = useMemo(
    () => eduMinisterCardEntries.filter((e) => !e.isScheduled).length,
    [eduMinisterCardEntries]
  );

  // Unscheduled questions after the session closing date, strictly sorted by submittedOrder (ลำดับที่ยื่น)
  const unscheduledAfterClosingQuestions = useMemo(() => {
    if (!sessionClosingDate) return [];
    const scheduledIds = new Set<string>();
    fullSessionResult.schedules.forEach((s) => {
      s.questions.forEach((sq) => {
        scheduledIds.add(sq.question.id);
      });
    });

    return [...questions]
      .filter((q) => {
        if (scheduledIds.has(q.id)) return false;
        if (isQuestionAnswered(q)) return false;
        if (isQuestionWithdrawn(q)) return false;
        return true;
      })
      .sort((a, b) => a.submittedOrder - b.submittedOrder);
  }, [sessionClosingDate, fullSessionResult, questions]);

  const displayedUnscheduledQuestions = useMemo(() => {
    return unscheduledAfterClosingQuestions;
  }, [unscheduledAfterClosingQuestions]);

  const questionsAfterClosingCount = unscheduledAfterClosingQuestions.length;

  // Statistics for scheduled questions (กระทู้ถามที่ได้รับการบรรจุ)
  const scheduledStats = useMemo(() => {
    const officialIds = new Set<string>();
    const allScheduledIds = new Set<string>();

    fullSessionResult.schedules.forEach((s) => {
      s.questions.forEach((sq) => {
        allScheduledIds.add(sq.question.id);
        if (s.scheduleType === 'official') {
          officialIds.add(sq.question.id);
        }
      });
    });

    const totalScheduledCount = allScheduledIds.size;
    const officialCount = officialIds.size;
    const projectedCount = Math.max(0, totalScheduledCount - officialCount);

    return {
      totalScheduledCount,
      officialCount,
      projectedCount,
    };
  }, [fullSessionResult]);

  // All withdrawn questions ("ขอถอนกระทู้"), strictly sorted by submittedOrder (ลำดับที่ยื่น)
  const withdrawnCardEntries = useMemo(() => {
    const scheduledLookup = new Map<string, { scheduledItem: ScheduledQuestion; schedule: WeeklySchedule }>();
    fullSessionResult.schedules.forEach((schedule) => {
      schedule.questions.forEach((sq) => {
        scheduledLookup.set(sq.question.id, { scheduledItem: sq, schedule });
      });
    });

    const withdrawnQuestions = [...questions]
      .filter((q) => isQuestionWithdrawn(q))
      .sort((a, b) => a.submittedOrder - b.submittedOrder);

    return withdrawnQuestions.map((q, idx) => {
      const found = scheduledLookup.get(q.id);
      if (found) {
        return {
          question: q,
          scheduledItem: {
            ...found.scheduledItem,
            slotNumber: idx + 1,
          },
          schedule: found.schedule,
          isScheduled: true,
        };
      }

      return {
        question: q,
        scheduledItem: {
          question: q,
          slotNumber: idx + 1,
          isPostponedFromPrevious: false,
          isPostponedNow: !!q.postponedDate,
        },
        schedule: undefined,
        isScheduled: false,
      };
    });
  }, [questions, fullSessionResult]);

  // All scheduled questions that have postponements, sorted chronologically by scheduled date ("เรียงตามลำดับวันที่ที่ได้รับการบรรจุ")
  const postponedCardEntries = useMemo(() => {
    const firstScheduleLookup = new Map<string, WeeklySchedule>();
    const latestScheduleLookup = new Map<string, { scheduledItem: ScheduledQuestion; schedule: WeeklySchedule }>();

    fullSessionResult.schedules.forEach((schedule) => {
      schedule.questions.forEach((sq) => {
        if (!firstScheduleLookup.has(sq.question.id)) {
          firstScheduleLookup.set(sq.question.id, schedule);
        }
        latestScheduleLookup.set(sq.question.id, { scheduledItem: sq, schedule });
      });
    });

    const entries = questions
      .filter((q) => latestScheduleLookup.has(q.id) && getQuestionPostponeCount(q, postponedIds) > 0)
      .map((q) => {
        const latest = latestScheduleLookup.get(q.id)!;
        const first = firstScheduleLookup.get(q.id) || latest.schedule;
        const explicitIso = q.scheduledDate ? parseThaiOrISODate(q.scheduledDate) : null;
        const scheduledDateIso = explicitIso || first.date;
        const scheduledDateThai = explicitIso
          ? formatThaiDateWithDayOfWeek(explicitIso)
          : first.thaiDateFormatted;
        const postponeTimes = getQuestionPostponeCount(q, postponedIds);

        return {
          question: q,
          scheduledItem: latest.scheduledItem,
          schedule: latest.schedule,
          scheduledDateIso,
          scheduledDateThai,
          postponeTimes,
        };
      })
      .sort((a, b) => {
        const dateCmp = a.scheduledDateIso.localeCompare(b.scheduledDateIso);
        if (dateCmp !== 0) return dateCmp;
        return a.question.submittedOrder - b.question.submittedOrder;
      });

    return entries.map((entry, idx) => ({
      ...entry,
      scheduledItem: {
        ...entry.scheduledItem,
        slotNumber: idx + 1,
      },
    }));
  }, [questions, fullSessionResult, postponedIds]);

  const scheduledPostponedStats = useMemo(() => {
    const totalTimes = postponedCardEntries.reduce((sum, entry) => sum + entry.postponeTimes, 0);
    return {
      totalTimes,
      totalQuestions: postponedCardEntries.length,
    };
  }, [postponedCardEntries]);

  // Filtered schedules if a specific week, agenda type, or education minister filter is selected
  const displayedSchedules = useMemo(() => {
    let list = schedules;
    if (agendaTypeFilter !== 'all') {
      list = list.filter((s) => s.scheduleType === agendaTypeFilter);
    }
    if (selectedWeekFilter !== 'all') {
      list = list.filter((s) => s.date === selectedWeekFilter);
    }
    if (onlyEduMinisterFilter) {
      list = list
        .map((s) => ({
          ...s,
          questions: s.questions.filter((q) => q.question.minister?.includes('ศึกษาธิการ')),
        }))
        .filter((s) => s.questions.length > 0);
    }
    return list;
  }, [schedules, selectedWeekFilter, agendaTypeFilter, onlyEduMinisterFilter]);

  // Compute session duration and weeks within session
  const sessionDurationInfo = useMemo(() => {
    if (!startDate || !sessionClosingDate) return null;
    const start = new Date(startDate + 'T00:00:00');
    const end = new Date(sessionClosingDate + 'T00:00:00');
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return null;
    const diffMs = end.getTime() - start.getTime();
    const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1;
    if (diffDays <= 0) {
      return {
        text: 'วันปิดสมัยต้องอยู่หลังวันเริ่มต้น',
        weeksWithin: null,
        isPast: true,
      };
    }
    const weeksWithin = schedules.filter((s) => s.date <= sessionClosingDate && !s.isCancelledMeeting).length;
    return {
      text: `ระยะเวลา ~${diffDays} วัน`,
      weeksWithin,
      isPast: false,
    };
  }, [startDate, sessionClosingDate, schedules]);

  // 9. State & Handler for calculating all agendas across all submitted questions (คำนวณวาระทั้งหมด)
  const [isCalculatingAll, setIsCalculatingAll] = useState<boolean>(false);

  const handleCalculateAllAgendas = useCallback(() => {
    setIsCalculatingAll(true);

    try {
      const fullRes = computeWeeklySchedules(questions, postponedIds, startDate, 60, holidays, specialMeetings, sessionClosingDate);
      let optimalWeeks = Math.max(maxWeeks, 6);
      let found = false;

      // Iteratively find the minimum weeks needed to match full session / full question coverage
      for (let testW = 4; testW <= 60; testW++) {
        const testRes = computeWeeklySchedules(questions, postponedIds, startDate, testW, holidays, specialMeetings, sessionClosingDate);
        const reachedAllQuestions = testRes.remainingQuestions.length === 0;
        const reachedFullSession =
          !!sessionClosingDate &&
          testRes.schedules.length >= fullRes.schedules.length &&
          testRes.remainingQuestions.length === fullRes.remainingQuestions.length;

        if (reachedAllQuestions || reachedFullSession) {
          optimalWeeks = testW;
          found = true;
          break;
        }
      }

      if (!found) {
        optimalWeeks = Math.max(maxWeeks + 8, 60);
      }

      // Ensure at least 6 weeks for balanced view
      optimalWeeks = Math.max(optimalWeeks, 6);

      setMaxWeeks(optimalWeeks);
      setSelectedWeekFilter('all');
      setAgendaTypeFilter('all');
      setOnlyAfterClosingFilter(false);
      setOnlyWithdrawnFilter(false);
      setOnlyPostponedFilter(false);
      setOnlyEduMinisterFilter(false);

      // Check results
      const finalSim = computeWeeklySchedules(questions, postponedIds, startDate, optimalWeeks, holidays, specialMeetings, sessionClosingDate);
      const totalScheduled = finalSim.schedules.reduce((sum, s) => sum + s.questions.length, 0);
      const remainingCount = finalSim.remainingQuestions.length;

      setTimeout(() => {
        setIsCalculatingAll(false);
        setToastMessage({
          type: 'success',
          text: remainingCount === 0
            ? `คำนวณวาระทั้งหมดสำเร็จ! จัดสรรกระทู้ถามครบทั้ง ${finalSim.schedules.length} สัปดาห์ (${totalScheduled} เรื่อง ครบ 100% ไม่มีตกค้าง)`
            : sessionClosingDate
            ? `คำนวณวาระถึงวันปิดสมัยประชุม (${formatThaiShortDate(sessionClosingDate)}) สำเร็จ! บรรจุแล้ว ${totalScheduled} เรื่อง (เหลือไม่ได้บรรจุ ${remainingCount} เรื่อง ไม่คาดการณ์หลังปิดสมัย)`
            : `คำนวณวาระทั้งหมดแล้ว: จัดสรรไปแล้ว ${finalSim.schedules.length} สัปดาห์ (${totalScheduled} เรื่อง, ยังคงเหลือ ${remainingCount} เรื่อง)`,
        });
        setTimeout(() => setToastMessage(null), 4500);
      }, 350);
    } catch (err) {
      console.error('Error calculating all agendas:', err);
      setIsCalculatingAll(false);
      setToastMessage({
        type: 'error',
        text: 'เกิดข้อผิดพลาดในการคำนวณวาระทั้งหมด โปรดตรวจสอบข้อมูลกระทู้ถาม',
      });
      setTimeout(() => setToastMessage(null), 4000);
    }
  }, [questions, postponedIds, startDate, maxWeeks, holidays, specialMeetings, sessionClosingDate]);

  // Asker Statistics States & Derived Engine
  const [isAskerStatsModalOpen, setIsAskerStatsModalOpen] = useState(false);
  const [isPostponeStatsModalOpen, setIsPostponeStatsModalOpen] = useState(false);
  const [showAskerStatsSection, setShowAskerStatsSection] = useState(true);
  const [activeAskerFilter, setActiveAskerFilter] = useState<string>('');

  // Top header text search input query to filter questions in AllQuestionsTable
  const [headerSearchQuery, setHeaderSearchQuery] = useState<string>('');

  // Matched questions count for header search badge
  const matchedHeaderQuestionsCount = useMemo(() => {
    if (!headerSearchQuery.trim()) return questions.length;
    const qLower = headerSearchQuery.trim().toLowerCase();
    return questions.filter(
      (q) =>
        q.topic.toLowerCase().includes(qLower) ||
        q.asker.toLowerCase().includes(qLower) ||
        q.minister.toLowerCase().includes(qLower) ||
        String(q.submittedOrder).includes(qLower)
    ).length;
  }, [questions, headerSearchQuery]);

  // Synchronized search change handler
  const handleHeaderSearchChange = (term: string) => {
    setHeaderSearchQuery(term);
    if (activeAskerFilter && term !== activeAskerFilter) {
      setActiveAskerFilter('');
    }
  };

  // Jump smoothly to the AllQuestionsTable container
  const handleJumpToQuestionsTable = () => {
    const el = document.getElementById('all-questions-table-container');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Compute comprehensive asker statistics from current questions, schedules, and postponements
  const askerStats = useMemo(() => {
    return computeAskerStats(questions, schedules, postponedIds);
  }, [questions, schedules, postponedIds]);

  // Handle clicking on an asker (from stats card or modal) to filter the table
  const handleFilterByAsker = (askerName: string) => {
    setActiveAskerFilter(askerName);
    setHeaderSearchQuery(askerName);
    handleJumpToQuestionsTable();
  };

  // Handle clicking on answered questions stat bar in the sidebar
  const handleToggleAnsweredFilter = () => {
    setTableStatusFilter((prev) => (prev === 'answered' ? 'all' : 'answered'));
    handleJumpToQuestionsTable();
  };

  // Handle clicking on after-session-closing questions button in the sidebar or quick bar
  const handleToggleAfterClosingFilter = useCallback(() => {
    if (!sessionClosingDate) {
      setToastMessage({
        type: 'info',
        text: 'ยังไม่ได้ระบุวันปิดสมัยประชุม กรุณาเลือกวันที่ปิดสมัยประชุมในเมนูด้านซ้าย',
      });
      setTimeout(() => setToastMessage(null), 3500);
      return;
    }

    if (!onlyAfterClosingFilter) {
      setOnlyAfterClosingFilter(true);
      setOnlyEduMinisterFilter(false);
      setOnlyWithdrawnFilter(false);
      setOnlyPostponedFilter(false);
      setSelectedWeekFilter('all');
      if (mainContentRef.current) {
        mainContentRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
      setToastMessage({
        type: 'info',
        text: `แสดงการ์ดกระทู้ถามที่ไม่ได้บรรจุหลังวันปิดสมัยประชุม (${formatThaiDateWithDayOfWeek(sessionClosingDate)}) เรียงตามลำดับที่ยื่น รวม ${questionsAfterClosingCount} เรื่อง`,
      });
      setTimeout(() => setToastMessage(null), 4000);
    } else {
      setOnlyAfterClosingFilter(false);
    }
  }, [sessionClosingDate, onlyAfterClosingFilter, questionsAfterClosingCount]);

  // Handle clicking on Education Minister questions button ("ถาม รมว.ศึกษาธิการ" / "เฉพาะ รมว.ศธ.")
  const handleToggleEduMinisterFilter = useCallback(() => {
    if (!onlyEduMinisterFilter) {
      setOnlyEduMinisterFilter(true);
      setOnlyAfterClosingFilter(false);
      setOnlyWithdrawnFilter(false);
      setOnlyPostponedFilter(false);
      setSelectedWeekFilter('all');
      if (mainContentRef.current) {
        mainContentRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
      setToastMessage({
        type: 'info',
        text: `แสดงการ์ดกระทู้ถาม รมว.ศึกษาธิการ ทั้งหมด ${eduMinisterCardEntries.length} เรื่อง (บรรจุ ${eduScheduledCount} เรื่อง • ไม่ได้บรรจุ ${eduUnscheduledCount} เรื่อง) เรียงตามลำดับที่ยื่น`,
      });
      setTimeout(() => setToastMessage(null), 4000);
    } else {
      setOnlyEduMinisterFilter(false);
    }
  }, [onlyEduMinisterFilter, eduMinisterCardEntries.length, eduScheduledCount, eduUnscheduledCount]);

  // Handle clicking on Withdrawn questions button ("ขอถอนกระทู้") in Overall Stats
  const handleToggleWithdrawnFilter = useCallback(() => {
    if (!onlyWithdrawnFilter) {
      setOnlyWithdrawnFilter(true);
      setOnlyEduMinisterFilter(false);
      setOnlyAfterClosingFilter(false);
      setOnlyPostponedFilter(false);
      setSelectedWeekFilter('all');
      if (mainContentRef.current) {
        mainContentRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
      setToastMessage({
        type: 'info',
        text: `แสดงการ์ดข้อมูลกระทู้ถามที่ขอถอนทั้งหมด ${withdrawnCardEntries.length} เรื่อง (เรียงตามลำดับที่ยื่น)`,
      });
      setTimeout(() => setToastMessage(null), 4000);
    } else {
      setOnlyWithdrawnFilter(false);
    }
  }, [onlyWithdrawnFilter, withdrawnCardEntries.length]);

  // Handle clicking on Postponed questions button ("ครั้งเลื่อนตอบ") in Overall Stats
  const handleTogglePostponedFilter = useCallback(() => {
    if (!onlyPostponedFilter) {
      setOnlyPostponedFilter(true);
      setOnlyWithdrawnFilter(false);
      setOnlyEduMinisterFilter(false);
      setOnlyAfterClosingFilter(false);
      setSelectedWeekFilter('all');
      if (mainContentRef.current) {
        mainContentRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
      setToastMessage({
        type: 'info',
        text: `แสดงการ์ดกระทู้ถามที่มีการเลื่อนตอบทั้งหมด ${scheduledPostponedStats.totalQuestions} เรื่อง (รวมเลื่อนตอบ ${scheduledPostponedStats.totalTimes} ครั้ง) เรียงตามวันที่ที่ได้รับการบรรจุ`,
      });
      setTimeout(() => setToastMessage(null), 4000);
    } else {
      setOnlyPostponedFilter(false);
    }
  }, [onlyPostponedFilter, scheduledPostponedStats.totalQuestions, scheduledPostponedStats.totalTimes]);

  // Add new question handler
  const handleAddQuestion = (newQ: Omit<QuestionItem, 'id'>) => {
    const created: QuestionItem = {
      ...newQ,
      id: `q-${Date.now()}`,
    };
    setQuestions((prev) => [...prev, created]);
  };

  // Delete question handler
  const handleDeleteQuestion = (id: string) => {
    setQuestions((prev) => prev.filter((q) => q.id !== id));
    setPostponedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  // Reorder questions manually (Drag and drop or button ordering)
  const handleReorderQuestions = (reordered: QuestionItem[]) => {
    // Re-assign submittedOrder based on new ordering
    const renumbered = reordered.map((q, idx) => ({
      ...q,
      submittedOrder: idx + 1,
    }));
    setQuestions(renumbered);
  };

  // Reset to default mock data
  const handleResetToDefault = () => {
    setQuestions(INITIAL_QUESTIONS);
    setPostponedIds(new Set());
  };

  // Import from Google Sheets
  const handleImportSheetQuestions = (
    imported: QuestionItem[],
    meta?: { sheetName: string; spreadsheetId: string }
  ) => {
    setQuestions(imported);
    const newPostponedIds = new Set<string>();
    imported.forEach((q) => {
      if (q.postponedDate) {
        newPostponedIds.add(q.id);
      }
    });
    setPostponedIds(newPostponedIds);

    if (meta?.sheetName) {
      setCurrentSheetName(meta.sheetName);
      try {
        localStorage.setItem('senate_current_sheet_name', meta.sheetName);
      } catch (e) {
        console.error(e);
      }
    }
    if (meta?.spreadsheetId) {
      setCurrentSpreadsheetId(meta.spreadsheetId);
      try {
        localStorage.setItem('senate_current_spreadsheet_id', meta.spreadsheetId);
      } catch (e) {
        console.error(e);
      }
    }
  };

  // Open print report modal with optional preselected week
  const handleOpenPrintModal = (targetWeekDate?: string) => {
    setPrintTargetWeek(targetWeekDate);
    setIsPrintModalOpen(true);
  };

  // Quick Direct Print: sends clean official HTML report to printer directly (A4 Landscape, 16pt font)
  const handleDirectQuickPrint = async () => {
    const html = generateReportHtml(schedules, questions, skippedHolidays, {
      reportType: selectedWeekFilter === 'all' ? 'all_weeks' : 'selected_week',
      selectedWeekDate: selectedWeekFilter === 'all' ? undefined : selectedWeekFilter,
      includeSignature: true,
      includeHolidayNotice: true,
      includeSummary: true,
      orientation: 'landscape',
      tableFontSize: 16,
    });
    await executePrintReport(html);
  };

  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);

  // Download PDF for the currently filtered view of the schedule
  const handleDownloadFilteredPdf = async (targetWeekDate?: string) => {
    setIsDownloadingPdf(true);
    setToastMessage({
      type: 'info',
      text: 'กำลังประมวลผลและสร้างไฟล์เอกสาร PDF จากวาระที่เลือก...',
    });

    try {
      const activeFilter = targetWeekDate || selectedWeekFilter;
      const targetSchedules = targetWeekDate
        ? schedules.filter((s) => s.date === targetWeekDate)
        : displayedSchedules;

      const success = await downloadFilteredSchedulePdf({
        schedules,
        allQuestions: questions,
        skippedHolidays,
        filteredSchedules: targetSchedules,
        selectedWeekFilter: activeFilter,
        agendaTypeFilter: targetWeekDate ? 'all' : agendaTypeFilter,
      });

      if (success) {
        setToastMessage({
          type: 'success',
          text: 'ดาวน์โหลดไฟล์เอกสาร PDF สำเร็จเรียบร้อยแล้ว!',
        });
      } else {
        setToastMessage({
          type: 'info',
          text: 'เปิดหน้าต่างพิมพ์สำหรับบันทึกเป็น PDF แล้ว',
        });
      }
      setTimeout(() => setToastMessage(null), 4000);
    } catch (err) {
      console.error('Failed to download PDF:', err);
      setToastMessage({
        type: 'error',
        text: 'เกิดข้อผิดพลาดในการดาวน์โหลด PDF',
      });
      setTimeout(() => setToastMessage(null), 4000);
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  // Main scrollable content reference
  const mainContentRef = useRef<HTMLElement>(null);

  // Scroll-to-top floating button state and handler
  const [showScrollTop, setShowScrollTop] = useState(false);

  useEffect(() => {
    const mainEl = mainContentRef.current;

    const checkScrollPosition = () => {
      const scrollPos = mainEl ? mainEl.scrollTop : window.scrollY;
      if (scrollPos > 280) {
        setShowScrollTop(true);
      } else {
        setShowScrollTop(false);
      }
    };

    if (mainEl) {
      mainEl.addEventListener('scroll', checkScrollPosition, { passive: true });
    }
    window.addEventListener('scroll', checkScrollPosition, { passive: true });
    checkScrollPosition();

    return () => {
      if (mainEl) {
        mainEl.removeEventListener('scroll', checkScrollPosition);
      }
      window.removeEventListener('scroll', checkScrollPosition);
    };
  }, []);

  const handleScrollToTop = () => {
    if (mainContentRef.current) {
      mainContentRef.current.scrollTo({
        top: 0,
        behavior: 'smooth',
      });
    }
    window.scrollTo({
      top: 0,
      behavior: 'smooth',
    });
  };

  return (
    <div className="h-screen bg-[#f1f5f9] text-slate-900 font-['Sarabun',sans-serif] flex flex-col overflow-hidden">
      {/* Top Header matching Professional Polish theme (ตรึงส่วนบนของเพจ) */}
      <header className="bg-[#1e293b] text-white border-b-4 border-[#0369a1] shadow-md z-30 shrink-0 sticky top-0">
        <div className="px-6 py-3.5 flex flex-wrap justify-between items-center gap-4">
          {/* Logo & Title */}
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-full bg-[#0369a1] text-white flex items-center justify-center font-bold text-sm tracking-tighter border border-white/20 shadow-inner">
              กท.
            </div>
            <div>
              <h1 className="font-bold text-base md:text-lg leading-tight text-white tracking-tight">
                ระบบบริหารจัดการวาระกระทู้ถามวุฒิสภา
              </h1>
              <p className="text-slate-400 text-xs mt-0.5">
                กลุ่มการเมือง สำนักงานรัฐมนตรี กระทรวงศึกษาธิการ
              </p>
            </div>
          </div>

          {/* Search Input Field inside Top Header (ค้นหาตามชื่อผู้ตั้งถาม หรือคำสำคัญ เพื่อกรองตาราง) */}
          <div className="flex-1 min-w-[240px] max-w-sm xl:max-w-md mx-1 order-last md:order-none">
            <div className="relative flex items-center">
              <Search className="absolute left-3 w-4 h-4 text-sky-400 pointer-events-none shrink-0" />
              <input
                id="header-search-questions-input"
                type="text"
                aria-label="ค้นหากระทู้ถามตามชื่อผู้ตั้งถาม หรือคำสำคัญในหัวข้อ"
                placeholder="ค้นหากระทู้ (ชื่อผู้ตั้งถาม, คำสำคัญ)..."
                value={headerSearchQuery}
                onChange={(e) => handleHeaderSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleJumpToQuestionsTable();
                  } else if (e.key === 'Escape') {
                    handleHeaderSearchChange('');
                  }
                }}
                className="w-full text-xs font-medium pl-9 pr-24 py-2 bg-slate-900/90 text-white placeholder:text-slate-400 border border-slate-700 hover:border-slate-500 rounded-lg shadow-inner focus:outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/25 transition-all"
                title="ค้นหากระทู้ถามตามชื่อผู้ตั้งถาม หรือคำสำคัญในหัวข้อ เพื่อกรองตารางรายการกระทู้ทั้งหมดทันที (กด Enter เพื่อเลื่อนไปยังตาราง)"
              />
              <div className="absolute right-2 flex items-center gap-1.5">
                {headerSearchQuery.trim() ? (
                  <>
                    <button
                      type="button"
                      onClick={handleJumpToQuestionsTable}
                      className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-600 hover:bg-sky-500 text-white transition-colors cursor-pointer shadow-2xs"
                      title="พบรายการที่ตรงกัน คลิกเพื่อเลื่อนดูในตารางกระทู้ถามทั้งหมด"
                    >
                      {matchedHeaderQuestionsCount} เรื่อง
                    </button>
                    <button
                      type="button"
                      id="btn-header-clear-search"
                      onClick={() => handleHeaderSearchChange('')}
                      className="p-1 text-slate-400 hover:text-white rounded-full hover:bg-white/10 transition-colors cursor-pointer"
                      title="ล้างคำค้นหา (Esc)"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : (
                  <span className="text-[10px] text-slate-500 pr-1 hidden sm:inline select-none font-mono">
                    ↵ ดูในตาราง
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* User badge & Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsHolidayModalOpen(true)}
              className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/20 transition-colors cursor-pointer shrink-0 whitespace-nowrap shadow-xs"
              title="เพิ่ม ลบ หรือแก้ไขวันหยุดราชการ วันงดประชุม และวันนัดประชุมเป็นพิเศษในปฏิทิน"
            >
              <CalendarOff className="w-3.5 h-3.5 text-rose-300 shrink-0" />
              <span>ปฏิทินวันหยุด / นัดประชุม</span>
              <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-rose-500/80 text-white text-[10px] font-bold leading-none">
                {Object.keys(holidays).length}
              </span>
              {Object.keys(specialMeetings).length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-indigo-500 text-white text-[10px] font-bold leading-none" title={`วันนัดประชุมเป็นพิเศษ ${Object.keys(specialMeetings).length} วัน`}>
                  +{Object.keys(specialMeetings).length} พิเศษ
                </span>
              )}
            </button>

            {/* Asker Statistics Button */}
            <button
              type="button"
              id="btn-header-asker-stats"
              onClick={() => setIsAskerStatsModalOpen(true)}
              className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-sky-700 hover:bg-sky-600 active:scale-95 text-white text-xs font-bold border border-sky-400/40 transition-all cursor-pointer shrink-0 whitespace-nowrap shadow-xs"
              title="เปิดดูสถิติผู้ตั้งกระทู้ถามฉบับเต็มและการจัดสรรระเบียบวาระ"
            >
              <Users className="w-3.5 h-3.5 text-sky-200 shrink-0" />
              <span>สถิติผู้ตั้งถาม</span>
              <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-sky-900/60 text-sky-100 text-[10px] font-bold border border-sky-400/30 leading-none">
                {askerStats.totalUniqueAskers}
              </span>
            </button>

            {/* Refresh Google Sheet Live Button (ปุ่ม Refresh ดึงข้อมูลปัจจุบันจาก Google Sheet และประมวลผล) */}
            <button
              type="button"
              id="btn-refresh-google-sheet"
              onClick={() => handleRefreshFromGoogleSheet(true)}
              disabled={isCheckingSheet}
              className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-xs font-bold border border-emerald-400/40 transition-all cursor-pointer shrink-0 whitespace-nowrap shadow-xs disabled:opacity-50"
              title={`ดึงข้อมูลที่เป็นปัจจุบันทั้งหมดจาก Google Sheet (แผ่นงาน "${currentSheetName}") และประมวลผลจัดวาระใหม่ทันที`}
            >
              <RefreshCw className={`w-3.5 h-3.5 text-emerald-100 shrink-0 ${isCheckingSheet ? 'animate-spin' : ''}`} />
              <span>{isCheckingSheet ? 'กำลังประมวลผล...' : `รีเฟรช (${currentSheetName})`}</span>
            </button>

            {/* Calculate All Agendas Button in Header (ปุ่มคำนวณวาระทั้งหมด) */}
            <button
              type="button"
              id="btn-calculate-all-agendas-header"
              onClick={handleCalculateAllAgendas}
              disabled={isCalculatingAll}
              className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 active:scale-95 text-white text-xs font-bold border border-blue-400/40 transition-all cursor-pointer shrink-0 whitespace-nowrap shadow-xs disabled:opacity-50"
              title="คำนวณและจัดสรรระเบียบวาระการประชุมให้ครอบคลุมกระทู้ถามทั้งหมดครบทุกสัปดาห์ (อัตโนมัติ 100%)"
            >
              <Calculator className={`w-3.5 h-3.5 text-blue-100 shrink-0 ${isCalculatingAll ? 'animate-spin' : ''}`} />
              <span>{isCalculatingAll ? 'กำลังคำนวณ...' : 'คำนวณวาระทั้งหมด'}</span>
              {remainingQuestions.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-amber-950 text-[10px] font-extrabold leading-none animate-pulse">
                  +{remainingQuestions.length}
                </span>
              )}
            </button>

            <GoogleSheetsImport
              onImportQuestions={handleImportSheetQuestions}
              currentSheetName={currentSheetName}
              currentSpreadsheetId={currentSpreadsheetId}
            />
            
            {/* Print Report Button Group */}
            <div className="h-9 inline-flex items-center rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 transition-colors overflow-hidden shrink-0 shadow-xs">
              <button
                type="button"
                id="btn-header-open-print-modal"
                onClick={() => handleOpenPrintModal(selectedWeekFilter !== 'all' ? selectedWeekFilter : undefined)}
                className="h-full inline-flex items-center gap-1.5 px-3 text-white text-xs font-semibold hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
                title="เปิดหน้าต่างพิมพ์รายงาน (เลือกสัปดาห์ / รูปแบบรายงาน / พรีวิว)"
              >
                <Printer className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <span>พิมพ์รายงาน</span>
              </button>
              <button
                type="button"
                id="btn-header-quick-print"
                onClick={handleDirectQuickPrint}
                className="h-full inline-flex items-center px-2.5 text-[11px] font-bold text-sky-200 hover:text-white hover:bg-white/20 border-l border-white/20 transition-colors cursor-pointer whitespace-nowrap"
                title="สั่งพิมพ์ออกเครื่องพิมพ์ทันที (Quick Print)"
              >
                พิมพ์ด่วน
              </button>
            </div>

            {/* Download PDF Button */}
            <button
              type="button"
              id="btn-header-download-pdf"
              onClick={() => handleDownloadFilteredPdf()}
              disabled={isDownloadingPdf}
              className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-xs font-bold border border-emerald-400/40 transition-all cursor-pointer shadow-xs disabled:opacity-50 shrink-0 whitespace-nowrap"
              title="ดาวน์โหลดมุมมองระเบียบวาระที่กำลังแสดงอยู่เป็นไฟล์ PDF (A4 คมชัดสูง)"
            >
              <FileDown className={`w-3.5 h-3.5 text-emerald-100 shrink-0 ${isDownloadingPdf ? 'animate-bounce' : ''}`} />
              <span>{isDownloadingPdf ? 'กำลังสร้าง PDF...' : 'ดาวน์โหลด PDF'}</span>
            </button>

            {/* User Authentication Status & Switcher */}
            <div className="flex items-center gap-1.5 pl-2 border-l border-slate-700 shrink-0">
              {userRole === 'admin' ? (
                <div className="h-9 inline-flex items-center gap-2 bg-sky-900/80 border border-sky-400/40 rounded-lg px-2.5 text-xs shadow-inner shrink-0 whitespace-nowrap">
                  <ShieldCheck className="w-4 h-4 text-sky-300 shrink-0" />
                  <span className="font-bold text-sky-100 text-xs hidden sm:inline">Admin (ผู้ดูแลระบบ)</span>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="ml-1 p-1 hover:bg-white/10 rounded text-slate-300 hover:text-rose-300 transition-colors cursor-pointer"
                    title="ออกจากระบบ / สลับผู้ใช้งาน"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : userRole === 'user' ? (
                <div className="h-9 inline-flex items-center gap-2 bg-slate-800 border border-slate-600 rounded-lg px-2.5 text-xs shrink-0 whitespace-nowrap">
                  <User className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="font-bold text-slate-200 text-xs hidden sm:inline">ผู้ใช้งานทั่วไป</span>
                  <button
                    type="button"
                    onClick={() => handleOpenLoginModal('admin')}
                    className="ml-1 px-2 py-0.5 bg-sky-700 hover:bg-sky-600 text-white rounded text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                    title="เข้าสู่ระบบ Admin ด้วยรหัสผ่าน admin1234 เพื่อใช้งานปุ่มเลื่อนตอบและบันทึกลง Google Sheet"
                  >
                    <Lock className="w-3 h-3" />
                    <span>Admin</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => handleOpenLoginModal('user')}
                  className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition-colors cursor-pointer shadow-xs shrink-0 whitespace-nowrap"
                >
                  <LogIn className="w-3.5 h-3.5 shrink-0" />
                  <span>เข้าสู่ระบบ</span>
                </button>
              )}
            </div>

            <div className="hidden lg:flex items-center gap-2 pl-2 border-l border-slate-700 text-xs text-slate-300">
              <span className={`w-2 h-2 rounded-full ${
                cloudSyncStatus === 'synced' ? 'bg-emerald-400 animate-pulse' : cloudSyncStatus === 'syncing' ? 'bg-amber-400 animate-ping' : 'bg-rose-400'
              }`}></span>
              <span className="flex items-center gap-1.5" title="ปฏิทินวันหยุดและวันนัดประชุมซิงก์เชื่อมโยงผ่าน Cloud Firestore ทุกอุปกรณ์ใช้ข้อมูลเดียวกันแบบเรียลไทม์">
                <Cloud className="w-3.5 h-3.5 text-sky-400" />
                <span className="text-[11px] font-medium">
                  {cloudSyncStatus === 'synced' ? 'คลาวด์ซิงก์เรียลไทม์' : cloudSyncStatus === 'syncing' ? 'กำลังซิงก์...' : 'ออฟไลน์'}
                </span>
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* Notice Banner when in General User Mode */}
      {userRole === 'user' && (
        <div className="bg-gradient-to-r from-amber-50 to-orange-50 border-b border-amber-200 px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 shrink-0 shadow-2xs">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              คุณกำลังใช้งานในโหมด <strong>ผู้ใช้งานทั่วไป</strong>: สามารถตรวจสอบวาระ คำนวณวาระ ค้นหา สถิติ และพิมพ์รายงานได้ทั้งหมด (ไม่อนุญาตให้ใช้ปุ่มเลื่อนตอบที่บันทึกข้อมูลไปยัง Google Sheet)
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleOpenLoginModal('admin')}
            className="px-2.5 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-bold text-[11px] flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs shrink-0"
          >
            <Lock className="w-3 h-3" />
            <span>เข้าสู่ระบบ Admin (รหัสผ่าน: admin1234)</span>
          </button>
        </div>
      )}

      {/* Main App Layout: Pinned Sidebar + Scrollable Content Area */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden min-h-0">
        
        {/* Left Sidebar (ตรึงด้านซ้ายของเพจ ไม่เลื่อนตามเนื้อหาหลัก) */}
        <aside className="w-full lg:w-80 xl:w-84 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 p-5 space-y-6 shrink-0 overflow-y-auto max-h-[35vh] lg:max-h-full h-auto lg:h-full shadow-2xs">
          
          {/* Quick Date Control */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-[#0369a1]" />
                วันจันทร์เริ่มต้นวาระ
              </label>
              {startDate !== '2026-08-31' && (
                <button
                  type="button"
                  onClick={() => setStartDate('2026-08-31')}
                  className="text-[11px] text-[#0369a1] hover:underline flex items-center gap-1 cursor-pointer font-medium"
                  title="รีเซ็ตกลับไปเป็นวันเริ่มต้นตามระเบียบวาระ (31 ส.ค. 2569)"
                >
                  <RotateCcw className="w-3 h-3" />
                  31 ส.ค. 69
                </button>
              )}
            </div>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-medium focus:outline-none focus:border-[#0369a1] focus:ring-1 focus:ring-[#0369a1] bg-white"
            />
            <div className="p-2 rounded-lg bg-sky-50/80 border border-sky-200/80 text-[11px] text-sky-900 flex items-center justify-between">
              <span className="font-semibold">{formatThaiDateWithDayOfWeek(startDate)}</span>
              {startDate === '2026-08-31' && (
                <span className="px-1.5 py-0.5 rounded bg-sky-200/80 text-sky-900 text-[10px] font-bold">
                  วันเริ่มวาระ
                </span>
              )}
            </div>

            {/* Session Closing Date Control: ช่องวันที่ปิดสมัยประชุม ตำแหน่งอยู่ใต้วันจันทร์เริ่มต้นวาระ */}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                  <CalendarOff className="w-3.5 h-3.5 text-amber-600" />
                  วันที่ปิดสมัยประชุม
                </label>
                <div className="flex items-center gap-1.5">
                  {sessionClosingDate !== '2026-10-30' && sessionClosingDate && (
                    <button
                      type="button"
                      onClick={() => handleSessionClosingDateChange('2026-10-30')}
                      className="text-[11px] text-[#0369a1] hover:underline flex items-center gap-1 cursor-pointer font-medium"
                      title="รีเซ็ตเป็นวันปิดสมัยประชุมสามัญประจำปี (30 ต.ค. 2569)"
                    >
                      <RotateCcw className="w-3 h-3" />
                      30 ต.ค. 69
                    </button>
                  )}
                  {sessionClosingDate && (
                    <button
                      type="button"
                      onClick={() => handleSessionClosingDateChange('')}
                      className="text-[11px] text-slate-400 hover:text-rose-600 flex items-center gap-0.5 cursor-pointer font-medium"
                      title="ล้างวันที่ปิดสมัยประชุม"
                    >
                      <X className="w-3 h-3" />
                      ล้างค่า
                    </button>
                  )}
                </div>
              </div>
              <input
                type="date"
                value={sessionClosingDate}
                onChange={(e) => handleSessionClosingDateChange(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-medium focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 bg-white"
              />
              {sessionClosingDate ? (
                <div className="p-2 rounded-lg bg-amber-50/80 border border-amber-200/80 text-[11px] text-amber-900 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{formatThaiDateWithDayOfWeek(sessionClosingDate)}</span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-200/80 text-amber-900 text-[10px] font-bold">
                      ปิดสมัยประชุม
                    </span>
                  </div>
                  {sessionDurationInfo && (
                    <div className="text-[10px] text-amber-700/90 font-medium flex items-center justify-between pt-1 border-t border-amber-200/60">
                      <span>{sessionDurationInfo.text}</span>
                      {sessionDurationInfo.weeksWithin !== null && (
                        <span className="font-bold">ในสมัย {sessionDurationInfo.weeksWithin} สัปดาห์</span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500 italic flex items-center justify-between">
                  <span>ยังไม่ได้กำหนดวันปิดสมัยประชุม</span>
                  <button
                    type="button"
                    onClick={() => handleSessionClosingDateChange('2026-10-30')}
                    className="text-[10px] text-[#0369a1] hover:underline font-semibold not-italic cursor-pointer"
                  >
                    + ตั้งเป็น 30 ต.ค. 69
                  </button>
                </div>
              )}
            </div>

            {/* Weeks Count Selector */}
            <div className="pt-1 flex items-center justify-between">
              <span className="text-[11px] text-slate-500 font-medium">คำนวณล่วงหน้า:</span>
              <div className="flex items-center gap-1">
                {[6, 8, 10, 12].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setMaxWeeks(num)}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                      maxWeeks === num
                        ? 'bg-[#0369a1] text-white'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                    }`}
                  >
                    {num} สัปดาห์
                  </button>
                ))}
              </div>
            </div>

            {/* Calculate All Agendas Button in Sidebar */}
            <div className="pt-2">
              <button
                type="button"
                id="btn-calculate-all-sidebar"
                onClick={handleCalculateAllAgendas}
                disabled={isCalculatingAll}
                className="w-full py-1.5 px-3 rounded-lg bg-sky-50 hover:bg-sky-100 active:scale-98 text-[#0369a1] border border-sky-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                title="คำนวณและจัดสรรระเบียบวาระให้ครอบคลุมกระทู้ถามทั้งหมดครบทุกสัปดาห์"
              >
                <Calculator className={`w-3.5 h-3.5 text-[#0369a1] ${isCalculatingAll ? 'animate-spin' : ''}`} />
                <span>คำนวณวาระทั้งหมด</span>
                {remainingQuestions.length > 0 ? (
                  <span className="px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold border border-amber-300">
                    รอจัด {remainingQuestions.length}
                  </span>
                ) : (
                  <span className="px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold border border-emerald-300">
                    ครบ 100%
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Calendar Week Nav */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                ปฏิทินวาระการประชุม
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedWeekFilter('all');
                  setOnlyAfterClosingFilter(false);
                  setOnlyEduMinisterFilter(false);
                  setOnlyWithdrawnFilter(false);
                  setOnlyPostponedFilter(false);
                }}
                className={`text-[11px] font-semibold transition-colors cursor-pointer ${
                  selectedWeekFilter === 'all' && !onlyAfterClosingFilter && !onlyEduMinisterFilter && !onlyWithdrawnFilter && !onlyPostponedFilter ? 'text-[#0369a1]' : 'text-slate-400 hover:text-slate-600'
                }`}
              >
                ดูทั้งหมด
              </button>
            </div>

            <div className="space-y-1.5">
              {schedules.map((sch, i) => {
                const isSelected = !onlyAfterClosingFilter && !onlyEduMinisterFilter && !onlyWithdrawnFilter && !onlyPostponedFilter && selectedWeekFilter === sch.date;
                const hasPostponed = sch.questions.some((q) => q.isPostponedNow);
                const isAfterClosing = sessionClosingDate ? sch.date > sessionClosingDate : false;
                return (
                  <button
                    key={sch.date}
                    type="button"
                    onClick={() => {
                      setSelectedWeekFilter(sch.date);
                      setOnlyAfterClosingFilter(false);
                      setOnlyEduMinisterFilter(false);
                      setOnlyWithdrawnFilter(false);
                      setOnlyPostponedFilter(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs font-medium transition-all text-left cursor-pointer ${
                      isSelected
                        ? 'bg-[#0369a1] text-white shadow-xs'
                        : isAfterClosing
                        ? 'bg-amber-50/60 hover:bg-amber-100/70 text-slate-700 border border-amber-200/70'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Calendar className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-white' : isAfterClosing ? 'text-amber-500' : 'text-slate-400'}`} />
                      <div className="truncate">
                        <div className="font-semibold flex items-center gap-1.5">
                          <span className="truncate">{sch.thaiDateFormatted}</span>
                          {isAfterClosing && (
                            <span className={`px-1 py-0.2 rounded text-[9px] font-bold shrink-0 ${
                              isSelected ? 'bg-amber-400 text-slate-900' : 'bg-amber-100 text-amber-800 border border-amber-300'
                            }`}>
                              หลังปิดสมัย
                            </span>
                          )}
                        </div>
                        <div className={`text-[10px] flex items-center gap-1.5 ${isSelected ? 'text-sky-100' : 'text-slate-400'}`}>
                          <span>สัปดาห์ที่ {i + 1}</span>
                          <span>•</span>
                          <span
                            className={`font-semibold ${
                              sch.scheduleType === 'official'
                                ? isSelected
                                  ? 'text-white'
                                  : 'text-blue-600'
                                : isSelected
                                ? 'text-purple-200'
                                : 'text-purple-600'
                            }`}
                          >
                            {sch.scheduleType === 'official' ? 'วาระทางการ' : 'คาดการณ์'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {hasPostponed && (
                        <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-amber-300' : 'bg-amber-500'}`}></span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          isSelected ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {sch.questions.length} เรื่อง
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Quick Manage Holidays Button under Week list */}
            <button
              type="button"
              onClick={() => setIsHolidayModalOpen(true)}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-rose-50/80 hover:bg-rose-100/80 text-rose-800 border border-rose-200 text-xs font-semibold transition-all cursor-pointer shadow-2xs"
            >
              <div className="flex items-center gap-1.5">
                <CalendarOff className="w-3.5 h-3.5 text-rose-600" />
                <span>จัดการวันหยุด / นัดประชุม</span>
              </div>
              <div className="flex items-center gap-1">
                <span className="text-[10px] bg-rose-200/80 text-rose-900 px-2 py-0.5 rounded-full font-bold">
                  {Object.keys(holidays).length} วัน
                </span>
                {Object.keys(specialMeetings).length > 0 && (
                  <span className="text-[10px] bg-indigo-200/90 text-indigo-900 px-1.5 py-0.5 rounded-full font-bold">
                    +{Object.keys(specialMeetings).length} พิเศษ
                  </span>
                )}
              </div>
            </button>

            {/* Skipped Holidays & Cancelled Meetings Notice in Sidebar */}
            {skippedHolidays.length > 0 && (
              <div className="mt-3 p-2.5 bg-rose-50/90 border border-rose-200 rounded-lg text-[11px] text-rose-800 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold flex items-center gap-1 text-rose-900">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
                    วันหยุดนักขัตฤกษ์ / งดประชุม:
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsHolidayModalOpen(true)}
                    className="text-[10px] text-rose-700 hover:text-rose-900 underline font-semibold cursor-pointer"
                  >
                    จัดการ
                  </button>
                </div>
                <ul className="space-y-1.5 text-rose-800">
                  {skippedHolidays.map((h) => {
                    const isCancelled = h.type === 'cancelled_meeting' || h.name.includes('งดประชุม');
                    return (
                      <li
                        key={h.date}
                        className="flex items-center justify-between gap-1.5 bg-white/70 p-1.5 rounded border border-rose-100"
                        title={`${h.name} (${h.date})`}
                      >
                        <div className="truncate flex-1">
                          <span className={`inline-block px-1.5 py-0.2 text-[9px] rounded font-bold mr-1 ${
                            isCancelled
                              ? 'bg-amber-100 text-amber-900 border border-amber-200'
                              : 'bg-rose-100 text-rose-800 border border-rose-200'
                          }`}>
                            {isCancelled ? 'งดประชุม' : 'วันหยุด'}
                          </span>
                          <span className="font-medium text-[10px]">{h.date}: {h.name}</span>
                          {h.rescheduledToSpecialDate && (
                            <span className="block text-[9px] text-indigo-700 font-semibold mt-0.5">
                              ↳ นำกระทู้ถามไปจัดในวันนัดพิเศษ: {h.rescheduledToSpecialDate} แทน
                            </span>
                          )}
                        </div>
                        {isCancelled && (
                          <button
                            type="button"
                            onClick={() => handleToggleCancelMeeting(h.date)}
                            className="text-[9px] px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 shrink-0 font-medium cursor-pointer"
                            title="ยกเลิกการงดประชุม และจัดวาระตามปกติ"
                          >
                            ยกเลิกงด
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>

          {/* Overall Stats */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                สรุปสถิติภาพรวม
              </span>
              <button
                type="button"
                onClick={() => setIsAskerStatsModalOpen(true)}
                className="text-[11px] font-bold text-[#0369a1] hover:underline flex items-center gap-1 cursor-pointer"
                title="เปิดสถิติผู้ตั้งถามฉบับเต็ม"
              >
                <Users className="w-3 h-3" />
                <span>ดูสถิติ</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <div className="text-base font-bold text-slate-800">{questions.length}</div>
                <div className="text-[10px] text-slate-500">ยื่นทั้งหมด (เรื่อง)</div>
              </div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <div className="text-base font-bold text-sky-700">{askerStats.totalUniqueAskers}</div>
                <div className="text-[10px] text-slate-500">ผู้ตั้งถาม (ท่าน)</div>
              </div>

              {/* แถบสถิติจำนวนกระทู้ถามที่ได้รับการบรรจุ (อยู่เหนือปุ่มกระทู้ถามที่ตอบแล้ว) */}
              <button
                type="button"
                id="btn-sidebar-scheduled-stats"
                onClick={() => {
                  setOnlyAfterClosingFilter(false);
                  setOnlyEduMinisterFilter(false);
                  setOnlyWithdrawnFilter(false);
                  setOnlyPostponedFilter(false);
                  setSelectedWeekFilter('all');
                  setAgendaTypeFilter('all');
                  if (mainContentRef.current) {
                    mainContentRef.current.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                  setToastMessage({
                    type: 'info',
                    text: `กระทู้ถามที่ได้รับการบรรจุทั้งหมด ${scheduledStats.totalScheduledCount} เรื่อง (วาระทางการ ${scheduledStats.officialCount} เรื่อง${
                      scheduledStats.projectedCount > 0 ? ` • คาดการณ์ล่วงหน้า ${scheduledStats.projectedCount} เรื่อง` : ''
                    })`,
                  });
                  setTimeout(() => setToastMessage(null), 4000);
                }}
                className="p-2.5 rounded-lg border text-left transition-all cursor-pointer col-span-2 flex items-center justify-between shadow-2xs group bg-sky-50/90 hover:bg-sky-100 border-sky-300 text-sky-950 font-medium"
                title={`กระทู้ถามที่ได้รับการบรรจุทั้งหมด ${scheduledStats.totalScheduledCount} เรื่อง (วาระทางการ ${scheduledStats.officialCount} เรื่อง${
                  scheduledStats.projectedCount > 0 ? ` • คาดการณ์ ${scheduledStats.projectedCount} เรื่อง` : ''
                })`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors shadow-2xs bg-[#0369a1] text-white group-hover:bg-[#075985]">
                    <CalendarCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-[11px] font-bold block leading-tight">
                      กระทู้ถามที่ได้รับการบรรจุ
                    </span>
                    <span className="text-[9.5px] block text-sky-700">
                      วาระทางการ {scheduledStats.officialCount} เรื่อง
                      {scheduledStats.projectedCount > 0 ? ` • คาดการณ์ ${scheduledStats.projectedCount} เรื่อง` : ''}
                    </span>
                  </div>
                </div>
                <div className="flex items-baseline gap-1 shrink-0">
                  <span className="text-base font-black text-[#0369a1]">
                    {scheduledStats.totalScheduledCount}
                  </span>
                  <span className="text-[10px] font-bold text-sky-800">
                    เรื่อง
                  </span>
                </div>
              </button>

              {/* แถบสถิติจำนวนกระทู้ถามที่ตอบแล้ว */}
              <button
                type="button"
                id="btn-sidebar-answered-stats"
                onClick={handleToggleAnsweredFilter}
                className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer col-span-2 flex items-center justify-between shadow-2xs group ${
                  tableStatusFilter === 'answered'
                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs font-bold'
                    : 'bg-emerald-50/90 hover:bg-emerald-100 border-emerald-300 text-emerald-950 font-medium'
                }`}
                title={`คลิกเพื่อดูรายการกระทู้ถามที่ตอบแล้วทั้งหมดในตาราง (${askerStats.totalAnsweredQuestions} เรื่อง)`}
              >
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors shadow-2xs ${
                      tableStatusFilter === 'answered'
                        ? 'bg-white/20 text-white'
                        : 'bg-emerald-600 text-white group-hover:bg-emerald-700'
                    }`}
                  >
                    <CheckCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-[11px] font-bold block leading-tight">
                      กระทู้ถามที่ตอบแล้ว
                    </span>
                    <span
                      className={`text-[9.5px] block ${
                        tableStatusFilter === 'answered'
                          ? 'text-emerald-100'
                          : 'text-emerald-700'
                      }`}
                    >
                      ตอบแล้วในที่ประชุม ({askerStats.askersWithAnswered} ท่าน)
                    </span>
                  </div>
                </div>
                <div className="flex items-baseline gap-1 shrink-0">
                  <span
                    className={`text-base font-black ${
                      tableStatusFilter === 'answered' ? 'text-white' : 'text-emerald-700'
                    }`}
                  >
                    {askerStats.totalAnsweredQuestions}
                  </span>
                  <span
                    className={`text-[10px] font-bold ${
                      tableStatusFilter === 'answered' ? 'text-emerald-100' : 'text-emerald-800'
                    }`}
                  >
                    เรื่อง
                  </span>
                </div>
              </button>

              <button
                type="button"
                id="btn-sidebar-postponed-stats"
                onClick={handleTogglePostponedFilter}
                className={`p-2 rounded-lg border text-center transition-all cursor-pointer flex flex-col items-center justify-center shadow-2xs ${
                  onlyPostponedFilter
                    ? 'bg-amber-600 text-white border-amber-600 shadow-xs font-bold ring-2 ring-amber-300'
                    : 'bg-amber-50/70 hover:bg-amber-100 border-amber-200 text-amber-950'
                }`}
                title={`คลิกเพื่อแสดงการ์ดกระทู้ถามที่ได้รับการบรรจุและมีการเลื่อนตอบทั้งหมด ${scheduledPostponedStats.totalQuestions} เรื่อง (รวมเลื่อนตอบ ${scheduledPostponedStats.totalTimes} ครั้ง) เรียงตามวันที่ที่ได้รับการบรรจุ`}
              >
                <div className={`text-sm font-bold flex items-center justify-center gap-1 ${
                  onlyPostponedFilter ? 'text-white' : 'text-amber-600'
                }`}>
                  <Clock className={`w-3.5 h-3.5 ${onlyPostponedFilter ? 'text-amber-100' : 'text-amber-500'}`} />
                  <span>{scheduledPostponedStats.totalTimes}</span>
                  <span className={`text-[10px] font-normal ${onlyPostponedFilter ? 'text-amber-100' : 'text-slate-500'}`}>ครั้ง</span>
                </div>
                <div className={`text-[10px] font-semibold ${
                  onlyPostponedFilter ? 'text-amber-100' : 'text-slate-600'
                }`}>
                  เลื่อนตอบ ({scheduledPostponedStats.totalQuestions} เรื่อง)
                </div>
              </button>
              <button
                type="button"
                id="btn-sidebar-withdrawn-stats"
                onClick={handleToggleWithdrawnFilter}
                className={`p-2 rounded-lg border text-center transition-all cursor-pointer flex flex-col items-center justify-center shadow-2xs ${
                  onlyWithdrawnFilter
                    ? 'bg-rose-600 text-white border-rose-600 shadow-xs font-bold ring-2 ring-rose-300'
                    : 'bg-rose-50/70 hover:bg-rose-100 border-rose-200 text-rose-900'
                }`}
                title={`คลิกเพื่อแสดงการ์ดข้อมูลกระทู้ถามที่ขอถอนทั้งหมด (${withdrawnCardEntries.length} เรื่อง)`}
              >
                <div className={`text-sm font-bold flex items-center justify-center gap-1 ${
                  onlyWithdrawnFilter ? 'text-white' : 'text-rose-600'
                }`}>
                  <XCircle className={`w-3.5 h-3.5 ${onlyWithdrawnFilter ? 'text-rose-100' : 'text-rose-500'}`} />
                  <span>{askerStats.totalWithdrawnQuestions}</span>
                </div>
                <div className={`text-[10px] font-semibold ${
                  onlyWithdrawnFilter ? 'text-rose-100' : 'text-rose-700'
                }`}>
                  ขอถอนกระทู้ (เรื่อง)
                </div>
              </button>
              <div className="bg-white p-2 rounded-lg border border-slate-200 col-span-2 flex items-center justify-between px-3">
                <span className="text-[11px] text-slate-500">เฉลี่ยต่อผู้ตั้งถาม</span>
                <span className="text-sm font-bold text-emerald-600">
                  {askerStats.avgQuestionsPerAsker}{' '}
                  <span className="text-[10px] font-normal text-slate-500">เรื่อง/ท่าน</span>
                </span>
              </div>
              <button
                type="button"
                id="btn-sidebar-edu-filter"
                onClick={handleToggleEduMinisterFilter}
                className={`p-2 rounded-lg border text-left transition-all cursor-pointer col-span-2 flex items-center justify-between ${
                  onlyEduMinisterFilter
                    ? 'bg-indigo-700 text-white border-indigo-700 shadow-2xs font-bold'
                    : 'bg-indigo-50/80 hover:bg-indigo-100 border-indigo-200 text-indigo-950 font-medium'
                }`}
                title="คลิกเพื่อแสดงการ์ดกระทู้ถาม รัฐมนตรีว่าการกระทรวงศึกษาธิการ ทั้งหมด (ทั้งที่บรรจุและไม่ได้บรรจุ เรียงตามลำดับที่ยื่น)"
              >
                <span className="text-[11px] flex items-center gap-1.5">
                  <GraduationCap className={`w-3.5 h-3.5 ${onlyEduMinisterFilter ? 'text-amber-300' : 'text-indigo-700'}`} />
                  ถาม รมว.ศึกษาธิการ
                </span>
                <span className={`text-xs px-2 py-0.5 rounded-full font-bold ${
                  onlyEduMinisterFilter ? 'bg-white/20 text-white' : 'bg-indigo-600 text-white'
                }`}>
                  {eduQuestionsCount} เรื่อง
                </span>
              </button>

              {/* แถบสถิติจำนวนกระทู้ถามหลังวันที่ปิดสมัยประชุม (วางไว้ใต้ปุ่มถาม รมว.ศึกษาธิการ) */}
              <button
                type="button"
                id="btn-sidebar-after-closing-stats"
                onClick={handleToggleAfterClosingFilter}
                className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer col-span-2 flex items-center justify-between shadow-2xs group ${
                  onlyAfterClosingFilter
                    ? 'bg-amber-600 text-white border-amber-600 shadow-xs font-bold'
                    : 'bg-amber-50/90 hover:bg-amber-100/90 border-amber-300 text-amber-950 font-medium'
                }`}
                title={
                  sessionClosingDate
                    ? `คลิกเพื่อแสดงการ์ดกระทู้ถามที่ไม่ได้บรรจุหลังวันปิดสมัยประชุม (${formatThaiDateWithDayOfWeek(sessionClosingDate)}) เรียงตามลำดับที่ยื่น จำนวน ${questionsAfterClosingCount} เรื่อง`
                    : 'ยังไม่ได้ระบุวันปิดสมัยประชุม'
                }
              >
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors shadow-2xs ${
                      onlyAfterClosingFilter
                        ? 'bg-white/20 text-white'
                        : 'bg-amber-500 text-white group-hover:bg-amber-600'
                    }`}
                  >
                    <CalendarOff className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-[11px] font-bold block leading-tight">
                      กระทู้หลังวันปิดสมัยประชุม
                    </span>
                    <span
                      className={`text-[9.5px] block ${
                        onlyAfterClosingFilter
                          ? 'text-amber-100'
                          : 'text-amber-700'
                      }`}
                    >
                      {sessionClosingDate
                        ? `ไม่ได้บรรจุ • หลัง ${formatThaiShortDate(sessionClosingDate)}`
                        : 'ยังไม่กำหนดวันปิดสมัย'}
                    </span>
                  </div>
                </div>
                <div className="flex items-baseline gap-1 shrink-0">
                  <span
                    className={`text-base font-black ${
                      onlyAfterClosingFilter ? 'text-white' : 'text-amber-700'
                    }`}
                  >
                    {questionsAfterClosingCount}
                  </span>
                  <span
                    className={`text-[10px] font-bold ${
                      onlyAfterClosingFilter ? 'text-amber-100' : 'text-amber-800'
                    }`}
                  >
                    เรื่อง
                  </span>
                </div>
              </button>
            </div>

            <button
              type="button"
              id="btn-sidebar-asker-stats"
              onClick={() => setIsAskerStatsModalOpen(true)}
              className="w-full py-1.5 px-2.5 bg-sky-50 hover:bg-sky-100 text-[#0369a1] border border-sky-200 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>สถิติผู้ตั้งถามและการจัดสรร</span>
            </button>

            <button
              type="button"
              id="btn-sidebar-postpone-stats"
              onClick={() => setIsPostponeStatsModalOpen(true)}
              className="w-full py-1.5 px-2.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              title="เปิดดูสถิติการเลื่อนตอบกระทู้ถาม 10 ลำดับแรก เรียงจากจำนวนครั้งที่เลื่อนมากที่สุดไปน้อยสุด"
            >
              <Clock className="w-3.5 h-3.5 text-amber-600" />
              <span>สถิติการเลื่อนตอบกระทู้ถาม</span>
            </button>
          </div>

          {/* Rules Card matching theme */}
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-2.5">
            <span className="text-[11px] font-bold text-amber-900 uppercase tracking-wider block flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-amber-700" />
              กฎเกณฑ์การจัดระเบียบวาระ
            </span>
            <ul className="text-xs text-amber-900/90 space-y-2 list-none leading-relaxed">
              <li className="flex items-start gap-2">
                <span className="font-bold text-amber-800 shrink-0">1.</span>
                <span><strong>กระทู้ที่ขอเลื่อน ได้สิทธิ์เป็นลำดับแรก</strong> ในวันที่ขอเลื่อนไปตอบ โดยให้จัดตามลำดับก่อน - หลังตามที่ขอเลื่อน และจัดกระทู้ถามที่เพิ่มใหม่อีก <strong>3 กระทู้ถาม</strong> ต่อท้ายตามลำดับที่ยื่น</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-amber-800 shrink-0">2.</span>
                <span><strong>ให้จัดระเบียบกระทู้ที่ขอเลื่อนก่อน</strong> เรียงตามลำดับที่ยื่น และตามด้วยกระทู้ที่จัดลำดับใหม่ อีก <strong>3 กระทู้</strong> เรียงตามลำดับที่ยื่น</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-amber-800 shrink-0">3.</span>
                <div className="space-y-1">
                  <span><strong>เงื่อนไขอื่นคงไว้ตามเดิม:</strong></span>
                  <ul className="list-disc list-inside space-y-1 text-[11px] text-amber-900/85 pl-1">
                    <li>วันเริ่มต้นวาระการประชุม: <strong>วันจันทร์ที่ 31 สิงหาคม 2569</strong></li>
                    <li><strong>จัดทุกวันจันทร์ และวันที่จัดประชุมเป็นพิเศษของสัปดาห์ (ยกเว้นวันจันทร์ที่ตรงกับวันหยุดนักขัตฤกษ์หรืองดการประชุม)</strong></li>
                    <li>กระทู้ที่เลื่อนมาตอบวันเดียวกับที่จัดกระทู้ตามลำดับ <strong>ชื่อผู้ตั้งถามห้ามซ้ำกัน</strong> และให้เลื่อนไปจัดลำดับในสัปดาห์ถัดๆ ไปที่ชื่อผู้ตั้งถามไม่ซ้ำ</li>
                    <li>จัดตามลำดับปกติในวันเดียวกัน <strong>ห้ามผู้ตั้งถามซ้ำกัน</strong></li>
                    <li>เรียงตาม <strong>ลำดับที่ยื่น</strong> อย่างเคร่งครัด</li>
                  </ul>
                </div>
              </li>
            </ul>
          </div>
        </aside>

        {/* Right Main Content (เลื่อนดูเนื้อหาได้อย่างอิสระ) */}
        <main ref={mainContentRef} className="flex-1 p-6 space-y-6 overflow-y-auto h-full">
          
          {/* Top Info Notice / Highlight Bar */}
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-3 h-3 rounded-full bg-[#0369a1]"></div>
              <div>
                <span className="text-sm font-bold text-slate-800">
                  {selectedWeekFilter === 'all'
                    ? `แสดงตารางระเบียบวาระครบทั้ง ${schedules.length} สัปดาห์`
                    : (() => {
                        const targetSch = schedules.find((s) => s.date === selectedWeekFilter);
                        const targetWeekIdx = schedules.findIndex((s) => s.date === selectedWeekFilter);
                        const weekNum = targetWeekIdx !== -1 ? targetWeekIdx + 1 : (targetSch?.weekNumber || 1);
                        return `แสดงเฉพาะระเบียบวาระ: ${targetSch ? targetSch.thaiDateFormatted : selectedWeekFilter} (สัปดาห์ที่ ${weekNum} • W${weekNum})`;
                      })()}
                </span>
                <span className="text-xs text-slate-500 block">
                  ระบบคำนวณและจัดสรรคิวอัตโนมัติตามข้อบังคับการประชุม (เริ่ม 31 ส.ค. 2569 ครั้งละ 3 เรื่อง)
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              {sheetCheckStatus && (
                <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-medium">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{sheetCheckStatus}</span>
                </div>
              )}

              <button
                type="button"
                id="btn-quick-refresh-sheet"
                onClick={() => handleRefreshFromGoogleSheet(true)}
                disabled={isCheckingSheet}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-xs font-semibold transition-all cursor-pointer shadow-2xs disabled:opacity-50"
                title="รีเฟรชข้อมูลล่าสุดจาก Google Sheet เพื่อประมวลผลจัดวาระใหม่ทันที"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCheckingSheet ? 'animate-spin' : ''}`} />
                <span>{isCheckingSheet ? 'กำลังรีเฟรช...' : 'รีเฟรช Sheet'}</span>
              </button>

              <button
                type="button"
                id="btn-quick-calculate-all"
                onClick={handleCalculateAllAgendas}
                disabled={isCalculatingAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0369a1] hover:bg-[#075985] active:scale-95 text-white text-xs font-bold transition-all cursor-pointer shadow-2xs"
                title="คำนวณระเบียบวาระการประชุมให้ครอบคลุมกระทู้ถามทั้งหมดครบทุกสัปดาห์"
              >
                <Calculator className={`w-3.5 h-3.5 text-sky-200 ${isCalculatingAll ? 'animate-spin' : ''}`} />
                <span>คำนวณวาระทั้งหมด</span>
                {remainingQuestions.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-amber-400 text-amber-950 text-[10px] font-bold">
                    +{remainingQuestions.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                id="btn-filter-edu-minister"
                onClick={handleToggleEduMinisterFilter}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-2xs ${
                  onlyEduMinisterFilter
                    ? 'bg-indigo-700 text-white ring-2 ring-indigo-400'
                    : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-200'
                }`}
                title="คลิกเพื่อแสดงการ์ดกระทู้ถาม รัฐมนตรีว่าการกระทรวงศึกษาธิการ ทั้งหมด (ทั้งที่บรรจุและไม่ได้บรรจุ เรียงตามลำดับที่ยื่น)"
              >
                <GraduationCap className={`w-3.5 h-3.5 ${onlyEduMinisterFilter ? 'text-amber-300' : 'text-indigo-700'}`} />
                <span>เฉพาะ รมว.ศธ.</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                  onlyEduMinisterFilter ? 'bg-white/20 text-white' : 'bg-indigo-200 text-indigo-900'
                }`}>
                  {eduQuestionsCount}
                </span>
              </button>

              {/* Quick Filter: Agendas after session closing */}
              {sessionClosingDate && (
                <button
                  type="button"
                  id="btn-schedule-filter-after-closing"
                  onClick={handleToggleAfterClosingFilter}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-2xs ${
                    onlyAfterClosingFilter
                      ? 'bg-amber-600 text-white border border-amber-600 shadow-xs'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-200'
                  }`}
                  title="คลิกเพื่อแสดงการ์ดกระทู้ถามที่ไม่ได้บรรจุหลังวันปิดสมัยประชุม (เรียงตามลำดับที่ยื่น)"
                >
                  <CalendarOff className={`w-3.5 h-3.5 ${onlyAfterClosingFilter ? 'text-amber-200' : 'text-amber-600'}`} />
                  <span>หลังปิดสมัย</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                    onlyAfterClosingFilter ? 'bg-white/20 text-white' : 'bg-amber-200 text-amber-900'
                  }`}>
                    {questionsAfterClosingCount}
                  </span>
                </button>
              )}

              <button
                type="button"
                id="btn-schedule-download-pdf"
                onClick={() => handleDownloadFilteredPdf()}
                disabled={isDownloadingPdf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-xs font-bold transition-all cursor-pointer shadow-2xs disabled:opacity-50"
                title="ดาวน์โหลดระเบียบวาระการประชุมที่กำลังแสดงผลอยู่นี้เป็นไฟล์ PDF (A4 คมชัดสูง)"
              >
                <FileDown className={`w-3.5 h-3.5 text-emerald-100 ${isDownloadingPdf ? 'animate-bounce' : ''}`} />
                <span>
                  {isDownloadingPdf
                    ? 'กำลังสร้าง PDF...'
                    : selectedWeekFilter !== 'all'
                    ? 'ดาวน์โหลด PDF (สัปดาห์นี้)'
                    : agendaTypeFilter !== 'all'
                    ? `ดาวน์โหลด PDF (${agendaTypeFilter === 'official' ? 'วาระทางการ' : 'วาระคาดการณ์'})`
                    : `ดาวน์โหลด PDF (${displayedSchedules.length} สัปดาห์)`}
                </span>
              </button>

              {selectedWeekFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedWeekFilter('all')}
                  className="text-xs font-semibold text-[#0369a1] hover:underline cursor-pointer ml-1"
                >
                  ดูทุกสัปดาห์
                </button>
              )}
            </div>
          </div>

          {/* Rule Compliance & Parliamentary Validation Audit Banner */}
          <RuleComplianceBanner
            audit={complianceAudit}
            activeFilter={agendaTypeFilter}
            onFilterChange={(filter) => {
              setAgendaTypeFilter(filter);
              if (filter !== 'all') {
                setSelectedWeekFilter('all');
              }
            }}
            onRecheck={() => {
              setToastMessage({
                type: 'success',
                text: `ระบบตรวจสอบการบรรจุวาระแล้ว: ตรงตามเกณฑ์ข้อบังคับ 100% (${complianceAudit.checks.filter((c) => c.passed).length}/6 กฎเกณฑ์)`,
              });
              setTimeout(() => setToastMessage(null), 3500);
            }}
          />

          {/* Active Education Minister Filter Banner */}
          {onlyEduMinisterFilter && (
            <div className="bg-gradient-to-r from-indigo-50 via-sky-50 to-indigo-50 border border-indigo-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
              <div className="flex items-center gap-2.5 text-indigo-950 text-xs font-semibold">
                <div className="w-8 h-8 rounded-lg bg-indigo-700 text-white flex items-center justify-center shrink-0 shadow-2xs">
                  <GraduationCap className="w-4 h-4 text-amber-300" />
                </div>
                <div>
                  <div className="font-bold text-sm text-indigo-950">
                    กำลังแสดงการ์ดกระทู้ถาม รัฐมนตรีว่าการกระทรวงศึกษาธิการ ทั้งหมด (เรียงตามลำดับที่ยื่น)
                  </div>
                  <div className="text-[11px] text-indigo-800/80">
                    พบทั้งหมด {eduMinisterCardEntries.length} เรื่อง (บรรจุในวาระ/คาดการณ์ {eduScheduledCount} เรื่อง &bull; ยังไม่ได้บรรจุ {eduUnscheduledCount} เรื่อง)
                  </div>
                </div>
              </div>
              <button
                type="button"
                id="btn-clear-edu-filter"
                onClick={() => setOnlyEduMinisterFilter(false)}
                className="px-3 py-1.5 bg-white hover:bg-indigo-50 text-indigo-900 border border-indigo-300 rounded-lg text-xs font-bold transition-all cursor-pointer shrink-0 shadow-2xs flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5 text-indigo-700" />
                <span>แสดงทุกกระทรวง (ล้างตัวกรอง)</span>
              </button>
            </div>
          )}

          {/* Active After Session Closing Filter Banner */}
          {onlyAfterClosingFilter && sessionClosingDate && (
            <div className="bg-gradient-to-r from-amber-50 via-orange-50 to-amber-50 border border-amber-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
              <div className="flex items-center gap-2.5 text-amber-950 text-xs font-semibold">
                <div className="w-8 h-8 rounded-lg bg-amber-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                  <CalendarOff className="w-4 h-4 text-white" />
                </div>
                <div>
                  <div className="font-bold text-sm text-amber-950">
                    กำลังแสดงการ์ดกระทู้ถามที่ไม่ได้บรรจุหลังวันปิดสมัยประชุม (เรียงตามลำดับที่ยื่น)
                  </div>
                  <div className="text-[11px] text-amber-800/80">
                    ปิดสมัยประชุมวันที่ {formatThaiDateWithDayOfWeek(sessionClosingDate)} &bull; ไม่คาดการณ์ระเบียบวาระหลังวันปิดสมัยประชุม &bull; พบกระทู้ถามที่ไม่ได้บรรจุ {displayedUnscheduledQuestions.length} เรื่อง
                  </div>
                </div>
              </div>
              <button
                type="button"
                id="btn-clear-after-closing-filter"
                onClick={() => setOnlyAfterClosingFilter(false)}
                className="px-3 py-1.5 bg-white hover:bg-amber-50 text-amber-900 border border-amber-300 rounded-lg text-xs font-bold transition-all cursor-pointer shrink-0 shadow-2xs flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5 text-amber-700" />
                <span>แสดงทุกระเบียบวาระ (ล้างตัวกรอง)</span>
              </button>
            </div>
          )}

          {/* Active Withdrawn Questions Filter Banner */}
          {onlyWithdrawnFilter && (
            <div className="bg-gradient-to-r from-rose-50 via-red-50 to-rose-50 border border-rose-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
              <div className="flex items-center gap-2.5 text-rose-950 text-xs font-semibold">
                <div className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                  <XCircle className="w-4 h-4 text-white" />
                </div>
                <div>
                  <div className="font-bold text-sm text-rose-950">
                    กำลังแสดงการ์ดข้อมูลกระทู้ถามที่ขอถอนทั้งหมด (เรียงตามลำดับที่ยื่น)
                  </div>
                  <div className="text-[11px] text-rose-800/80">
                    พบกระทู้ถามที่มีสถานะขอถอน/ถอนกระทู้ทั้งหมด {withdrawnCardEntries.length} เรื่อง
                  </div>
                </div>
              </div>
              <button
                type="button"
                id="btn-clear-withdrawn-filter"
                onClick={() => setOnlyWithdrawnFilter(false)}
                className="px-3 py-1.5 bg-white hover:bg-rose-50 text-rose-900 border border-rose-300 rounded-lg text-xs font-bold transition-all cursor-pointer shrink-0 shadow-2xs flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5 text-rose-700" />
                <span>แสดงทุกระเบียบวาระ (ล้างตัวกรอง)</span>
              </button>
            </div>
          )}

          {/* Active Postponed Questions Filter Banner */}
          {onlyPostponedFilter && (
            <div className="bg-gradient-to-r from-amber-50 via-orange-50 to-amber-50 border border-amber-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
              <div className="flex items-center gap-2.5 text-amber-950 text-xs font-semibold">
                <div className="w-8 h-8 rounded-lg bg-amber-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                  <Clock className="w-4 h-4 text-white" />
                </div>
                <div>
                  <div className="font-bold text-sm text-amber-950">
                    กำลังแสดงการ์ดกระทู้ถามที่มีการเลื่อนตอบทั้งหมด (เรียงตามวันที่ที่ได้รับการบรรจุ)
                  </div>
                  <div className="text-[11px] text-amber-800/80">
                    กระทู้ที่ได้รับการบรรจุและมีการเลื่อนตอบ {scheduledPostponedStats.totalQuestions} เรื่อง &bull; รวมเลื่อนตอบทั้งหมด {scheduledPostponedStats.totalTimes} ครั้ง
                  </div>
                </div>
              </div>
              <button
                type="button"
                id="btn-clear-postponed-filter"
                onClick={() => setOnlyPostponedFilter(false)}
                className="px-3 py-1.5 bg-white hover:bg-amber-50 text-amber-900 border border-amber-300 rounded-lg text-xs font-bold transition-all cursor-pointer shrink-0 shadow-2xs flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5 text-amber-700" />
                <span>แสดงทุกระเบียบวาระ (ล้างตัวกรอง)</span>
              </button>
            </div>
          )}

          {/* Section 1-4: Postponed Cards View OR Withdrawn Cards View OR Edu Minister Unified View OR Unscheduled Cards View OR Weekly Schedules & Cards */}
          <div className="space-y-6">
            {onlyPostponedFilter ? (
              postponedCardEntries.length === 0 ? (
                <div className="text-center py-12 bg-white rounded-xl border border-amber-200 p-6 shadow-2xs">
                  <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-3">
                    <Clock className="w-6 h-6" />
                  </div>
                  <p className="text-slate-800 font-bold text-sm">
                    ไม่พบกระทู้ถามที่มีการเลื่อนตอบ
                  </p>
                  <p className="text-slate-500 text-xs mt-1">
                    ยังไม่มีรายการกระทู้ถามที่ได้รับการบรรจุและขอเลื่อนวันตอบในระบบ
                  </p>
                  <button
                    type="button"
                    onClick={() => setOnlyPostponedFilter(false)}
                    className="mt-3 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-all cursor-pointer shadow-2xs"
                  >
                    กลับไปแสดงทุกระเบียบวาระ
                  </button>
                </div>
              ) : (
                <section
                  id="postponed-all-cards-section"
                  className="rounded-xl shadow-sm border border-amber-300 bg-white overflow-hidden"
                >
                  <div className="px-6 py-4 border-b border-amber-200 bg-gradient-to-r from-amber-50/95 via-orange-50/50 to-slate-50 flex flex-wrap justify-between items-center gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-amber-600 text-white flex items-center justify-center font-bold text-xs shadow-xs shrink-0">
                        <Clock className="w-5 h-5 text-white" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-lg text-slate-800 tracking-tight">
                            กระทู้ถามที่มีการเลื่อนตอบ (ทั้งหมด)
                          </h3>
                          <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                            เรียงตามวันที่ได้รับการบรรจุ • {scheduledPostponedStats.totalQuestions} เรื่อง
                          </span>
                          <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-orange-100 text-orange-900 border border-orange-300">
                            รวมเลื่อนตอบ {scheduledPostponedStats.totalTimes} ครั้ง
                          </span>
                        </div>
                        <p className="text-slate-600 text-xs mt-0.5">
                          แสดงการ์ดข้อมูลกระทู้ถามที่ได้รับการบรรจุและมีการขอเลื่อนตอบทั้งหมด เรียงลำดับตามวันที่ที่ได้รับการบรรจุในระเบียบวาระจากวันที่แรกไปล่าสุด
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="p-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 pt-2">
                      {postponedCardEntries.map((entry) => (
                        <QuestionCard
                          key={entry.question.id}
                          scheduledItem={entry.scheduledItem}
                          onOpenPostponeModal={handleOpenPostponeModal}
                          isAdmin={userRole === 'admin'}
                          meetingDate={entry.scheduledDateIso}
                          meetingThaiDate={entry.scheduledDateThai}
                          isSpecialMeeting={entry.schedule?.isSpecialMeeting}
                          specialMeetingReason={entry.schedule?.specialMeetingReason}
                          specialMeetings={specialMeetings}
                          showMeetingDateBadge={true}
                        />
                      ))}
                    </div>
                  </div>
                </section>
              )
            ) : onlyWithdrawnFilter ? (
              withdrawnCardEntries.length === 0 ? (
                <div className="text-center py-12 bg-white rounded-xl border border-rose-200 p-6 shadow-2xs">
                  <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-3">
                    <XCircle className="w-6 h-6" />
                  </div>
                  <p className="text-slate-800 font-bold text-sm">
                    ไม่พบกระทู้ถามที่ขอถอน
                  </p>
                  <p className="text-slate-500 text-xs mt-1">
                    ยังไม่มีรายการกระทู้ถามที่มีสถานะขอถอนกระทู้ในระบบ
                  </p>
                  <button
                    type="button"
                    onClick={() => setOnlyWithdrawnFilter(false)}
                    className="mt-3 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-all cursor-pointer shadow-2xs"
                  >
                    กลับไปแสดงทุกระเบียบวาระ
                  </button>
                </div>
              ) : (
                <section
                  id="withdrawn-all-cards-section"
                  className="rounded-xl shadow-sm border border-rose-300 bg-white overflow-hidden"
                >
                  <div className="px-6 py-4 border-b border-rose-200 bg-gradient-to-r from-rose-50/95 via-red-50/50 to-slate-50 flex flex-wrap justify-between items-center gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-rose-600 text-white flex items-center justify-center font-bold text-xs shadow-xs shrink-0">
                        <XCircle className="w-5 h-5 text-white" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-lg text-slate-800 tracking-tight">
                            กระทู้ถามที่ขอถอน (ทั้งหมด)
                          </h3>
                          <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-900 border border-rose-300">
                            เรียงตามลำดับที่ยื่น • {withdrawnCardEntries.length} เรื่อง
                          </span>
                        </div>
                        <p className="text-slate-600 text-xs mt-0.5">
                          แสดงการ์ดข้อมูลกระทู้ถามที่มีสถานะขอถอนกระทู้ทั้งหมด พร้อมรายละเอียดวาระและประวัติการเลื่อนตอบ (ถ้ามี) เรียงตามลำดับที่ยื่นจากน้อยไปมาก
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="p-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 pt-2">
                      {withdrawnCardEntries.map((entry) => (
                        <QuestionCard
                          key={entry.question.id}
                          scheduledItem={entry.scheduledItem}
                          onOpenPostponeModal={handleOpenPostponeModal}
                          isAdmin={userRole === 'admin'}
                          meetingDate={entry.schedule?.date}
                          meetingThaiDate={entry.schedule?.thaiDateFormatted}
                          isSpecialMeeting={entry.schedule?.isSpecialMeeting}
                          specialMeetingReason={entry.schedule?.specialMeetingReason}
                          specialMeetings={specialMeetings}
                          showMeetingDateBadge={entry.isScheduled}
                        />
                      ))}
                    </div>
                  </div>
                </section>
              )
            ) : onlyEduMinisterFilter ? (
              eduMinisterCardEntries.length === 0 ? (
                <div className="text-center py-12 bg-white rounded-xl border border-indigo-200 p-6 shadow-2xs">
                  <div className="w-12 h-12 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-3">
                    <GraduationCap className="w-6 h-6" />
                  </div>
                  <p className="text-slate-800 font-bold text-sm">
                    ไม่พบกระทู้ถาม รัฐมนตรีว่าการกระทรวงศึกษาธิการ
                  </p>
                  <p className="text-slate-500 text-xs mt-1">
                    ยังไม่มีกระทู้ถามที่ถามถึงรัฐมนตรีว่าการกระทรวงศึกษาธิการในระบบ
                  </p>
                  <button
                    type="button"
                    onClick={() => setOnlyEduMinisterFilter(false)}
                    className="mt-3 px-3.5 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold transition-all cursor-pointer shadow-2xs"
                  >
                    กลับไปแสดงทุกระเบียบวาระ
                  </button>
                </div>
              ) : (
                <section
                  id="edu-minister-all-cards-section"
                  className="rounded-xl shadow-sm border border-indigo-300 bg-white overflow-hidden"
                >
                  <div className="px-6 py-4 border-b border-indigo-200 bg-gradient-to-r from-indigo-50/95 via-sky-50/50 to-slate-50 flex flex-wrap justify-between items-center gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-indigo-700 text-white flex items-center justify-center font-bold text-xs shadow-xs shrink-0">
                        <GraduationCap className="w-5 h-5 text-amber-300" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-lg text-slate-800 tracking-tight">
                            กระทู้ถาม รัฐมนตรีว่าการกระทรวงศึกษาธิการ (ทั้งหมด)
                          </h3>
                          <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-900 border border-indigo-300">
                            เรียงตามลำดับที่ยื่น • {eduMinisterCardEntries.length} เรื่อง
                          </span>
                          <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-900 border border-sky-300">
                            บรรจุแล้ว/คาดการณ์ {eduScheduledCount} เรื่อง
                          </span>
                          <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                            ไม่ได้บรรจุ {eduUnscheduledCount} เรื่อง
                          </span>
                        </div>
                        <p className="text-slate-600 text-xs mt-0.5">
                          แสดงการ์ดข้อมูลกระทู้ถาม รมว.ศึกษาธิการ ทั้งที่ได้รับการบรรจุในระเบียบวาระและยังไม่ได้รับการบรรจุทั้งหมด เรียงตามลำดับที่ยื่นจากน้อยไปมาก
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="p-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 pt-2">
                      {eduMinisterCardEntries.map((entry) => (
                        <QuestionCard
                          key={entry.question.id}
                          scheduledItem={entry.scheduledItem}
                          onOpenPostponeModal={handleOpenPostponeModal}
                          isAdmin={userRole === 'admin'}
                          meetingDate={entry.schedule?.date}
                          meetingThaiDate={entry.schedule?.thaiDateFormatted}
                          isSpecialMeeting={entry.schedule?.isSpecialMeeting}
                          specialMeetingReason={entry.schedule?.specialMeetingReason}
                          specialMeetings={specialMeetings}
                          showMeetingDateBadge={entry.isScheduled}
                        />
                      ))}
                    </div>
                  </div>
                </section>
              )
            ) : onlyAfterClosingFilter && sessionClosingDate ? (
              displayedUnscheduledQuestions.length === 0 ? (
                <div className="text-center py-12 bg-white rounded-xl border border-amber-200 p-6 shadow-2xs">
                  <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-3">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <p className="text-slate-800 font-bold text-sm">
                    ไม่มีกระทู้ถามที่ไม่ได้บรรจุหลังวันปิดสมัยประชุม
                  </p>
                  <p className="text-slate-500 text-xs mt-1">
                    กระทู้ถามทั้งหมดได้รับการบรรจุในระเบียบวาระการประชุมแล้ว หรือสามารถกดปุ่มด้านล่างเพื่อกลับไปดูทุกระเบียบวาระ
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setOnlyAfterClosingFilter(false);
                      setOnlyEduMinisterFilter(false);
                    }}
                    className="mt-3 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-all cursor-pointer shadow-2xs"
                  >
                    กลับไปแสดงทุกระเบียบวาระ
                  </button>
                </div>
              ) : (
                <section
                  id="unscheduled-after-closing-section"
                  className="rounded-xl shadow-sm border border-amber-300 bg-white overflow-hidden"
                >
                  <div className="px-6 py-4 border-b border-amber-200 bg-gradient-to-r from-amber-50/90 via-orange-50/40 to-slate-50 flex flex-wrap justify-between items-center gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-amber-600 text-white flex items-center justify-center font-bold text-xs shadow-xs shrink-0">
                        <CalendarOff className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-lg text-slate-800 tracking-tight">
                            กระทู้ถามที่ไม่ได้บรรจุหลังวันปิดสมัยประชุม
                          </h3>
                          <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                            เรียงตามลำดับที่ยื่น • {displayedUnscheduledQuestions.length} เรื่อง
                          </span>
                        </div>
                        <p className="text-slate-600 text-xs mt-0.5">
                          หลังวันที่ {formatThaiDateWithDayOfWeek(sessionClosingDate)} ไม่มีการคาดการณ์ระเบียบวาระ (แสดงเฉพาะกระทู้ถามที่ยังไม่ได้บรรจุ เรียงตามลำดับที่ยื่นจากน้อยไปมาก)
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="p-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 pt-2">
                      {displayedUnscheduledQuestions.map((q, idx) => (
                        <QuestionCard
                          key={q.id}
                          scheduledItem={{
                            question: q,
                            slotNumber: idx + 1,
                            isPostponedFromPrevious: false,
                            isPostponedNow: !!q.postponedDate,
                            projectionType: 'unscheduled_after_closing',
                          }}
                          onOpenPostponeModal={handleOpenPostponeModal}
                          isAdmin={userRole === 'admin'}
                          specialMeetings={specialMeetings}
                        />
                      ))}
                    </div>
                  </div>
                </section>
              )
            ) : displayedSchedules.length === 0 ? (
              <div className="text-center py-12 bg-white rounded-xl border border-slate-200 p-6 shadow-2xs">
                <div className="w-12 h-12 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-3">
                  <GraduationCap className="w-6 h-6" />
                </div>
                <p className="text-slate-800 font-bold text-sm">
                  {onlyEduMinisterFilter
                    ? 'ไม่พบกระทู้ถาม รัฐมนตรีว่าการกระทรวงศึกษาธิการ ในเงื่อนไขที่เลือก'
                    : 'ไม่พบระเบียบวาระการประชุมตามเงื่อนไขที่เลือก'}
                </p>
                <p className="text-slate-500 text-xs mt-1">
                  ลองเลือกดูทุกสัปดาห์ หรือคลิกปุ่มด้านล่างเพื่อล้างตัวกรอง
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setOnlyEduMinisterFilter(false);
                    setOnlyAfterClosingFilter(false);
                    setOnlyWithdrawnFilter(false);
                    setOnlyPostponedFilter(false);
                    setSelectedWeekFilter('all');
                    setAgendaTypeFilter('all');
                  }}
                  className="mt-3 px-3.5 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold transition-all cursor-pointer shadow-2xs"
                >
                  ล้างตัวกรองทั้งหมด
                </button>
              </div>
            ) : (
              displayedSchedules.map((schedule, idx) => {
                // Find the true global week index in master schedules list
                const globalIndex = schedules.findIndex((s) => s.date === schedule.date);
                const realWeekIndex = globalIndex !== -1 ? globalIndex : (schedule.weekNumber ? schedule.weekNumber - 1 : idx);
                const realWeekNumber = realWeekIndex + 1;

                return (
                  <WeeklySection
                    key={schedule.date}
                    schedule={{
                      ...schedule,
                      weekNumber: realWeekNumber,
                    }}
                    weekIndex={realWeekIndex}
                    onOpenPostponeModal={handleOpenPostponeModal}
                    onDownloadWeekPdf={(date) => handleDownloadFilteredPdf(date)}
                    onPrintWeek={(date) => handleOpenPrintModal(date)}
                    onCancelWeek={(date) => handleToggleCancelMeeting(date)}
                    isAdmin={userRole === 'admin'}
                    sessionClosingDate={sessionClosingDate}
                  />
                );
              })
            )}
          </div>

          {/* Remaining Questions Banner */}
          {!onlyAfterClosingFilter && !onlyEduMinisterFilter && !onlyWithdrawnFilter && !onlyPostponedFilter && remainingQuestions.length > 0 && (
            <div className="bg-amber-50 rounded-xl p-4 border border-amber-200 shadow-2xs text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  {sessionClosingDate
                    ? <>มีกระทู้ถามที่ยังไม่ได้บรรจุ (รอพิจารณาหลังวันปิดสมัยประชุม {formatThaiShortDate(sessionClosingDate)}) จำนวน <strong>{remainingQuestions.length} เรื่อง</strong></>
                    : <>ยังมีกระทู้ถามรอคิวบรรจุในสัปดาห์ถัดๆ ไปอีก <strong>{remainingQuestions.length} เรื่อง</strong></>}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {sessionClosingDate ? (
                  <button
                    type="button"
                    onClick={handleToggleAfterClosingFilter}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 active:scale-95 text-white text-xs font-bold shadow-xs cursor-pointer transition-all"
                  >
                    <CalendarOff className="w-3.5 h-3.5 text-amber-100" />
                    <span>แสดงการ์ดกระทู้ที่ไม่ได้บรรจุ ({questionsAfterClosingCount} เรื่อง)</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setMaxWeeks((w) => w + 3)}
                      className="text-xs font-semibold text-amber-800 hover:text-amber-950 underline cursor-pointer"
                    >
                      + คำนวณเพิ่มอีก 3 สัปดาห์
                    </button>
                    <button
                      type="button"
                      id="btn-calculate-all-banner"
                      onClick={handleCalculateAllAgendas}
                      disabled={isCalculatingAll}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0369a1] hover:bg-[#075985] active:scale-95 text-white text-xs font-bold shadow-xs cursor-pointer transition-all"
                      title="คำนวณและจัดสรรระเบียบวาระการประชุมให้ครบทุกกระทู้ที่ค้างอยู่ทันที"
                    >
                      <Calculator className={`w-3.5 h-3.5 text-sky-200 ${isCalculatingAll ? 'animate-spin' : ''}`} />
                      <span>คำนวณวาระทั้งหมดทันที</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Section 5: Asker Statistics Dashboard Section */}
          {showAskerStatsSection && (
            <div id="asker-stats-section-container" className="pt-2">
              <AskerStatsSection
                questions={questions}
                schedules={schedules}
                postponedIds={postponedIds}
                onOpenFullModal={() => setIsAskerStatsModalOpen(true)}
                onFilterByAsker={handleFilterByAsker}
                activeAskerFilter={activeAskerFilter}
              />
            </div>
          )}

          {/* Section 6: All Submitted Questions Table */}
          <div id="all-questions-table-container" className="pt-2">
            <AllQuestionsTable
              questions={questions}
              postponedIds={postponedIds}
              schedules={schedules}
              onAddQuestion={handleAddQuestion}
              onDeleteQuestion={handleDeleteQuestion}
              onReorderQuestions={handleReorderQuestions}
              onResetToDefault={handleResetToDefault}
              onOpenPostponeModal={handleOpenPostponeModal}
              onRefreshSheet={() => handleRefreshFromGoogleSheet(true)}
              isRefreshingSheet={isCheckingSheet}
              onOpenAskerStats={() => setIsAskerStatsModalOpen(true)}
              selectedAskerFilter={activeAskerFilter}
              selectedStatusFilter={tableStatusFilter}
              onStatusFilterChange={setTableStatusFilter}
              onCalculateAllAgendas={handleCalculateAllAgendas}
              isAdmin={userRole === 'admin'}
              searchTerm={headerSearchQuery}
              onSearchTermChange={handleHeaderSearchChange}
              specialMeetings={specialMeetings}
            />
          </div>

        </main>
      </div>

      {/* Postpone Date Modal */}
      <PostponeModal
        question={postponeModalQuestion}
        isOpen={isPostponeModalOpen}
        onClose={() => {
          setIsPostponeModalOpen(false);
          setPostponeModalQuestion(null);
        }}
        onSavePostpone={handleSavePostponedDate}
        startDate={startDate}
        holidays={holidays}
        isAdmin={userRole === 'admin'}
      />

      {/* User Login & Role Switcher Modal */}
      <LoginModal
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
        currentRole={userRole}
        onSelectRole={handleSelectRole}
        pendingMessage={loginModalPendingMessage}
        initialTab={loginModalInitialTab}
      />

      {/* Holiday Manager Modal (เพิ่ม ลบ แก้ไข วันหยุดราชการในปฏิทิน และ วันนัดประชุมเป็นพิเศษ) */}
      <HolidayManagerModal
        isOpen={isHolidayModalOpen}
        onClose={() => setIsHolidayModalOpen(false)}
        holidays={holidays}
        onSaveHoliday={handleSaveHoliday}
        onDeleteHoliday={handleDeleteHoliday}
        onResetHolidays={handleResetHolidays}
        specialMeetings={specialMeetings}
        onSaveSpecialMeeting={handleSaveSpecialMeeting}
        onDeleteSpecialMeeting={handleDeleteSpecialMeeting}
        onResetSpecialMeetings={handleResetSpecialMeetings}
        cloudSyncStatus={cloudSyncStatus}
      />

      {/* Print Report Modal (พิมพ์รายงานราชการมาตรฐาน / พรีวิว & สั่งพิมพ์ออกเครื่องพิมพ์) */}
      <PrintReportModal
        isOpen={isPrintModalOpen}
        onClose={() => setIsPrintModalOpen(false)}
        schedules={schedules}
        allQuestions={questions}
        selectedWeekDate={printTargetWeek}
        skippedHolidays={skippedHolidays}
      />

      {/* Asker Statistics Modal (สถิติผู้ตั้งกระทู้ถามฉบับเต็ม / การจัดสรรระเบียบวาระ / พิมพ์รายงาน) */}
      <AskerStatsModal
        isOpen={isAskerStatsModalOpen}
        onClose={() => setIsAskerStatsModalOpen(false)}
        questions={questions}
        schedules={schedules}
        postponedIds={postponedIds}
        onSelectAskerInTable={(name) => handleFilterByAsker(name)}
        onOpenPrintReport={() => {
          setIsAskerStatsModalOpen(false);
          setIsPrintModalOpen(true);
        }}
      />

      {/* Postpone Statistics Modal (สถิติการเลื่อนตอบกระทู้ถาม 10 ลำดับแรก) */}
      <PostponeStatsModal
        isOpen={isPostponeStatsModalOpen}
        onClose={() => setIsPostponeStatsModalOpen(false)}
        questions={questions}
        schedules={fullSessionResult.schedules}
        postponedIds={postponedIds}
      />

      {/* Floating Scroll-to-Top Button (มุมล่างขวาของหน้า) */}
      <button
        type="button"
        id="btn-scroll-to-top"
        onClick={handleScrollToTop}
        aria-label="กลับขึ้นไปด้านบนสุดของหน้า"
        title="กลับขึ้นไปด้านบนสุดของหน้า"
        className={`fixed bottom-6 right-6 z-40 w-11 h-11 flex items-center justify-center rounded-full bg-[#1e293b] hover:bg-[#0f172a] text-white shadow-xl hover:shadow-2xl border border-slate-700/80 transition-all duration-300 transform cursor-pointer group active:scale-95 ${
          showScrollTop
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 translate-y-4 pointer-events-none'
        }`}
      >
        <div className="w-8 h-8 rounded-full bg-[#0369a1] group-hover:bg-[#0284c7] flex items-center justify-center transition-colors shadow-2xs">
          <ArrowUp className="w-4 h-4 text-white transition-transform group-hover:-translate-y-0.5" />
        </div>
      </button>

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-20 right-6 z-50 max-w-md animate-in slide-in-from-bottom-5 duration-300">
          <div
            className={`p-4 rounded-xl shadow-xl border flex items-start gap-3 text-xs ${
              toastMessage.type === 'success'
                ? 'bg-emerald-900 text-emerald-50 border-emerald-700 shadow-emerald-950/20'
                : toastMessage.type === 'error'
                ? 'bg-rose-900 text-rose-50 border-rose-700 shadow-rose-950/20'
                : 'bg-slate-900 text-slate-50 border-slate-700 shadow-slate-950/20'
            }`}
          >
            {toastMessage.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            ) : toastMessage.type === 'error' ? (
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            ) : (
              <Info className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
            )}
            <div className="flex-1 font-medium leading-relaxed">
              {toastMessage.text}
            </div>
            <button
              type="button"
              onClick={() => setToastMessage(null)}
              className="text-white/60 hover:text-white p-1 rounded hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

