import { isSchoolIdentity, schoolIdentity, type SchoolIdentity } from "../school-identity.ts";
import {
  agencyTypes,
  getTopic,
  provinces,
  type AgencyType,
  type Score,
  type TopicId,
} from "../assessment-data";
import { calculateScore, type Answer, type CategoryScore, type QuestionResult } from "../scoring";
import { getDashboardAccess } from "./access-control-repository";
import { getFirebaseAuth, getFirebaseDb, shouldUseFirestore } from "./firebase-client";

export type DashboardGrade = "A" | "B" | "C" | "D";
export type LowQuestion = { id: string; number: string; title: string; score: number };
export type DashboardQuestionResult = QuestionResult & { explanation: string };
export type DashboardRecord = {
  id: string;
  institution: string;
  school?: SchoolIdentity | null;
  province: string;
  assessorName: string;
  assessorPhone: string;
  respondentRole: string;
  position: string;
  assessmentDate: string;
  topicId: TopicId;
  topicLabel: string;
  agencyType: string | null;
  score: number;
  grade: DashboardGrade;
  createdAt: string;
  lowQuestions: LowQuestion[];
  categoryScores: CategoryScore[];
  questionResults: DashboardQuestionResult[];
};

export type DashboardResult = {
  source: "live" | "empty" | "unavailable";
  records: DashboardRecord[];
  personalDataVisible: boolean;
  accessProvince?: string | null;
  error?: string;
};

export type DashboardListener = (result: DashboardResult) => void;

function firestoreReadError(error: unknown) {
  const code = typeof error === "object" && error && "code" in error
    ? String(error.code)
    : "";

  if (code.includes("permission-denied") || code.includes("unauthenticated")) {
    return "ยังยืนยันบัญชีผู้ใช้งานไม่สำเร็จ กรุณาออกจากระบบแล้วเข้าสู่ระบบอีกครั้ง";
  }
  if (code.includes("unavailable") || code.includes("network-request-failed")) {
    return "ขณะนี้เชื่อมต่อข้อมูลไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่";
  }
  if (code.includes("failed-precondition")) {
    return "ระบบข้อมูลยังไม่พร้อมสำหรับคำค้นหานี้ กรุณาติดต่อผู้ดูแลระบบ";
  }
  return "ไม่สามารถโหลดผลประเมินได้ กรุณาลองใหม่อีกครั้ง";
}

function isTopicId(value: unknown): value is TopicId {
  return ["bus", "trip", "moto", "agency"].includes(value as TopicId);
}

function isAgencyType(value: unknown): value is AgencyType {
  return agencyTypes.some((item) => item.id === value);
}

