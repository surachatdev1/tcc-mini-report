import assert from "node:assert/strict";
import test from "node:test";
import writeExcelFile from "write-excel-file/node";
import { createDashboardWorkbook } from "../lib/exports/dashboard-excel.ts";
import type { DashboardRecord } from "../lib/integrations/dashboard-repository.ts";

const record: DashboardRecord = {
  id: "11111111-1111-4111-8111-111111111111",
  institution: "=โรงเรียนทดสอบ",
  province: "กรุงเทพมหานคร",
  assessorName: "สมชาย ใจดี",
  assessorPhone: "081-234-5678",
  respondentRole: "ครู / ผู้รับผิดชอบความปลอดภัย",
  position: "หัวหน้างานกิจการนักเรียน",
  assessmentDate: "2026-08-15",
  topicId: "bus",
  topicLabel: "รถรับ–ส่งนักเรียน",
  agencyType: null,
  score: 66.7,
  grade: "C",
  createdAt: "2026-08-15T09:30:00.000Z",
  lowQuestions: [{ id: "bus-driver-1", number: "1.1", title: "ตรวจสอบคุณสมบัติผู้ขับรถ", score: 1 }],
  categoryScores: [{ id: "driver", label: "ผู้ขับรถ", weight: 40, percent: 66.7, contribution: 26.68 }],
  questionResults: [{
    id: "bus-driver-1",
    number: "1.1",
    title: "ตรวจสอบคุณสมบัติผู้ขับรถ",
    categoryId: "driver",
    categoryLabel: "ผู้ขับรถ",
    categoryWeight: 40,
    score: 1,
    level: "เริ่มดำเนินการ",
    selectedDescription: "มีการตรวจสอบบางส่วน",
    scorePercent: 33.33,
    maxContribution: 13.33,
    contribution: 4.44,
    requiresImprovement: true,
    recommendation: "ยกระดับสู่ขั้นมาตรฐาน",
    explanation: "ข้อมูลประกอบสำหรับทดสอบ",
  }],
};

test("Excel ข้อมูลรวมมีทุกส่วนและสร้างเป็นไฟล์ xlsx ได้", async () => {
  const workbook = await createDashboardWorkbook({
    scope: "all",
    records: [record],
    provinceLabel: "ทุกจังหวัด",
    topicLabel: "ทุกแบบประเมิน",
    includePersonalData: true,
  });

  assert.deepEqual(workbook.sheets.map((sheet) => sheet.sheet), [
    "ภาพรวม",
    "ตามจังหวัด",
    "รายโรงเรียน",
    "ตามแบบประเมิน",
    "ระดับผล",
    "ประเด็นเร่งพัฒนา",
    "ผลประเมิน",
    "คะแนนรายหมวด",
    "รายละเอียดรายข้อ",
  ]);
  const assessmentSheet = workbook.sheets.find((sheet) => sheet.sheet === "ผลประเมิน");
  const questionSheet = workbook.sheets.find((sheet) => sheet.sheet === "รายละเอียดรายข้อ");
  assert.equal((assessmentSheet?.data[4][1] as { value?: unknown }).value, "'=โรงเรียนทดสอบ");
  assert.equal((assessmentSheet?.data[4][5] as { value?: unknown }).value, "สมชาย ใจดี");
  assert.equal((assessmentSheet?.data[4][8] as { value?: unknown }).value, "081-234-5678");
  assert.equal((questionSheet?.data[4][15] as { value?: unknown }).value, "ข้อมูลประกอบสำหรับทดสอบ");
  const buffer = await writeExcelFile(workbook.sheets, { fontFamily: "Sarabun", fontSize: 11 }).toBuffer();
  assert.ok(buffer.byteLength > 10_000);
});

test("Excel รายส่วนสร้างเฉพาะ worksheet ที่เลือก", async () => {
  const workbook = await createDashboardWorkbook({
    scope: "provinces",
    records: [record],
    provinceLabel: "กรุงเทพมหานคร",
    topicLabel: "ทุกแบบประเมิน",
    includePersonalData: false,
  });
  assert.deepEqual(workbook.sheets.map((sheet) => sheet.sheet), ["ตามจังหวัด"]);
  assert.equal((workbook.sheets[0].data[4][1] as { value?: unknown }).value, 1); // schools
  assert.equal((workbook.sheets[0].data[4][2] as { value?: unknown }).value, 0); // agencies
  assert.equal((workbook.sheets[0].data[4][3] as { value?: unknown }).value, 1); // assessments
});

test("Excel ระบุเงื่อนไขค้นหาขั้นสูงและส่งออกเฉพาะรายการที่ส่งเข้าไป", async () => {
  const workbook = await createDashboardWorkbook({
    scope: "assessments", records: [record], provinceLabel: "กรุงเทพมหานคร", topicLabel: "รถรับ–ส่งนักเรียน",
    includePersonalData: true, filterSummary: "ผล: C · ตั้งแต่: 2026-08-15 · ถึง: 2026-08-15",
  });
  assert.match(String((workbook.sheets[0].data[1][0] as { value: string }).value), /ผล: C · ตั้งแต่: 2026-08-15/);
  assert.equal(workbook.sheets[0].data.length, 5);
});

