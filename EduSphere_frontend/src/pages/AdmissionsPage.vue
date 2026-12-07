<script setup>
import { computed, onMounted, ref } from "vue";
import { requestApi, requestApiBlob } from "../services/api/client";
import { authState } from "../services/auth";

const statuses = ["Pending", "Under Review", "Requires Correction", "Approved", "Rejected"];
const decisionStatuses = ["Under Review", "Requires Correction", "Approved", "Rejected"];
const applications = ref([]);
const academicYears = ref([]);
const selected = ref(null);
const search = ref("");
const statusFilter = ref("");
const pagination = ref({ total: 0, limit: 25, offset: 0 });
const decision = ref({ status: "Under Review", notes: "", academicYearId: "", admissionDate: new Date().toISOString().slice(0, 10), userId: "" });
const loading = ref(false);
const saving = ref(false);
const errorMessage = ref("");
const notice = ref("");
const canReview = computed(() => authState.user?.roles.includes("Super Admin")
  || authState.user?.permissions.includes("admissions.review"));
const canLinkAccount = computed(() => authState.user?.roles.includes("Super Admin")
  || authState.user?.permissions.includes("students.link-account"));

function buildUrl(path, query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== "" && value !== undefined && value !== null) params.set(key, value);
  }
  const suffix = params.toString();
  return `${path}${suffix ? `?${suffix}` : ""}`;
}

async function loadApplications() {
  loading.value = true;
  errorMessage.value = "";
  try {
    const { data } = await requestApi(buildUrl("/applications", {
      search: search.value.trim(),
      status: statusFilter.value,
      limit: pagination.value.limit,
      offset: pagination.value.offset,
    }));
    applications.value = data.applications;
    pagination.value = data.pagination;
  } catch (error) {
    errorMessage.value = error.message || "Unable to load applications.";
  } finally {
    loading.value = false;
  }
}

async function loadAcademicYears() {
  if (!canReview.value) return;
  try {
    const { data } = await requestApi("/admission-academic-years");
    academicYears.value = data.academicYears;
  } catch (error) {
    errorMessage.value = error.message || "Unable to load academic years.";
  }
}

async function openApplication(application) {
  errorMessage.value = "";
  notice.value = "";
  selected.value = null;
  try {
    const { data } = await requestApi(`/applications/${application.id}`);
    selected.value = data.application;
    decision.value = {
      status: "Under Review",
      notes: data.application.reviewNotes || "",
      academicYearId: "",
      admissionDate: new Date().toISOString().slice(0, 10),
      userId: "",
    };
  } catch (error) {
    errorMessage.value = error.message || "Unable to open the application.";
  }
}

async function downloadDocument(document) {
  errorMessage.value = "";
  try {
    const blob = await requestApiBlob(`/application-documents/${document.id}`);
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement("a");
    link.href = url;
    link.download = document.originalName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    errorMessage.value = error.message || "Unable to retrieve this document.";
  }
}

async function recordDecision() {
  if (!selected.value) return;
  saving.value = true;
  errorMessage.value = "";
  notice.value = "";
  const payload = { status: decision.value.status, notes: decision.value.notes };
  if (decision.value.status === "Approved") {
    payload.admissionDate = decision.value.admissionDate;
    if (decision.value.academicYearId) payload.academicYearId = Number(decision.value.academicYearId);
    if (decision.value.userId) payload.userId = Number(decision.value.userId);
  }
  try {
    const { data } = await requestApi(`/applications/${selected.value.id}/decision`, {
      method: "POST",
      body: payload,
    });
    notice.value = data.message;
    selected.value.status = data.data.application.status;
    if (data.data.student) {
      selected.value.createdStudent = data.data.student;
      selected.value.enrollmentId = data.data.enrollmentId;
    }
    await loadApplications();
  } catch (error) {
    errorMessage.value = error.message || "Unable to record the application decision.";
  } finally {
    saving.value = false;
  }
}

function changePage(direction) {
  pagination.value.offset = Math.max(0, pagination.value.offset + direction * pagination.value.limit);
  loadApplications();
}

onMounted(() => {
  loadApplications();
  loadAcademicYears();
});
</script>