function toIsoDate(value: unknown) {
  if (value && typeof (value as { toDate?: unknown }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return new Date(0).toISOString();
}

export function firestoreRecord(id: string, raw: Record<string, unknown>): DashboardRecord | null {
  if (raw.publicConsent !== true || typeof raw.institution !== "string") return null;
  if (!provinces.includes(raw.province as string) || !isTopicId(raw.topicId)) return null;

  const agencyType = raw.topicId === "agency" && isAgencyType(raw.agencyType)
    ? raw.agencyType
    : "road-safety";
  const topic = getTopic(raw.topicId, agencyType);
  if (!raw.answers || typeof raw.answers !== "object" || Array.isArray(raw.answers)) return null;

  const sourceAnswers = raw.answers as Record<string, unknown>;
  const answers: Record<string, Answer> = {};
  for (const question of topic.questions) {
    const value = sourceAnswers[question.id];
    if (!value || typeof value !== "object") return null;
    const answer = value as { score?: unknown; explanation?: unknown };
    if (![0, 1, 2, 3].includes(answer.score as Score)) return null;
    answers[question.id] = {
      score: answer.score as Score,
      explanation: typeof answer.explanation === "string" ? answer.explanation.slice(0, 500) : "",
    };
  }

  // ไม่เชื่อ score/grade จากเอกสารสาธารณะ คำนวณซ้ำด้วยเกณฑ์เวอร์ชันในโค้ด
  const summary = calculateScore(answers, topic);
  if (!summary.complete || summary.grade === "-") return null;
  return {
    id,
    institution: raw.institution.trim().slice(0, 180),
    school: raw.topicId !== "agency" && isSchoolIdentity(raw.school) ? schoolIdentity(raw.school) : null,
    province: raw.province as string,
    assessorName: "",
    assessorPhone: "",
    respondentRole: typeof raw.respondentRole === "string" ? raw.respondentRole.slice(0, 120) : "",
    position: typeof raw.position === "string" ? raw.position.slice(0, 120) : "",
    assessmentDate: typeof raw.assessmentDate === "string" ? raw.assessmentDate : "",
    topicId: raw.topicId,
    topicLabel: topic.id === "agency" ? `${topic.label} — ${topic.detail}` : topic.label,
    agencyType: raw.topicId === "agency" ? agencyType : null,
    score: summary.percent,
    grade: summary.grade,
    createdAt: toIsoDate(raw.createdAt),
    lowQuestions: summary.questionResults
      .filter((question) => question.requiresImprovement)
      .map((question) => ({
        id: question.id,
        number: question.number,
        title: question.title,
        score: question.score ?? 0,
      })),
    categoryScores: summary.categories,
    questionResults: summary.questionResults.map((question) => ({
      ...question,
      explanation: answers[question.id]?.explanation ?? "",
    })),
  };
}

function privateAssessorRecord(raw: Record<string, unknown>) {
  return {
    assessorName: typeof raw.assessorName === "string" ? raw.assessorName.trim().slice(0, 120) : "",
    assessorPhone: typeof raw.assessorPhone === "string" ? raw.assessorPhone.trim().slice(0, 30) : "",
    respondentRole: typeof raw.respondentRole === "string" ? raw.respondentRole.trim().slice(0, 120) : "",
    position: typeof raw.position === "string" ? raw.position.trim().slice(0, 120) : "",
  };
}

async function subscribeToFirestore(listener: DashboardListener, includePersonalData = true): Promise<() => void> {
  const { collection, onSnapshot, orderBy, query, where } = await import("firebase/firestore");
  const db = await getFirebaseDb();
  const auth = await getFirebaseAuth();
  if (!db) {
    listener({
      source: "unavailable",
      records: [],
      personalDataVisible: false,
      error: "ยังไม่ได้ตั้งค่าการเชื่อมต่อ Firebase สำหรับ Dashboard",
    });
    return () => undefined;
  }

  const user = auth?.currentUser;
  const access = user ? await getDashboardAccess(user) : null;
  const allProvinces = access?.role === "super_admin" || access?.role === "admin";
  const accessProvince = allProvinces ? null : access?.province ?? null;
  if (!allProvinces && (!access?.member || !accessProvince)) {
    listener({ source: "unavailable", records: [], personalDataVisible: false, accessProvince: null,
      error: "ยังไม่ได้กำหนดจังหวัดที่รับผิดชอบ กรุณาติดต่อผู้ดูแลระบบ" });
    return () => undefined;
  }
  const personalDataVisible = includePersonalData && access?.role === "super_admin";

  // Province restriction is sent to Firestore, NOT applied after fetching
  // all documents. Firestore Rules reject all unscoped viewer reads.
  // Avoid a new composite index: provincial records are sorted after fetch.
  const submissionsQuery = allProvinces
    ? query(collection(db, "submissions"), orderBy("createdAt", "desc"))
    : query(collection(db, "submissions"), where("province", "==", accessProvince));

  let publicRecords: DashboardRecord[] | null = null;
  let privateRecords = new Map<string, { assessorName: string; assessorPhone: string; respondentRole: string; position: string }>();
  let privateReady = !personalDataVisible;

  function emit() {
    if (!publicRecords || !privateReady) return;
    const records = publicRecords.map((record) => {
      const personal = privateRecords.get(record.id);
      return {
        ...record,
        assessorName: personal?.assessorName || record.assessorName,
        assessorPhone: personal?.assessorPhone || record.assessorPhone,
        respondentRole: personal?.respondentRole || record.respondentRole,
        position: personal?.position || record.position,
      };
    });
    listener({ source: records.length ? "live" : "empty", records, personalDataVisible, accessProvince });
  }

  const unsubscribers = [onSnapshot(
    submissionsQuery,
    (snapshot) => {
      publicRecords = snapshot.docs
        .map((document) => firestoreRecord(document.id, document.data()))
        .filter((record): record is DashboardRecord => record !== null)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      if (snapshot.empty) {
        publicRecords = [];
        emit();
        return;
      }
      // A partially decoded snapshot must not be presented as complete totals.
      // The public publisher already rejects any invalid submission; keep both
      // views equally fail-closed instead of silently dropping rows here.
      if (publicRecords.length !== snapshot.size) {
        const invalidCount = snapshot.size - publicRecords.length;
        publicRecords = null;
        listener({
          source: "unavailable",
          records: [],
          personalDataVisible,
          accessProvince,
          error: `พบผลประเมินบางรายการที่ไม่สามารถนำมาแสดงตามเกณฑ์เวอร์ชันปัจจุบันได้ (${invalidCount} จาก ${snapshot.size} ชุด) กรุณาติดต่อผู้ดูแลระบบก่อนใช้รายงาน`,
        });
        return;
      }
      emit();
    },
    (error) => listener({
      source: "unavailable",
      records: [],
      personalDataVisible,
      error: firestoreReadError(error),
    }),
  )];

  if (personalDataVisible) {
    unsubscribers.push(onSnapshot(
      collection(db, "submission_assessors"),
      (snapshot) => {
        privateRecords = new Map(snapshot.docs.map((item) => [item.id, privateAssessorRecord(item.data())]));
        privateReady = true;
        emit();
      },
      (error) => listener({ source: "unavailable", records: [], personalDataVisible, error: firestoreReadError(error) }),
    ));
  }

  return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
}

export const dashboardRepository = {
  async subscribe(listener: DashboardListener, options: { includePersonalData?: boolean } = {}): Promise<() => void> {
    try {
      if (shouldUseFirestore()) return await subscribeToFirestore(listener, options.includePersonalData !== false);
      const response = await fetch("/api/dashboard");
      if (!response.ok) {
        listener({ source: "unavailable", records: [], personalDataVisible: false, error: "อ่านข้อมูล Dashboard ไม่สำเร็จ" });
        return () => undefined;
      }
      listener(await response.json() as DashboardResult);
    } catch {
      listener({ source: "unavailable", records: [], personalDataVisible: false, error: "เชื่อมต่อแหล่งข้อมูล Dashboard ไม่สำเร็จ" });
    }
    return () => undefined;
  },
};
