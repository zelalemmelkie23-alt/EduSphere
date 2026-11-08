<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { requestApi } from "../services/api/client";
import { authState } from "../services/auth";

const route = useRoute();
const router = useRouter();
const academicTabs = [
  {
    id: "academic-years",
    label: "Academic years",
    path: "/academic-years",
    collection: "academicYears",
    labelSingular: "academic year",
    columns: [["name", "Name"], ["startDate", "Start date"], ["endDate", "End date"], ["status", "Status"]],
    fields: [
      { key: "name", label: "Name", type: "text", required: true, maxlength: 50 },
      { key: "startDate", label: "Start date", type: "date", required: true },
      { key: "endDate", label: "End date", type: "date", required: true },
      { key: "status", label: "Status", type: "select", options: [["Planned", "Planned"], ["Active", "Active"], ["Closed", "Closed"]] },
    ],
    filters: [["status", "Status", [["Planned", "Planned"], ["Active", "Active"], ["Closed", "Closed"]]]],
  },
  {
    id: "terms",
    label: "Terms",
    path: "/terms",
    collection: "terms",
    labelSingular: "term",
    columns: [["name", "Term"], ["academicYearName", "Academic year"], ["startDate", "Start date"], ["endDate", "End date"], ["status", "Status"]],
    fields: [
      { key: "academicYearId", label: "Academic year", type: "options", source: "years", required: true },
      { key: "name", label: "Term name", type: "text", required: true, maxlength: 50 },
      { key: "startDate", label: "Start date", type: "date", required: true },
      { key: "endDate", label: "End date", type: "date", required: true },
      { key: "status", label: "Status", type: "select", options: [["Planned", "Planned"], ["Active", "Active"], ["Closed", "Closed"]] },
    ],
    filters: [["academicYearId", "Academic year", "years"], ["status", "Status", [["Planned", "Planned"], ["Active", "Active"], ["Closed", "Closed"]]]],
  },
  {
    id: "grades",
    label: "Grades 9–12",
    path: "/grades",
    collection: "grades",
    labelSingular: "grade",
    readOnly: true,
    columns: [["gradeNumber", "Grade"], ["name", "Name"]],
    fields: [],
    filters: [],
  },
  {
    id: "sections",
    label: "Sections",
    path: "/sections",
    collection: "sections",
    labelSingular: "section",
    columns: [["gradeNumber", "Grade"], ["sectionName", "Section"], ["academicYearName", "Academic year"], ["enrolledCount", "Enrolled"], ["capacity", "Capacity"], ["status", "Status"]],
    fields: [
      { key: "academicYearId", label: "Academic year", type: "options", source: "years", required: true },
      { key: "gradeId", label: "Grade", type: "options", source: "grades", required: true },
      { key: "sectionName", label: "Section name", type: "text", required: true, maxlength: 20, placeholder: "A" },
      { key: "capacity", label: "Capacity (maximum 50)", type: "number", required: true, min: 1, max: 50, defaultValue: 50 },
      { key: "status", label: "Status", type: "select", options: [["Planned", "Planned"], ["Open", "Open"], ["Closed", "Closed"]] },
    ],
    filters: [["academicYearId", "Academic year", "years"], ["gradeId", "Grade", "grades"], ["status", "Status", [["Planned", "Planned"], ["Open", "Open"], ["Closed", "Closed"]]]],
  },
  {
    id: "subjects",
    label: "Subjects",
    path: "/subjects",
    collection: "subjects",
    labelSingular: "subject",
    columns: [["subjectCode", "Code"], ["nameEn", "English name"], ["nameAm", "Amharic name"], ["isActive", "Active"]],
    fields: [
      { key: "subjectCode", label: "Subject code", type: "text", required: true, maxlength: 30 },
      { key: "nameEn", label: "English name", type: "text", required: true, maxlength: 150 },
      { key: "nameAm", label: "Amharic name", type: "text", maxlength: 150 },
      { key: "isActive", label: "Active", type: "boolean" },
    ],
    filters: [["isActive", "Active", [["1", "Active"], ["0", "Inactive"]]]],
  },
];