<template>
  <main class="admissions-page">
    <header class="page-header">
      <a href="/" class="brand">EduSphere</a>
      <div class="header-links">
        <a href="/apply">Applicant form</a>
        <RouterLink to="/">Dashboard</RouterLink>
      </div>
    </header>

    <section class="content">
      <div class="heading">
        <div>
          <p class="eyebrow">REGISTRAR WORKSPACE</p>
          <h1>Admission applications</h1>
          <p>Review applications and documents. Only an authorized decision creates an official student record.</p>
        </div>
      </div>

      <p v-if="notice" class="notice success" role="status">{{ notice }}</p>
      <p v-if="errorMessage" class="notice error" role="alert">{{ errorMessage }}</p>

      <div class="layout">
        <section class="queue card">
          <form class="filters" @submit.prevent="pagination.offset = 0; loadApplications()">
            <label>
              <span>Search</span>
              <input v-model="search" type="search" maxlength="100" placeholder="Applicant, application number, contact" />
            </label>
            <label>
              <span>Status</span>
              <select v-model="statusFilter">
                <option value="">All statuses</option>
                <option v-for="status in statuses" :key="status" :value="status">{{ status }}</option>
              </select>
            </label>
            <button type="submit" class="secondary-button">Filter</button>
          </form>
          <div class="queue-list" aria-live="polite">
            <button
              v-for="application in applications"
              :key="application.id"
              type="button"
              class="queue-item"
              :class="{ selected: selected?.id === application.id }"
              @click="openApplication(application)"
            >
              <span class="queue-title">{{ application.applicantName }}</span>
              <span class="queue-meta">{{ application.applicationNumber }} · Grade {{ application.requestedGrade }}</span>
              <span class="status-pill">{{ application.status }}</span>
            </button>
            <p v-if="!loading && !applications.length" class="empty-state">No applications found.</p>
            <p v-if="loading" class="empty-state">Loading applications…</p>
          </div>
          <footer class="pagination">
            <span>{{ pagination.total ? pagination.offset + 1 : 0 }}–{{ Math.min(pagination.offset + pagination.limit, pagination.total) }} of {{ pagination.total }}</span>
            <div>
              <button type="button" :disabled="pagination.offset === 0 || loading" @click="changePage(-1)">Previous</button>
              <button type="button" :disabled="pagination.offset + pagination.limit >= pagination.total || loading" @click="changePage(1)">Next</button>
            </div>
          </footer>
        </section>

        <section class="details card">
          <template v-if="selected">
            <header class="details-header">
              <div>
                <p class="eyebrow">{{ selected.applicationNumber }}</p>
                <h2>{{ selected.applicantName }}</h2>
              </div>
              <span class="status-pill">{{ selected.status }}</span>
            </header>
            <dl class="facts">
              <div><dt>Date of birth</dt><dd>{{ selected.dateOfBirth }}</dd></div>
              <div><dt>Requested grade</dt><dd>Grade {{ selected.requestedGrade }}</dd></div>
              <div><dt>Contact</dt><dd>{{ selected.contactInformation }}</dd></div>
              <div><dt>Previous school</dt><dd>{{ selected.previousSchool || "—" }}</dd></div>
              <div><dt>Submitted</dt><dd>{{ new Date(selected.submittedAt).toLocaleString() }}</dd></div>
            </dl>
            <section class="documents">
              <h3>Supporting documents</h3>
              <p v-if="!selected.documents?.length" class="muted">No supporting documents are attached.</p>
              <div v-for="document in selected.documents" :key="document.id" class="document-row">
                <div>
                  <strong>{{ document.originalName }}</strong>
                  <span>{{ document.documentType }} · {{ document.verificationStatus }}</span>
                </div>
                <button type="button" class="text-button" @click="downloadDocument(document)">Download</button>
              </div>
            </section>
            <p v-if="selected.reviewNotes && !canReview" class="review-notes">Registrar notes: {{ selected.reviewNotes }}</p>
            <section v-if="canReview && !['Approved', 'Rejected'].includes(selected.status)" class="decision">
              <h3>Record a decision</h3>
              <form class="decision-form" @submit.prevent="recordDecision">
                <label>
                  <span>Decision</span>
                  <select v-model="decision.status">
                    <option v-for="status in decisionStatuses" :key="status" :value="status">{{ status }}</option>
                  </select>
                </label>
                <label>
                  <span>Registrar notes</span>
                  <textarea v-model="decision.notes" rows="3" maxlength="5000"></textarea>
                </label>
                <template v-if="decision.status === 'Approved'">
                  <label>
                    <span>Initial academic year <small>(optional)</small></span>
                    <select v-model="decision.academicYearId">
                      <option value="">Create student record without enrollment</option>
                      <option v-for="year in academicYears" :key="year.id" :value="String(year.id)">{{ year.name }}</option>
                    </select>
                  </label>
                  <label>
                    <span>Admission date</span>
                    <input v-model="decision.admissionDate" type="date" required />
                  </label>
                  <label v-if="canLinkAccount">
                    <span>Student account user ID <small>(optional; must have an active Student role)</small></span>
                    <input v-model="decision.userId" type="number" min="1" />
                  </label>
                </template>
                <button class="primary-button" type="submit" :disabled="saving">
                  {{ saving ? "Saving…" : "Save decision" }}
                </button>
              </form>
            </section>
            <section v-if="selected.createdStudent" class="created-record">
              Official student number: <strong>{{ selected.createdStudent.studentNumber }}</strong>
              <span v-if="selected.enrollmentId"> · Enrollment created</span>
              <span v-else> · No initial enrollment was requested</span>
            </section>
          </template>
          <div v-else class="empty-details">
            <h2>Select an application</h2>
            <p>Application details and protected supporting documents will appear here.</p>
          </div>
        </section>
      </div>
    </section>
  </main>
</template>

