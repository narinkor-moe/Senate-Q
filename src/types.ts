export interface PostponeHistoryItem {
  round: number; // ครั้งที่ 1 - 8
  colLetter: string; // 'D' (ครั้งที่ 1), 'E' (ครั้งที่ 2), 'F' (ครั้งที่ 3), 'G' (ครั้งที่ 4), 'H' (ครั้งที่ 5), 'I' (ครั้งที่ 6), 'J' (ครั้งที่ 7), 'K' (ครั้งที่ 8)
  rawDate: string; // ข้อความเดิมจาก Google Sheet เช่น "14/09/2026", "28/9/2026"
  isoDate?: string; // วันที่ในรูปแบบ ISO เช่น "2026-09-14", "2026-09-28"
  thaiFormatted?: string; // วันที่ภาษาไทย เช่น "14 ก.ย. 2569"
}

export interface QuestionItem {
  id: string; // unique ID
  submittedOrder: number; // ลำดับที่ยื่น
  topic: string; // กระทู้ถามเรื่อง
  asker: string; // ผู้ตั้งถาม
  minister: string; // ถามรัฐมนตรี
  submittingDate?: string; // วันที่ยื่น (optional)
  postponedDate?: string; // เลื่อนตอบวันที่ (เช่น 2026-09-14 หรือ 14 ก.ย. 2569)
  postponedSheetRaw?: string; // ข้อความเดิมจากคอลัมน์ "เลื่อนตอบวันที่" ใน Sheet เช่น "21 ก.ย. 26"
  postponedDates?: string[]; // รายการวันที่ขอเลื่อนตอบตามลำดับรอบ [ครั้งที่ 1 (D) ถึง ครั้งที่ 8 (K)]
  postponeHistoryItems?: PostponeHistoryItem[]; // รายการประวัติการเลื่อนตอบแต่ละรอบพร้อมคอลัมน์
  isPostponedInSheet?: boolean; // ตรวจพบวันเลื่อนตอบใน Google Sheet หรือไม่
  sheetRowIndex?: number; // ลำดับแถวใน Google Sheet เช่น แถวที่ 2 (Data!D2)
  notes?: string; // หมายเหตุ
  status?: 'pending' | 'scheduled' | 'postponed' | 'completed' | 'answered' | 'withdrawn';
  rawStatus?: string; // สถานะตามคอลัมน์ใน Google Sheet เช่น "ตอบแล้ว", "เลื่อนตอบ", "รอการบรรจุ", "ขอถอน", "ถอนกระทู้"
  isAnswered?: boolean; // ระบุว่าตอบแล้วหรือไม่ (ถ้าตอบแล้ว จะไม่นำมาจัดในวาระการประชุม)
  answeredDate?: string; // วันที่ตอบ (สำหรับกระทู้ที่มีสถานะตอบแล้ว เช่น 2026-09-07 หรือ 7 ก.ย. 2569)
  isWithdrawn?: boolean; // ระบุว่าขอถอนกระทู้ถามหรือไม่ (คงไว้ในการ์ดตามลำดับที่จัดระเบียบวาระ พร้อมกรอบสีแดงและแสดงสถานะถอนกระทู้)
  withdrawnDate?: string; // วันที่ขอถอน (ถ้ามี)
  withdrawnReason?: string; // เหตุผลการขอถอน (ถ้ามี)
  scheduledDate?: string; // วันที่บรรจุตามที่บันทึกไว้ใน Google Sheet
  postponeCount?: number; // สถิติจำนวนครั้งที่ขอเลื่อนตอบ (เช่น 0, 1, 2 ครั้ง)
  postponeHistory?: string[]; // ประวัติวันที่ขอเลื่อนตอบ
}

