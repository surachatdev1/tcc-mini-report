import { institutionIdentityKey, schoolCountNote } from "../school-identity.ts";
import { overviewGaps, overviewSchools, overviewSummary } from "../dashboard-overview.ts";
import type { Cell, CellObject, Sheet } from "write-excel-file/browser";
import type { DashboardRecord } from "../integrations/dashboard-repository";

export type DashboardExportScope =
  | "all"
  | "overview"
  | "provinces"
  | "schools"
  | "topics"
  | "grades"
  | "gaps"
  | "assessments"
  | "categories"
  | "questions";

export type DashboardExportInput = {
  scope: DashboardExportScope;
  records: DashboardRecord[];
  provinceLabel: string;
  topicLabel: string;
  includePersonalData?: boolean;
  filterSummary?: string;
};

type CellValue = string | number | Date | null;
type ColumnSpec = { header: string; width: number; numberFormat?: string };
export type DashboardWorkbook = { sheets: Sheet<ArrayBuffer>[] };

const topicLabels = {
  bus: "รถรับ–ส่งนักเรียน",
  trip: "ทัศนศึกษา / นอกสถานศึกษา",
  moto: "รถจักรยานยนต์และหมวกนิรภัย",
  agency: "บทบาทหน่วยงานกำกับ",
} as const;

const scopeFileNames: Record<DashboardExportScope, string> = {
  all: "ข้อมูลรวม",
  overview: "ภาพรวม",
  provinces: "ตามจังหวัด",
  schools: "รายโรงเรียน",
  topics: "ตามแบบประเมิน",
  grades: "ระดับผล",
  gaps: "ประเด็นเร่งพัฒนา",
  assessments: "ผลประเมิน",
  categories: "คะแนนรายหมวด",
  questions: "รายละเอียดรายข้อ",
};

function average(records: DashboardRecord[]) {
  return records.length ? records.reduce((sum, record) => sum + record.score, 0) / records.length : 0;
}

// ป้องกันค่าจากผู้กรอกถูก Excel ตีความเป็นสูตรเมื่อเปิดไฟล์
function safeCell(value: CellValue): CellValue {
  if (typeof value === "string" && /^[=+\-@]/.test(value)) return `'${value}`;
  return value;
}

function generatedAtText() {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date());
}

function fileDate() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

function referenceCode(record: DashboardRecord) {
  const date = record.assessmentDate.replaceAll("-", "").slice(2) || "000000";
  return `ST-${date}-${record.id.slice(0, 6).toUpperCase()}`;
}

function titleRow(value: string, columnCount: number): Cell[] {
  return [
    {
      value,
      columnSpan: columnCount,
      height: 32,
      fontFamily: "Sarabun",
      fontSize: 17,
      fontWeight: "bold",
      textColor: "#FFFFFF",
      backgroundColor: "#165C3B",
      alignVertical: "center",
      wrap: true,
    },
    ...Array.from({ length: Math.max(0, columnCount - 1) }, () => null),
  ];
}

function metaRow(value: string, columnCount: number): Cell[] {
  return [
    {
      value,
      columnSpan: columnCount,
      height: 28,
      fontFamily: "Sarabun",
      fontSize: 10,
      textColor: "#5B6C62",
      alignVertical: "center",
      wrap: true,
    },
    ...Array.from({ length: Math.max(0, columnCount - 1) }, () => null),
  ];
}

function headerCell(value: string): CellObject {
  return {
    value,
    height: 30,
    fontFamily: "Sarabun",
    fontSize: 11,
    fontWeight: "bold",
    textColor: "#FFFFFF",
    backgroundColor: "#2D7655",
    borderColor: "#B8CCC1",
    borderStyle: "thin",
    align: "center",
    alignVertical: "center",
    wrap: true,
  };
}

function dataCell(value: CellValue, column: ColumnSpec, rowIndex: number): CellObject {
  return {
    value: safeCell(value) ?? undefined,
    height: 24,
    fontFamily: "Sarabun",
    fontSize: 11,
    textColor: "#24332C",
    backgroundColor: rowIndex % 2 === 1 ? "#F4F8F5" : "#FFFFFF",
    bottomBorderColor: "#D8E2DC",
    bottomBorderStyle: "hair",
    format: column.numberFormat,
    alignVertical: "center",
    wrap: true,
  };
}