<style scoped>
.admissions-page { min-height: 100vh; color: #263248; background: #f5f7fb; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
.page-header { display: flex; max-width: 1360px; align-items: center; justify-content: space-between; margin: auto; padding: 21px 28px; }
.brand { color: #293a70; font-size: 19px; font-weight: 800; text-decoration: none; }
.header-links { display: flex; gap: 18px; }
.header-links a { color: #5366bb; font-size: 12px; font-weight: 650; text-decoration: none; }
.content { max-width: 1360px; margin: auto; padding: 20px 28px 56px; }
.heading { margin-bottom: 20px; }
.eyebrow { margin: 0 0 6px; color: #6277d3; font-size: 10px; font-weight: 800; letter-spacing: .12em; }
h1 { margin: 0 0 7px; color: #28334a; font-size: clamp(24px, 3vw, 33px); }
.heading p:last-child { color: #778297; font-size: 13px; }
.layout { display: grid; grid-template-columns: minmax(290px, .75fr) minmax(0, 1.4fr); align-items: start; gap: 16px; }
.card { border: 1px solid #e6eaf1; border-radius: 11px; background: white; box-shadow: 0 12px 30px #26324808; }
.filters { display: grid; gap: 10px; padding: 15px; border-bottom: 1px solid #edf0f5; }
.filters label,.decision-form label { display: grid; gap: 6px; color: #59667d; font-size: 11px; font-weight: 650; }
.filters input,.filters select,.decision-form select,.decision-form textarea,.decision-form input { width: 100%; border: 1px solid #dfe4ed; border-radius: 6px; padding: 9px 10px; color: #2c374d; background: #fff; font: inherit; font-size: 12px; }
.secondary-button,.pagination button { border: 1px solid #e1e6ef; border-radius: 7px; padding: 8px 11px; color: #52617a; background: #fff; cursor: pointer; }
.queue-list { max-height: 620px; overflow: auto; }
.queue-item { display: grid; width: 100%; gap: 5px; border: 0; border-bottom: 1px solid #eff1f5; padding: 14px 15px; color: #29354d; background: white; text-align: left; cursor: pointer; }
.queue-item:hover,.queue-item.selected { background: #f7f8ff; }
.queue-title { font-size: 13px; font-weight: 700; }
.queue-meta,.muted { color: #78839a; font-size: 11px; }
.status-pill { width: fit-content; border-radius: 20px; padding: 4px 8px; color: #4a5db7; background: #eef0ff; font-size: 10px; font-weight: 700; }
.pagination { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; color: #7d8798; font-size: 10px; }
.pagination div { display: flex; gap: 5px; }
.pagination button { padding: 6px 8px; font-size: 10px; }
.pagination button:disabled { opacity: .45; cursor: not-allowed; }
.details { min-height: 340px; padding: 20px; }
.details-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 15px; border-bottom: 1px solid #edf0f5; }
.details-header h2,.empty-details h2 { margin: 0; color: #29354d; font-size: 19px; }
.facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 16px 0; }
.facts div { min-width: 0; }
.facts dt { margin-bottom: 4px; color: #8791a3; font-size: 10px; }
.facts dd { margin: 0; color: #37445d; font-size: 12px; overflow-wrap: anywhere; }
.documents,.decision { border-top: 1px solid #edf0f5; padding-top: 15px; }
.documents h3,.decision h3 { margin: 0 0 10px; color: #354158; font-size: 14px; }
.document-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; border-top: 1px solid #f0f2f6; padding: 10px 0; }
.document-row div { display: grid; gap: 4px; min-width: 0; }
.document-row strong { color: #3d4960; font-size: 12px; overflow-wrap: anywhere; }
.document-row span { color: #8791a3; font-size: 10px; }
.text-button { border: 0; color: #536bd5; background: transparent; font-size: 11px; font-weight: 700; cursor: pointer; }
.decision { margin-top: 16px; }
.decision-form { display: grid; gap: 11px; }
.decision-form small { color: #8791a3; font-weight: 400; }
.primary-button { width: fit-content; border: 0; border-radius: 7px; padding: 10px 14px; color: white; background: #536bd5; font-size: 12px; font-weight: 700; cursor: pointer; }
.primary-button:disabled { opacity: .6; cursor: wait; }
.empty-state,.empty-details { padding: 28px 18px; color: #78839a; font-size: 12px; text-align: center; }
.empty-details { display: grid; min-height: 290px; align-content: center; }
.empty-details p,.review-notes,.created-record { color: #68758b; font-size: 12px; line-height: 1.6; }
.created-record { margin-top: 15px; border-radius: 6px; padding: 11px; color: #1d7652; background: #eaf8f1; }
.notice { margin: 12px 0; border-radius: 6px; padding: 10px 12px; font-size: 12px; }
.notice.success { color: #1d7652; background: #eaf8f1; }
.notice.error { color: #a63840; background: #fff0f0; }
@media (max-width: 850px) { .layout { grid-template-columns: 1fr; } .queue-list { max-height: 340px; } }
@media (max-width: 540px) { .page-header,.content { padding-right: 16px; padding-left: 16px; } .facts { grid-template-columns: 1fr; } .details { padding: 15px; } }
</style>