const staffTabs = [
  {
    id: "teachers",
    label: "Teacher profiles",
    path: "/teachers",
    collection: "teachers",
    labelSingular: "teacher profile",
    columns: [["fullName", "Teacher"], ["email", "Email"], ["employeeNumber", "Employee number"], ["employmentStatus", "Status"]],
    createFields: [
      { key: "userId", label: "Teacher account", type: "options", source: "teacherAccounts", required: true },
      { key: "employeeNumber", label: "Employee number", type: "text", required: true, maxlength: 30 },
      { key: "employmentStatus", label: "Employment status", type: "select", options: [["Active", "Active"], ["Inactive", "Inactive"], ["On Leave", "On leave"]] },
    ],
    editFields: [
      { key: "employeeNumber", label: "Employee number", type: "text", required: true, maxlength: 30 },
      { key: "employmentStatus", label: "Employment status", type: "select", options: [["Active", "Active"], ["Inactive", "Inactive"], ["On Leave", "On leave"]] },
    ],
    filters: [["employmentStatus", "Employment status", [["Active", "Active"], ["Inactive", "Inactive"], ["On Leave", "On leave"]]]],
  },
  {
    id: "teacher-assignments",
    label: "Teaching assignments",
    path: "/teacher-assignments",
    collection: "teacherAssignments",
    labelSingular: "teaching assignment",
    columns: [["teacherName", "Teacher"], ["subjectName", "Subject"], ["gradeNumber", "Grade"], ["sectionName", "Section"], ["academicYearName", "Academic year"], ["status", "Status"]],
    fields: [
      { key: "teacherId", label: "Teacher", type: "options", source: "teachers", required: true },
      { key: "subjectId", label: "Subject", type: "options", source: "subjects", required: true },
      { key: "academicYearId", label: "Academic year", type: "options", source: "years", required: true },
      { key: "sectionId", label: "Section", type: "options", source: "sections", required: true },
      { key: "status", label: "Status", type: "select", options: [["Active", "Active"], ["Inactive", "Inactive"]] },
    ],
    editFields: [
      { key: "status", label: "Status", type: "select", options: [["Active", "Active"], ["Inactive", "Inactive"]] },
    ],
    filters: [["academicYearId", "Academic year", "years"], ["status", "Status", [["Active", "Active"], ["Inactive", "Inactive"]]]],
  },
  {
    id: "attendance-assignments",
    label: "Attendance controllers",
    path: "/attendance-controller-assignments",
    collection: "attendanceAssignments",
    labelSingular: "attendance-controller assignment",
    columns: [["teacherName", "Controller"], ["gradeNumber", "Grade"], ["sectionName", "Section"], ["academicYearName", "Academic year"], ["active", "Active"]],
    createFields: [
      { key: "teacherId", label: "Teacher", type: "options", source: "teachers", required: true },
      { key: "academicYearId", label: "Academic year", type: "options", source: "years", required: true },
      { key: "sectionId", label: "Section", type: "options", source: "sections", required: true },
    ],
    editFields: [
      { key: "teacherId", label: "Replacement controller", type: "options", source: "teachers", required: true },
      { key: "active", label: "Assignment active", type: "boolean" },
    ],
    filters: [["academicYearId", "Academic year", "years"], ["active", "Active", [["1", "Active"], ["0", "Inactive"]]]],
  },
];

const area = computed(() => route.meta.area === "staff" ? "staff" : "academics");
const tabs = computed(() => {
  const permissions = authState.user?.permissions || [];
  const roles = authState.user?.roles || [];
  const superAdmin = roles.includes("Super Admin");
  if (area.value !== "staff") {
    const canManageAcademics = superAdmin || permissions.includes("academics.manage");
    return academicTabs.map((tab) => ({
      ...tab,
      readOnly: tab.id === "grades" || !canManageAcademics,
      filters: canManageAcademics ? tab.filters : [],
    }));
  }
  const canManageTeachers = superAdmin || permissions.includes("teachers.manage");
  const canManageAttendance = superAdmin || permissions.includes("attendance.assign");
  const allowed = [];
  if (canManageTeachers) allowed.push(staffTabs[0]);
  if (canManageTeachers || permissions.includes("teaching.read")) {
    allowed.push({ ...staffTabs[1], readOnly: !canManageTeachers, filters: canManageTeachers ? staffTabs[1].filters : [] });
  }
  if (canManageAttendance || permissions.includes("attendance.read")) {
    allowed.push({ ...staffTabs[2], readOnly: !canManageAttendance, filters: canManageAttendance ? staffTabs[2].filters : [] });
  }
  return allowed.length ? allowed : [{
    id: "no-access",
    label: "Access restricted",
    labelSingular: "record",
    readOnly: true,
    columns: [],
    filters: [],
    path: "",
    collection: "",
  }];
});
const activeTab = ref("");
const config = computed(() => tabs.value.find((tab) => tab.id === activeTab.value) || tabs.value[0]);
const rows = ref([]);
const options = ref({});
const search = ref("");
const filters = ref({});
const pagination = ref({ total: 0, limit: 20, offset: 0 });
const loading = ref(false);
const saving = ref(false);
const message = ref("");
const errorMessage = ref("");
const showForm = ref(false);
const editingId = ref(null);
const form = ref({});
const pageTitle = computed(() => area.value === "staff" ? "Teacher and attendance management" : "Academic configuration");
const pageDescription = computed(() => area.value === "staff"
  ? "Maintain teacher profiles and keep teaching and attendance assignments distinct."
  : "Configure academic years, terms, Grades 9–12, sections, and subjects.");
