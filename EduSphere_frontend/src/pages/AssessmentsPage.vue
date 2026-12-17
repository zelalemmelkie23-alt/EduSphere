<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { requestApi } from "../services/api/client";
import { authState } from "../services/auth";

const router = useRouter();
const permissions = computed(() => authState.user?.permissions || []);
const roles = computed(() => authState.user?.roles || []);
const isSuperAdmin = computed(() => roles.value.includes("Super Admin"));
const canReview = computed(() => isSuperAdmin.value || permissions.value.includes("results.review"));
const canPublish = computed(() => isSuperAdmin.value || permissions.value.includes("results.publish"));
const canTeach = computed(() => isSuperAdmin.value || permissions.value.includes("assessments.read"));
const isStudent = computed(() => roles.value.includes("Student"));
const tabs = computed(() => {
  const allowed = [];
  if (canReview.value) allowed.push({ id: "schemes", label: "Grading schemes" });
  if (canTeach.value) {
    allowed.push({ id: "assessments", label: "Assessments" });
    allowed.push({ id: "marks", label: "Mark entry" });
  }
  if (canReview.value || canPublish.value) allowed.push({ id: "review", label: "Review & publish" });
  if (isStudent.value) allowed.push({ id: "student-results", label: "My report card" });
  return allowed;
});
const activeTab = ref("");
const activeConfig = computed(() => tabs.value.find((tab) => tab.id === activeTab.value) || tabs.value[0]);
const noAccess = computed(() => tabs.value.length === 0);

const schemes = ref([]);
const categories = ref([]);
const assignments = ref([]);
const assessments = ref([]);
const marks = ref([]);
const results = ref([]);
const selectedHistory = ref(null);
const years = ref([]);
const grades = ref([]);
const subjects = ref([]);
const terms = ref([]);
const selectedSchemeId = ref("");
const selectedAssessmentId = ref("");
const search = ref("");
const statusFilter = ref("");
const pagination = ref({ total: 0, limit: 20, offset: 0 });
const loading = ref(false);
const saving = ref(false);
const errorMessage = ref("");
const notice = ref("");
const schemeFormVisible = ref(false);
const categoryFormVisible = ref(false);
const assessmentFormVisible = ref(false);
const editingCategoryId = ref(null);
const schemeForm = ref({ name: "", academicYearId: "", gradeId: "", subjectId: "", termId: "" });
const categoryForm = ref({ name: "", weightPercentage: "", isActive: "true" });
const assessmentForm = ref({ teacherAssignmentId: "", gradingSchemeId: "", categoryId: "", title: "", maxScore: "", assessmentDate: "" });
const correctionReason = ref("");

const selectedScheme = computed(() => schemes.value.find((item) => String(item.id) === String(selectedSchemeId.value)) || null);
const selectedAssessment = computed(() => assessments.value.find((item) => String(item.id) === String(selectedAssessmentId.value)) || null);
const canEditMarks = computed(() => marks.value.some(canEditMark));
const publishedCorrection = computed(() => marks.value.some((mark) => mark.resultStatus === "Published"));
const eligibleTerms = computed(() => terms.value.filter((term) =>
  String(term.academicYearId) === String(schemeForm.value.academicYearId) && term.status !== "Closed"));
const eligibleSchemes = computed(() => {
  const assignment = assignments.value.find((item) => String(item.id) === String(assessmentForm.value.teacherAssignmentId));
  if (!assignment) return [];
  return schemes.value.filter((scheme) => scheme.status === "Active"
    && Number(scheme.academicYearId) === Number(assignment.academicYearId)
    && Number(scheme.gradeId) === Number(assignment.gradeId)
    && Number(scheme.subjectId) === Number(assignment.subjectId));
});
const activeWeightTotal = computed(() => categories.value
  .filter((category) => Boolean(category.isActive))
  .reduce((sum, category) => sum + Math.round(Number(category.weightPercentage) * 100), 0) / 100);
const selectedTerm = computed(() => terms.value.find((term) => Number(term.id) === Number(selectedScheme.value?.termId)));
const studentName = computed(() => results.value[0]?.studentName || authState.user?.fullName || "Student");
const studentNumber = computed(() => results.value[0]?.studentNumber || "");

function buildUrl(path, query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== "" && value !== undefined && value !== null) params.set(key, value);
  }
  const suffix = params.toString();
  return `${path}${suffix ? `?${suffix}` : ""}`;
}

function queryForList() {
  return {
    search: search.value.trim(),
    limit: pagination.value.limit,
    offset: pagination.value.offset,
    ...(statusFilter.value ? { status: statusFilter.value } : {}),
  };
}

function canEditMark(mark) {
  return !["Submitted", "Approved"].includes(mark.resultStatus);
}

async function loadOptions() {
  const requests = [];
  if (canTeach.value) {
    requests.push(
      requestApi("/assessment-assignments?limit=100&offset=0").then(({ data }) => { assignments.value = data.teacherAssignments; }),
      requestApi("/assessments?limit=100&offset=0").then(({ data }) => { assessments.value = data.assessments; })
    );
    if (!canReview.value) {
      requests.push(requestApi("/grading-schemes?limit=100&offset=0").then(({ data }) => { schemes.value = data.gradingSchemes; }));
    }
  }
  if (canReview.value) {
    requests.push(
      requestApi("/academic-years?limit=100&offset=0").then(({ data }) => { years.value = data.academicYears; }),
      requestApi("/grades?limit=100&offset=0").then(({ data }) => { grades.value = data.grades; }),
      requestApi("/subjects?limit=100&offset=0").then(({ data }) => { subjects.value = data.subjects; }),
      requestApi("/terms?limit=100&offset=0").then(({ data }) => { terms.value = data.terms; })
    );
  }
  await Promise.all(requests);
}

