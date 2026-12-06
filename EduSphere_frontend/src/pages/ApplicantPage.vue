<script setup>
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { requestApi, requestApiBlob } from "../services/api/client";

const route = useRoute();
const router = useRouter();
const mode = computed(() => route.name === "application-status" ? "track" : "submit");
const grades = ref([]);
const form = ref({
  applicantName: "",
  dateOfBirth: "",
  gender: "",
  address: "",
  contactInformation: "",
  requestedGradeId: "",
  previousSchool: "",
});
const files = ref([]);
const applicationNumber = ref("");
const accessCode = ref("");
const submittedApplication = ref(null);
const trackedApplication = ref(null);
const errorMessage = ref("");
const notice = ref("");
const loading = ref(false);

const selectedGrade = computed(() => grades.value.find((grade) => String(grade.id) === String(form.value.requestedGradeId)));

onMounted(async () => {
  try {
    const { data } = await requestApi("/admission-grades");
    grades.value = data.grades;
  } catch (error) {
    errorMessage.value = error.message || "Unable to load the grade list.";
  }
});

function chooseFiles(event) {
  files.value = Array.from(event.target.files || []);
  errorMessage.value = "";
}

async function submitApplication() {
  errorMessage.value = "";
  notice.value = "";
  submittedApplication.value = null;
  if (!files.value.length) {
    errorMessage.value = "Upload at least one supporting document.";
    return;
  }
  const body = new FormData();
  for (const [key, value] of Object.entries(form.value)) {
    if (value !== "") body.set(key, value);
  }
  for (const file of files.value) {
    body.append("documents", file);
    body.append("documentTypes", "supporting_document");
  }
  loading.value = true;
  try {
    const { data } = await requestApi("/applications", { method: "POST", body });
    submittedApplication.value = data.application;
    applicationNumber.value = data.application.applicationNumber;
    accessCode.value = data.statusAccessCode;
    notice.value = "Your application is submitted and is awaiting review.";
  } catch (error) {
    errorMessage.value = error.message || "Unable to submit the application.";
  } finally {
    loading.value = false;
  }
}

async function trackApplication() {
  errorMessage.value = "";
  notice.value = "";
  trackedApplication.value = null;
  loading.value = true;
  try {
    const { data } = await requestApi("/applications/track", {
      method: "POST",
      body: { applicationNumber: applicationNumber.value, accessCode: accessCode.value },
    });
    trackedApplication.value = data.application;
  } catch (error) {
    errorMessage.value = error.message || "Unable to find that application.";
  } finally {
    loading.value = false;
  }
}

async function copyAccessCode() {
  try {
    await navigator.clipboard.writeText(accessCode.value);
    notice.value = "Tracking code copied.";
  } catch {
    notice.value = "Select and copy the tracking code before leaving this page.";
  }
}