const noStaffAccess = computed(() => area.value === "staff" && tabs.value[0].id === "no-access");
const fields = computed(() => editingId.value === null ? (config.value.createFields || config.value.fields || []) : (config.value.editFields || config.value.fields || []));

function optionRows(source) {
  let rowsBySource = options.value[source] || [];
  if (source === "sections" && form.value.academicYearId) {
    rowsBySource = rowsBySource.filter((row) => Number(row.academicYearId) === Number(form.value.academicYearId)
      && row.status !== "Closed");
  }
  const labels = {
    years: (row) => row.name,
    grades: (row) => `Grade ${row.gradeNumber}`,
    sections: (row) => `Grade ${row.gradeNumber} · ${row.sectionName} · ${row.academicYearName}`,
    subjects: (row) => `${row.subjectCode} · ${row.nameEn}`,
    teachers: (row) => `${row.fullName} · ${row.employeeNumber}`,
    teacherAccounts: (row) => `${row.fullName} · ${row.email}`,
  };
  return rowsBySource.map((row) => ({ value: row.id, label: labels[source](row) }));
}

function updateField(field) {
  if (field.key === "academicYearId" && form.value.sectionId
    && !optionRows("sections").some((option) => String(option.value) === String(form.value.sectionId))) {
    form.value.sectionId = "";
  }
}

function filterOptions(filter) {
  return Array.isArray(filter[2]) ? filter[2].map(([value, label]) => ({ value, label })) : optionRows(filter[2]);
}

function buildUrl(path, query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== "" && value !== null && value !== undefined) params.set(key, value);
  }
  const suffix = params.toString();
  return `${path}${suffix ? `?${suffix}` : ""}`;
}

async function loadOptions() {
  if (config.value.readOnly) return;
  const needed = new Set((config.value.fields || config.value.createFields || []).map((field) => field.source).filter(Boolean));
  if (config.value.editFields) {
    config.value.editFields.forEach((field) => { if (field.source) needed.add(field.source); });
  }
  if (config.value.createFields) {
    config.value.createFields.forEach((field) => { if (field.source) needed.add(field.source); });
  }
  const requests = [];
  const definitions = {
    years: ["/academic-years", "academicYears"],
    grades: ["/grades", "grades"],
    sections: ["/sections", "sections"],
    subjects: ["/subjects", "subjects"],
    teachers: ["/teachers", "teachers"],
    teacherAccounts: ["/teacher-accounts", "teacherAccounts"],
  };
  for (const source of needed) {
    if (!definitions[source]) continue;
    const [path, collection] = definitions[source];
    requests.push(requestApi(buildUrl(path, { limit: 100, offset: 0 }))
      .then(({ data }) => { options.value[source] = data[collection]; }));
  }
  await Promise.all(requests);
}

async function loadRows() {
  if (noStaffAccess.value) return;
  loading.value = true;
  errorMessage.value = "";
  try {
    const query = { search: search.value, limit: pagination.value.limit, offset: pagination.value.offset };
    for (const [key, value] of Object.entries(filters.value)) {
      if (value !== "") query[key] = value;
    }
    const { data } = await requestApi(buildUrl(config.value.path, query));
    rows.value = data[config.value.collection];
    pagination.value = data.pagination;
  } catch (error) {
    errorMessage.value = error.message || "Unable to load records.";
  } finally {
    loading.value = false;
  }
}

