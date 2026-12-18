import React, { useMemo, useEffect } from 'react';
import { QuestionItem, WeeklySchedule } from '../types';
import { computePostponeStats } from '../utils/postponeStats';
import {
  Clock,
  X,
  Award,
  User,
  Briefcase,
  FileText,
  TrendingUp,
} from 'lucide-react';

interface PostponeStatsModalProps {
  isOpen: boolean;
  onClose: () => void;
  questions: QuestionItem[];
  schedules: WeeklySchedule[];
  postponedIds: Set<string>;
}

export const PostponeStatsModal: React.FC<PostponeStatsModalProps> = ({
  isOpen,
  onClose,
  questions,
  schedules,
  postponedIds,
}) => {
  const stats = useMemo(() => {
    return computePostponeStats(questions, schedules, postponedIds);
  }, [questions, schedules, postponedIds]);

  const top10Postponed = useMemo(() => {
    return [...stats.historyEntries]
      .sort((a, b) => b.totalRounds - a.totalRounds || a.submittedOrder - b.submittedOrder)
      .slice(0, 10);
  }, [stats.historyEntries]);

  const maxRounds = top10Postponed.length > 0 ? top10Postponed[0].totalRounds : 1;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        id="postpone-stats-modal"
        className="relative w-full max-w-5xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Modal Header */}
        <div className="px-6 py-4.5 bg-gradient-to-r from-slate-900 via-[#1e293b] to-[#0f172a] text-white flex items-center justify-between border-b-4 border-amber-500 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-600 flex items-center justify-center text-white shadow-inner">
              <Clock className="w-5 h-5 text-amber-100" />
            </div>
            <div>
              <h2 className="text-base md:text-lg font-bold text-white flex items-center gap-2 flex-wrap">
                <span>สถิติการเลื่อนตอบกระทู้ถาม</span>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-500/25 text-amber-200 border border-amber-400/35 font-semibold">
                  10 ลำดับแรก
                </span>
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                จัดอันดับกระทู้ถามที่มีจำนวนครั้งการขอเลื่อนตอบมากที่สุดจากมากไปน้อย
              </p>
            </div>
          </div>

          <button
            type="button"
            id="btn-close-postpone-stats-modal"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1 bg-[#f8fafc]">
          {/* Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
              <span className="text-[11px] font-semibold text-slate-500 block">กระทู้ที่เลื่อนตอบทั้งหมด</span>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-xl font-black text-slate-800">{stats.totalPostponedQuestions}</span>
                <span className="text-xs text-slate-500">เรื่อง</span>
              </div>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-amber-200 shadow-2xs">
              <span className="text-[11px] font-semibold text-amber-700 block">จำนวนครั้งที่เลื่อนรวม</span>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-xl font-black text-amber-600">{stats.totalPostponeTimes}</span>
                <span className="text-xs text-amber-700">ครั้ง</span>
              </div>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-orange-200 shadow-2xs">
              <span className="text-[11px] font-semibold text-orange-700 block">เลื่อนตอบสูงสุด</span>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-xl font-black text-orange-600">{stats.maxPostponeRound}</span>
                <span className="text-xs text-orange-700">ครั้ง/เรื่อง</span>
              </div>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-rose-200 shadow-2xs">
              <span className="text-[11px] font-semibold text-rose-700 block">เลื่อนมากกว่า 1 ครั้ง</span>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-xl font-black text-rose-600">{stats.multiPostponeCount}</span>
                <span className="text-xs text-rose-700">เรื่อง</span>
              </div>
            </div>
          </div>

          {/* Top 10 Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-gradient-to-r from-amber-50/80 via-orange-50/30 to-white flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-800">
                  อันดับกระทู้ถามที่มีการเลื่อนตอบมากที่สุด (Top 10)
                </h3>
              </div>
              <span className="text-[11px] text-slate-500 font-medium">
                เรียงลำดับจากจำนวนครั้งที่เลื่อนมากที่สุดไปน้อยสุด
              </span>
            </div>

            {top10Postponed.length === 0 ? (
              <div className="py-12 text-center text-slate-500 text-sm">
                ยังไม่มีข้อมูลการเลื่อนตอบกระทู้ถามในระบบ
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                      <th className="py-3 px-4 w-16 text-center">อันดับ</th>
                      <th className="py-3 px-4 min-w-[260px]">
                        <span className="inline-flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5 text-slate-400" />
                          กระทู้ถามเรื่อง
                        </span>
                      </th>
                      <th className="py-3 px-4 min-w-[180px]">
                        <span className="inline-flex items-center gap-1.5">
                          <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                          ถามรัฐมนตรี
                        </span>
                      </th>
                      <th className="py-3 px-4 min-w-[160px]">
                        <span className="inline-flex items-center gap-1.5">
                          <User className="w-3.5 h-3.5 text-slate-400" />
                          ผู้ตั้งถาม
                        </span>
                      </th>
                      <th className="py-3 px-4 w-36 text-center">
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-amber-500" />
                          จำนวนครั้งที่เลื่อน
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {top10Postponed.map((entry, idx) => {
                      const rank = idx + 1;
                      const barWidth = Math.max(12, Math.round((entry.totalRounds / maxRounds) * 100));

                      return (
                        <tr
                          key={entry.question.id}
                          className={`transition-colors hover:bg-amber-50/40 ${
                            rank <= 3 ? 'bg-amber-50/20' : 'bg-white'
                          }`}
                        >
                          <td className="py-3.5 px-4 text-center align-top">
                            <span
                              className={`inline-flex items-center justify-center w-7 h-7 rounded-full font-black text-xs shadow-2xs ${
                                rank === 1
                                  ? 'bg-amber-500 text-white ring-2 ring-amber-200'
                                  : rank === 2
                                  ? 'bg-slate-400 text-white ring-2 ring-slate-200'
                                  : rank === 3
                                  ? 'bg-orange-500 text-white ring-2 ring-orange-200'
                                  : 'bg-slate-100 text-slate-700 border border-slate-200'
                              }`}
                            >
                              {rank === 1 ? <Award className="w-3.5 h-3.5" /> : rank}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            <div className="font-bold text-slate-900 leading-snug">
                              {entry.topic}
                            </div>
                            <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                              <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold border border-slate-200">
                                ลำดับที่ยื่น: {entry.submittedOrder}
                              </span>
                              <span className="inline-flex items-center px-2 py-0.5 rounded bg-sky-50 text-sky-800 text-[10px] font-medium border border-sky-200">
                                {entry.statusLabel}
                              </span>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            <span className="font-medium text-slate-700 leading-relaxed block">
                              {entry.minister}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            <span className="font-semibold text-slate-800 block">
                              {entry.asker}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 text-center align-top">
                            <div className="inline-flex flex-col items-center gap-1.5 min-w-[88px]">
                              <span
                                className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-black border shadow-2xs ${
                                  entry.totalRounds >= 4
                                    ? 'bg-rose-100 text-rose-800 border-rose-300'
                                    : entry.totalRounds >= 2
                                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                                    : 'bg-slate-100 text-slate-800 border-slate-200'
                                }`}
                              >
                                <span>{entry.totalRounds}</span>
                                <span className="text-[10px] font-bold">ครั้ง</span>
                              </span>
                              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    entry.totalRounds >= 4
                                      ? 'bg-rose-500'
                                      : entry.totalRounds >= 2
                                      ? 'bg-amber-500'
                                      : 'bg-slate-400'
                                  }`}
                                  style={{ width: `${barWidth}%` }}
                                />
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 bg-white border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <span className="text-xs text-slate-500">
            แสดง {top10Postponed.length} ลำดับแรก จากกระทู้ถามที่มีการเลื่อนตอบทั้งหมด {stats.totalPostponedQuestions} เรื่อง
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    </div>
  );
};