async function loadSchemes() {
  const { data } = await requestApi(buildUrl("/grading-schemes", queryForList()));
  schemes.value = data.gradingSchemes;
  pagination.value = data.pagination;
  if (!schemes.value.some((scheme) => String(scheme.id) === String(selectedSchemeId.value))) {
    selectedSchemeId.value = schemes.value[0] ? String(schemes.value[0].id) : "";
  }
  await loadCategories();
}

async function loadCategories() {
  categoryFormVisible.value = false;
  editingCategoryId.value = null;
  categories.value = [];
  if (!selectedSchemeId.value) return;
  const { data } = await requestApi(`/grading-schemes/${selectedSchemeId.value}/categories`);
  categories.value = data.categories;
}

async function loadAssessments() {
  const { data } = await requestApi(buildUrl("/assessments", queryForList()));
  assessments.value = data.assessments;
  pagination.value = data.pagination;
  if (!assessments.value.some((assessment) => String(assessment.id) === String(selectedAssessmentId.value))) {
    selectedAssessmentId.value = assessments.value[0] ? String(assessments.value[0].id) : "";
  }
}

async function loadAssessmentMarks() {
  marks.value = [];
  if (!selectedAssessmentId.value) return;
  const { data } = await requestApi(`/assessments/${selectedAssessmentId.value}/marks`);
  marks.value = data.marks.map((mark) => ({
    ...mark,
    score: mark.score ?? "",
    originalScore: mark.score ?? "",
  }));
}

async function loadResults(student = false) {
  const path = student ? "/student/results" : "/results";
  const { data } = await requestApi(buildUrl(path, queryForList()));
  results.value = data.results;
  pagination.value = data.pagination;
}

async function loadActiveTab() {
  if (!activeConfig.value) return;
  loading.value = true;
  errorMessage.value = "";
  try {
    if (activeTab.value === "schemes") await loadSchemes();
    else if (activeTab.value === "assessments") await loadAssessments();
    else if (activeTab.value === "marks") {
      await loadAssessments();
      await loadAssessmentMarks();
    } else if (activeTab.value === "review") await loadResults();
    else if (activeTab.value === "student-results") await loadResults(true);
  } catch (error) {
    errorMessage.value = error.message || "Unable to load assessment records.";
  } finally {
    loading.value = false;
  }
}

function applyFilters() {
  pagination.value.offset = 0;
  loadActiveTab();
}

function changePage(direction) {
  pagination.value.offset = Math.max(0, pagination.value.offset + direction * pagination.value.limit);
  loadActiveTab();
}

function resetNotices() {
  errorMessage.value = "";
  notice.value = "";
}

async function createScheme() {
  if (!window.confirm("Create this draft grading scheme?")) return;
  saving.value = true;
  resetNotices();
  try {
    const { data } = await requestApi("/grading-schemes", {
      method: "POST",
      body: {
        name: schemeForm.value.name.trim(),
        academicYearId: Number(schemeForm.value.academicYearId),
        gradeId: Number(schemeForm.value.gradeId),
        subjectId: Number(schemeForm.value.subjectId),
        termId: Number(schemeForm.value.termId),
      },
    });
    schemeFormVisible.value = false;
    schemeForm.value = { name: "", academicYearId: "", gradeId: "", subjectId: "", termId: "" };
    selectedSchemeId.value = String(data.gradingScheme.id);
    notice.value = "Draft grading scheme created. Add categories whose active weights total 100% before activating it.";
    await loadSchemes();
  } catch (error) {
    errorMessage.value = error.message || "Unable to create the grading scheme.";
  } finally {
    saving.value = false;
  }
}

async function saveCategory() {
  if (!selectedSchemeId.value) return;
  if (!window.confirm("Save this assessment category?")) return;
  saving.value = true;
  resetNotices();
  try {
    const categoryPayload = {
      name: categoryForm.value.name.trim(),
      weightPercentage: categoryForm.value.weightPercentage,
      isActive: categoryForm.value.isActive === "true",
    };
    const path = editingCategoryId.value
      ? `/assessment-categories/${editingCategoryId.value}`
      : `/grading-schemes/${selectedSchemeId.value}/categories`;
    await requestApi(path, {
      method: editingCategoryId.value ? "PATCH" : "POST",
      body: categoryPayload,
    });
    categoryFormVisible.value = false;
    editingCategoryId.value = null;
    categoryForm.value = { name: "", weightPercentage: "", isActive: "true" };
    notice.value = "Assessment category saved.";
    await loadCategories();
  } catch (error) {
    errorMessage.value = error.message || "Unable to save the category.";
  } finally {
    saving.value = false;
  }
}

function editCategory(category) {
  editingCategoryId.value = category.id;
  categoryForm.value = {
    name: category.name,
    weightPercentage: String(category.weightPercentage),
    isActive: String(Boolean(category.isActive)),
  };
  categoryFormVisible.value = true;
}