export interface ScheduledQuestion {
  question: QuestionItem;
  slotNumber: number; // 1, 2, 3
  isPostponedFromPrevious: boolean; // มาจากการเลื่อนของสัปดาห์ก่อนหน้าหรือไม่ (ลำดับแรก)
  postponedFromDate?: string; // วันที่/สัปดาห์เดิมที่เลื่อนมา
  isPostponedNow?: boolean; // ในสัปดาห์นี้ขอเลื่อนตอบต่อหรือไม่
  postponeRound?: number; // รอบการเลื่อนตอบ (1, 2, 3, 4, 5, 6, 7, 8)
  nextPostponedDate?: string; // วันที่เลื่อนต่อไปในรอบนี้ (เช่น จากคอลัมน์ E, F, G, H, I, J, K)
  postponeColLetter?: string; // ตัวอักษรคอลัมน์ใน Google Sheet เช่น 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'
  projectionType?: 'official_agenda' | 'postponed_priority' | 'projected_regular' | 'unscheduled_after_closing' | 'unscheduled'; // ประเภทการบรรจุ
  rescheduledToDate?: string; // วันที่นัดประชุมใหม่กรณีวันจันทร์เดิมงดประชุม
}

export interface WeeklySchedule {
  date: string; // ISO format YYYY-MM-DD
  thaiDateFormatted: string; // e.g. วันจันทร์ที่ 31 สิงหาคม 2569
  weekNumber?: number; // ลำดับสัปดาห์ในปฏิทินวาระการประชุม (เช่น 1, 2, 3... สำหรับ W1, W2, W3)
  questions: ScheduledQuestion[];
  capacity: number; // default 3 or 3 + postponedCount
  baseCapacity?: number; // 3
  postponedCount?: number; // จำนวนกระทู้ที่เลื่อนมาจัดในสัปดาห์นี้
  isHoliday?: boolean;
  holidayName?: string;
  isCancelledMeeting?: boolean;
  cancelledReason?: string;
  scheduleType?: 'official' | 'projected'; // 'official' = บรรจุในระเบียบวาระแล้ว (ทางการ), 'projected' = คาดการณ์การบรรจุล่วงหน้า
  officialNotice?: string;
  isSpecialMeeting?: boolean;
  specialMeetingReason?: string;
  replacedHolidayDate?: string; // วันจันทร์เดิมที่ตรงกับวันหยุด/งดประชุม และถูกย้ายมาจัดในวันนี้แทน
  replacedHolidayName?: string; // ชื่อวันหยุดหรือวันงดประชุมที่ถูกย้ายมา
  rescheduledToSpecialDate?: string; // วันนัดประชุมเป็นพิเศษที่ถูกย้ายไปจัดแทนในสัปดาห์นั้น
}

export interface RuleComplianceCheck {
  ruleId: string;
  ruleName: string;
  description: string;
  passed: boolean;
  details: string;
}

export interface RuleComplianceAudit {
  isFullyCompliant: boolean;
  score: number; // 0 - 100
  checks: RuleComplianceCheck[];
  totalOfficialWeeks: number;
  totalProjectedWeeks: number;
  totalOfficialQuestions: number;
  totalProjectedQuestions: number;
  unassignedQuestionsCount: number;
}

export interface HolidayItem {
  date: string;
  name: string;
  type?: 'holiday' | 'cancelled_meeting' | 'special_meeting';
  rescheduledToSpecialDate?: string; // วันที่นัดประชุมเป็นพิเศษที่นำกระทู้ถามไปจัดแทน
  rescheduledReason?: string; // รายละเอียดวันนัดประชุมเป็นพิเศษที่จัดแทน
}

export interface SpecialMeetingItem {
  date: string; // ISO format YYYY-MM-DD
  name: string; // เช่น วันนัดประชุมวุฒิสภาเป็นพิเศษ
  notes?: string;
}

export interface SpecialMeetingConfig {
  cancelledMonday?: string;
  specialDate?: string;
  reason?: string;
}

export interface SimulationConfig {
  startDate: string; // วันจันทร์แรกที่เริ่มบรรจุ (31 สิงหาคม 2569 / 2026-08-31)
  maxWeeks: number; // จำนวนสัปดาห์ที่ต้องการจัดล่วงหน้า
  questionsPerWeek: number; // 3
}

export type UserRole = 'admin' | 'user';

export interface UserSession {
  role: UserRole;
  loginAt: string;
}
