<script setup>
import { computed, onMounted, ref } from "vue";
import { apiBaseUrl, requestApi } from "../services/api/client";
import { authState } from "../services/auth";

const language = ref("en");
const roles = computed(() => authState.user?.roles || []);
const permissions = computed(() => authState.user?.permissions || []);
const isSuperAdmin = computed(() => roles.value.includes("Super Admin"));
const canManage = computed(() => isSuperAdmin.value || permissions.value.includes("timetable.manage") || permissions.value.includes("academics.manage"));
const isStudent = computed(() => roles.value.includes("Student"));
const loading = ref(false);
const errorMessage = ref("");
const entries = ref([]);
const assignments = ref([]);
const dashboard = ref(null);
const formVisible = ref(false);
const form = ref({ teacherAssignmentId: "", dayOfWeek: "1", periodNumber: "1", startTime: "", endTime: "", room: "" });

const copy = computed(() => language.value === "am" ? {
  timetable: "የጊዜ ሰሌዳ", schedule: "የጊዜ ሰሌዳውን ይመልከቱ", management: "አስተዳደር",
  studentDashboard: "የተማሪ ዳሽቦርድ", profile: "መገለጫ", attendance: "ክትትል",
  results: "የተለቀቁ ውጤቶች", documents: "ሰነዶች", correction: "የመረጃ እርማት",
  add: "ጊዜ አክል", save: "አስቀምጥ", cancel: "ሰርዝ"
} : {
  timetable: "Timetable", schedule: "View timetable", management: "Management",
  studentDashboard: "Student dashboard", profile: "Profile", attendance: "Attendance",
  results: "Published results", documents: "Authorized documents", correction: "Profile correction",
  add: "Add timetable entry", save: "Save", cancel: "Cancel"
});

