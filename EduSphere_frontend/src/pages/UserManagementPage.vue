<script setup>
import { computed, onMounted, ref } from "vue";
import { requestApi } from "../services/api/client";
import { authState } from "../services/auth";

const pageSize = 100;
const users = ref([]);
const roles = ref([]);
const selectedRoleIds = ref({});
const loading = ref(false);
const loadingMore = ref(false);
const savingUserId = ref(null);
const errorMessage = ref("");
const notice = ref("");
const hasMore = ref(false);
const canManageUsers = computed(() => authState.user?.roles.includes("Super Admin")
  || authState.user?.permissions.includes("users.manage"));
const pendingCount = computed(() => users.value.filter((user) => !user.isActive).length);

function isPending(user) {
  return !user.isActive && user.roleIds.length === 0;
}

function accountStatus(user) {
  if (user.isActive) return "Active";
  return user.roleIds.length ? "Awaiting activation" : "Awaiting approval";
}

function hasRoleChanges(user) {
  const selected = selectedRoleIds.value[user.id] || [];
  return selected.length !== user.roleIds.length
    || user.roleIds.some((roleId) => !selected.includes(roleId));
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
  }).format(date);
}

async function loadUsers({ append = false } = {}) {
  const busy = append ? loadingMore : loading;
  busy.value = true;
  errorMessage.value = "";
  try {
    const offset = append ? users.value.length : 0;
    const { data } = await requestApi(`/users?limit=${pageSize}&offset=${offset}`);
    const received = data.users;
    users.value = append ? [...users.value, ...received] : received;
    for (const user of received) {
      selectedRoleIds.value[user.id] = [...user.roleIds];
    }
    hasMore.value = received.length === pageSize;
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "Unable to load accounts.";
  } finally {
    busy.value = false;
  }
}

async function loadPage() {
  if (!canManageUsers.value) return;
  loading.value = true;
  errorMessage.value = "";
  try {
    const [rolesResult, usersResult] = await Promise.all([
      requestApi("/roles"),
      requestApi(`/users?limit=${pageSize}&offset=0`),
    ]);
    roles.value = rolesResult.data.roles;
    users.value = usersResult.data.users;
    for (const user of users.value) {
      selectedRoleIds.value[user.id] = [...user.roleIds];
    }
    hasMore.value = users.value.length === pageSize;
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "Unable to load user management.";
  } finally {
    loading.value = false;
  }
}

function replaceUser(updated) {
  const index = users.value.findIndex((user) => user.id === updated.id);
  if (index >= 0) users.value.splice(index, 1, updated);
  selectedRoleIds.value[updated.id] = [...updated.roleIds];
}

async function saveRoles(user) {
  const roleIds = selectedRoleIds.value[user.id] || [];
  if (!roleIds.length || savingUserId.value !== null) return;
  const rolesChanged = hasRoleChanges(user);
  if (user.isActive && !rolesChanged) return;

  savingUserId.value = user.id;
  errorMessage.value = "";
  notice.value = "";
  try {
    const { data } = await requestApi(`/users/${user.id}`, {
      method: "PATCH",
      body: {
        ...(rolesChanged ? { roleIds } : {}),
        ...(!user.isActive ? { isActive: true } : {}),
      },
    });
    replaceUser(data.user);
    notice.value = !user.isActive
      ? `${user.fullName} has been activated and assigned a role.`
      : `Roles updated for ${user.fullName}.`;
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "Unable to update this account.";
  } finally {
    savingUserId.value = null;
  }
}

onMounted(loadPage);
</script>