function startCategoryCreate() {
  editingCategoryId.value = null;
  categoryForm.value = { name: "", weightPercentage: "", isActive: "true" };
  categoryFormVisible.value = true;
}

function cancelCategoryEdit() {
  categoryFormVisible.value = false;
  editingCategoryId.value = null;
  categoryForm.value = { name: "", weightPercentage: "", isActive: "true" };
}

async function changeSchemeStatus(scheme, status) {
  if (!window.confirm(`${status === "Active" ? "Activate" : "Archive"} this grading scheme?`)) return;
  saving.value = true;
  resetNotices();
  try {
    await requestApi(`/grading-schemes/${scheme.id}`, { method: "PATCH", body: { status } });
    notice.value = `Grading scheme ${status.toLowerCase()}.`;
    await loadOptions();
    await loadSchemes();
  } catch (error) {
    errorMessage.value = error.message || "Unable to update the grading scheme.";
  } finally {
    saving.value = false;
  }
}

async function loadCategoriesForAssessment() {
  assessmentForm.value.categoryId = "";
  const scheme = eligibleSchemes.value.find((item) => String(item.id) === String(assessmentForm.value.gradingSchemeId));
  categories.value = [];
  if (!scheme) return;
  try {
    const { data } = await requestApi(`/grading-schemes/${scheme.id}/categories`);
    categories.value = data.categories.filter((category) => category.isActive);
  } catch (error) {
    errorMessage.value = error.message || "Unable to load categories.";
  }
}

async function createAssessment() {
  if (!window.confirm("Create this assessment?")) return;
  const scheme = eligibleSchemes.value.find((item) => String(item.id) === String(assessmentForm.value.gradingSchemeId));
  if (!scheme) {
    errorMessage.value = "Select a grading scheme that matches the assignment.";
    return;
  }
  saving.value = true;
  resetNotices();
  try {
    const { data } = await requestApi("/assessments", {
      method: "POST",
      body: {
        teacherAssignmentId: Number(assessmentForm.value.teacherAssignmentId),
        categoryId: Number(assessmentForm.value.categoryId),
        termId: Number(scheme.termId),
        title: assessmentForm.value.title.trim(),
        maxScore: assessmentForm.value.maxScore,
        assessmentDate: assessmentForm.value.assessmentDate || null,
      },
    });
    assessmentFormVisible.value = false;
    selectedAssessmentId.value = String(data.assessment.id);
    assessmentForm.value = { teacherAssignmentId: "", gradingSchemeId: "", categoryId: "", title: "", maxScore: "", assessmentDate: "" };
    notice.value = "Assessment created.";
    await loadAssessments();
  } catch (error) {
    errorMessage.value = error.message || "Unable to create the assessment.";
  } finally {
    saving.value = false;
  }
}

async function saveMarks() {
  const scores = marks.value
    .filter((mark) => canEditMark(mark)
      && mark.score !== "" && mark.score !== null && mark.score !== undefined
      && (mark.originalScore === "" || Math.round(Number(mark.score) * 100) !== Math.round(Number(mark.originalScore) * 100)))
    .map((mark) => ({ enrollmentId: Number(mark.enrollmentId), score: String(mark.score) }));
  if (!scores.length) {
    errorMessage.value = "Change at least one mark before saving.";
    return;
  }
  if (!window.confirm(`Save ${scores.length} mark${scores.length === 1 ? "" : "s"}?`)) return;
  saving.value = true;
  resetNotices();
  try {
    await requestApi(`/assessments/${selectedAssessmentId.value}/marks`, {
      method: "PUT",
      body: { marks: scores, reason: correctionReason.value.trim() || undefined },
    });
    notice.value = "Marks saved. Each score is recorded with its entering/updating account.";
    await loadAssessmentMarks();
  } catch (error) {
    errorMessage.value = error.message || "Unable to save marks.";
  } finally {
    saving.value = false;
  }
}

async function submitResults() {
  if (!selectedAssessment.value) return;
  const { teacherAssignmentId, termId } = selectedAssessment.value;
  if (!window.confirm("Submit all results for this assignment and term for review? Incomplete mark sets will be rejected.")) return;
  saving.value = true;
  resetNotices();
  try {
    const { data } = await requestApi(`/teacher-assignments/${teacherAssignmentId}/terms/${termId}/submit`, { method: "POST" });
    notice.value = `${data.results.length} result${data.results.length === 1 ? "" : "s"} submitted for review.`;
    await loadAssessmentMarks();
  } catch (error) {
    errorMessage.value = submissionError(error);
  } finally {
    saving.value = false;
  }
}

async function reviewResult(result, action) {
  let reason;
  if (action === "return") {
    reason = window.prompt("Enter the reason for returning this result:");
    if (!reason || !reason.trim()) return;
  } else if (!window.confirm("Approve this result for publication?")) {
    return;
  }
  saving.value = true;
  resetNotices();
  try {
    await requestApi(`/results/${result.id}/${action}`, {
      method: "POST",
      body: reason ? { reason: reason.trim() } : {},
    });
    notice.value = action === "return" ? "Result returned for correction." : "Result approved. It is not yet visible to students.";
    await loadResults();
  } catch (error) {
    errorMessage.value = error.message || "Unable to update the result.";
  } finally {
    saving.value = false;
  }
}