async function load() {
  loading.value = true;
  errorMessage.value = "";
  try {
    if (isStudent.value) {
      const { data } = await requestApi("/student/dashboard");
      dashboard.value = data;
      entries.value = data.timetable || [];
    } else {
      const { data } = await requestApi("/timetable");
      entries.value = data.timetableEntries || [];
      if (canManage.value) {
        const result = await requestApi("/teacher-assignments?limit=100&offset=0");
        assignments.value = result.data.teacherAssignments || [];
      }
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "Unable to load timetable.";
  } finally {
    loading.value = false;
  }
}

async function saveEntry() {
  errorMessage.value = "";
  try {
    await requestApi("/timetable", { method: "POST", body: form.value });
    formVisible.value = false;
    form.value = { teacherAssignmentId: "", dayOfWeek: "1", periodNumber: "1", startTime: "", endTime: "", room: "" };
    await load();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "Unable to save timetable entry.";
  }
}

async function submitCorrection(event) {
  event.preventDefault();
  const formData = new FormData(event.target);
  try {
    await requestApi("/student/profile-corrections", {
      method: "POST",
      body: {
        fieldName: formData.get("fieldName"),
        requestedValue: formData.get("requestedValue"),
        reason: formData.get("reason")
      }
    });
    await load();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "Unable to submit correction request.";
  }
}

onMounted(load);
</script>

<template>
  <main class="phase-page">
    <header class="page-header">
      <div>
        <p class="eyebrow">{{ isStudent ? copy.studentDashboard : copy.timetable }}</p>
        <h1>{{ isStudent ? copy.studentDashboard : copy.schedule }}</h1>
      </div>
      <div class="language-switch">
        <button :class="{ selected: language === 'en' }" @click="language = 'en'">EN</button>
        <button :class="{ selected: language === 'am' }" @click="language = 'am'">አማ</button>
      </div>
    </header>

    <p v-if="errorMessage" class="error-message" role="alert">{{ errorMessage }}</p>
    <p v-if="loading">Loading...</p>

    <template v-if="isStudent && dashboard">
      <section class="card-grid">
        <article class="detail-card">
          <h2>{{ copy.profile }}</h2>
          <p><strong>{{ dashboard.profile.legalName }}</strong></p>
          <p>{{ dashboard.profile.studentNumber }}</p>
          <p v-if="dashboard.currentEnrollment">
            Grade {{ dashboard.currentEnrollment.gradeNumber }} · {{ dashboard.currentEnrollment.sectionName }} · {{ dashboard.currentEnrollment.academicYearName }}
          </p>
        </article>
        <article class="detail-card">
          <h2>{{ copy.attendance }}</h2>
          <p v-for="item in dashboard.attendance" :key="item.id">{{ item.attendanceDate }} · {{ item.status }}</p>
          <p v-if="!dashboard.attendance.length">No attendance history.</p>
        </article>
        <article class="detail-card">
          <h2>{{ copy.results }}</h2>
          <p v-for="item in dashboard.publishedResults" :key="item.id">
            {{ item.academicYearName }} · {{ item.termName }} · {{ item.subjectName }} · {{ item.weightedScore }}
          </p>
          <p v-if="!dashboard.publishedResults.length">No published results.</p>
        </article>
        <article class="detail-card">
          <h2>{{ copy.documents }}</h2>
          <p v-for="item in dashboard.documents" :key="item.id">
            <a :href="`${apiBaseUrl}/student/documents/${item.id}`" target="_blank" rel="noopener">{{ item.title }} · {{ item.documentType }}</a>
          </p>
          <p v-if="!dashboard.documents.length">No authorized documents.</p>
        </article>
      </section>

      <section class="detail-card">
        <h2>{{ copy.timetable }}</h2>
        <div v-for="item in entries" :key="item.id" class="timetable-row">
          Day {{ item.dayOfWeek }} · Period {{ item.periodNumber }} · {{ item.startTime }}–{{ item.endTime }} · {{ item.subjectName }} · {{ item.room || "No room" }}
        </div>
        <p v-if="!entries.length">No timetable is available for the current section.</p>
      </section>

      <section class="detail-card">
        <h2>{{ copy.correction }}</h2>
        <form @submit="submitCorrection">
          <label>Field<select name="fieldName"><option value="legalName">Legal name</option><option value="dateOfBirth">Date of birth</option><option value="gender">Gender</option><option value="address">Address</option></select></label>
          <label>Requested value<input name="requestedValue" required maxlength="1000" /></label>
          <label>Reason<textarea name="reason" required maxlength="1000"></textarea></label>
          <button type="submit">{{ copy.save }}</button>
        </form>
      </section>
    </template>

    <template v-else>
      <section v-if="canManage" class="toolbar">
        <button type="button" @click="formVisible = !formVisible">{{ copy.add }}</button>
      </section>
      <form v-if="formVisible" class="detail-card" @submit.prevent="saveEntry">
        <label>Teaching assignment<select v-model="form.teacherAssignmentId" required><option v-for="item in assignments" :key="item.id" :value="String(item.id)">{{ item.teacherName }} · {{ item.subjectName }} · {{ item.sectionName }}</option></select></label>
        <label>Day<select v-model="form.dayOfWeek"><option v-for="day in 7" :key="day" :value="String(day)">{{ day }}</option></select></label>
        <label>Period<input v-model="form.periodNumber" type="number" min="1" max="20" required /></label>
        <label>Start time<input v-model="form.startTime" type="time" required /></label>
        <label>End time<input v-model="form.endTime" type="time" required /></label>
        <label>Room<input v-model="form.room" maxlength="50" /></label>
        <button type="submit">{{ copy.save }}</button>
        <button type="button" @click="formVisible = false">{{ copy.cancel }}</button>
      </form>
      <section class="detail-card">
        <h2>{{ copy.timetable }}</h2>
        <div v-for="item in entries" :key="item.id" class="timetable-row">
          Day {{ item.dayOfWeek }} · Period {{ item.periodNumber }} · {{ item.startTime }}–{{ item.endTime }} · {{ item.teacherName }} · {{ item.subjectName }} · {{ item.sectionName }} · {{ item.room || "No room" }}
        </div>
        <p v-if="!entries.length">No timetable entries available.</p>
      </section>
    </template>
  </main>
</template>
