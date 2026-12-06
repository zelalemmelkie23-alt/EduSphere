<script setup>
import { computed, onMounted, ref } from "vue";
import { requestApi } from "../services/api/client";
import { authState } from "../services/auth";

const activeTab = ref("students");
const students = ref([]);
const enrollments = ref([]);
const grades = ref([]);
const academicYears = ref([]);
const sections = ref([]);
const search = ref("");
const studentStatus = ref("");
const gradeFilter = ref("");
const sectionFilter = ref("");
const pagination = ref({ total: 0, limit: 25, offset: 0 });
const enrollmentPagination = ref({ total: 0, limit: 25, offset: 0 });
const selectedStudent = ref(null);
const studentFormVisible = ref(false);
const enrollmentFormVisible = ref(false);
const transferFormVisible = ref(false);
const studentForm = ref(emptyStudentForm());
const enrollmentForm = ref(emptyEnrollmentForm());
const transferForm = ref({ enrollmentId: "", sectionId: "" });
const loading = ref(false);
const saving = ref(false);
const errorMessage = ref("");
const notice = ref("");

const permissions = computed(() => authState.user?.permissions || []);
const roles = computed(() => authState.user?.roles || []);
const canManageStudents = computed(() => roles.value.includes("Super Admin") || permissions.value.includes("students.manage"));
const canManageEnrollments = computed(() => roles.value.includes("Super Admin") || permissions.value.includes("enrollments.manage"));
const canReadStudents = computed(() => roles.value.includes("Super Admin")
  || permissions.value.includes("students.read")
  || canManageStudents.value);
const transferSections = computed(() => {
  const enrollment = enrollments.value.find((item) => String(item.id) === String(transferForm.value.enrollmentId));
  if (!enrollment) return [];
  return sections.value.filter((section) => Number(section.gradeId) === Number(enrollment.gradeId)
    && Number(section.academicYearId) === Number(enrollment.academicYearId)
    && section.status !== "Closed");
});

function emptyStudentForm(student = {}) {
  return {
    legalName: student.legalName || "",
    dateOfBirth: student.dateOfBirth || "",
    gender: student.gender || "",
    address: student.address || "",
    admissionDate: student.admissionDate || new Date().toISOString().slice(0, 10),
    status: student.status || "Active",
    academicYearId: "",
    gradeId: "",
    enrollmentType: "New",
  };
}

function emptyEnrollmentForm() {
  return {
    studentId: "",
    academicYearId: "",
    gradeId: "",
    enrollmentType: "Returning",
    enrollmentDate: new Date().toISOString().slice(0, 10),
  };
}

function buildUrl(path, query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== "" && value !== undefined && value !== null) params.set(key, value);
  }
  const suffix = params.toString();
  return `${path}${suffix ? `?${suffix}` : ""}`;
}

async function loadOptions() {
  if (!canManageStudents.value && !canManageEnrollments.value) return;
  const [yearResult, gradeResult, sectionResult] = await Promise.all([
    requestApi("/admission-academic-years"),
    requestApi("/admission-grades"),
    requestApi("/sections?limit=100&offset=0"),
  ]);
  academicYears.value = yearResult.data.academicYears;
  grades.value = gradeResult.data.grades;
  sections.value = sectionResult.data.sections;
}

async function loadStudents() {
  if (!canReadStudents.value) return;
  loading.value = true;
  errorMessage.value = "";
  try {
    const { data } = await requestApi(buildUrl("/students", {
      search: search.value.trim(),
      studentStatus: studentStatus.value,
      gradeId: gradeFilter.value,
      sectionId: sectionFilter.value,
      limit: pagination.value.limit,
      offset: pagination.value.offset,
    }));
    students.value = data.students;
    pagination.value = data.pagination;
  } catch (error) {
    errorMessage.value = error.message || "Unable to load student records.";
  } finally {
    loading.value = false;
  }
}

async function loadEnrollments() {
  loading.value = true;
  errorMessage.value = "";
  try {
    const { data } = await requestApi(buildUrl("/enrollments", {
      search: search.value.trim(),
      gradeId: gradeFilter.value,
      sectionId: sectionFilter.value,
      limit: enrollmentPagination.value.limit,
      offset: enrollmentPagination.value.offset,
    }));
    enrollments.value = data.enrollments;
    enrollmentPagination.value = data.pagination;
  } catch (error) {
    errorMessage.value = error.message || "Unable to load enrollment records.";
  } finally {
    loading.value = false;
  }
}