function emptyForm(fieldsForForm = fields.value) {
  return Object.fromEntries(fieldsForForm.map((field) => [
    field.key,
    field.defaultValue
      ?? (field.type === "boolean" ? "true" : field.type === "select" ? (field.options[0]?.[0] ?? "") : ""),
  ]));
}

function startCreate() {
  errorMessage.value = "";
  message.value = "";
  editingId.value = null;
  form.value = emptyForm(config.value.createFields || config.value.fields);
  showForm.value = true;
}

function startEdit(row) {
  errorMessage.value = "";
  message.value = "";
  editingId.value = row.id;
  form.value = emptyForm(config.value.editFields || config.value.fields);
  for (const field of fields.value) {
    const value = row[field.key];
    form.value[field.key] = field.type === "boolean" ? String(Boolean(value)) : (value ?? "");
  }
  showForm.value = true;
}

function cancelEdit() {
  showForm.value = false;
  editingId.value = null;
}

async function save() {
  if (!window.confirm(`${editingId.value === null ? "Create" : "Save"} this ${config.value.labelSingular}?`)) return;
  saving.value = true;
  errorMessage.value = "";
  message.value = "";
  const payload = {};
  for (const field of fields.value) {
    if (config.value.id === "attendance-assignments"
      && editingId.value !== null
      && form.value.active === "false"
      && field.key === "teacherId") continue;
    const value = form.value[field.key];
    if (field.type === "number" || (field.type === "options" && field.key.endsWith("Id"))) {
      payload[field.key] = Number(value);
    } else if (field.type === "boolean") {
      payload[field.key] = value === true || value === "true";
    } else {
      payload[field.key] = value === "" && field.key === "nameAm" ? null : value;
    }
  }
  try {
    const path = editingId.value === null ? config.value.path : `${config.value.path}/${editingId.value}`;
    await requestApi(path, { method: editingId.value === null ? "POST" : "PATCH", body: payload });
    message.value = `The ${config.value.labelSingular} was ${editingId.value === null ? "created" : "updated"}.`;
    showForm.value = false;
    editingId.value = null;
    await Promise.all([loadOptions(), loadRows()]);
  } catch (error) {
    errorMessage.value = error.message || "Unable to save this record.";
  } finally {
    saving.value = false;
  }
}

function displayValue(row, key) {
  const value = row[key];
  if (key === "isActive" || key === "active") return value ? "Yes" : "No";
  if (value === null || value === undefined || value === "") return "—";
  return value;
}

function changePage(direction) {
  pagination.value.offset = Math.max(0, pagination.value.offset + direction * pagination.value.limit);
  loadRows();
}

function applyFilters() {
  pagination.value.offset = 0;
  loadRows();
}

watch([area, activeTab], async () => {
  if (!tabs.value.some((tab) => tab.id === activeTab.value)) {
    activeTab.value = tabs.value[0].id;
    return;
  }
  filters.value = {};
  search.value = "";
  pagination.value.offset = 0;
  showForm.value = false;
  errorMessage.value = "";
  try {
    await loadOptions();
    await loadRows();
  } catch (error) {
    errorMessage.value = error.message || "Unable to load management data.";
  }
});

onMounted(() => {
  activeTab.value = tabs.value[0].id;
});
</script>