async function publishResult(result) {
  if (!window.confirm("Publish this approved result to the student?")) return;
  saving.value = true;
  resetNotices();
  try {
    await requestApi(`/results/${result.id}/publish`, { method: "POST", body: {} });
    notice.value = "Result published and visible in the student's report card.";
    await loadResults();
  } catch (error) {
    errorMessage.value = error.message || "Unable to publish the result.";
  } finally {
    saving.value = false;
  }
}

async function loadResultHistory(result) {
  resetNotices();
  try {
    const { data } = await requestApi(`/results/${result.id}/history`);
    selectedHistory.value = data.history;
  } catch (error) {
    errorMessage.value = error.message || "Unable to load result history.";
  }
}

function displayPercentage(value) {
  if (value === null || value === undefined) return "Not calculated";
  return String(value).replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
}

function submissionError(error) {
  if (error.code !== "RESULTS_INCOMPLETE" || !Array.isArray(error.details?.missing)) {
    return error.message || "Unable to submit results.";
  }
  const missingIds = new Set(error.details.missing.map((item) => String(item.enrollmentId)));
  const names = marks.value
    .filter((mark) => missingIds.has(String(mark.enrollmentId)))
    .map((mark) => mark.studentName);
  return names.length ? `${error.message} Missing marks: ${names.join(", ")}.` : error.message;
}

function formatWeight(value) {
  return `${Number(value).toFixed(2)}%`;
}

function printReportCard() {
  window.print();
}

watch(() => schemeForm.value.academicYearId, () => {
  if (!eligibleTerms.value.some((term) => String(term.id) === String(schemeForm.value.termId))) {
    schemeForm.value.termId = "";
  }
});

watch(activeTab, () => {
  search.value = "";
  statusFilter.value = activeTab.value === "review" ? "Submitted" : "";
  pagination.value.offset = 0;
  loadActiveTab();
});

onMounted(async () => {
  if (!tabs.value.length) return;
  activeTab.value = tabs.value[0].id;
  try {
    await loadOptions();
  } catch (error) {
    errorMessage.value = error.message || "Unable to load configuration data.";
  }
});
</script>