async function loadActiveTab() {
  if (activeTab.value === "students") await loadStudents();
  else await loadEnrollments();
}

function applyFilters() {
  pagination.value.offset = 0;
  enrollmentPagination.value.offset = 0;
  loadActiveTab();
}

function changePage(direction) {
  const page = activeTab.value === "students" ? pagination.value : enrollmentPagination.value;
  page.offset = Math.max(0, page.offset + direction * page.limit);
  loadActiveTab();
}

function startCreateStudent() {
  selectedStudent.value = null;
  studentForm.value = emptyStudentForm();
  studentFormVisible.value = true;
  enrollmentFormVisible.value = false;
  errorMessage.value = "";
}

async function openStudent(student) {
  errorMessage.value = "";
  try {
    const { data } = await requestApi(`/students/${student.id}`);
    selectedStudent.value = data.student;
    studentForm.value = emptyStudentForm(data.student);
    studentFormVisible.value = false;
  } catch (error) {
    errorMessage.value = error.message || "Unable to load the student record.";
  }
}

function startEditStudent() {
  if (!selectedStudent.value) return;
  studentForm.value = emptyStudentForm(selectedStudent.value);
  studentFormVisible.value = true;
}

async function saveStudent() {
  saving.value = true;
  errorMessage.value = "";
  notice.value = "";
  const payload = {
    legalName: studentForm.value.legalName,
    dateOfBirth: studentForm.value.dateOfBirth,
    gender: studentForm.value.gender || null,
    address: studentForm.value.address || null,
    status: studentForm.value.status,
  };
  if (!selectedStudent.value) {
    payload.admissionDate = studentForm.value.admissionDate;
    if (studentForm.value.academicYearId) {
      payload.academicYearId = Number(studentForm.value.academicYearId);
      payload.gradeId = Number(studentForm.value.gradeId);
      payload.enrollmentType = studentForm.value.enrollmentType;
    }
  }
  try {
    if (selectedStudent.value) {
      await requestApi(`/students/${selectedStudent.value.id}`, { method: "PATCH", body: payload });
      notice.value = "Student record updated.";
    } else {
      const { data } = await requestApi("/students", { method: "POST", body: payload });
      notice.value = `Student registered. Student number: ${data.student.studentNumber}`;
    }
    studentFormVisible.value = false;
    selectedStudent.value = null;
    await loadStudents();
  } catch (error) {
    errorMessage.value = error.message || "Unable to save the student record.";
  } finally {
    saving.value = false;
  }
}

async function createEnrollment() {
  saving.value = true;
  errorMessage.value = "";
  notice.value = "";
  try {
    const { data } = await requestApi("/enrollments", {
      method: "POST",
      body: {
        studentId: Number(enrollmentForm.value.studentId),
        academicYearId: Number(enrollmentForm.value.academicYearId),
        gradeId: Number(enrollmentForm.value.gradeId),
        enrollmentType: enrollmentForm.value.enrollmentType,
        enrollmentDate: enrollmentForm.value.enrollmentDate,
      },
    });
    notice.value = `Enrollment created in Grade ${data.enrollment.gradeNumber}, Section ${data.enrollment.sectionName}.`;
    enrollmentFormVisible.value = false;
    enrollmentForm.value = emptyEnrollmentForm();
    activeTab.value = "enrollments";
    await loadEnrollments();
  } catch (error) {
    errorMessage.value = error.message || "Unable to create the enrollment.";
  } finally {
    saving.value = false;
  }
}

async function transferEnrollment() {
  saving.value = true;
  errorMessage.value = "";
  notice.value = "";
  try {
    await requestApi(`/enrollments/${Number(transferForm.value.enrollmentId)}/transfer-section`, {
      method: "POST",
      body: { sectionId: Number(transferForm.value.sectionId) },
    });
    notice.value = "Section transfer recorded; the previous allocation is retained in history.";
    transferFormVisible.value = false;
    transferForm.value = { enrollmentId: "", sectionId: "" };
    await loadEnrollments();
  } catch (error) {
    errorMessage.value = error.message || "Unable to transfer this enrollment.";
  } finally {
    saving.value = false;
  }
}