<template>
  <main class="user-management-page">
    <header class="users-header">
      <RouterLink class="users-brand" to="/dashboard"><span aria-hidden="true">E</span>EduSphere</RouterLink>
      <div class="users-header-actions">
        <RouterLink to="/dashboard">Back to dashboard</RouterLink>
        <span>{{ authState.user?.fullName }}</span>
      </div>
    </header>

    <section class="users-content">
      <RouterLink class="users-back-link" to="/dashboard">← Dashboard</RouterLink>
      <div class="users-title-row">
        <div>
          <p class="users-eyebrow">ACCESS & ACCOUNTS</p>
          <h1>User management</h1>
          <p class="users-description">Review new account requests and assign the right school roles.</p>
        </div>
        <div class="pending-summary"><strong>{{ pendingCount }}</strong><span>awaiting approval</span></div>
      </div>

      <p v-if="notice" class="users-notice" role="status">{{ notice }}</p>
      <p v-if="errorMessage" class="users-error" role="alert">{{ errorMessage }}</p>
      <section class="users-panel" aria-label="Registered user accounts">
        <div class="panel-heading">
          <div><h2>Registered accounts</h2><p>New registrations appear first.</p></div>
          <span class="account-count">{{ users.length }} loaded</span>
        </div>

        <div v-if="loading" class="users-empty">Loading accounts…</div>
        <div v-else-if="!users.length && !errorMessage" class="users-empty">No user accounts to display.</div>
        <div v-else-if="users.length" class="users-table-wrap">
          <table>
            <thead>
              <tr><th>Account</th><th>Registered</th><th>Status</th><th>Assigned roles</th><th>Action</th></tr>
            </thead>
            <tbody>
              <tr v-for="user in users" :key="user.id">
                <td class="account-cell">
                  <strong>{{ user.fullName }}</strong>
                  <span>{{ user.email }}</span>
                </td>
                <td class="date-cell">{{ formatDate(user.createdAt) }}</td>
                <td><span class="status-badge" :class="{ 'status-pending': isPending(user), 'status-inactive': !user.isActive && !isPending(user) }">{{ accountStatus(user) }}</span></td>
                <td class="roles-cell">
                  <select
                    v-model="selectedRoleIds[user.id]"
                    multiple
                    :aria-label="`Roles for ${user.fullName}`"
                    :disabled="savingUserId !== null"
                  >
                    <option v-for="role in roles" :key="role.id" :value="role.id">{{ role.name }}</option>
                  </select>
                  <span v-if="user.roleAssignments.length" class="assignment-note">
                    Assigned {{ formatDate(user.roleAssignments[0].assignedAt) }}
                    <template v-if="user.roleAssignments[0].assignedBy"> · Admin #{{ user.roleAssignments[0].assignedBy }}</template>
                  </span>
                </td>
                <td>
                  <button
                    class="save-role-button"
                    type="button"
                    :disabled="savingUserId !== null || !selectedRoleIds[user.id]?.length || (user.isActive && !hasRoleChanges(user))"
                    @click="saveRoles(user)"
                  >
                    {{ savingUserId === user.id ? "Saving…" : isPending(user) ? "Approve account" : !user.isActive ? "Activate account" : "Save roles" }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="hasMore && !loading" class="load-more-row">
          <button type="button" class="load-more-button" :disabled="loadingMore" @click="loadUsers({ append: true })">
            {{ loadingMore ? "Loading…" : "Load more accounts" }}
          </button>
        </div>
      </section>
    </section>
  </main>
</template>

<style scoped>
.user-management-page { min-height: 100vh; color: #233149; background: #f5f7fb; font-family: 'DM Sans', 'Segoe UI', sans-serif; }
.users-header { display: flex; height: 70px; align-items: center; justify-content: space-between; padding: 0 max(28px, calc((100% - 1120px)/2)); border-bottom: 1px solid #e8ebf1; background: #fff; }
.users-brand { display: inline-flex; align-items: center; gap: 9px; color: #263a63; font-family: Manrope, sans-serif; font-size: 16px; font-weight: 800; text-decoration: none; }
.users-brand span { display: grid; width: 31px; height: 31px; place-items: center; border-radius: 9px; color: #fff; background: #526bd5; }
.users-header-actions { display: flex; align-items: center; gap: 22px; color: #8490a2; font-size: 11px; }.users-header-actions a,.users-back-link { color: #536bd5; font-weight: 700; text-decoration: none; }
.users-content { width: min(1120px, calc(100% - 48px)); margin: 0 auto; padding: 35px 0 70px; }
.users-back-link { font-size: 11px; }.users-title-row { display: flex; align-items: end; justify-content: space-between; gap: 22px; margin: 24px 0 27px; }.users-eyebrow { margin: 0 0 9px; color: #6579cf; font-size: 9px; font-weight: 800; letter-spacing: 1.4px; }.users-title-row h1 { margin: 0; color: #202c42; font-family: Manrope,sans-serif; font-size: clamp(29px,4vw,36px); letter-spacing: -1px; }.users-description { margin: 8px 0 0; color: #7d899b; font-size: 12px; }
.pending-summary { display: grid; min-width: 144px; gap: 4px; padding: 12px 16px; border: 1px solid #f1e4c6; border-radius: 10px; background: #fffaf0; }.pending-summary strong { color: #ae7f24; font-family: Manrope,sans-serif; font-size: 22px; }.pending-summary span { color: #957f54; font-size: 10px; }
.users-panel { overflow: hidden; border: 1px solid #e7ebf2; border-radius: 12px; background: #fff; box-shadow: 0 12px 34px #23314908; }.panel-heading { display: flex; align-items: center; justify-content: space-between; padding: 20px 22px; border-bottom: 1px solid #edf0f4; }.panel-heading h2 { margin: 0 0 5px; color: #29364d; font-size: 14px; }.panel-heading p { margin: 0; color: #8a95a5; font-size: 10px; }.account-count { color: #8a95a5; font-size: 10px; }
.users-table-wrap { overflow-x: auto; }table { width: 100%; border-collapse: collapse; text-align: left; }th { padding: 12px 17px; color: #8a95a5; background: #fafbfd; font-size: 9px; font-weight: 750; letter-spacing: .45px; text-transform: uppercase; white-space: nowrap; }td { padding: 14px 17px; border-top: 1px solid #f0f2f6; vertical-align: middle; }tbody tr:hover { background: #fcfdff; }.account-cell { min-width: 180px; }.account-cell strong,.account-cell span { display: block; }.account-cell strong { color: #344158; font-size: 11px; }.account-cell span { margin-top: 5px; color: #8792a2; font-size: 10px; }.date-cell { min-width: 105px; color: #748197; font-size: 10px; white-space: nowrap; }
.status-badge { display: inline-flex; border-radius: 16px; padding: 6px 9px; color: #267753; background: #eaf7f0; font-size: 9px; font-weight: 700; white-space: nowrap; }.status-pending { color: #9c701e; background: #fff4dc; }.status-inactive { color: #8b5960; background: #fbebed; }
.roles-cell { min-width: 190px; }.roles-cell select { width: 100%; min-height: 61px; border: 1px solid #e0e5ed; border-radius: 7px; padding: 5px; color: #3b4960; background: #fff; font: inherit; font-size: 10px; }.roles-cell option { padding: 4px; }.assignment-note { display: block; margin-top: 6px; color: #98a1af; font-size: 9px; }
.save-role-button,.load-more-button { border: 0; border-radius: 7px; padding: 9px 11px; color: #fff; background: #526bd5; font-size: 10px; font-weight: 700; white-space: nowrap; cursor: pointer; }.save-role-button:disabled,.load-more-button:disabled { opacity: .48; cursor: not-allowed; }.load-more-row { display: flex; justify-content: center; padding: 17px; border-top: 1px solid #edf0f4; }.load-more-button { border: 1px solid #e0e5f5; color: #526bd5; background: #fff; }
.users-empty { padding: 42px 18px; color: #8a95a5; font-size: 12px; text-align: center; }.users-notice,.users-error { margin: 0 0 15px; border-radius: 8px; padding: 12px 14px; font-size: 11px; }.users-notice { color: #267753; background: #eaf7f0; }.users-error { color: #a83e48; background: #fff0f1; }
@media (max-width: 620px) { .users-header { padding: 0 16px; }.users-header-actions { gap: 12px; }.users-header-actions span { display: none; }.users-content { width: calc(100% - 28px); padding-top: 24px; }.users-title-row { align-items: start; flex-direction: column; }.pending-summary { display: flex; align-items: center; gap: 8px; }.pending-summary strong { font-size: 18px; }.panel-heading { padding: 17px 14px; }th,td { padding: 12px; } }
</style>