test("Excel summary separates unique schools, agencies, assessment counts and D", async () => {
  const rows: DashboardRecord[] = [
    { ...record, id: "school-1", institution: "โรงเรียนตัวอย่าง", province: "กาญจนบุรี", score: 40, grade: "D" },
    { ...record, id: "school-2", institution: "โรงเรียนตัวอย่าง", province: "กาญจนบุรี", topicId: "trip", score: 80, grade: "B" },
    { ...record, id: "agency-1", institution: "หน่วยงานทดสอบ", province: "กาญจนบุรี", topicId: "agency", agencyType: "road-safety", score: 60, grade: "C" },
  ];
  const workbook = await createDashboardWorkbook({ scope: "all", records: rows, provinceLabel: "กาญจนบุรี", topicLabel: "ทุกแบบประเมิน" });
  const value = (name: string, rowIndex: number, colIndex: number) =>
    (workbook.sheets.find(item => item.sheet === name)!.data[rowIndex][colIndex] as { value: unknown }).value;
  assert.deepEqual([0, 1, 2, 3, 4].map(i => value("ภาพรวม", 4, i)), [3, 1, 1, 60, 1]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => value("ตามจังหวัด", 4, i)), ["กาญจนบุรี", 1, 1, 3, 60, 1]);
  assert.equal(value("ตามแบบประเมิน", 4, 1), 1);
  assert.equal(workbook.sheets.find(sheet => sheet.sheet === "รายโรงเรียน")!.data.length, 5, "one row for one unique school");
  assert.deepEqual([5, 6, 7, 8].map(i => value("รายโรงเรียน", 4, i)), [2, 1, 1, 0]);
});

test("Excel gap worksheet does not merge same-title questions across rubrics", async () => {
  const title = "มีใบรับรองแพทย์ หรือผลการตรวจสุขภาพประจำปีจากสถานพยาบาลของรัฐหรือเอกชน";
  const busQuestion = { ...record.questionResults[0], id: "bus-driver-2", title, requiresImprovement: true };
  const tripQuestion = { ...busQuestion, id: "trip-driver-2" };
  const rows: DashboardRecord[] = [
    { ...record, id: "bus", topicId: "bus", topicLabel: "รถรับ–ส่งนักเรียน", questionResults: [busQuestion] },
    { ...record, id: "trip-1", topicId: "trip", topicLabel: "รถทัศนศึกษา", questionResults: [tripQuestion] },
    { ...record, id: "trip-2", topicId: "trip", topicLabel: "รถทัศนศึกษา", questionResults: [{ ...tripQuestion, requiresImprovement: false, score: 2 }] },
  ];
  const workbook = await createDashboardWorkbook({ scope: "gaps", records: rows, provinceLabel: "กรุงเทพมหานคร", topicLabel: "ทุกแบบประเมิน" });
  const values = workbook.sheets[0].data.slice(4).map(row => row.map(cell => (cell as { value?: unknown })?.value ?? null));
  assert.equal(values.length, 2);
  assert.equal(new Set(values.map(row => row[3])).size, 2); // rubric-qualified question IDs
  assert.deepEqual(values.map(row => [row[4], row[5], row[6]]), [[1, 1, 100], [2, 1, 50]]);
  assert.deepEqual(values.map(row => row[2]), [title, title]);
});

test("school roster keeps separate registered schools with identical names", async () => {
  const firstCode = "1234567890";
  const secondCode = "1234567891";
  const makeSchool = (code: string, district: string): DashboardRecord => ({
    ...record,
    id: code,
    institution: "โรงเรียนชื่อซ้ำ",
    province: "กาญจนบุรี",
    school: { id: `obec-${code}`, code, district, subdistrict: "ตำบลตัวอย่าง", source: "obec" },
  });
  const workbook = await createDashboardWorkbook({
    scope: "schools",
    records: [
      makeSchool(firstCode, "อำเภอหนึ่ง"),
      makeSchool(secondCode, "อำเภอสอง"),
      { ...makeSchool(firstCode, "อำเภอหนึ่ง"), id: "another-evaluation", topicId: "trip" },
    ],
    provinceLabel: "กาญจนบุรี",
    topicLabel: "ทุกแบบประเมิน",
  });
  const rows = workbook.sheets[0].data.slice(4).map(row => row.map(cell => (cell as { value?: unknown })?.value));
  assert.equal(workbook.sheets[0].sheet, "รายโรงเรียน");
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row[2]).sort(), [firstCode, secondCode].sort());
  assert.equal(rows.reduce((sum, row) => sum + Number(row[5]), 0), 3);
});