async function downloadTrackedDocument(document) {
  errorMessage.value = "";
  try {
    const blob = await requestApiBlob(`/application-documents/${document.id}`, {
      headers: {
        "x-application-number": trackedApplication.value.applicationNumber,
        "x-application-access-code": accessCode.value,
      },
    });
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
</script>

<template>
  <main class="applicant-page">
    <header class="applicant-header">
      <a href="/" class="applicant-brand">EduSphere</a>
      <div class="applicant-links">
        <RouterLink to="/apply">Apply</RouterLink>
        <RouterLink to="/application-status">Check application status</RouterLink>
        <RouterLink to="/login">Staff sign in</RouterLink>
      </div>
    </header>

    <section class="applicant-card">
      <p class="eyebrow">ADMISSIONS · GRADES 9–12</p>
      <h1>{{ mode === "submit" ? "Online admission application" : "Check your application" }}</h1>
      <p class="description">
        {{ mode === "submit"
          ? "Submit applicant details and supporting documents. A registrar must review the application before enrollment."
          : "Use the application number and one-time tracking code provided after submission." }}
      </p>

      <form v-if="mode === 'submit' && !submittedApplication" class="applicant-form" @submit.prevent="submitApplication">
        <label>
          <span>Applicant full name</span>
          <input v-model="form.applicantName" required maxlength="150" autocomplete="name" />
        </label>
        <label>
          <span>Date of birth</span>
          <input v-model="form.dateOfBirth" required type="date" />
        </label>
        <label>
          <span>Contact information</span>
          <input v-model="form.contactInformation" required maxlength="255" autocomplete="email" />
        </label>
        <label>
          <span>Requested grade</span>
          <select v-model="form.requestedGradeId" required>
            <option value="" disabled>Select a grade</option>
            <option v-for="grade in grades" :key="grade.id" :value="String(grade.id)">
              Grade {{ grade.gradeNumber }}
            </option>
          </select>
        </label>
        <label>
          <span>Gender <small>(optional)</small></span>
          <input v-model="form.gender" maxlength="20" />
        </label>
        <label>
          <span>Previous school <small>(optional)</small></span>
          <input v-model="form.previousSchool" maxlength="200" />
        </label>
        <label class="wide-field">
          <span>Address <small>(optional)</small></span>
          <textarea v-model="form.address" rows="3" maxlength="5000"></textarea>
        </label>
        <label class="wide-field">
          <span>Supporting documents <small>PDF, JPEG or PNG; up to 5 MB each, five files maximum</small></span>
          <input type="file" accept="application/pdf,image/jpeg,image/png" multiple required @change="chooseFiles" />
          <span v-if="files.length" class="file-list">{{ files.map((file) => file.name).join(", ") }}</span>
        </label>
        <p v-if="selectedGrade" class="wide-field helper-text">Requested placement: Grade {{ selectedGrade.gradeNumber }}.</p>
        <button class="primary-button wide-field" type="submit" :disabled="loading || !grades.length">
          {{ loading ? "Submitting…" : "Submit application" }}
        </button>
      </form>

      <section v-else-if="mode === 'submit' && submittedApplication" class="result-card" role="status">
        <h2>Application submitted</h2>
        <p>Application number: <strong>{{ submittedApplication.applicationNumber }}</strong></p>
        <p>Status: <strong>{{ submittedApplication.status }}</strong></p>
        <p class="security-note">Save this tracking code now. It is shown only once and is needed to check the application and retrieve private records.</p>
        <label>
          <span>One-time tracking code</span>
          <input :value="accessCode" readonly class="code-field" />
        </label>
        <div class="actions">
          <button type="button" class="secondary-button" @click="copyAccessCode">Copy tracking code</button>
          <button type="button" class="primary-button" @click="router.push('/application-status')">Check status</button>
        </div>
      </section>

      <form v-else class="applicant-form track-form" @submit.prevent="trackApplication">
        <label>
          <span>Application number</span>
          <input v-model="applicationNumber" required maxlength="40" autocomplete="off" />
        </label>
        <label>
          <span>Tracking code</span>
          <input v-model="accessCode" required minlength="64" maxlength="64" autocomplete="off" />
        </label>
        <button class="primary-button wide-field" type="submit" :disabled="loading">
          {{ loading ? "Checking…" : "Check status" }}
        </button>
        <section v-if="trackedApplication" class="result-card wide-field" role="status">
          <h2>Application status</h2>
          <p>Applicant: <strong>{{ trackedApplication.applicantName }}</strong></p>
          <p>Application: <strong>{{ trackedApplication.applicationNumber }}</strong></p>
          <p>Status: <strong>{{ trackedApplication.status }}</strong></p>
          <p v-if="trackedApplication.reviewNotes">Registrar notes: {{ trackedApplication.reviewNotes }}</p>
          <p v-if="trackedApplication.submittedAt">Submitted: {{ new Date(trackedApplication.submittedAt).toLocaleDateString() }}</p>
          <div v-if="trackedApplication.documents?.length" class="tracked-documents">
            <h3>Submitted documents</h3>
            <div v-for="document in trackedApplication.documents" :key="document.id">
              <span>{{ document.originalName }} · {{ document.documentType }}</span>
              <button type="button" class="text-button" @click="downloadTrackedDocument(document)">Download</button>
            </div>
          </div>
        </section>
      </form>

      <p v-if="notice" class="notice success" role="status">{{ notice }}</p>
      <p v-if="errorMessage" class="notice error" role="alert">{{ errorMessage }}</p>
    </section>
  </main>
</template>

<style scoped>
.applicant-page { min-height: 100vh; padding: 24px clamp(16px, 5vw, 72px) 60px; color: #263248; background: #f5f7fb; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
.applicant-header { display: flex; max-width: 1080px; align-items: center; justify-content: space-between; gap: 18px; margin: 0 auto; }
.applicant-brand { color: #293a70; font-size: 19px; font-weight: 800; text-decoration: none; }
.applicant-links { display: flex; flex-wrap: wrap; gap: 16px; }
.applicant-links a { color: #5366bb; font-size: 13px; font-weight: 650; text-decoration: none; }
.applicant-card { width: min(100%, 760px); margin: 42px auto 0; border: 1px solid #e5e9f1; border-radius: 14px; padding: clamp(22px, 5vw, 40px); background: white; box-shadow: 0 18px 50px #25365a0c; }
.eyebrow { margin: 0 0 8px; color: #6277d3; font-size: 10px; font-weight: 800; letter-spacing: .12em; }
h1 { margin: 0; color: #29354d; font-size: clamp(25px, 4vw, 34px); }
.description { margin: 10px 0 24px; color: #748096; font-size: 14px; line-height: 1.65; }
.applicant-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.applicant-form label,.result-card label { display: grid; gap: 7px; color: #45516a; font-size: 12px; font-weight: 650; }
.applicant-form label small { color: #8791a3; font-size: 11px; font-weight: 400; }
.applicant-form input,.applicant-form select,.applicant-form textarea,.result-card input { width: 100%; min-width: 0; border: 1px solid #dfe4ed; border-radius: 7px; padding: 11px 12px; color: #29354d; background: #fff; font: inherit; font-size: 13px; }
.applicant-form input:focus,.applicant-form select:focus,.applicant-form textarea:focus { border-color: #536bd5; outline: 3px solid #536bd51b; }
.wide-field { grid-column: 1 / -1; }
.file-list,.helper-text { color: #78839a; font-size: 12px; font-weight: 400; overflow-wrap: anywhere; }
.primary-button,.secondary-button { border: 0; border-radius: 7px; padding: 12px 15px; color: #fff; background: #536bd5; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.primary-button:disabled { opacity: .6; cursor: wait; }
.secondary-button { border: 1px solid #dfe4ed; color: #53617a; background: #fff; }
.result-card { margin-top: 18px; border: 1px solid #e5e9f1; border-radius: 9px; padding: 18px; background: #fafbff; }
.result-card h2 { margin: 0 0 12px; color: #29354d; font-size: 18px; }
.result-card p { color: #657187; font-size: 13px; line-height: 1.55; }
.result-card strong { color: #29354d; }
.tracked-documents { margin-top: 15px; border-top: 1px solid #e8ebf2; padding-top: 12px; }
.tracked-documents h3 { margin: 0 0 8px; color: #354158; font-size: 13px; }
.tracked-documents div { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; color: #68758b; font-size: 11px; }
.text-button { border: 0; color: #536bd5; background: transparent; font-size: 11px; font-weight: 700; cursor: pointer; }
.result-card .security-note { border-left: 3px solid #d4a73b; padding-left: 10px; }
.result-card .code-field { font-family: ui-monospace, monospace; font-size: 12px; }
.actions { display: flex; flex-wrap: wrap; gap: 9px; margin-top: 13px; }
.notice { margin: 16px 0 0; border-radius: 6px; padding: 10px 12px; font-size: 12px; }
.notice.success { color: #1d7652; background: #eaf8f1; }
.notice.error { color: #a63840; background: #fff0f0; }
@media (max-width: 620px) { .applicant-header { align-items: flex-start; flex-direction: column; } .applicant-card { margin-top: 28px; } .applicant-form { grid-template-columns: 1fr; } }
</style>