export async function createDashboardWorkbook(input: DashboardExportInput): Promise<DashboardWorkbook> {
  const sheets: Sheet<ArrayBuffer>[] = [];
  const reportSummary = overviewSummary(input.records);
  const meta = `ข้อมูลสดจากผลประเมินที่บันทึกในระบบ · ตัวกรอง: จังหวัด ${input.provinceLabel} · แบบประเมิน ${input.topicLabel}${input.filterSummary ? ` · ${input.filterSummary}` : ""} · ส่งออกเมื่อ ${generatedAtText()}${input.records.some(record => record.topicId !== "agency" && !record.school) ? ` · ${schoolCountNote}` : ""}`;

  function addTableSheet(name: string, title: string, columns: ColumnSpec[], rows: CellValue[][]) {
    const data: Cell[][] = [
      titleRow(title, columns.length),
      metaRow(meta, columns.length),
      Array.from({ length: columns.length }, () => null),
      columns.map((column) => headerCell(column.header)),
      ...rows.map((row, rowIndex) => row.map((value, columnIndex) => dataCell(value, columns[columnIndex], rowIndex))),
    ];
    sheets.push({
      sheet: name,
      data,
      columns: columns.map((column) => ({ width: column.width })),
      stickyRowsCount: 4,
      showGridLines: false,
      orientation: columns.length > 7 ? "landscape" : undefined,
    });
  }

  function addOverview() {
    addTableSheet("ภาพรวม", "ภาพรวมผลการประเมิน (เกณฑ์เดียวกับ Dashboard สาธารณะ)", [
      { header: "ผลประเมิน (ชุด)", width: 19, numberFormat: "#,##0" },
      { header: "โรงเรียนไม่ซ้ำ (แห่ง)", width: 24, numberFormat: "#,##0" },
      { header: "หน่วยงานไม่ซ้ำ (แห่ง)", width: 25, numberFormat: "#,##0" },
      { header: "คะแนนเฉลี่ย / 100", width: 22, numberFormat: "0.0" },
      { header: "ระดับ D (ชุด)", width: 18, numberFormat: "#,##0" },
    ], [[
      reportSummary.assessments,
      reportSummary.schools,
      reportSummary.agencies,
      reportSummary.average ?? 0,
      reportSummary.grades.find(grade => grade.grade === "D")?.count ?? 0,
    ]]);
  }

  function addProvinces() {
    const values = [...new Set(input.records.map((record) => record.province))].sort((a, b) => a.localeCompare(b, "th"));
    const rows = values.map((province) => {
      const summary = overviewSummary(input.records.filter(record => record.province === province));
      return [
        province, summary.schools, summary.agencies, summary.assessments, summary.average ?? 0,
        summary.grades.find(grade => grade.grade === "D")?.count ?? 0,
      ] satisfies CellValue[];
    });
    addTableSheet("ตามจังหวัด", "สรุปผลตามจังหวัด (แยกโรงเรียนและหน่วยงานกำกับ)", [
      { header: "จังหวัด", width: 24 },
      { header: "โรงเรียนไม่ซ้ำ (แห่ง)", width: 25, numberFormat: "#,##0" },
      { header: "หน่วยงานไม่ซ้ำ (แห่ง)", width: 26, numberFormat: "#,##0" },
      { header: "ผลประเมิน (ชุด)", width: 21, numberFormat: "#,##0" },
      { header: "คะแนนเฉลี่ย / 100", width: 23, numberFormat: "0.0" },
      { header: "ระดับ D (ชุด)", width: 18, numberFormat: "#,##0" },
    ], rows);
  }

  function addSchools() {
    // One row per school ID, or a clearly documented legacy province+name
    // group when an official school ID was not present in the submission.
    const grouped = new Map<string, DashboardRecord[]>();
    for (const record of input.records.filter(item => item.topicId !== "agency")) {
      const key = institutionIdentityKey(record);
      grouped.set(key, [...(grouped.get(key) ?? []), record]);
    }
    const rows = overviewSchools(input.records).map(school => {
      const records = grouped.get(school.id) ?? [];
      const first = records[0];
      const perTopic = (topic: DashboardRecord["topicId"]) => records.filter(record => record.topicId === topic).length;
      const bus = perTopic("bus"), trip = perTopic("trip"), moto = perTopic("moto");
      return [
        school.name, school.province, first?.school?.code ?? "", first?.school?.district ?? "",
        first?.school?.subdistrict ?? "", records.length, bus, trip, moto,
        school.average, bus > 0 && trip > 0 && moto > 0 ? "พบครบ 3 ประเภทตามตัวกรอง" : "พบไม่ครบ 3 ประเภทตามตัวกรอง",
      ] satisfies CellValue[];
    });
    addTableSheet("รายโรงเรียน", "รายชื่อโรงเรียนที่ส่งประเมินแล้ว (ไม่ซ้ำตามรหัสโรงเรียนหรือชื่อและจังหวัด)", [
      { header: "โรงเรียน", width: 65 },
      { header: "จังหวัด", width: 22 },
      { header: "รหัสโรงเรียน", width: 20 },
      { header: "อำเภอ / เขต", width: 22 },
      { header: "ตำบล / แขวง", width: 22 },
      { header: "ผลประเมินทั้งหมด (ชุด)", width: 28, numberFormat: "#,##0" },
      { header: "รถรับ–ส่ง (ชุด)", width: 20, numberFormat: "#,##0" },
      { header: "ทัศนศึกษา (ชุด)", width: 20, numberFormat: "#,##0" },
      { header: "รถจักรยานยนต์ (ชุด)", width: 24, numberFormat: "#,##0" },
      { header: "คะแนนเฉลี่ย / 100", width: 22, numberFormat: "0.0" },
      { header: "สถานะประเภทที่พบตามตัวกรอง", width: 38 },
    ], rows);
  }

  function addTopics() {
    const rows = Object.entries(topicLabels).map(([topicId, label]) => {
      const records = input.records.filter((record) => record.topicId === topicId);
      return [label, records.length, average(records), records.filter((record) => record.grade === "D").length] satisfies CellValue[];
    });
    addTableSheet("ตามแบบประเมิน", "สรุปผลตามแบบประเมิน", [
      { header: "แบบประเมิน", width: 42 },
      { header: "ผลประเมิน", width: 18, numberFormat: "#,##0" },
      { header: "คะแนนเฉลี่ย", width: 18, numberFormat: "0.0" },
      { header: "ระดับ D", width: 14, numberFormat: "#,##0" },
    ], rows);
  }

  function addGrades() {
    const rows = (["A", "B", "C", "D"] as const).map((grade) => {
      const count = input.records.filter((record) => record.grade === grade).length;
      return [grade, count, input.records.length ? count / input.records.length : 0] satisfies CellValue[];
    });
    addTableSheet("ระดับผล", "การกระจายระดับผล A–D", [
      { header: "ระดับ", width: 14 },
      { header: "จำนวน", width: 16, numberFormat: "#,##0" },
      { header: "สัดส่วน", width: 16, numberFormat: "0.0%" },
    ], rows);
  }

  function addGaps() {
    // Match the published dashboard's rubric-aware numerator and denominator.
    // Two identical question labels from different assessment forms stay distinct.
    const rows = overviewGaps(input.records).map((gap, index) => {
      const belowPercent = Math.round(gap.percent);
      return [
        index + 1, gap.topicLabel, gap.title, gap.id,
        gap.eligible, gap.count, belowPercent, gap.eligible - gap.count, 100 - belowPercent,
      ] satisfies CellValue[];
    });
    addTableSheet("ประเด็นเร่งพัฒนา", "ประเด็นคะแนน 0–1 แยกตามแบบประเมินและรหัสข้อ", [
      { header: "ลำดับ", width: 10, numberFormat: "#,##0" },
      { header: "แบบประเมิน", width: 40 },
      { header: "ประเด็น", width: 68 },
      { header: "รหัสข้อและเกณฑ์", width: 39 },
      { header: "ชุดที่ตอบข้อนี้", width: 21, numberFormat: "#,##0" },
      { header: "ต่ำกว่าเกณฑ์ 0–1 (ชุด)", width: 26, numberFormat: "#,##0" },
      { header: "ต่ำกว่าเกณฑ์ (%)", width: 22, numberFormat: "#,##0" },
      { header: "ถึงเกณฑ์ 2–3 (ชุด)", width: 24, numberFormat: "#,##0" },
      { header: "ถึงเกณฑ์ (%)", width: 20, numberFormat: "#,##0" },
    ], rows);
  }

  const schoolColumns: ColumnSpec[] = [{ header: "รหัสทะเบียนในระบบ", width: 28 }, { header: "รหัสโรงเรียน", width: 20 }, { header: "อำเภอ / เขต", width: 24 }, { header: "ตำบล / แขวง", width: 24 }];

  function addAssessments() {
    const personalColumns: ColumnSpec[] = input.includePersonalData ? [
      { header: "ชื่อผู้ให้ข้อมูล", width: 30 },
      { header: "บทบาท", width: 30 },
      { header: "หน้าที่ / ตำแหน่ง", width: 34 },
      { header: "เบอร์โทรศัพท์", width: 22 },
    ] : [];
    const rows = input.records.map((record) => [
      referenceCode(record), record.institution, record.province, record.topicLabel, record.agencyType ?? "—",
      ...(input.includePersonalData ? [record.assessorName || "ไม่ระบุ", record.respondentRole || "ไม่ระบุ", record.position || "ไม่ระบุ", record.assessorPhone || "ไม่ระบุ"] : []),
      record.assessmentDate ? new Date(`${record.assessmentDate}T00:00:00+07:00`) : new Date(record.createdAt),
      new Date(record.createdAt), record.score, record.grade, record.lowQuestions.length,
      record.school?.id ?? "", record.school?.code ?? "", record.school?.district ?? "", record.school?.subdistrict ?? "",
    ] satisfies CellValue[]);
    addTableSheet("ผลประเมิน", "รายการผลประเมิน", [
      { header: "เลขอ้างอิง", width: 26 },
      { header: "สถานศึกษา / หน่วยงาน", width: 42 },
      { header: "จังหวัด", width: 22 },
      { header: "แบบประเมิน", width: 46 },
      { header: "ประเภทหน่วยงาน", width: 22 },
      ...personalColumns,
      { header: "วันที่ประเมิน", width: 18, numberFormat: "dd/mm/yyyy" },
      { header: "วันที่บันทึก", width: 22, numberFormat: "dd/mm/yyyy hh:mm" },
      { header: "คะแนน", width: 14, numberFormat: "0.0" },
      { header: "ระดับ", width: 12 },
      { header: "ข้อที่ต้องพัฒนา", width: 20, numberFormat: "#,##0" },
      ...schoolColumns,
    ], rows);
  }

  function addCategories() {
    const rows = input.records.flatMap((record) => record.categoryScores.map((category) => [
      referenceCode(record), record.institution, record.province, record.topicLabel, category.label,
      category.weight / 100, category.percent / 100, category.contribution,
      record.school?.id ?? "", record.school?.code ?? "", record.school?.district ?? "", record.school?.subdistrict ?? "",
    ] satisfies CellValue[]));
    addTableSheet("คะแนนรายหมวด", "คะแนนแยกตามหมวด", [
      { header: "เลขอ้างอิง", width: 26 },
      { header: "สถานศึกษา / หน่วยงาน", width: 40 },
      { header: "จังหวัด", width: 22 },
      { header: "แบบประเมิน", width: 42 },
      { header: "หมวด", width: 42 },
      { header: "น้ำหนัก", width: 14, numberFormat: "0%" },
      { header: "คะแนนหมวด", width: 18, numberFormat: "0.0%" },
      { header: "คะแนนถ่วงน้ำหนัก", width: 22, numberFormat: "0.0" },
      ...schoolColumns,
    ], rows);
  }

  function addQuestions() {
    const rows = input.records.flatMap((record) => record.questionResults.map((question) => [
      referenceCode(record), record.institution, record.province, record.topicLabel, question.number, question.title,
      question.categoryLabel, question.categoryWeight / 100, question.score, question.level,
      question.selectedDescription, question.scorePercent / 100, question.contribution,
      question.requiresImprovement ? "ต้องปรับปรุง" : "ถึงขั้นมาตรฐาน",
      question.recommendation ?? "—", question.explanation || "—",
      record.school?.id ?? "", record.school?.code ?? "", record.school?.district ?? "", record.school?.subdistrict ?? "",
    ] satisfies CellValue[]));
    addTableSheet("รายละเอียดรายข้อ", "รายละเอียดผลประเมินรายข้อ", [
      { header: "เลขอ้างอิง", width: 26 },
      { header: "สถานศึกษา / หน่วยงาน", width: 40 },
      { header: "จังหวัด", width: 22 },
      { header: "แบบประเมิน", width: 42 },
      { header: "ข้อ", width: 10 },
      { header: "ประเด็นประเมิน", width: 62 },
      { header: "หมวด", width: 38 },
      { header: "น้ำหนักหมวด", width: 18, numberFormat: "0%" },
      { header: "คะแนน", width: 12, numberFormat: "0" },
      { header: "ระดับที่เลือก", width: 26 },
      { header: "เกณฑ์ที่ตรง", width: 70 },
      { header: "คะแนนรายข้อ", width: 18, numberFormat: "0.0%" },
      { header: "คะแนนถ่วงน้ำหนัก", width: 22, numberFormat: "0.0" },
      { header: "สถานะ", width: 20 },
      { header: "ข้อเสนอแนะ", width: 76 },
      { header: "ข้อมูลประกอบ", width: 70 },
      ...schoolColumns,
    ], rows);
  }

  const addByScope: Record<Exclude<DashboardExportScope, "all">, () => void> = {
    overview: addOverview,
    provinces: addProvinces,
    schools: addSchools,
    topics: addTopics,
    grades: addGrades,
    gaps: addGaps,
    assessments: addAssessments,
    categories: addCategories,
    questions: addQuestions,
  };

  if (input.scope === "all") {
    addOverview();
    addProvinces();
    addSchools();
    addTopics();
    addGrades();
    addGaps();
    addAssessments();
    addCategories();
    addQuestions();
  } else {
    addByScope[input.scope]();
  }
  return { sheets };
}

export async function downloadDashboardExcel(input: DashboardExportInput) {
  const [{ default: writeExcelFile }, workbook] = await Promise.all([
    import("write-excel-file/browser"),
    createDashboardWorkbook(input),
  ]);
  await writeExcelFile(workbook.sheets, { fontFamily: "Sarabun", fontSize: 11 })
    .toFile(`tcc-dashboard-${scopeFileNames[input.scope]}-${fileDate()}.xlsx`);
}