<template>
  <main class="assessment-page">
    <header class="top-header">
      <a href="/" class="brand" @click.prevent="router.push('/dashboard')">EduSphere</a>
      <button class="secondary-button" type="button" @click="router.push('/dashboard')">Back to dashboard</button>
    </header>

    <section class="content">
      <div class="page-title">
        <p class="eyebrow">EDUSPHERE · GRADES 9–12</p>
        <h1>Assessments & results</h1>
        <p>Create assessments, enter marks, submit results for approval, and view published report cards.</p>
      </div>

      <p v-if="noAccess" class="notice error" role="alert">Your account is not authorized to access assessment or result records.</p>
      <template v-else>
        <nav class="tabs" aria-label="Assessment sections">
          <button v-for="tab in tabs" :key="tab.id" type="button" :class="{ selected: activeTab === tab.id }" @click="activeTab = tab.id">
            {{ tab.label }}
          </button>
        </nav>

        <p v-if="errorMessage" class="notice error" role="alert">{{ errorMessage }}</p>
        <p v-if="notice" class="notice success" role="status">{{ notice }}</p>

        <section v-if="activeTab === 'schemes'" class="panel">
          <header class="panel-heading">
            <div><h2>Grading schemes</h2><p>Each scheme applies to an academic year, grade, term, and subject.</p></div>
            <button class="primary-button" type="button" @click="schemeFormVisible = !schemeFormVisible">Create scheme</button>
          </header>
          <form v-if="schemeFormVisible" class="form-grid" @submit.prevent="createScheme">
            <label>Scheme name<input v-model="schemeForm.name" required maxlength="100" /></label>
            <label>Academic year<select v-model="schemeForm.academicYearId" required><option value="" disabled>Select year</option><option v-for="year in years" :key="year.id" :value="String(year.id)">{{ year.name }}</option></select></label>
            <label>Grade<select v-model="schemeForm.gradeId" required><option value="" disabled>Select grade</option><option v-for="grade in grades" :key="grade.id" :value="String(grade.id)">Grade {{ grade.gradeNumber }}</option></select></label>
            <label>Subject<select v-model="schemeForm.subjectId" required><option value="" disabled>Select subject</option><option v-for="subject in subjects.filter((item) => item.isActive)" :key="subject.id" :value="String(subject.id)">{{ subject.subjectCode }} · {{ subject.nameEn }}</option></select></label>
            <label>Term<select v-model="schemeForm.termId" required :disabled="!schemeForm.academicYearId"><option value="" disabled>Select term</option><option v-for="term in eligibleTerms" :key="term.id" :value="String(term.id)">{{ term.name }}</option></select></label>
            <div class="form-actions"><button class="primary-button" :disabled="saving">Save draft</button><button class="secondary-button" type="button" @click="schemeFormVisible = false">Cancel</button></div>
          </form>

          <form class="toolbar" @submit.prevent="applyFilters">
            <label>Search schemes<input v-model="search" type="search" maxlength="100" placeholder="Search name or subject" /></label>
            <label>Status<select v-model="statusFilter"><option value="">All statuses</option><option>Draft</option><option>Active</option><option>Archived</option></select></label>
            <button class="secondary-button">Search</button>
          </form>
          <div class="table-wrap">
            <table><thead><tr><th>Scheme</th><th>Year</th><th>Grade</th><th>Term</th><th>Subject</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                <tr v-if="loading"><td colspan="7">Loading schemes…</td></tr>
                <tr v-else-if="!schemes.length"><td colspan="7">No grading schemes found.</td></tr>
                <tr v-for="scheme in schemes" v-else :key="scheme.id" :class="{ activeRow: String(selectedSchemeId) === String(scheme.id) }">
                  <td>{{ scheme.name }}</td><td>{{ scheme.academicYearName }}</td><td>{{ scheme.gradeNumber }}</td><td>{{ scheme.termName }}</td><td>{{ scheme.subjectName }}</td><td><span class="status">{{ scheme.status }}</span></td>
                  <td><button class="text-button" type="button" @click="selectedSchemeId = String(scheme.id); loadCategories()">Categories</button>
                    <button v-if="scheme.status === 'Draft'" class="text-button" type="button" :disabled="String(selectedSchemeId) !== String(scheme.id) || activeWeightTotal !== 100" @click="changeSchemeStatus(scheme, 'Active')">Activate</button>
                    <button v-if="scheme.status === 'Active'" class="text-button" type="button" @click="changeSchemeStatus(scheme, 'Archived')">Archive</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <section v-if="selectedScheme" class="category-section">
            <div class="section-title"><div><h3>Categories · {{ selectedScheme.name }}</h3><p>Only active categories contribute; their weights must equal 100% before activation.</p></div>
              <button v-if="selectedScheme.status === 'Draft'" class="secondary-button" type="button" @click="startCategoryCreate">Add category</button>
            </div>
            <p class="weight-total" :class="{ invalid: activeWeightTotal !== 100 }">Active weight total: {{ activeWeightTotal.toFixed(2) }}%</p>
            <form v-if="categoryFormVisible && selectedScheme.status === 'Draft'" class="form-grid compact" @submit.prevent="saveCategory">
              <h4>{{ editingCategoryId ? "Edit category" : "Add category" }}</h4>
              <label>Category name<input v-model="categoryForm.name" required maxlength="100" /></label>
              <label>Weight (%)<input v-model="categoryForm.weightPercentage" type="number" min="0.01" max="100" step="0.01" required /></label>
              <label>Active<select v-model="categoryForm.isActive"><option value="true">Yes</option><option value="false">No</option></select></label>
              <div class="form-actions"><button class="primary-button" :disabled="saving">Save category</button><button class="secondary-button" type="button" @click="cancelCategoryEdit">Cancel</button></div>
            </form>
            <div class="table-wrap"><table><thead><tr><th>Category</th><th>Weight</th><th>Active</th><th v-if="selectedScheme.status === 'Draft'">Action</th></tr></thead>
              <tbody><tr v-if="!categories.length"><td :colspan="selectedScheme.status === 'Draft' ? 4 : 3">No categories configured.</td></tr>
                <tr v-for="category in categories" :key="category.id"><td>{{ category.name }}</td><td>{{ formatWeight(category.weightPercentage) }}</td><td>{{ category.isActive ? "Yes" : "No" }}</td><td v-if="selectedScheme.status === 'Draft'"><button class="text-button" type="button" @click="editCategory(category)">Edit</button></td></tr>
              </tbody>
            </table></div>
          </section>
        </section>

        <section v-else-if="activeTab === 'assessments'" class="panel">
          <header class="panel-heading"><div><h2>Assessments</h2><p>Assessments are limited to your assigned subject, section, year, and term.</p></div>
            <button class="primary-button" type="button" @click="assessmentFormVisible = !assessmentFormVisible">Create assessment</button>
          </header>
          <form v-if="assessmentFormVisible" class="form-grid" @submit.prevent="createAssessment">
            <label>Teaching assignment<select v-model="assessmentForm.teacherAssignmentId" required @change="assessmentForm.gradingSchemeId = ''; categories = []"><option value="" disabled>Select assignment</option><option v-for="assignment in assignments" :key="assignment.id" :value="String(assignment.id)">{{ assignment.subjectName }} · Grade {{ assignment.gradeNumber }} {{ assignment.sectionName }} · {{ assignment.academicYearName }}</option></select></label>
            <label>Grading scheme<select v-model="assessmentForm.gradingSchemeId" required :disabled="!assessmentForm.teacherAssignmentId" @change="loadCategoriesForAssessment"><option value="" disabled>Select scheme</option><option v-for="scheme in eligibleSchemes" :key="scheme.id" :value="String(scheme.id)">{{ scheme.name }} · {{ scheme.termName }}</option></select></label>
            <label>Category<select v-model="assessmentForm.categoryId" required :disabled="!categories.length"><option value="" disabled>Select category</option><option v-for="category in categories" :key="category.id" :value="String(category.id)">{{ category.name }} · {{ formatWeight(category.weightPercentage) }}</option></select></label>
            <label>Title<input v-model="assessmentForm.title" required maxlength="150" /></label>
            <label>Maximum score<input v-model="assessmentForm.maxScore" type="number" min="0.01" max="99999.99" step="0.01" required /></label>
            <label>Assessment date<input v-model="assessmentForm.assessmentDate" type="date" /></label>
            <div class="form-actions"><button class="primary-button" :disabled="saving">Save assessment</button><button class="secondary-button" type="button" @click="assessmentFormVisible = false">Cancel</button></div>
          </form>
          <form class="toolbar" @submit.prevent="applyFilters">
            <label>Search<input v-model="search" type="search" maxlength="100" placeholder="Title, teacher, subject" /></label>
            <button class="secondary-button">Search</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Assessment</th><th>Category</th><th>Subject</th><th>Grade / section</th><th>Term</th><th>Maximum</th><th>Date</th></tr></thead>
            <tbody><tr v-if="loading"><td colspan="7">Loading assessments…</td></tr><tr v-else-if="!assessments.length"><td colspan="7">No assessments found.</td></tr>
              <tr v-for="item in assessments" v-else :key="item.id"><td>{{ item.title }}</td><td>{{ item.categoryName }}</td><td>{{ item.subjectName }}</td><td>{{ item.gradeNumber }} / {{ item.sectionName }}</td><td>{{ item.termName }}</td><td>{{ item.maxScore }}</td><td>{{ item.assessmentDate || "—" }}</td></tr>
            </tbody>
          </table></div>
        </section>

        <section v-else-if="activeTab === 'marks'" class="panel">
          <header class="panel-heading"><div><h2>Mark entry</h2><p>Enter scores from zero to the selected assessment maximum. Empty marks remain incomplete.</p></div></header>
          <div class="toolbar">
            <label>Assessment<select v-model="selectedAssessmentId" @change="loadAssessmentMarks"><option value="" disabled>Select assessment</option><option v-for="item in assessments" :key="item.id" :value="String(item.id)">{{ item.title }} · {{ item.subjectName }} · Grade {{ item.gradeNumber }} {{ item.sectionName }} · max {{ item.maxScore }}</option></select></label>
          </div>
          <div v-if="selectedAssessment" class="toolbar">
            <label>Correction reason (required for published-result corrections)<input v-model="correctionReason" maxlength="1000" :required="publishedCorrection" /></label>
            <button class="primary-button" type="button" :disabled="saving || !canEditMarks" @click="saveMarks">Save marks</button>
            <button class="secondary-button" type="button" :disabled="saving" @click="submitResults">Submit results for review</button>
          </div>
          <div class="table-wrap"><table><thead><tr><th>Student</th><th>Student number</th><th>Score</th><th>Mark status</th><th>Last updated</th></tr></thead>
            <tbody><tr v-if="loading"><td colspan="5">Loading mark roster…</td></tr><tr v-else-if="selectedAssessmentId && !marks.length"><td colspan="5">No active students are enrolled in this section.</td></tr>
              <tr v-for="mark in marks" v-else :key="mark.enrollmentId">
                <td>{{ mark.studentName }}</td><td>{{ mark.studentNumber }}</td>
                <td><input v-model="mark.score" class="score-input" type="number" min="0" :max="selectedAssessment?.maxScore" step="0.01" :disabled="!canEditMark(mark) || saving" :aria-label="`Score for ${mark.studentName}`" /></td>
                <td>{{ mark.markStatus || "Not entered" }}<small v-if="mark.resultStatus" class="subline">Result: {{ mark.resultStatus }}</small></td><td>{{ mark.updatedAt || "—" }}</td>
              </tr>
            </tbody>
          </table></div>
          <p v-if="selectedAssessment" class="policy-note">Results are not finalized if any active student is missing a mark. Official rounding and missing-mark policies have not been configured.</p>
        </section>

        <section v-else-if="activeTab === 'review'" class="panel">
          <header class="panel-heading"><div><h2>Result review & publication</h2><p>Approval and publication are separate actions. Students only receive published results.</p></div></header>
          <form class="toolbar" @submit.prevent="applyFilters">
            <label>Search results<input v-model="search" type="search" maxlength="100" placeholder="Student, number, subject" /></label>
            <label>Status<select v-model="statusFilter"><option value="">All statuses</option><option>Submitted</option><option>Returned</option><option>Approved</option><option>Published</option></select></label>
            <button class="secondary-button">Search</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Student</th><th>Year / term</th><th>Grade / section</th><th>Subject</th><th>Percentage</th><th>Status</th><th>Published</th><th>Action</th></tr></thead>
            <tbody><tr v-if="loading"><td colspan="8">Loading results…</td></tr><tr v-else-if="!results.length"><td colspan="8">No results found.</td></tr>
              <tr v-for="result in results" v-else :key="result.id">
                <td>{{ result.studentName }}<small class="subline">{{ result.studentNumber }}</small></td>
                <td>{{ result.academicYearName }} · {{ result.termName }}</td><td>{{ result.gradeNumber }} / {{ result.sectionName }}</td><td>{{ result.subjectName }}</td>
                <td>{{ displayPercentage(result.weightedScore) }}</td><td><span class="status">{{ result.status }}</span></td><td>{{ result.publishedAt || "—" }}</td>
                <td class="actions">
                  <button v-if="canReview && result.status === 'Submitted'" class="text-button" type="button" :disabled="saving" @click="reviewResult(result, 'approve')">Approve</button>
                  <button v-if="canReview && result.status === 'Submitted'" class="text-button danger-text" type="button" :disabled="saving" @click="reviewResult(result, 'return')">Return</button>
                  <button v-if="canPublish && result.status === 'Approved'" class="text-button" type="button" :disabled="saving" @click="publishResult(result)">Publish</button>
                  <button v-if="canReview" class="text-button" type="button" @click="loadResultHistory(result)">History</button>
                </td>
              </tr>
            </tbody>
          </table></div>
          <section v-if="selectedHistory" class="history-panel">
            <header><h3>Result history · #{{ selectedHistory.resultId }}</h3><button class="text-button" type="button" @click="selectedHistory = null">Close</button></header>
            <h4>Review and publication events</h4>
            <div class="table-wrap"><table><thead><tr><th>When</th><th>Action</th><th>From / to</th><th>Score change</th><th>Actor</th><th>Reason</th></tr></thead>
              <tbody><tr v-if="!selectedHistory.transitions.length"><td colspan="6">No review or publication history.</td></tr>
                <tr v-for="event in selectedHistory.transitions" :key="`result-${event.id}`"><td>{{ event.createdAt }}</td><td>{{ event.action }}</td><td>{{ event.fromStatus || "—" }} / {{ event.toStatus }}</td><td>{{ event.oldWeightedScore ?? "—" }} / {{ event.newWeightedScore ?? "—" }}</td><td>{{ event.actorName }}</td><td>{{ event.reason || "—" }}</td></tr>
              </tbody>
            </table></div>
            <h4>Mark corrections</h4>
            <div class="table-wrap"><table><thead><tr><th>When</th><th>Assessment</th><th>Old / new score</th><th>Was published</th><th>Actor</th><th>Reason</th></tr></thead>
              <tbody><tr v-if="!selectedHistory.markChanges.length"><td colspan="6">No mark corrections recorded.</td></tr>
                <tr v-for="event in selectedHistory.markChanges" :key="`mark-${event.id}`"><td>{{ event.changedAt }}</td><td>{{ event.assessmentTitle }}</td><td>{{ event.oldScore }} / {{ event.newScore }}</td><td>{{ event.resultWasPublished ? "Yes" : "No" }}</td><td>{{ event.actorName }}</td><td>{{ event.reason || "—" }}</td></tr>
              </tbody>
            </table></div>
          </section>
          <p class="policy-note">Averages and ranks are disabled until school ranking, tie-handling, and incomplete-result policies are approved.</p>
        </section>

        <section v-else-if="activeTab === 'student-results'" class="panel report-card">
          <header class="panel-heading"><div><h2>My published report card</h2><p>Only results published to your own student account are shown.</p></div>
            <button class="primary-button screen-only" type="button" :disabled="!results.length" @click="printReportCard">Print / download</button>
          </header>
          <div v-if="results.length" class="student-heading"><strong>{{ studentName }}</strong><span v-if="studentNumber">Student number: {{ studentNumber }}</span></div>
          <div class="table-wrap"><table><thead><tr><th>Academic year</th><th>Term</th><th>Grade / section</th><th>Subject</th><th>Final subject percentage</th><th>Published at</th></tr></thead>
            <tbody><tr v-if="loading"><td colspan="6">Loading your published results…</td></tr><tr v-else-if="!results.length"><td colspan="6">No published results are available.</td></tr>
              <tr v-for="result in results" v-else :key="result.id"><td>{{ result.academicYearName }}</td><td>{{ result.termName }}</td><td>{{ result.gradeNumber }} / {{ result.sectionName }}</td><td>{{ result.subjectName }}</td><td>{{ displayPercentage(result.weightedScore) }}</td><td>{{ result.publishedAt }}</td></tr>
            </tbody>
          </table></div>
          <p class="policy-note">Official rounding, averages, and rankings remain deferred pending approved school policy.</p>
        </section>

        <footer v-if="['schemes', 'assessments', 'marks', 'review', 'student-results'].includes(activeTab)" class="pagination screen-only">
          <span>{{ pagination.total ? pagination.offset + 1 : 0 }}–{{ Math.min(pagination.offset + pagination.limit, pagination.total) }} of {{ pagination.total }}</span>
          <div><button class="secondary-button" type="button" :disabled="pagination.offset === 0 || loading" @click="changePage(-1)">Previous</button>
            <button class="secondary-button" type="button" :disabled="pagination.offset + pagination.limit >= pagination.total || loading" @click="changePage(1)">Next</button></div>
        </footer>
      </template>
    </section>
  </main>