<template>
  <main class="management-page">
    <header class="management-header">
      <a class="brand-link" href="/" @click.prevent="router.push('/')">EduSphere</a>
      <button class="back-link" type="button" @click="router.push('/')">Back to dashboard</button>
    </header>

    <section class="management-content">
      <div class="page-heading">
        <div>
          <p class="eyebrow">EDUSPHERE · GRADES 9–12</p>
          <h1>{{ pageTitle }}</h1>
          <p class="page-description">{{ pageDescription }}</p>
        </div>
      </div>

      <p v-if="noStaffAccess" class="notice error" role="alert">Your account does not have permission to view staff assignments.</p>

      <nav class="tabs" aria-label="Management sections">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          :class="{ selected: activeTab === tab.id }"
          @click="activeTab = tab.id"
        >{{ tab.label }}</button>
      </nav>

      <section v-if="!noStaffAccess" class="records-card">
        <header class="records-heading">
          <div>
            <h2>{{ config.label }}</h2>
            <p v-if="config.id === 'grades'">Grades are fixed to the supported Grades 9–12.</p>
            <p v-else-if="config.readOnly">View-only access to your assigned records.</p>
            <p v-else>Showing {{ pagination.total }} record{{ pagination.total === 1 ? "" : "s" }}.</p>
          </div>
          <button v-if="!config.readOnly" class="primary-button" type="button" @click="startCreate">Add {{ config.labelSingular }}</button>
        </header>

        <form class="filters" @submit.prevent="applyFilters">
          <label class="search-control">
            <span>Search</span>
            <input v-model="search" type="search" maxlength="100" placeholder="Search records" />
          </label>
          <label v-for="filter in config.filters" :key="filter[0]" class="filter-control">
            <span>{{ filter[1] }}</span>
            <select v-model="filters[filter[0]]">
              <option value="">All</option>
              <option v-for="option in filterOptions(filter)" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </label>
          <button class="secondary-button" type="submit">Search / filter</button>
        </form>

        <p v-if="message" class="notice success" role="status">{{ message }}</p>
        <p v-if="errorMessage" class="notice error" role="alert">{{ errorMessage }}</p>

        <form v-if="showForm" class="edit-form" @submit.prevent="save">
          <h3>{{ editingId === null ? `Add ${config.labelSingular}` : `Edit ${config.labelSingular}` }}</h3>
          <div class="form-grid">
            <label v-for="field in fields" :key="field.key">
              <span>{{ field.label }}</span>
              <select v-if="field.type === 'select'" v-model="form[field.key]" :required="field.required">
                <option v-for="option in field.options" :key="option[0]" :value="option[0]">{{ option[1] }}</option>
              </select>
              <select v-else-if="field.type === 'boolean'" v-model="form[field.key]">
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
              <select v-else-if="field.type === 'options'" v-model="form[field.key]" :required="field.required" @change="updateField(field)">
                <option value="" disabled>Select {{ field.label.toLowerCase() }}</option>
                <option v-for="option in optionRows(field.source)" :key="option.value" :value="String(option.value)">{{ option.label }}</option>
              </select>
              <input
                v-else
                v-model="form[field.key]"
                :type="field.type"
                :required="field.required"
                :maxlength="field.maxlength"
                :min="field.min"
                :max="field.max"
                :placeholder="field.placeholder"
              />
            </label>
          </div>
          <div class="form-actions">
            <button class="primary-button" type="submit" :disabled="saving">{{ saving ? "Saving…" : "Save changes" }}</button>
            <button class="secondary-button" type="button" :disabled="saving" @click="cancelEdit">Cancel</button>
          </div>
        </form>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th v-for="column in config.columns" :key="column[0]">{{ column[1] }}</th>
                <th v-if="!config.readOnly">Actions</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="loading"><td :colspan="config.columns.length + (config.readOnly ? 0 : 1)">Loading records…</td></tr>
              <tr v-else-if="rows.length === 0"><td :colspan="config.columns.length + (config.readOnly ? 0 : 1)">No records found.</td></tr>
              <tr v-for="row in rows" v-else :key="row.id">
                <td v-for="column in config.columns" :key="column[0]">{{ displayValue(row, column[0]) }}</td>
                <td v-if="!config.readOnly"><button class="table-action" type="button" @click="startEdit(row)">Edit</button></td>
              </tr>
            </tbody>
          </table>
        </div>

        <footer class="pagination">
          <span>{{ pagination.total ? pagination.offset + 1 : 0 }}–{{ Math.min(pagination.offset + pagination.limit, pagination.total) }} of {{ pagination.total }}</span>
          <div>
            <button type="button" :disabled="pagination.offset === 0 || loading" @click="changePage(-1)">Previous</button>
            <button type="button" :disabled="pagination.offset + pagination.limit >= pagination.total || loading" @click="changePage(1)">Next</button>
          </div>
        </footer>
      </section>
    </section>
  </main>
</template>