function sectionsForGrade(gradeId) {
  return sections.value.filter((section) => (!gradeId || Number(section.gradeId) === Number(gradeId)) && section.status !== "Closed");
}

function changeTransferEnrollment() {
  transferForm.value.sectionId = "";
}

onMounted(async () => {
  try {
    await loadOptions();
  } catch (error) {
    errorMessage.value = error.message || "Unable to load enrollment options.";
  }
  await loadActiveTab();
});
</script>

<template>
  <main class="students-page">
    <header class="page-header">
      <a href="/" class="brand">EduSphere</a>
      <RouterLink to="/">Back to dashboard</RouterLink>
    </header>
    <section class="content">
      <p class="eyebrow">STUDENT RECORDS · ENROLLMENT HISTORY</p>
      <h1>Students and enrollments</h1>
      <p class="description">Permanent student identity is separate from academic-year enrollment. Past enrollments remain in the record.</p>

      <p v-if="notice" class="notice success" role="status">{{ notice }}</p>
      <p v-if="errorMessage" class="notice error" role="alert">{{ errorMessage }}</p>

      <nav class="tabs" aria-label="Student management sections">
        <button type="button" :class="{ selected: activeTab === 'students' }" @click="activeTab = 'students'; loadStudents()">Student records</button>
        <button type="button" :class="{ selected: activeTab === 'enrollments' }" @click="activeTab = 'enrollments'; loadEnrollments()">Enrollments</button>
      </nav>

      <section class="card">
        <header class="card-heading">
          <div>
            <h2>{{ activeTab === "students" ? "Student records" : "Enrollment records" }}</h2>
            <p>{{ activeTab === "students" ? `${pagination.total} student records` : `${enrollmentPagination.total} year-specific enrollments` }}</p>
          </div>
          <div class="actions">
            <button v-if="activeTab === 'students' && canManageStudents" class="primary-button" type="button" @click="startCreateStudent">Register student</button>
            <button v-if="activeTab === 'enrollments' && canManageEnrollments" class="primary-button" type="button" @click="enrollmentFormVisible = !enrollmentFormVisible; enrollmentForm = emptyEnrollmentForm()">Add enrollment</button>
            <button v-if="activeTab === 'enrollments' && canManageEnrollments" class="secondary-button" type="button" @click="transferFormVisible = !transferFormVisible">Transfer section</button>
          </div>
        </header>

        <form class="filters" @submit.prevent="applyFilters">
          <label>
            <span>Search by student name or number</span>
            <input v-model="search" type="search" maxlength="100" />
          </label>
          <label v-if="activeTab === 'students'">
            <span>Student status</span>
            <select v-model="studentStatus">
              <option value="">All statuses</option>
              <option v-for="status in ['Active', 'Transferred', 'Completed', 'Withdrawn']" :key="status" :value="status">{{ status }}</option>
            </select>
          </label>
          <label>
            <span>Grade</span>
            <select v-model="gradeFilter">
              <option value="">All grades</option>
              <option v-for="grade in grades" :key="grade.id" :value="String(grade.id)">Grade {{ grade.gradeNumber }}</option>
            </select>
          </label>
          <label>
            <span>Section</span>
            <select v-model="sectionFilter">
              <option value="">All sections</option>
              <option v-for="section in sectionsForGrade(gradeFilter || undefined)" :key="section.id" :value="String(section.id)">
                Grade {{ section.gradeNumber }} · {{ section.sectionName }} · {{ section.academicYearName }}
              </option>
            </select>
          </label>
          <button type="submit" class="secondary-button">Apply filters</button>
        </form>

        <form v-if="studentFormVisible" class="inline-form" @submit.prevent="saveStudent">
          <h3>{{ selectedStudent ? "Update student record" : "Register a student directly" }}</h3>
          <div class="form-grid">
            <label><span>Legal name</span><input v-model="studentForm.legalName" required maxlength="150" /></label>
            <label><span>Date of birth</span><input v-model="studentForm.dateOfBirth" type="date" required /></label>
            <label><span>Gender</span><input v-model="studentForm.gender" maxlength="20" /></label>
            <label><span>Admission date</span><input v-model="studentForm.admissionDate" type="date" required /></label>
            <label><span>Student status</span>
              <select v-model="studentForm.status">
                <option v-for="status in ['Active', 'Transferred', 'Completed', 'Withdrawn']" :key="status" :value="status">{{ status }}</option>
              </select>
            </label>
            <label v-if="!selectedStudent"><span>Initial academic year <small>(optional)</small></span>
              <select v-model="studentForm.academicYearId">
                <option value="">Register without enrollment</option>
                <option v-for="year in academicYears" :key="year.id" :value="String(year.id)">{{ year.name }}</option>
              </select>
            </label>
            <label v-if="!selectedStudent && studentForm.academicYearId"><span>Initial grade</span>
              <select v-model="studentForm.gradeId" required>
                <option value="" disabled>Select grade</option>
                <option v-for="grade in grades" :key="grade.id" :value="String(grade.id)">Grade {{ grade.gradeNumber }}</option>
              </select>
            </label>
            <label v-if="!selectedStudent && studentForm.academicYearId"><span>Enrollment type</span>
              <select v-model="studentForm.enrollmentType">
                <option v-for="type in ['New', 'Returning', 'Repeated', 'Transfer']" :key="type" :value="type">{{ type }}</option>
              </select>
            </label>
            <label class="wide-field"><span>Address</span><textarea v-model="studentForm.address" rows="2" maxlength="5000"></textarea></label>
          </div>
          <div class="form-actions">
            <button class="primary-button" type="submit" :disabled="saving">{{ saving ? "Saving…" : "Save record" }}</button>
            <button class="secondary-button" type="button" @click="studentFormVisible = false">Cancel</button>
          </div>
        </form>

        <form v-if="enrollmentFormVisible" class="inline-form" @submit.prevent="createEnrollment">
          <h3>Create a year-specific enrollment</h3>
          <div class="form-grid">
            <label><span>Student</span>
              <select v-model="enrollmentForm.studentId" required>
                <option value="" disabled>Select student</option>
                <option v-for="student in students" :key="student.id" :value="String(student.id)">{{ student.studentNumber }} · {{ student.legalName }}</option>
              </select>
            </label>
            <label><span>Academic year</span>
              <select v-model="enrollmentForm.academicYearId" required>
                <option value="" disabled>Select year</option>
                <option v-for="year in academicYears" :key="year.id" :value="String(year.id)">{{ year.name }}</option>
              </select>
            </label>
            <label><span>Grade</span>
              <select v-model="enrollmentForm.gradeId" required>
                <option value="" disabled>Select grade</option>
                <option v-for="grade in grades" :key="grade.id" :value="String(grade.id)">Grade {{ grade.gradeNumber }}</option>
              </select>
            </label>
            <label><span>Enrollment type</span>
              <select v-model="enrollmentForm.enrollmentType">
                <option v-for="type in ['New', 'Returning', 'Repeated', 'Transfer']" :key="type" :value="type">{{ type }}</option>
              </select>
            </label>
            <label><span>Enrollment date</span><input v-model="enrollmentForm.enrollmentDate" type="date" required /></label>
          </div>
          <p class="helper">Section assignment is performed by the backend using confirmed-order round-robin allocation and available capacity.</p>
          <div class="form-actions"><button class="primary-button" type="submit" :disabled="saving">Create enrollment</button><button class="secondary-button" type="button" @click="enrollmentFormVisible = false">Cancel</button></div>
        </form>

        <form v-if="transferFormVisible" class="inline-form" @submit.prevent="transferEnrollment">
          <h3>Transfer an active enrollment to another section</h3>
          <div class="form-grid">
            <label><span>Enrollment</span>
              <select v-model="transferForm.enrollmentId" required @change="changeTransferEnrollment">
                <option value="" disabled>Select enrollment</option>
                <option v-for="enrollment in enrollments.filter((item) => ['Active', 'Repeated'].includes(item.status))" :key="enrollment.id" :value="String(enrollment.id)">
                  {{ enrollment.studentNumber }} · Grade {{ enrollment.gradeNumber }} {{ enrollment.sectionName }} · {{ enrollment.academicYearName }}
                </option>
              </select>
            </label>
            <label><span>Target section</span>
              <select v-model="transferForm.sectionId" required>
                <option value="" disabled>{{ transferForm.enrollmentId ? "Select compatible section" : "Select an enrollment first" }}</option>
                <option v-for="section in transferSections" :key="section.id" :value="String(section.id)">
                  Grade {{ section.gradeNumber }} · {{ section.sectionName }} · {{ section.academicYearName }}
                </option>
              </select>
            </label>
          </div>
          <div class="form-actions"><button class="primary-button" type="submit" :disabled="saving">Record transfer</button><button class="secondary-button" type="button" @click="transferFormVisible = false">Cancel</button></div>
        </form>

        <section v-if="selectedStudent && !studentFormVisible" class="student-detail">
          <header><div><h3>{{ selectedStudent.legalName }}</h3><p>{{ selectedStudent.studentNumber }} · {{ selectedStudent.status }}</p></div><button v-if="canManageStudents" class="text-button" type="button" @click="startEditStudent">Edit record</button></header>
          <h4>Enrollment history</h4>
          <div class="table-wrap">
            <table><thead><tr><th>Academic year</th><th>Grade</th><th>Section</th><th>Type</th><th>Status</th><th>Allocation order</th></tr></thead>
              <tbody>
                <tr v-for="item in selectedStudent.enrollments" :key="item.id">
                  <td>{{ item.academicYearName }}</td><td>Grade {{ item.gradeNumber }}</td><td>{{ item.sectionName }}</td><td>{{ item.enrollmentType }}</td><td>{{ item.status }}</td><td>{{ item.allocationOrder }}</td>
                </tr>
                <tr v-if="!selectedStudent.enrollments?.length"><td colspan="6">No enrollments are recorded.</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <div class="table-wrap">
          <table v-if="activeTab === 'students'">
            <thead><tr><th>Student number</th><th>Name</th><th>Status</th><th>Current grade</th><th>Section</th><th v-if="canReadStudents">Actions</th></tr></thead>
            <tbody>
              <tr v-if="loading"><td colspan="6">Loading student records…</td></tr>
              <tr v-else-if="!students.length"><td colspan="6">No students found.</td></tr>
              <tr v-for="student in students" v-else :key="`${student.id}-${student.enrollmentId || 0}`">
                <td>{{ student.studentNumber }}</td><td>{{ student.legalName }}</td><td>{{ student.status }}</td>
                <td>{{ student.gradeNumber ? `Grade ${student.gradeNumber}` : "—" }}</td><td>{{ student.sectionName || "—" }}</td>
                <td><button class="text-button" type="button" @click="openStudent(student)">View history</button></td>
              </tr>
            </tbody>
          </table>
          <table v-else>
            <thead><tr><th>Student number</th><th>Student</th><th>Academic year</th><th>Grade</th><th>Section</th><th>Type</th><th>Status</th><th>Order</th></tr></thead>
            <tbody>
              <tr v-if="loading"><td colspan="8">Loading enrollments…</td></tr>
              <tr v-else-if="!enrollments.length"><td colspan="8">No enrollments found.</td></tr>
              <tr v-for="enrollment in enrollments" v-else :key="enrollment.id">
                <td>{{ enrollment.studentNumber }}</td><td>{{ enrollment.studentName }}</td><td>{{ enrollment.academicYearName }}</td>
                <td>Grade {{ enrollment.gradeNumber }}</td><td>{{ enrollment.sectionName }}</td><td>{{ enrollment.enrollmentType }}</td><td>{{ enrollment.status }}</td><td>{{ enrollment.allocationOrder }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <footer class="pagination">
          <span>{{ activeTab === "students" ? pagination.total : enrollmentPagination.total }} records</span>
          <div>
            <button type="button" :disabled="loading || (activeTab === 'students' ? pagination.offset : enrollmentPagination.offset) === 0" @click="changePage(-1)">Previous</button>
            <button type="button" :disabled="loading || (activeTab === 'students' ? pagination.offset + pagination.limit >= pagination.total : enrollmentPagination.offset + enrollmentPagination.limit >= enrollmentPagination.total)" @click="changePage(1)">Next</button>
          </div>
        </footer>
      </section>
    </section>
  </main>
</template>

<style scoped>
.students-page { min-height: 100vh; color: #263248; background: #f5f7fb; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
.page-header { display: flex; max-width: 1280px; align-items: center; justify-content: space-between; margin: auto; padding: 21px 28px; }
.page-header a { color: #5366bb; font-size: 12px; font-weight: 650; text-decoration: none; }
.page-header .brand { color: #293a70; font-size: 19px; font-weight: 800; }
.content { max-width: 1280px; margin: auto; padding: 18px 28px 56px; }
.eyebrow { margin: 0 0 6px; color: #6277d3; font-size: 10px; font-weight: 800; letter-spacing: .12em; }
h1 { margin: 0 0 7px; color: #29354d; font-size: clamp(24px, 3vw, 33px); }
.description { margin: 0 0 20px; color: #778297; font-size: 13px; }
.card { overflow: hidden; border: 1px solid #e6eaf1; border-radius: 11px; background: white; box-shadow: 0 12px 30px #26324808; }
.tabs { display: flex; gap: 7px; margin-bottom: 12px; }
.tabs button,.secondary-button,.pagination button { border: 1px solid #e1e6ef; border-radius: 7px; padding: 9px 13px; color: #52617a; background: white; font-size: 12px; cursor: pointer; }
.tabs button.selected { border-color: #536bd5; color: white; background: #536bd5; }
.card-heading { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 20px; border-bottom: 1px solid #edf0f5; }
.card-heading h2 { margin: 0 0 5px; font-size: 16px; }
.card-heading p { margin: 0; color: #8791a3; font-size: 11px; }
.actions,.form-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.primary-button { border: 0; border-radius: 7px; padding: 10px 13px; color: white; background: #536bd5; font-size: 12px; font-weight: 700; cursor: pointer; }
.primary-button:disabled { opacity: .6; cursor: wait; }
.filters { display: flex; flex-wrap: wrap; align-items: end; gap: 11px; padding: 14px 20px; border-bottom: 1px solid #edf0f5; }
.filters label,.form-grid label { display: grid; min-width: 140px; flex: 1; gap: 6px; color: #59667d; font-size: 11px; font-weight: 650; }
.filters input,.filters select,.form-grid input,.form-grid select,.form-grid textarea { width: 100%; min-width: 0; border: 1px solid #dfe4ed; border-radius: 6px; padding: 9px 10px; color: #2c374d; background: white; font: inherit; font-size: 12px; }
.inline-form { margin: 16px 20px; border: 1px solid #e3e8f1; border-radius: 8px; padding: 16px; background: #f9faff; }
.inline-form h3,.student-detail h3 { margin: 0 0 13px; font-size: 14px; }
.form-grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(180px,1fr)); gap: 12px; }
.form-grid small { color: #8791a3; font-weight: 400; }
.wide-field { grid-column: 1 / -1; }
.helper { color: #78839a; font-size: 11px; line-height: 1.5; }
.form-actions { margin-top: 13px; }
.student-detail { margin: 16px 20px; border: 1px solid #e6eaf1; border-radius: 8px; padding: 15px; }
.student-detail header { display: flex; align-items: center; justify-content: space-between; }
.student-detail header p { margin: 0 0 12px; color: #7d8798; font-size: 11px; }
.student-detail h4 { margin: 15px 0 8px; font-size: 12px; }
.text-button { border: 0; color: #536bd5; background: transparent; font-size: 11px; font-weight: 700; cursor: pointer; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; text-align: left; }
th { padding: 11px 13px; color: #828c9d; background: #fafbfc; font-size: 10px; font-weight: 750; white-space: nowrap; }
td { padding: 12px 13px; border-top: 1px solid #eff1f5; color: #4a566c; font-size: 11px; white-space: nowrap; }
.pagination { display: flex; align-items: center; justify-content: space-between; padding: 13px 18px; border-top: 1px solid #edf0f5; color: #7d8798; font-size: 11px; }
.pagination div { display: flex; gap: 7px; }
.pagination button { padding: 7px 10px; font-size: 11px; }
.pagination button:disabled { opacity: .45; cursor: not-allowed; }
.notice { margin: 12px 0; border-radius: 6px; padding: 10px 12px; font-size: 12px; }
.notice.success { color: #1d7652; background: #eaf8f1; }
.notice.error { color: #a63840; background: #fff0f0; }
@media (max-width: 650px) { .page-header,.content { padding-right: 16px; padding-left: 16px; } .card-heading { align-items: flex-start; flex-direction: column; } .filters label { min-width: 100%; } .inline-form,.student-detail { margin-right: 12px; margin-left: 12px; } }
</style>