</template>

<style scoped>
.assessment-page { min-height: 100vh; color: #263248; background: #f5f7fb; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
.top-header { display: flex; max-width: 1240px; align-items: center; justify-content: space-between; margin: auto; padding: 22px 28px; }
.brand { color: #293a70; font-size: 19px; font-weight: 750; text-decoration: none; }
.content { max-width: 1240px; margin: 0 auto; padding: 22px 28px 60px; }
.page-title { margin-bottom: 24px; }
.eyebrow { margin-bottom: 7px; color: #6277d3; font-size: 10px; font-weight: 750; letter-spacing: 1px; }
h1 { margin: 0 0 7px; color: #253149; font-size: clamp(24px, 3vw, 34px); letter-spacing: -.7px; }
.page-title p:last-child,.panel-heading p,.section-title p { margin: 0; color: #7d8798; font-size: 12px; line-height: 1.6; }
.tabs { display: flex; gap: 7px; overflow-x: auto; margin-bottom: 15px; padding-bottom: 3px; }
.tabs button,.secondary-button { flex: 0 0 auto; border: 1px solid #e1e6ef; border-radius: 7px; padding: 9px 13px; color: #59667d; background: #fff; font-size: 12px; font-weight: 600; cursor: pointer; }
.tabs button.selected { border-color: #536bd5; color: #fff; background: #536bd5; }
.panel { overflow: hidden; border: 1px solid #e7eaf0; border-radius: 12px; background: #fff; box-shadow: 0 12px 30px #2632480a; }
.panel-heading { display: flex; align-items: center; justify-content: space-between; gap: 15px; padding: 21px 23px; border-bottom: 1px solid #edf0f5; }
.panel-heading h2,.section-title h3 { margin: 0 0 5px; color: #2b354b; font-size: 16px; }
.primary-button { border: 0; border-radius: 7px; padding: 10px 14px; color: #fff; background: #536bd5; font-size: 12px; font-weight: 650; cursor: pointer; }
.primary-button:disabled { opacity: .55; cursor: not-allowed; }
.toolbar { display: flex; flex-wrap: wrap; align-items: end; gap: 11px; padding: 15px 23px; border-bottom: 1px solid #edf0f5; }
.toolbar label,.form-grid label { display: grid; min-width: 170px; flex: 1; gap: 6px; color: #59667d; font-size: 11px; font-weight: 650; }
.toolbar input,.toolbar select,.form-grid input,.form-grid select,.score-input { min-width: 0; width: 100%; border: 1px solid #dfe4ed; border-radius: 6px; padding: 9px 10px; color: #2c374d; background: #fff; font: inherit; font-size: 12px; }
.form-grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(190px,1fr)); gap: 13px; padding: 17px 23px; border-bottom: 1px solid #edf0f5; background: #f9faff; }
.form-grid.compact { margin: 12px 0; border: 1px solid #e7eaf0; border-radius: 8px; }
.form-actions { display: flex; align-items: end; gap: 8px; }
.form-grid h4 { grid-column: 1 / -1; margin: 0; color: #2b354b; font-size: 13px; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; text-align: left; }
th { padding: 11px 15px; color: #828c9d; background: #fafbfc; font-size: 10px; font-weight: 750; white-space: nowrap; }
td { padding: 12px 15px; border-top: 1px solid #eff1f5; color: #4a566c; font-size: 12px; }
td small.subline { display: block; margin-top: 3px; color: #8a93a3; font-size: 10px; }
.status { display: inline-block; border-radius: 999px; padding: 4px 8px; color: #4b5fc0; background: #f0f2ff; font-size: 10px; font-weight: 650; }
.text-button { border: 0; padding: 5px 7px; color: #526bd5; background: transparent; font-size: 11px; font-weight: 650; cursor: pointer; }
.text-button:disabled { opacity: .5; cursor: not-allowed; }
.danger-text { color: #b13d48; }
.activeRow { background: #f7f8ff; }
.category-section { padding: 18px 22px 0; }
.history-panel { margin: 18px 22px; border: 1px solid #e7eaf0; border-radius: 8px; padding: 15px; background: #fafbff; }
.history-panel header { display: flex; align-items: center; justify-content: space-between; }
.history-panel h3 { margin: 0 0 12px; color: #2b354b; font-size: 14px; }
.history-panel h4 { margin: 14px 0 7px; color: #59667d; font-size: 11px; }
.section-title { display: flex; align-items: center; justify-content: space-between; gap: 15px; }
.section-title h3 { font-size: 14px; }
.section-title p { font-size: 11px; }
.weight-total { margin: 13px 0 8px; color: #1d7652; font-size: 12px; font-weight: 700; }
.weight-total.invalid { color: #a63840; }
.notice { margin: 12px 0; border-radius: 6px; padding: 10px 12px; font-size: 12px; }
.notice.success { color: #1d7652; background: #eaf8f1; }
.notice.error { color: #a63840; background: #fff0f0; }
.score-input { max-width: 130px; }
.policy-note { margin: 0; padding: 14px 22px; color: #7d6a36; background: #fffaf0; font-size: 11px; line-height: 1.5; }
.actions { min-width: 140px; }
.student-heading { display: flex; justify-content: space-between; gap: 12px; padding: 18px 22px; color: #3a465d; font-size: 12px; }
.pagination { display: flex; align-items: center; justify-content: space-between; padding: 14px 20px; color: #7d8798; font-size: 11px; }
.pagination div { display: flex; gap: 7px; }
@media (max-width: 650px) {
  .top-header,.content { padding-right: 16px; padding-left: 16px; }
  .panel-heading { align-items: flex-start; padding: 17px; }
  .toolbar,.form-grid { padding: 14px 17px; }
  .toolbar label { min-width: 100%; }
  .category-section { padding-right: 15px; padding-left: 15px; }
}
@media print {
  .assessment-page { background: #fff; }
  .top-header,.tabs,.screen-only,.page-title,.notice,.policy-note { display: none !important; }
  .content { max-width: none; padding: 0; }
  .panel { border: 0; box-shadow: none; }
  .panel-heading { padding: 0 0 15px; }
  .table-wrap { overflow: visible; }
  th,td { border: 1px solid #bbb; color: #111; white-space: normal; }
  .student-heading { padding: 0 0 12px; }
}
</style>