<style scoped>
.management-page { min-height: 100vh; color: #263248; background: #f5f7fb; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
.management-header { display: flex; max-width: 1240px; align-items: center; justify-content: space-between; margin: auto; padding: 22px 28px; }
.brand-link { color: #293a70; font-size: 19px; font-weight: 750; text-decoration: none; }
.back-link,.secondary-button,.pagination button { border: 1px solid #e1e6ef; border-radius: 7px; padding: 9px 13px; color: #52617a; background: #fff; font-size: 12px; cursor: pointer; }
.management-content { max-width: 1240px; margin: 0 auto; padding: 22px 28px 60px; }
.page-heading { display: flex; align-items: center; justify-content: space-between; margin-bottom: 25px; }
.eyebrow { margin-bottom: 7px; color: #6277d3; font-size: 10px; font-weight: 750; letter-spacing: 1px; }
h1 { margin: 0 0 7px; color: #253149; font-size: clamp(24px, 3vw, 34px); letter-spacing: -.7px; }
.page-description,.records-heading p { margin: 0; color: #7d8798; font-size: 13px; line-height: 1.6; }
.tabs { display: flex; gap: 7px; overflow-x: auto; margin-bottom: 15px; padding-bottom: 3px; }
.tabs button { flex: 0 0 auto; border: 1px solid #e4e8f0; border-radius: 7px; padding: 10px 14px; color: #69758b; background: #fff; font-size: 12px; font-weight: 600; cursor: pointer; }
.tabs button.selected { border-color: #536bd5; color: #fff; background: #536bd5; }
.records-card { overflow: hidden; border: 1px solid #e7eaf0; border-radius: 12px; background: #fff; box-shadow: 0 12px 30px #2632480a; }
.records-heading { display: flex; align-items: center; justify-content: space-between; gap: 15px; padding: 21px 23px; border-bottom: 1px solid #edf0f5; }
.records-heading h2 { margin: 0 0 5px; color: #2b354b; font-size: 16px; }
.records-heading p { font-size: 11px; }
.primary-button { border: 0; border-radius: 7px; padding: 10px 14px; color: #fff; background: #536bd5; font-size: 12px; font-weight: 650; cursor: pointer; }
.primary-button:disabled { opacity: .6; cursor: wait; }
.filters { display: flex; flex-wrap: wrap; align-items: end; gap: 11px; padding: 16px 23px; border-bottom: 1px solid #edf0f5; }
.filters label,.form-grid label { display: grid; min-width: 150px; flex: 1; gap: 6px; color: #59667d; font-size: 11px; font-weight: 650; }
.filters input,.filters select,.form-grid input,.form-grid select { min-width: 0; width: 100%; border: 1px solid #dfe4ed; border-radius: 6px; padding: 9px 10px; color: #2c374d; background: #fff; font: inherit; font-size: 12px; }
.filters .search-control { flex: 2; }
.secondary-button:hover,.pagination button:not(:disabled):hover,.back-link:hover { border-color: #cbd4f2; color: #465ec9; }
.notice { margin: 15px 23px 0; border-radius: 6px; padding: 10px 12px; font-size: 12px; }
.notice.success { color: #1d7652; background: #eaf8f1; }
.notice.error { color: #a63840; background: #fff0f0; }
.edit-form { margin: 16px 23px; border: 1px solid #e3e8f1; border-radius: 8px; padding: 17px; background: #f9faff; }
.edit-form h3 { margin: 0 0 14px; color: #2b354b; font-size: 14px; }
.form-grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(190px,1fr)); gap: 13px; }
.form-actions { display: flex; gap: 9px; margin-top: 16px; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; text-align: left; }
th { padding: 11px 15px; color: #828c9d; background: #fafbfc; font-size: 10px; font-weight: 750; white-space: nowrap; }
td { padding: 13px 15px; border-top: 1px solid #eff1f5; color: #4a566c; font-size: 12px; white-space: nowrap; }
.table-action { border: 0; padding: 5px 8px; color: #526bd5; background: transparent; font-size: 11px; font-weight: 650; cursor: pointer; }
.pagination { display: flex; align-items: center; justify-content: space-between; padding: 14px 20px; border-top: 1px solid #edf0f5; color: #7d8798; font-size: 11px; }
.pagination div { display: flex; gap: 7px; }
.pagination button { padding: 7px 10px; font-size: 11px; }
.pagination button:disabled { opacity: .45; cursor: not-allowed; }
@media (max-width: 650px) {
  .management-header,.management-content { padding-right: 16px; padding-left: 16px; }
  .management-header { padding-top: 16px; padding-bottom: 15px; }
  .records-heading { align-items: flex-start; padding: 17px; }
  .filters { padding: 14px 17px; }
  .filters label { min-width: 100%; }
  .edit-form { margin: 14px 16px; }
  .notice { margin-right: 16px; margin-left: 16px; }
}
</style>
