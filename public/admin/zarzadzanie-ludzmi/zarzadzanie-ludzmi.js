// Zarządzanie ludźmi (KRKG-0049): the members table (status, live filter, Drive-folder mapping,
// Zawieś/Usuń/Przywróć, and the new Rola column), plus the Sheets backup sync. Split out of the
// original single-page admin.js. showReauth/hideReauth/escapeHtml/escapeAttr/
// sheetSyncStatusMessage/formatDateTime come from ../admin-shared.js, loaded before this file.
// whoamiPath is this page's own /admin/members/whoami (not /admin/whoami like the other 3 admin
// pages) - it also accepts a Firestore 'hovding'/'admin' role, not just the admin allowlist, and
// reports isAdmin so a plain hovding never triggers the role-assignment-only fetches below
// (GET /admin/roles is still admin-only and would 403 for them).
let isAdminCaller = false;
let isAccountantOnlyCaller = false;
let accountlessCreationOptionsReady = false;
let accountlessTableLoaded = false;
// Wpisowe management needs requireSkladkiAccess (accountant/Firestore-admin role, or the env admin
// allowlist), same as the Lista Wyjazdowa Składki page - a plain hovding with neither must not
// see or use the new Wpisowe column, even though this page's own admin-or-hovding gate lets them
// in. Also requires the live kruki Google Group membership GET /lista-wyjazdowa/my-role itself
// gates on - an admin-allowlist account that isn't a club member gets caught by the try/catch
// below and simply doesn't see the column, same as it can't reach the Składki page either.
let canManageSkladki = false;
initGoogleSignIn({
  buttonIds: ['google-signin-button'],
  whoamiPath: '/admin/members/whoami',
  onSignedIn: async payload => {
    document.getElementById('admin-signin').hidden = true;
    document.getElementById('admin-email').textContent = payload.email;
    isAdminCaller = payload.isAdmin === true;
    const isAccountant = payload.isAccountant === true;
    isAccountantOnlyCaller = isAccountant && payload.isAdmin !== true && payload.isHovding !== true;
    document.getElementById('membership-management-section').closest('section').hidden = isAccountantOnlyCaller;
    document.getElementById('accountless-owner-field').hidden = !isAccountantOnlyCaller;
    document.getElementById('accountless-description-admin').hidden = isAccountantOnlyCaller;
    document.getElementById('accountless-description-accountant').hidden = !isAccountantOnlyCaller;
    document.getElementById('membership-role-header').hidden = !isAdminCaller;
    // Admin-only (KRKG bugfix): a hovding manages member records but must not trigger the
    // Sheets backup sync or the Google Group drift check - both now also 403 server-side
    // (handleAdminMembersSynchronize/handleAdminMembersGroupSync use authenticateAdmin), this
    // just keeps the buttons from being shown at all.
    document.getElementById('membership-sheet-sync-section').hidden = !isAdminCaller;
    document.getElementById('membership-group-sync-section').hidden = !isAdminCaller;
    if (!isAccountantOnlyCaller) {
      try {
        ({ canManageSkladki } = await apiFetch('/lista-wyjazdowa/my-role', { method: 'GET' }, showReauth, hideReauth));
      } catch {
        canManageSkladki = false;
      }
    }
    document.getElementById('membership-wpisowe-header').hidden = !canManageSkladki;
    // KRKG-0087: only an administrator may merge an accountless person with an account.
    document.getElementById('accountless-merge-section').hidden = !isAdminCaller;
    if (isAccountantOnlyCaller) {
      const addButton = document.getElementById('accountless-add-toggle');
      addButton.disabled = true;
      accountlessCreationOptionsReady = await loadAccountlessCreationOptions();
      addButton.disabled = false;
      loadAccountless();
    } else {
      loadMembershipMembers();
      loadAccountless();
    }
    document.getElementById('admin-checking').hidden = true;
    document.getElementById('admin-panel').hidden = false;
  },
  onSignedOut: () => {
    document.getElementById('admin-panel').hidden = true;
    document.getElementById('admin-checking').hidden = true;
    document.getElementById('admin-signin').hidden = false;
  },
  onForbidden: () => {
    document.getElementById('admin-checking').hidden = true;
    document.getElementById('admin-signin').hidden = true;
    document.getElementById('admin-forbidden').hidden = false;
  },
});

// A transition always removes the member from the visible status group, so patching that one row
// is sufficient and avoids displacing the administrator's current scroll position and focus.
async function postMembershipTransition(row, email, transition) {
  const list = document.getElementById('membership-members-list');
  const result = await window.MutationFeedback.confirmed({
    control: row.querySelector(`[data-transition="${transition}"]`),
    // The row is removed by apply(), so there is nothing left to anchor on: show the "saved" toast.
    fallbackAnchor: 'toast',
    execute: () => apiFetch(
      '/admin/members/transition',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, transition }) },
      showReauth,
      hideReauth,
    ),
    apply: () => {
      membershipMembersCache.members = membershipMembersCache.members.filter(member => member.email !== email);
      row.remove();
      if (!list.querySelector('.membership-member')) list.innerHTML = '<tr><td colspan="12" class="czl-empty">Brak członków w tym statusie.</td></tr>';
    },
    shouldShowCheck: result => !sheetSyncStatusMessage(result.sheetSyncStatus),
    viewRoot: list,
    refreshFragment: loadMembershipMembers,
  });
  return result.sheetSyncStatus;
}

document.getElementById('membership-synchronize').addEventListener('click', async () => {
  const button = document.getElementById('membership-synchronize');
  const status = document.getElementById('membership-synchronize-status');
  status.textContent = 'Synchronizowanie...';
  let sheetWarning = null;
  try {
    await window.MutationFeedback.confirmed({
      control: button,
      execute: () => apiFetch('/admin/members/synchronize', { method: 'POST' }, showReauth, hideReauth).then(result => {
        sheetWarning = sheetSyncStatusMessage(result.sheetSyncStatus);
        if (sheetWarning) throw new Error(sheetWarning);
      }),
      apply: () => { status.textContent = ''; },
      refreshFragment: async () => { status.textContent = ''; },
    });
  } catch (err) {
    status.textContent = sheetWarning ?? `Błąd: ${err.message}`;
  }
});

// KRKG-0065: on-demand only (never on page load) - the Apps Script behind this hit Google's daily
// Groups-read quota in production when KRKG-0046 called it on every ordinary auth check, so this
// stays a manual, rarely-clicked diagnostic rather than anything automatic.
document.getElementById('membership-group-sync-check').addEventListener('click', async () => {
  const result = document.getElementById('membership-group-sync-result');
  result.textContent = 'Sprawdzanie...';
  try {
    const { onlyInFirestore, onlyInGroup } = await apiFetch('/admin/members/group-sync', { method: 'GET' }, showReauth, hideReauth);
    if (onlyInFirestore.length === 0 && onlyInGroup.length === 0) {
      result.textContent = 'Zsynchronizowane - te same osoby w bazie i w grupie.';
      return;
    }
    const renderList = (title, emails) => emails.length === 0 ? '' : `
      <p style="margin-bottom:0.25rem;"><strong>${escapeHtml(title)}</strong></p>
      <ul style="margin:0 0 0.75rem 1.25rem;">${emails.map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul>
    `;
    result.innerHTML =
      renderList('W bazie danych, brak w grupie:', onlyInFirestore) +
      renderList('W grupie, brak w bazie danych:', onlyInGroup);
  } catch (err) {
    result.textContent = `Błąd: ${err.message}`;
  }
});

const MEMBERSHIP_ACTIONS_BY_STATUS = {
  active: [{ transition: 'suspend', label: 'Zawieś' }, { transition: 'remove', label: 'Usuń' }],
  suspended: [{ transition: 'reactivate', label: 'Przywróć' }, { transition: 'remove', label: 'Usuń' }],
  removed: [],
  rejected: [],
};

// Every public About-Us category (about-us.ts's ABOUT_US_CATEGORIES) - deliberately all of them,
// unlike TRANSFER_TARGET_CATEGORIES on the Publiczne wizytówki page (which excludes Emeryci for
// the unrelated photo-transfer feature): a retired member can still be a logged-in Firestore
// member whose account needs linking to their Emeryci folder.
const DRIVE_FOLDER_LINK_CATEGORIES = ['Założyciele', 'Blachowi', 'Niewiasty', 'Emeryci', 'Kandydaci'];

// Cached across loadMembershipMembers calls (status-filter changes, "usuń" actions) so switching
// the status filter repeatedly doesn't re-fetch all 4 categories' folder lists every time - the
// admin panel's own folder structure doesn't change within one open session.
let driveFolderOptionsPromise = null;

function loadDriveFolderOptions() {
  if (!driveFolderOptionsPromise) {
    driveFolderOptionsPromise = Promise.all(
      DRIVE_FOLDER_LINK_CATEGORIES.map(category =>
        apiFetch(`/admin/people?category=${encodeURIComponent(category)}`, { method: 'GET' }, showReauth, hideReauth),
      ),
    ).then(results => {
      const options = [];
      results.forEach((data, i) => {
        for (const p of data.people || []) {
          options.push({ folderId: p.folderId, label: `${DRIVE_FOLDER_LINK_CATEGORIES[i]} / ${p.name}` });
        }
      });
      return options;
    });
  }
  return driveFolderOptionsPromise;
}

// KRKG-0049: every granted role at once (GET /admin/roles), so the Rola column doesn't need one
// fetch per row. Re-fetched on every loadMembershipMembers() call (unlike driveFolderOptions
// above) since role changes happen on this same page and must show up on the next status-filter
// switch or reload - a Map from email to that member's roles array. Admin-only endpoint (role
// assignment is more sensitive than plain people-management) - skipped entirely for a hovding,
// who would just get a 403 that would otherwise fail the whole Promise.all in loadMembershipMembers.
async function loadRolesByEmail() {
  if (!isAdminCaller) return new Map();
  const { roles } = await apiFetch('/admin/roles', { method: 'GET' }, showReauth, hideReauth);
  return new Map(roles.map(r => [r.email, r.roles]));
}

// GET /lista-wyjazdowa/roster is the only endpoint that already carries wpisoweStatus for every
// member at once (built for the Składki page) - reused here rather than adding a second one.
async function loadWpisoweByEmail() {
  if (!canManageSkladki) return new Map();
  try {
    const { roster } = await apiFetch('/lista-wyjazdowa/roster', { method: 'GET' }, showReauth, hideReauth);
    return new Map(roster.map(m => [m.email, m.wpisoweStatus]));
  } catch {
    return new Map();
  }
}

// Sections/categories don't change within one open admin session - cached the same way
// driveFolderOptions is above. Uses GET /admin/lookup-lists (admin-allowlist-gated), not
// GET /lista-wyjazdowa/lookup-lists, since an admin-allowlist account isn't guaranteed to also be
// a kruki-group member. One shared fetch backs both loadSections() and loadCategories() below.
let lookupListsPromise = null;
function loadLookupLists() {
  if (!lookupListsPromise) {
    lookupListsPromise = apiFetch('/admin/lookup-lists', { method: 'GET' }, showReauth, hideReauth);
  }
  return lookupListsPromise;
}
function loadSections() {
  return loadLookupLists().then(data => data.sections ?? []);
}
// "Typ członka" (KRKG-0050, shown to the admin/hovding as "Status" - see the Status <th>'s
// comment in index.html; the unrelated account-state filter above is labeled "Konto" precisely so
// it doesn't collide with this) - lookupLists/categories, "Rola" in the original sheet; a different,
// unrelated taxonomy from the public About-Us Drive folder categories (Blachowi/Niewiasty/
// Emeryci/Kandydaci) used on the Publiczne wizytówki page - see design.md's note on this ambiguity.
function loadCategories() {
  return loadLookupLists().then(data => data.categories ?? []);
}
// lookupLists/weapons - same list "Mój profil" (profil.js's populateWeaponCheckboxes) offers a
// member for their own listaWyjazdowaProfile.weaponIds; the Broń column here lets an
// admin/hovding set or correct it on someone else's behalf (see weaponCheckboxesHtml below).
function loadWeapons() {
  return loadLookupLists().then(data => data.weapons ?? []);
}

// 3-letter Sekcja abbreviations (KRKG-0063) for the compact, sticky first column - a display-only
// convenience, not a second source of truth: sections/seed-lookup-lists.ts's fixed 6-id set is
// still where a section's real label (and member-area.css's colors) come from. Falls back to the
// id's own first 3 letters for anything not in this map (e.g. "nieznana"), same
// never-hide-an-unresolved-reference spirit as the raw-id fallback below.
const SECTION_ABBR = {
  bydgoszcz: 'BDG',
  czukcze: 'CZU',
  krakow: 'KRK',
  poznan: 'POZ',
  warszawa: 'WAW',
  wroclaw: 'WRO',
};
function sectionAbbr(sectionId) {
  return SECTION_ABBR[sectionId] ?? (sectionId ?? '').slice(0, 3).toUpperCase();
}

// A retired section (design.md §5, mirrors czlonkowie.js/profil.js) is withdrawn from *new*
// selection, but must still resolve for a member who already has it. A sectionId with no
// matching entry at all (e.g. "nieznana", migrate-existing-members.ts's fallback for an unknown
// section) gets a synthesized fallback option instead of vanishing from the dropdown entirely -
// same "never hide an unresolved reference" fix as czlonkowie.js/profil.js. Options show the
// abbreviation, not the full label (KRKG-0063) - the <select> itself is now the compact colored
// cell, so its collapsed and expanded states stay the same width; the full name is still one
// click/tap away as each <option>'s title-less native tooltip via its own text, and via this
// cell's own title attribute set in the change handler below.
function sectionOptions(sections, currentSectionId) {
  const options = sections
    .filter(s => !s.retired || s.id === currentSectionId)
    .map(s => `<option value="${escapeAttr(s.id)}" ${s.id === currentSectionId ? 'selected' : ''}>${escapeHtml(sectionAbbr(s.id))}</option>`);
  if (currentSectionId && !sections.some(s => s.id === currentSectionId)) {
    options.unshift(`<option value="${escapeAttr(currentSectionId)}" selected>${escapeHtml(sectionAbbr(currentSectionId))}</option>`);
  }
  return options.join('');
}

// Same "Brak"-as-null + never-hide-an-unresolved-reference shape as sectionOptions above, but
// categoryId is nullable (unlike sectionId) - "no typ przypisany yet" is a normal, common state
// for anyone who predates KRKG-0050, not an error, so it gets an explicit empty option instead of
// silently falling back to whatever the first real category happens to be.
function categoryOptions(categories, currentCategoryId) {
  const options = categories
    .filter(c => !c.retired || c.id === currentCategoryId)
    .map(c => `<option value="${escapeAttr(c.id)}" ${c.id === currentCategoryId ? 'selected' : ''}>${escapeHtml(c.label)}</option>`);
  if (currentCategoryId && !categories.some(c => c.id === currentCategoryId)) {
    options.unshift(`<option value="${escapeAttr(currentCategoryId)}" selected>${escapeHtml(currentCategoryId)}</option>`);
  }
  options.unshift(`<option value="" ${currentCategoryId ? '' : 'selected'}>Brak</option>`);
  return options.join('');
}

// Typ (categoryId) colors the whole Typ <td> background (KRKG-0052) rather than wrapping the name
// in a pill (KRKG-0057's approach - still used by Spis Ludności/Lista Wyjazdowa, which have no
// dedicated Typ column to color instead). Only emits data-category when a value is actually set -
// an absent attribute means member-area.css's [data-category] rule simply doesn't match, so an
// unassigned Typ stays the table's plain background instead of some in-between fallback shade.
// Has to stay in sync with the select's value on every change (see the change handler's
// categoryId branch below, which updates/clears the Typ <td>'s own data-category/title).
function categoryCellAttrs(categoryId, categories) {
  if (!categoryId) return '';
  const label = categories.find(c => c.id === categoryId)?.label;
  return `data-category="${escapeAttr(categoryId)}" title="${escapeAttr(label || categoryId)}"`;
}

// A member can hold more than one of these at once (e.g. accountant + admin), so the Rola column
// is a checkbox per role rather than a single-choice dropdown - see roleCheckboxesHtml below.
// Only rendered for an admin caller (see roleCheckboxesHtml/isAdminCaller) - a hovding can see
// and edit member profiles/status/Drive-folder on this page, but not grant roles, including
// 'hovding' itself.
const ASSIGNABLE_ROLES = [
  { value: 'accountant', label: 'Księgowy' },
  { value: 'hovding', label: 'Hovding' },
  { value: 'admin', label: 'Admin' },
];
const ROLE_LABELS = Object.fromEntries(ASSIGNABLE_ROLES.map(r => [r.value, r.label]));

// Sekcja/Status pills above both tables (Członkowie, Osoby bez konta), counting that table's people
// and doubling as its filters (shared/summary-filter.js). Each table has its own filter.
function summaryFilterColumns(filter, people, sections, categories) {
  const sectionLabelById = new Map(sections.map(s => [s.id, s.label]));
  const categoryLabelById = new Map(categories.map(c => [c.id, c.label]));
  const sectionLabelOf = id => (id === null ? 'Bez sekcji' : (sectionLabelById.get(id) ?? id));
  const categoryLabelOf = id => (id === null ? 'Brak statusu' : (categoryLabelById.get(id) ?? id));
  const sectionCounts = new Map();
  const categoryCounts = new Map();
  for (const person of people) {
    const sectionId = person.sectionId || null;
    const categoryId = person.categoryId || null;
    sectionCounts.set(sectionId, (sectionCounts.get(sectionId) ?? 0) + 1);
    categoryCounts.set(categoryId, (categoryCounts.get(categoryId) ?? 0) + 1);
  }
  summaryFilterPrune(filter, { section: sectionCounts.keys(), category: categoryCounts.keys() });
  const byLabel = labelOf => (a, b) => labelOf(a).localeCompare(labelOf(b), 'pl');
  const badge = count => `<span class="lw-summary-badge">${count}</span>`;
  const sectionChips = [...sectionCounts.keys()].sort(byLabel(sectionLabelOf)).map(id => {
    const content = `${escapeHtml(sectionLabelOf(id))}${badge(sectionCounts.get(id))}`;
    return id === null
      ? summaryFilterChipHtml(filter, 'section', null, { content })
      : summaryFilterChipHtml(filter, 'section', id, { className: 'section-pill', attrs: `data-section="${escapeAttr(id)}"`, content });
  }).join('');
  const categoryChips = [...categoryCounts.keys()].sort(byLabel(categoryLabelOf)).map(id => {
    const label = categoryLabelOf(id);
    return id === null
      ? summaryFilterChipHtml(filter, 'category', null, { content: `${escapeHtml(label)}${badge(categoryCounts.get(id))}` })
      : summaryFilterChipHtml(filter, 'category', id, {
          className: 'category-name-pill',
          attrs: `data-category="${escapeAttr(id)}" title="${escapeAttr(label)}"`,
          content: `${categoryPillBroccoliIconHtml(id, 'category-label')}${escapeHtml(label)}${badge(categoryCounts.get(id))}`,
        });
  }).join('');
  return summaryFilterBlockHtml(filter, [
    { heading: 'Filtruj wg sekcji', chipsHtml: sectionChips },
    { heading: 'Filtruj wg statusu', chipsHtml: categoryChips },
  ]);
}

// '' and null both mean "no section/status" here (an unset <select> saves ''), same pill.
function personFilterValues(person) {
  return { section: person.sectionId || null, category: person.categoryId || null };
}

const membershipFilter = createSummaryFilter(['section', 'category'], { key: LIST_PREFERENCE_KEYS.adminSummaryFilter, slot: 'membership' });
wireSummaryFilter(document.getElementById('membership-summary-filter'), membershipFilter, () => rerenderMembershipMembers());

function renderMembershipSummary() {
  const { members, sections, categories } = membershipMembersCache;
  document.getElementById('membership-summary-filter').innerHTML = members.length
    ? summaryFilterColumns(membershipFilter, members, sections, categories)
    : '';
}

// Cached from the last successful load so the free-text filter can re-render instantly without
// re-fetching - cleared/replaced on every status change or data-changing action.
let membershipMembersCache = { members: [], status: 'active', driveFolderOptions: [], rolesByEmail: new Map(), sections: [], categories: [], weapons: [], wpisoweByEmail: new Map() };

async function loadMembershipMembers() {
  const status = document.getElementById('membership-status-filter').value;
  const list = document.getElementById('membership-members-list');
  list.textContent = 'Ładowanie...';
  try {
    const [{ members }, driveFolderOptions, rolesByEmail, sections, categories, weapons, wpisoweByEmail] = await Promise.all([
      apiFetch(`/admin/members?status=${encodeURIComponent(status)}`, { method: 'GET' }, showReauth, hideReauth),
      loadDriveFolderOptions(),
      loadRolesByEmail(),
      loadSections(),
      loadCategories(),
      loadWeapons(),
      loadWpisoweByEmail(),
    ]);
    membershipMembersCache = { members, status, driveFolderOptions, rolesByEmail, sections, categories, weapons, wpisoweByEmail };
    renderMembershipSummary();
    renderMembershipMembers(filterMembershipMembers(members), status, driveFolderOptions, rolesByEmail, sections, categories, weapons, wpisoweByEmail);
  } catch (err) {
    list.textContent = `Błąd: ${err.message}`;
  }
}

function filterMembershipMembers(allMembers) {
  let members = allMembers.filter(m => summaryFilterMatches(membershipFilter, personFilterValues(m)));
  if (document.getElementById('membership-no-folder-filter').checked) members = members.filter(m => !m.driveFolderId);
  const needle = document.getElementById('membership-members-filter').value.trim().toLocaleLowerCase('pl');
  if (!needle) return members;
  return members.filter(m =>
    [m.lastName, m.firstName, m.nickname, m.email, m.sectionId].some(v => (v ?? '').toString().toLocaleLowerCase('pl').includes(needle)),
  );
}

// Re-renders from the already-cached data (no re-fetch) - shared by both the free-text filter
// input and a sortable-header click (membershipSortState below), so filtering and sorting always
// compose the same way regardless of which one changed last.
function rerenderMembershipMembers() {
  renderMembershipSummary();
  const { members, status, driveFolderOptions, rolesByEmail, sections, categories, weapons, wpisoweByEmail } = membershipMembersCache;
  renderMembershipMembers(filterMembershipMembers(members), status, driveFolderOptions, rolesByEmail, sections, categories, weapons, wpisoweByEmail);
}

document.getElementById('membership-members-filter').addEventListener('input', rerenderMembershipMembers);
document.getElementById('membership-no-folder-filter').addEventListener('change', rerenderMembershipMembers);

// Click-to-sort wiring (shared/sortable-table.js) - the table's thead is static HTML here (unlike
// Składki's), including the Rola/Wpisowe headers that stay in the DOM (just `hidden`) when the
// viewer can't use those columns, so this only ever needs to run once, no .refresh() calls.
const membershipSortState = initSortableTable(document.getElementById('membership-table'), {
  defaultKey: 'section',
  onChange: rerenderMembershipMembers,
});

function memberFocusId(email, control) {
  return `member-${encodeURIComponent(email)}-${control}`;
}

function roleCheckboxesHtml(email, roles) {
  const current = new Set(roles ?? []);
  return ASSIGNABLE_ROLES.map(
    r => `
        <label class="member-role-label">
          <input id="${memberFocusId(email, `role-${r.value}`)}" type="checkbox" class="member-role-checkbox" value="${r.value}" ${current.has(r.value) ? 'checked' : ''} />
          ${r.label}
        </label>`,
  ).join('');
}

// KRKG-0108: the server only honours a Firestore role while its holder is an active member
// (roles.ts getEffectiveRoles), so a grant still stored for a suspended/removed/pending member is
// shown - it's still editable here - but flagged as currently having no effect.
function inactiveRolesHintHtml(status, roles) {
  if (status === 'active' || !roles?.length) return '';
  return '<p class="member-roles-inactive-hint">Nieaktywne — role działają tylko dla aktywnych członków.</p>';
}

// A retired weapon (same "still resolve for someone who already has it" rule as
// sectionOptions/categoryOptions above) stays offered here if this member currently has it
// checked, otherwise drops out of new selection - mirrors profil.js's selectableLookupItems.
function weaponCheckboxesHtml(email, weapons, currentWeaponIds, categoryId) {
  if (!window.ProfilePanel.isWeaponAllowedCategory(categoryId)) return '';
  const current = new Set(currentWeaponIds ?? []);
  return weapons
    .filter(w => !w.retired || current.has(w.id))
    .map(
      w => `
        <label class="member-role-label">
          <input id="${memberFocusId(email, `weapon-${w.id}`)}" type="checkbox" class="member-weapon-checkbox" value="${escapeAttr(w.id)}" ${current.has(w.id) ? 'checked' : ''} />
          ${escapeHtml(w.label)}
        </label>`,
    )
    .join('');
}

function renderMembershipMembers(members, status, driveFolderOptions, rolesByEmail, sections, categories, weapons, wpisoweByEmail) {
  const tbody = document.getElementById('membership-members-list');
  if (!members.length) {
    tbody.innerHTML = membershipMembersCache.members.length
      ? '<tr><td colspan="13" class="czl-empty">Brak członków dla wybranych filtrów.</td></tr>'
      : '<tr><td colspan="13" class="czl-empty">Brak członków w tym statusie.</td></tr>';
    return;
  }
  // Defaults to grouped by section, alphabetical within it (KRKG-0051) - now click-to-sort
  // (shared/sortable-table.js, membershipSortState) like every other dense table on the site,
  // rather than an unconditional rule with no header to override it.
  const sectionLabelById = new Map(sections.map(s => [s.id, s.label]));
  const sectionLabel = sectionId => (sectionId ? (sectionLabelById.get(sectionId) ?? sectionId) : '');
  const categoryLabelById = new Map(categories.map(c => [c.id, c.label]));
  const categoryLabel = categoryId => (categoryId ? (categoryLabelById.get(categoryId) ?? categoryId) : '');
  const sortValue = (member) => {
    switch (membershipSortState.key) {
      case 'name': return surnameSortValue(member);
      case 'nickname': return member.nickname ?? '';
      case 'status': return categoryLabel(member.categoryId);
      case 'hidden': return member.hidden === true;
      case 'email': return member.email;
      case 'lastLogin': return member.lastLoginAt ?? '';
      // unpaid < nie dotyczy < paid - who still owes first, same order as the Składki page.
      case 'wpisowe': return { unpaid: 0, not_applicable: 1, paid: 2 }[wpisoweByEmail.get(member.email) ?? 'unpaid'];
      default: return sectionLabel(member.sectionId);
    }
  };
  members = [...members].sort((a, b) => {
    const cmp = compareValues(sortValue(a), sortValue(b), membershipSortState.dir);
    if (cmp !== 0) return cmp;
    // Tie-break alphabetically by Nazwisko, not the displayed ksywka/imię.
    const surnameComparison = compareValues(surnameSortValue(a), surnameSortValue(b), 'asc');
    return surnameComparison || compareValues(displayName(a), displayName(b), 'asc');
  });
  const actions = MEMBERSHIP_ACTIONS_BY_STATUS[status] ?? [];
  const labelByFolderId = new Map(driveFolderOptions.map(o => [o.folderId, o.label]));
  document.getElementById('drive-folder-datalist').innerHTML = driveFolderOptions
    .map(o => `<option value="${escapeAttr(o.label)}"></option>`)
    .join('');
  tbody.innerHTML = members
    .map(m => {
      // A driveFolderId pointing at a folder outside the 4 linkable categories (staging
      // "upload"/"deleted", or a folder since removed) has no known label - fall back to the
      // raw id so the field isn't misleadingly blank, matching this codebase's existing
      // convention of showing a raw id rather than hiding an unresolved reference (see
      // KRKG-0037's known-gaps note on raw section-id fallbacks).
      const currentValue = m.driveFolderId ? (labelByFolderId.get(m.driveFolderId) ?? m.driveFolderId) : '';
      // KRKG-0062: flags a member with neither a real Sekcja nor a Typ assigned - "nieznana" is
      // migrate-existing-members.ts's own fallback for "no known section", so it counts as
      // missing here the same as an empty sectionId does.
      const isFlagged = (!m.sectionId || m.sectionId === 'nieznana') && !m.categoryId;
      return `
    <tr class="membership-member${isFlagged ? ' membership-member--flagged' : ''}" data-email="${escapeAttr(m.email)}" data-section="${escapeAttr(m.sectionId ?? '')}">
      <td class="czl-section-cell" title="${escapeAttr(sectionLabel(m.sectionId) || 'Brak sekcji')}"><select id="${memberFocusId(m.email, 'section')}" class="czl-field" data-field="sectionId">${sectionOptions(sections, m.sectionId)}</select></td>
      <td class="czl-name-cell">
        <div class="czl-name-stack">
          <input id="${memberFocusId(m.email, 'last-name')}" type="text" class="czl-field" data-field="lastName" value="${escapeAttr(m.lastName ?? '')}" placeholder="Nazwisko" />
          <input id="${memberFocusId(m.email, 'first-name')}" type="text" class="czl-field" data-field="firstName" value="${escapeAttr(m.firstName ?? '')}" placeholder="Imię" />
        </div>
      </td>
      <td class="czl-nickname-cell">
        <div class="czl-nickname-with-profile">
          <input id="${memberFocusId(m.email, 'nickname')}" type="text" class="czl-field" data-field="nickname" value="${escapeAttr(m.nickname ?? '')}" placeholder="Ksywa" />
          <button type="button" class="profile-trigger profile-trigger--icon" data-profile-trigger data-email="${escapeAttr(m.email)}"${profileFolderAttr(m)} aria-label="Pokaż profil" title="Pokaż profil">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
          </button>
        </div>
      </td>
      <td ${categoryCellAttrs(m.categoryId, categories)}><select id="${memberFocusId(m.email, 'category')}" class="czl-field" data-field="categoryId">${categoryOptions(categories, m.categoryId)}</select></td>
      <td><input id="${memberFocusId(m.email, 'hidden')}" type="checkbox" class="member-hidden-checkbox" data-field="hidden" ${m.hidden ? 'checked' : ''} /></td>
      <td>${escapeHtml(m.email)}</td>
      <td>${m.lastLoginAt ? escapeHtml(formatDateTime(m.lastLoginAt)) : 'Nigdy'}</td>
      <td>
        <input id="${memberFocusId(m.email, 'drive-folder')}" type="text" class="czl-field drive-folder-input" list="drive-folder-datalist" placeholder="Folder na stronie..." value="${escapeAttr(currentValue)}" />
        <span class="drive-folder-saved" style="color:var(--gold);" hidden>✓</span>
      </td>
      <td class="member-weapons-cell">${weaponCheckboxesHtml(m.email, weapons, m.weaponIds, m.categoryId)}</td>
      <td class="member-roles-cell" ${isAdminCaller ? '' : 'hidden'}>${roleCheckboxesHtml(m.email, rolesByEmail.get(m.email))}${inactiveRolesHintHtml(status, rolesByEmail.get(m.email))}</td>
      <td ${canManageSkladki ? '' : 'hidden'}>
        <select id="${memberFocusId(m.email, 'wpisowe')}" class="czl-field member-wpisowe-select" data-email="${escapeAttr(m.email)}" aria-label="Wpisowe">
          ${['unpaid', 'paid', 'not_applicable'].map(status => `<option value="${status}"${(wpisoweByEmail.get(m.email) ?? 'unpaid') === status ? ' selected' : ''}>${WPISOWE_STATUS_LABELS[status]}</option>`).join('')}
        </select>
      </td>
      <td>
        ${actions.map(a => `<button id="${memberFocusId(m.email, `action-${a.transition}`)}" class="member-action" data-transition="${a.transition}">${a.label}</button>`).join('')}
      </td>
    </tr>`;
    })
    .join('');
}

// Saves lastName/firstName/nickname/sectionId together (one PUT, not per-field) using each
// field's *current* DOM value - mirrors czlonkowie.js's saveMemberField. Doesn't call
// loadMembershipMembers()/renderMembershipMembers() on success: re-rendering would resort/refilter
// the list out from under whichever field the admin is about to edit next, so `members` is
// patched in place instead and the DOM is left exactly as shown.
//
// KRKG-0103: lastName/firstName are both required now, so every save of this row's bundle
// (including a plain Sekcja/Typ change, since they're sent together) fails validation until a
// legacy member's Imię has been split out of Nazwisko - intentional, see design.md.
async function saveMemberProfileField(row, email, control) {
  const lastNameInput = row.querySelector('[data-field="lastName"]');
  const firstNameInput = row.querySelector('[data-field="firstName"]');
  const nicknameInput = row.querySelector('[data-field="nickname"]');
  const sectionSelect = row.querySelector('[data-field="sectionId"]');
  const categorySelect = row.querySelector('[data-field="categoryId"]');
  const lastName = lastNameInput.value.trim();
  const firstName = firstNameInput.value.trim();
  const nickname = nicknameInput.value.trim();
  const sectionId = sectionSelect.value;
  const categoryId = categorySelect.value || null;
  control ??= lastNameInput;
  const previousMember = membershipMembersCache.members.find(member => member.email === email);
  try {
    await window.MutationFeedback.confirmed({
      control,
      execute: () => apiFetch(
        '/admin/members/profile',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, lastName, firstName, nickname: nickname || null, sectionId, categoryId }),
        },
        showReauth,
        hideReauth,
      ),
      apply: () => {
        const member = membershipMembersCache.members.find(candidate => candidate.email === email);
        if (member) {
          member.lastName = lastName;
          member.firstName = firstName;
          member.nickname = nickname || null;
          member.sectionId = sectionId;
          member.categoryId = categoryId;
          if (!window.ProfilePanel.isWeaponAllowedCategory(categoryId)) member.weaponIds = [];
        }
        const weaponCell = row.querySelector('.member-weapons-cell');
        weaponCell.innerHTML = weaponCheckboxesHtml(email, membershipMembersCache.weapons, member?.weaponIds ?? [], categoryId);
        row.dataset.section = sectionId;
        const sectionCell = sectionSelect.closest('td');
        const fullLabel = membershipMembersCache.sections.find(section => section.id === sectionId)?.label;
        sectionCell.title = fullLabel || sectionId || 'Brak sekcji';
        const categoryCell = categorySelect.closest('td');
        if (categoryId) {
          categoryCell.dataset.category = categoryId;
          categoryCell.title = categorySelect.selectedOptions[0]?.textContent || categoryId;
        } else {
          delete categoryCell.dataset.category;
          categoryCell.removeAttribute('title');
        }
        const stillFlagged = (!sectionId || sectionId === 'nieznana') && !categoryId;
        row.classList.toggle('membership-member--flagged', stillFlagged);
        // Counts on the pills follow the change; the row itself stays put (no re-filter) so the
        // field the admin is editing doesn't jump away.
        renderMembershipSummary();
      },
      viewRoot: row.closest('tbody'),
      refreshFragment: loadMembershipMembers,
      rollback: () => {
        if (!previousMember) return;
        lastNameInput.value = previousMember.lastName ?? '';
        firstNameInput.value = previousMember.firstName ?? '';
        nicknameInput.value = previousMember.nickname ?? '';
        sectionSelect.value = previousMember.sectionId ?? '';
        categorySelect.value = previousMember.categoryId ?? '';
      },
    });
  } catch (err) {
    window.alert(`Błąd zapisu: ${err.message}`);
  }
}

// KRKG-0060: hidden is admin/hovding-owned like categoryId, but sent on its own rather than
// through saveMemberProfileField's combined write - toggling it shouldn't require (or risk
// clobbering) the name/section/category fields also present in that same row.
async function saveMemberHidden(email, hidden, control) {
  const previousMember = membershipMembersCache.members.find(member => member.email === email);
  try {
    await window.MutationFeedback.confirmed({
      control,
      execute: () => apiFetch(
        '/admin/members/profile',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, hidden }) },
        showReauth,
        hideReauth,
      ),
      apply: () => {
        const member = membershipMembersCache.members.find(candidate => candidate.email === email);
        if (member) member.hidden = hidden;
      },
      viewRoot: control.closest('tbody'),
      refreshFragment: loadMembershipMembers,
      rollback: () => { control.checked = previousMember?.hidden ?? !hidden; },
    });
  } catch (err) {
    window.alert(`Błąd zapisu: ${err.message}`);
  }
}

// Broń (KRKG bugfix): admin/hovding-editable, unlike Rola/Wpisowe above - writes the same
// listaWyjazdowaProfile.weaponIds a member sets themselves on "Mój profil", via
// PUT /admin/members/weapons. Sends the whole checked set on every change, same shape as the role
// checkboxes (a member can hold more than one weapon at once).
async function saveMemberWeapons(email, nextWeaponIds, control) {
  const previousMember = membershipMembersCache.members.find(member => member.email === email);
  try {
    await window.MutationFeedback.confirmed({
      control,
      execute: () => apiFetch(
        '/admin/members/weapons',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, weaponIds: nextWeaponIds }) },
        showReauth,
        hideReauth,
      ),
      apply: () => {
        const member = membershipMembersCache.members.find(candidate => candidate.email === email);
        if (member) member.weaponIds = nextWeaponIds;
      },
      viewRoot: control.closest('tbody'),
      refreshFragment: loadMembershipMembers,
      rollback: () => {
        const cell = control.closest('.member-weapons-cell');
        for (const cb of cell.querySelectorAll('.member-weapon-checkbox')) {
          cb.checked = (previousMember?.weaponIds ?? []).includes(cb.value);
        }
      },
    });
  } catch (err) {
    window.alert(`Błąd zapisu: ${err.message}`);
  }
}

// Three-state wpisowe (unpaid/paid/not_applicable), same as the Składki page. Marking it *paid* is
// confirmed first (see the change handler below); the other changes are not, the same asymmetry as
// membership-status-filter's Zawieś/Usuń needing confirmation only for the harder-to-undo actions.
async function saveMemberWpisowe(email, nextStatus, control) {
  const previousStatus = membershipMembersCache.wpisoweByEmail.get(email) ?? 'unpaid';
  try {
    await window.MutationFeedback.confirmed({
      control,
      execute: () => apiFetch(
        `/lista-wyjazdowa/wpisowe?personId=${encodeURIComponent(email)}`,
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: nextStatus }) },
        showReauth,
        hideReauth,
      ),
      apply: () => {
        membershipMembersCache.wpisoweByEmail.set(email, nextStatus);
      },
      viewRoot: control.closest('tbody'),
      refreshFragment: loadMembershipMembers,
      rollback: () => { control.value = previousStatus; },
    });
  } catch (err) {
    window.alert(`Błąd zapisu: ${err.message}`);
  }
}

document.getElementById('membership-members-list').addEventListener('change', async e => {
  const wpisoweSelect = e.target.closest('.member-wpisowe-select');
  if (wpisoweSelect) {
    const nextStatus = wpisoweSelect.value;
    if (nextStatus === 'paid' && !window.confirm('Czy na pewno chcesz zaznaczyć, że wpisowe zostało opłacone?')) {
      wpisoweSelect.value = membershipMembersCache.wpisoweByEmail.get(wpisoweSelect.dataset.email) ?? 'unpaid';
      return;
    }
    await saveMemberWpisowe(wpisoweSelect.dataset.email, nextStatus, wpisoweSelect);
    return;
  }

  const weaponCheckbox = e.target.closest('.member-weapon-checkbox');
  if (weaponCheckbox) {
    const cell = weaponCheckbox.closest('.member-weapons-cell');
    const row = weaponCheckbox.closest('tr');
    const nextWeaponIds = Array.from(cell.querySelectorAll('.member-weapon-checkbox'))
      .filter(cb => cb.checked)
      .map(cb => cb.value);
    await saveMemberWeapons(row.dataset.email, nextWeaponIds, weaponCheckbox);
    return;
  }

  const hiddenCheckbox = e.target.closest('.member-hidden-checkbox');
  if (hiddenCheckbox) {
    const row = hiddenCheckbox.closest('tr');
    await saveMemberHidden(row.dataset.email, hiddenCheckbox.checked, hiddenCheckbox);
    return;
  }

  const profileField = e.target.closest('.czl-field');
  if (profileField && profileField.dataset.field) {
    const row = profileField.closest('tr');
    await saveMemberProfileField(row, row.dataset.email, profileField);
    return;
  }

  const roleCheckbox = e.target.closest('.member-role-checkbox');
  if (roleCheckbox) {
    const container = roleCheckbox.closest('.membership-member');
    const email = container.dataset.email;
    // Sends the *whole* checked set, not just the box that changed - a member can hold more than
    // one role at once (e.g. accountant + admin), and PUT /admin/roles replaces the roles array
    // wholesale rather than toggling a single value.
    const nextRoles = Array.from(container.querySelectorAll('.member-role-checkbox'))
      .filter(cb => cb.checked)
      .map(cb => cb.value);
    const label = nextRoles.length ? nextRoles.map(r => ROLE_LABELS[r]).join(', ') : 'Brak';
    if (!window.confirm(`Ustawić role: ${label} dla ${email}?`)) {
      roleCheckbox.checked = !roleCheckbox.checked;
      return;
    }
    try {
      await window.MutationFeedback.confirmed({
        control: roleCheckbox,
        execute: () => apiFetch(
          '/admin/roles',
          { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, roles: nextRoles }) },
          showReauth,
          hideReauth,
        ),
        apply: () => {
          membershipMembersCache.rolesByEmail.set(email, nextRoles);
        },
        viewRoot: container.closest('tbody'),
        refreshFragment: loadMembershipMembers,
        rollback: () => { roleCheckbox.checked = !roleCheckbox.checked; },
      });
    } catch (err) {
      window.alert(`Błąd: ${err.message}`);
    }
    return;
  }

  const input = e.target.closest('.drive-folder-input');
  if (!input) return;
  const row = e.target.closest('.membership-member');
  const email = row.dataset.email;
  const typedLabel = input.value.trim();
  let folderId = null;
  try {
    const driveFolderOptions = typedLabel ? await loadDriveFolderOptions() : membershipMembersCache.driveFolderOptions;
    if (typedLabel) {
      const match = driveFolderOptions.find(option => option.label === typedLabel);
      if (!match) {
        window.alert(`Nie znaleziono folderu "${typedLabel}" na liście. Wybierz jedną z podpowiedzi.`);
        return;
      }
      folderId = match.folderId;
    }
    const previousFolderId = membershipMembersCache.members.find(member => member.email === email)?.driveFolderId ?? null;
    await window.MutationFeedback.confirmed({
      control: input,
      execute: () => apiFetch(
        '/admin/members/drive-folder',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, folderId }) },
        showReauth,
        hideReauth,
      ),
      apply: () => {
        const cached = membershipMembersCache.members.find(member => member.email === email);
        if (cached) cached.driveFolderId = folderId;
      },
      viewRoot: row.closest('tbody'),
      refreshFragment: loadMembershipMembers,
      rollback: () => {
        input.value = previousFolderId ? (driveFolderOptions.find(option => option.folderId === previousFolderId)?.label ?? previousFolderId) : '';
      },
    });
  } catch (err) {
    window.alert(`Błąd: ${err.message}`);
  }
});

document.getElementById('membership-status-filter').addEventListener('change', loadMembershipMembers);

document.getElementById('membership-members-list').addEventListener('click', async e => {
  // Tapping a row highlights it gold (KRKG-0052) - touch devices have no hover state, so this is
  // the only way to see which row you're currently editing on mobile. Persists until another row
  // is tapped, unlike :hover/:active which fade the instant you lift your finger. Runs for every
  // click in the list (not just member-action ones below), same as czlonkowie.js's change-driven
  // table.
  const clickedRow = e.target.closest('tr');
  if (clickedRow) {
    document.querySelectorAll('#membership-members-list tr.czl-row-active').forEach(r => r.classList.remove('czl-row-active'));
    clickedRow.classList.add('czl-row-active');
  }

  const actionBtn = e.target.closest('.member-action');
  if (!actionBtn) return;
  const row = e.target.closest('.membership-member');
  const email = row.dataset.email;
  const transition = actionBtn.dataset.transition;
  if (transition === 'remove' && !window.confirm(`Na pewno usunąć członka ${email}?`)) return;
  try {
    const sheetSyncStatus = await postMembershipTransition(row, email, transition);
    const sheetWarning = sheetSyncStatusMessage(sheetSyncStatus);
    if (sheetWarning) window.alert(sheetWarning);
  } catch (err) {
    window.alert(`Błąd: ${err.message}`);
  }
});

// ── Osoby bez konta (KRKG-0087 design.md section C) ──────────────────────────────────────────
//
// Accountless people, attached or not, managed by staff. Read from the roster's person rows;
// writes go through the same /lista-wyjazdowa/persons routes Mój profil uses (POST/PUT/DELETE
// /persons, PUT /persons/owner to detach), with the merge being administrator-only
// (PUT /persons/account). The server re-checks the staff role on every write.
let accountlessCache = { persons: [], sections: [], categories: [], weapons: [] };
let editingAccountlessPersonId = null;

function accountlessOptionsHtml(items, selectedId) {
  return items
    .filter((item) => !item.retired || item.id === selectedId)
    .map((item) => `<option value="${escapeAttr(item.id)}"${item.id === selectedId ? ' selected' : ''}>${escapeHtml(item.label)}</option>`)
    .join('');
}

function accountlessWeaponCheckboxesHtml(weapons, currentIds) {
  const current = new Set(currentIds ?? []);
  return weapons
    .filter((w) => !w.retired || current.has(w.id))
    .map((w) => `<label class="accountless-weapon-option"><input type="checkbox" class="accountless-weapon-checkbox" value="${escapeAttr(w.id)}"${current.has(w.id) ? ' checked' : ''} /><span>${escapeHtml(w.label)}</span></label>`)
    .join('');
}

// Niewiasta/Bobo never carry a weapon (server: persons.ts's weaponAllowedForCategory) - clear and
// hide the weapon group so the form can't offer a combination the save would reject.
function updateAccountlessWeaponState() {
  const allowed = window.ProfilePanel.isWeaponAllowedCategory(document.getElementById('accountless-category').value);
  const weapons = document.getElementById('accountless-weapons');
  document.getElementById('accountless-weapon-field').hidden = !allowed;
  if (!allowed) {
    for (const cb of weapons.querySelectorAll('.accountless-weapon-checkbox')) cb.checked = false;
  }
}

function resetAccountlessForm(selectedCategoryId = null) {
  editingAccountlessPersonId = null;
  document.getElementById('accountless-ksywka').value = '';
  document.getElementById('accountless-first-name').value = '';
  document.getElementById('accountless-last-name').value = '';
  document.getElementById('accountless-category').innerHTML = window.CompanionAdd.categoryOptionsHtml(accountlessCache.categories, selectedCategoryId);
  document.getElementById('accountless-section-select').innerHTML = accountlessOptionsHtml(accountlessCache.sections, null);
  document.getElementById('accountless-weapons').innerHTML = accountlessWeaponCheckboxesHtml(accountlessCache.weapons, []);
  document.getElementById('accountless-owner').value = '';
  updateAccountlessWeaponState();
  document.getElementById('accountless-save').textContent = 'Dodaj osobę';
  document.getElementById('accountless-error').hidden = true;
}

function openAccountlessForm(person) {
  resetAccountlessForm(person?.categoryId ?? null);
  document.getElementById('accountless-owner-field').hidden = !isAccountantOnlyCaller || Boolean(person);
  if (person) {
    editingAccountlessPersonId = person.personId;
    document.getElementById('accountless-ksywka').value = person.ksywka ?? person.nickname ?? '';
    document.getElementById('accountless-first-name').value = person.firstName ?? '';
    document.getElementById('accountless-last-name').value = person.lastName ?? '';
    // Fail closed if stale lookup data omits this category; otherwise the browser defaults to
    // the first option and saving could silently reclassify the person.
    if (person.categoryId) document.getElementById('accountless-category').value = person.categoryId;
    if (person.sectionId) document.getElementById('accountless-section-select').value = person.sectionId;
    document.getElementById('accountless-weapons').innerHTML = accountlessWeaponCheckboxesHtml(accountlessCache.weapons, person.weaponIds ?? []);
    updateAccountlessWeaponState();
    document.getElementById('accountless-save').textContent = 'Zapisz zmiany';
  }
  document.getElementById('accountless-form-panel').hidden = false;
}

function accountlessDisplayName(person) {
  return person.ksywka || [person.firstName, person.lastName].filter((part) => (part ?? '').trim()).join(' ') || person.personId;
}

// KRKG-0091: the list is GET /lista-wyjazdowa/persons (staff), which - unlike the roster's current
// read - also returns deactivated (tombstoned) people, so they can be permanently removed.
const accountlessFilter = createSummaryFilter(['section', 'category'], { key: LIST_PREFERENCE_KEYS.adminSummaryFilter, slot: 'accountless' });
wireSummaryFilter(document.getElementById('accountless-summary-filter'), accountlessFilter, () => {
  if (accountlessTableLoaded) renderAccountless(accountlessCache.persons);
});

const accountlessSortState = initSortableTable(document.getElementById('accountless-table'), {
  defaultKey: 'section',
  onChange: () => {
    if (accountlessTableLoaded) renderAccountless(accountlessCache.persons);
  },
});

const accountlessNestingControl = document.getElementById('accountless-filter-nest-companions');
const savedAccountlessNesting = readCompanionNestingPreference();
if (savedAccountlessNesting) accountlessNestingControl.checked = savedAccountlessNesting.nested;
accountlessNestingControl.addEventListener('change', () => {
  writeCompanionNestingPreference(accountlessNestingControl.checked);
  if (accountlessTableLoaded) renderAccountless(accountlessCache.persons);
});

function renderAccountless(persons) {
  accountlessCache.persons = persons;
  const filterHtml = persons.length
    ? summaryFilterColumns(accountlessFilter, persons, accountlessCache.sections, accountlessCache.categories)
    : '';
  const shown = persons.filter((person) => summaryFilterMatches(accountlessFilter, personFilterValues(person)));
  const sectionLabelById = new Map(accountlessCache.sections.map((s) => [s.id, s.label]));
  const categoryLabelById = new Map(accountlessCache.categories.map((c) => [c.id, c.label]));
  const weaponLabelById = new Map(accountlessCache.weapons.map((w) => [w.id, w.label]));
  const tbody = document.getElementById('accountless-list');
  let rowsHtml;
  if (shown.length === 0) {
    rowsHtml = persons.length
      ? '<tr><td colspan="7" class="czl-empty">Brak osób dla wybranych filtrów.</td></tr>'
      : '<tr><td colspan="7" class="czl-empty">Brak osób bez konta.</td></tr>';
  } else {
    const rows = shown.map((person) => {
      const displayLabel = accountlessDisplayName(person);
      const nameSort = surnameSortValue(person) || displayLabel;
      const categoryLabel = person.categoryId ? (categoryLabelById.get(person.categoryId) ?? person.categoryId) : null;
      const weaponLabel = (person.weaponIds ?? []).map((id) => weaponLabelById.get(id) ?? id).join(', ');
      const sectionLabel = person.sectionId ? (sectionLabelById.get(person.sectionId) ?? person.sectionId) : null;
      const ownerSort = person.ownerPersonId
        ? ((person.ownerLastName || '').trim() || stripEmailDomain(person.ownerName || person.ownerPersonId))
        : '—';
      const ownerTie = person.ownerName ?? person.ownerPersonId ?? '';
      const accountLabel = person.deleted ? 'deaktywowana' : 'bez konta';
      const primarySort = {
        name: nameSort,
        status: categoryLabel ?? '—',
        weapons: weaponLabel || '—',
        owner: ownerSort,
        account: accountLabel,
      }[accountlessSortState.key] ?? (sectionLabel ?? '—');
      return {
        person,
        displayLabel,
        nameSort,
        categoryLabel,
        weaponLabel,
        sectionLabel,
        ownerTie,
        accountLabel,
        primarySort,
      };
    });
    const sorted = rows.sort((a, b) => {
      const cmp = compareValues(a.primarySort, b.primarySort, accountlessSortState.dir);
      if (cmp !== 0) return cmp;
      if (accountlessSortState.key === 'owner') {
        const ownerNameCmp = compareValues(a.ownerTie, b.ownerTie, 'asc');
        if (ownerNameCmp !== 0) return ownerNameCmp;
      }
      return compareValues(a.nameSort, b.nameSort, 'asc')
        || compareValues(a.displayLabel, b.displayLabel, 'asc')
        || compareValues(a.person.personId, b.person.personId, 'asc');
    });
    const personRowHtml = ({ person, displayLabel, categoryLabel, weaponLabel, sectionLabel, accountLabel, nested }) => {
      const namePill = personPillHtml({ name: displayLabel, categoryId: person.categoryId, categoryLabel, accountless: true, subline: personSubline(person) });
      // A deactivated person's drawer 404s, so their pill is plain text; an active one opens it.
      const nameCell = person.deleted
        ? namePill
        : `<button type="button" class="profile-trigger" data-profile-trigger data-person-id="${escapeAttr(person.personId)}">${namePill}</button>`;
      return `
    <tr${nested ? ' class="lw-roster-row--companion"' : ''} data-person-id="${escapeAttr(person.personId)}" data-section="${escapeAttr(person.sectionId ?? '')}">
      <td class="czl-section-cell" title="${escapeAttr(sectionLabel ?? 'Brak sekcji')}">${person.sectionId ? escapeHtml(sectionAbbr(person.sectionId)) : '—'}</td>
      <td class="czl-companion-name-cell">${nameCell}</td>
      <td>${escapeHtml(categoryLabel ?? '—')}</td>
      <td>${weaponLabel ? escapeHtml(weaponLabel) : '—'}</td>
      <td>${person.ownerPersonId ? escapeHtml(person.ownerName ?? person.ownerPersonId) : '—'}</td>
      <td>${accountLabel}</td>
      <td>${accountlessActionsHtml(person)}</td>
    </tr>`;
    };
    if (accountlessNestingControl.checked && accountlessSortState.key === 'section') {
      const groups = new Map();
      const blocks = [];
      for (const row of sorted) {
        const ownerId = row.person.ownerPersonId;
        if (!ownerId) {
          blocks.push({ rows: [row] });
          continue;
        }
        const ownerKey = String(ownerId).toLowerCase();
        let group = groups.get(ownerKey);
        if (!group) {
          group = { isOwnerGroup: true, ownerName: row.person.ownerName ?? ownerId, rows: [] };
          groups.set(ownerKey, group);
          blocks.push(group);
        }
        group.rows.push(row);
      }
      rowsHtml = blocks.flatMap((block) => block.isOwnerGroup
        ? [
          `<tr class="people-companion-owner"><td colspan="7">Opiekun: ${escapeHtml(block.ownerName)}</td></tr>`,
          ...block.rows.map((row) => personRowHtml({ ...row, nested: true })),
        ]
        : block.rows.map(personRowHtml)).join('');
    } else {
      rowsHtml = sorted.map(personRowHtml).join('');
    }
  }
  const mergeOptionsHtml =
    '<option value="">— wybierz osobę —</option>' +
    persons
      .filter((person) => !person.deleted)
      .map((person) => `<option value="${escapeAttr(person.personId)}">${escapeHtml(accountlessDisplayName(person))}</option>`)
      .join('');
  document.getElementById('accountless-summary-filter').innerHTML = filterHtml;
  tbody.innerHTML = rowsHtml;
  document.getElementById('accountless-merge-person').innerHTML = mergeOptionsHtml;
}

function accountlessActionsHtml(person) {
  if (isAccountantOnlyCaller) return '';
  return [
    person.deleted ? '' : '<button type="button" class="member-action accountless-edit edit-compact">Edytuj</button>',
    !person.deleted && person.ownerPersonId ? '<button type="button" class="member-action accountless-detach">Odepnij</button>' : '',
    person.deleted ? '' : '<button type="button" class="member-action accountless-deactivate">Deaktywuj</button>',
    '<button type="button" class="member-action accountless-purge">Usuń trwale</button>',
  ].join(' ');
}

async function loadAccountless() {
  const tbody = document.getElementById('accountless-list');
  accountlessTableLoaded = false;
  document.getElementById('accountless-summary-filter').innerHTML = '';
  tbody.innerHTML = '<tr><td colspan="7" class="czl-empty">Ładowanie...</td></tr>';
  try {
    const [{ persons }, staffLists] = await Promise.all([
      apiFetch('/lista-wyjazdowa/persons', { method: 'GET' }, showReauth, hideReauth),
      isAccountantOnlyCaller
        ? Promise.resolve(null)
        : Promise.all([loadSections(), loadCategories(), loadWeapons()]).then(([sections, categories, weapons]) => ({ sections, categories, weapons })),
    ]);
    // Read the accountant's cache after the list request settles so a concurrent lookup retry
    // cannot leave this refresh holding a stale snapshot.
    const lists = isAccountantOnlyCaller ? accountlessCache : staffLists;
    const { sections, categories, weapons } = lists;
    accountlessCache = { persons: [], sections, categories, weapons };
    accountlessTableLoaded = true;
    renderAccountless(persons);
  } catch (err) {
    accountlessTableLoaded = false;
    tbody.innerHTML = `<tr><td colspan="7" class="czl-empty">Błąd: ${escapeHtml(err.message)}</td></tr>`;
  }
}

function populateAccountlessOwnerOptions(owners) {
  const select = document.getElementById('accountless-owner');
  select.innerHTML = '<option value="">— bez opiekuna —</option>' + owners.map((owner) => {
    const label = owner.name === owner.email ? owner.email : `${owner.name} (${owner.email})`;
    return `<option value="${escapeAttr(owner.email)}">${escapeHtml(label)}</option>`;
  }).join('');
}

async function loadAccountlessCreationOptions() {
  try {
    const [lookupLists, { owners }] = await Promise.all([
      apiFetch('/lista-wyjazdowa/lookup-lists', { method: 'GET' }, showReauth, hideReauth),
      apiFetch('/admin/person-owners', { method: 'GET' }, showReauth, hideReauth),
    ]);
    accountlessCache = {
      persons: accountlessCache.persons,
      sections: lookupLists.sections ?? [],
      categories: lookupLists.categories ?? [],
      weapons: lookupLists.weapons ?? [],
    };
    if (accountlessTableLoaded) renderAccountless(accountlessCache.persons);
    resetAccountlessForm();
    populateAccountlessOwnerOptions(owners);
    accountlessCreationOptionsReady = true;
    return true;
  } catch (err) {
    const errorEl = document.getElementById('accountless-error');
    errorEl.textContent = `Błąd: ${err.message}`;
    errorEl.hidden = false;
    document.getElementById('accountless-form-panel').hidden = true;
    accountlessCreationOptionsReady = false;
    return false;
  }
}

async function runAccountlessMutation(
  control,
  execute,
  refreshRecords = true,
  focusAfterApply = () => control?.isConnected ? control : document.getElementById('accountless-add-toggle'),
  registrationOptions = null,
) {
  const refreshFragment = refreshRecords ? loadAccountless : async () => {};
  const feedbackOptions = {
    control,
    fallbackAnchor: 'toast',
    toast: !refreshRecords,
    viewRoot: document.getElementById('accountless-section'),
    refreshFragment,
    apply: () => refreshFragment(),
    focusAfterApply,
  };
  if (registrationOptions) {
    return window.PersonRegistrationPrompt.confirmed({
      ...feedbackOptions,
      execute,
      fallbackFocus: registrationOptions.fallbackFocus,
      successDetails: registrationOptions.successDetails,
    });
  }
  return window.MutationFeedback.confirmed({
    ...feedbackOptions,
    execute,
  });
}

async function submitAccountlessForm() {
  const errorEl = document.getElementById('accountless-error');
  const saveButton = document.getElementById('accountless-save');
  if (saveButton.disabled) return;
  errorEl.hidden = true;
  const categoryId = document.getElementById('accountless-category').value;
  const fields = {
    ksywka: document.getElementById('accountless-ksywka').value.trim(),
    firstName: document.getElementById('accountless-first-name').value.trim(),
    lastName: document.getElementById('accountless-last-name').value.trim(),
    categoryId,
    sectionId: document.getElementById('accountless-section-select').value,
    weaponIds: !window.ProfilePanel.isWeaponAllowedCategory(categoryId)
      ? []
      : Array.from(document.querySelectorAll('#accountless-weapons .accountless-weapon-checkbox:checked')).map((cb) => cb.value),
  };
  const ownerPersonId = document.getElementById('accountless-owner').value || null;
  if (!fields.firstName || !fields.lastName || !fields.categoryId || !fields.sectionId) {
    errorEl.textContent = 'Imię, nazwisko, kategoria i sekcja są wymagane.';
    errorEl.hidden = false;
    return;
  }
  const editing = editingAccountlessPersonId;
  if (editing) saveButton.disabled = true;
  try {
    const focusAfterApply = () => document.getElementById('accountless-add-toggle');
    if (editing) {
      await runAccountlessMutation(saveButton, () => apiFetch(
        '/lista-wyjazdowa/persons',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ personId: editing, ...fields }) },
        showReauth,
        hideReauth,
      ));
      document.getElementById('accountless-form-panel').hidden = true;
      resetAccountlessForm();
    } else {
      await runAccountlessMutation(
        saveButton,
        (duplicateConfirmed) => apiFetch(
          '/lista-wyjazdowa/persons',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...fields, ...(isAccountantOnlyCaller ? { ownerPersonId } : {}), ...(duplicateConfirmed ? { duplicateConfirmed: true } : {}) }),
          },
          showReauth,
          hideReauth,
        ),
        true,
        focusAfterApply,
        {
          fallbackFocus: () => document.getElementById('accountless-ksywka'),
          successDetails: (created) => {
            document.getElementById('accountless-form-panel').hidden = true;
            resetAccountlessForm();
            return {
              person: created?.person,
              statusLabel: accountlessCache.categories.find((category) => category.id === created?.person?.categoryId)?.label,
              sectionLabel: accountlessCache.sections.find((section) => section.id === created?.person?.sectionId)?.label,
            };
          },
        },
      );
    }
  } catch (err) {
    errorEl.textContent = `Nie udało się zapisać osoby: ${err.message}`;
    errorEl.hidden = false;
  } finally {
    if (editing) saveButton.disabled = false;
  }
}

document.getElementById('accountless-add-toggle').addEventListener('click', async () => {
  if (isAccountantOnlyCaller && !accountlessCreationOptionsReady) {
    const addButton = document.getElementById('accountless-add-toggle');
    addButton.disabled = true;
    const ready = await loadAccountlessCreationOptions();
    addButton.disabled = false;
    if (!ready) return;
  }
  openAccountlessForm(null);
});
document.getElementById('accountless-cancel').addEventListener('click', () => {
  document.getElementById('accountless-form-panel').hidden = true;
  resetAccountlessForm();
});
document.getElementById('accountless-save').addEventListener('click', submitAccountlessForm);
document.getElementById('accountless-category').addEventListener('change', updateAccountlessWeaponState);

document.getElementById('accountless-list').addEventListener('click', async (e) => {
  const row = e.target.closest('tr[data-person-id]');
  if (!row) return;
  const personId = row.dataset.personId;
  if (e.target.closest('.accountless-edit')) {
    const person = accountlessCache.persons.find((p) => p.personId === personId);
    if (person) openAccountlessForm(person);
    return;
  }
  if (e.target.closest('.accountless-detach')) {
    if (!window.confirm('Odpiąć tę osobę od opiekuna?')) return;
    try {
      await runAccountlessMutation(e.target, () => apiFetch(
        '/lista-wyjazdowa/persons/owner',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ personId, ownerPersonId: null }) },
        showReauth,
        hideReauth,
      ));
    } catch (err) {
      window.alert(`Błąd: ${err.message}`);
    }
    return;
  }
  if (e.target.closest('.accountless-deactivate')) {
    if (!window.confirm('Deaktywować tę osobę? Zostanie odpięta od opiekuna i pozostanie w historii jako nieaktywna, ale nie będzie można jej już dodać.')) return;
    try {
      await runAccountlessMutation(e.target, () => apiFetch(
        '/lista-wyjazdowa/persons',
        { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ personId }) },
        showReauth,
        hideReauth,
      ));
    } catch (err) {
      window.alert(`Błąd: ${err.message}`);
    }
    return;
  }
  if (e.target.closest('.accountless-purge')) {
    if (!window.confirm('Trwale usunąć tę osobę? Zniknie także z przeszłych wyjazdów i zmieni ich statystyki. Audyt pozostanie.')) return;
    try {
      await runAccountlessMutation(e.target, () => apiFetch(
        '/lista-wyjazdowa/persons/permanent',
        { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ personId }) },
        showReauth,
        hideReauth,
      ));
    } catch (err) {
      window.alert(`Błąd: ${err.message}`);
    }
  }
});

document.getElementById('accountless-merge').addEventListener('click', async (e) => {
  const errorEl = document.getElementById('accountless-merge-error');
  errorEl.hidden = true;
  const personId = document.getElementById('accountless-merge-person').value;
  const accountEmail = document.getElementById('accountless-merge-email').value.trim();
  if (!personId || !accountEmail) {
    errorEl.textContent = 'Wybierz osobę i podaj e-mail konta.';
    errorEl.hidden = false;
    return;
  }
  if (!window.confirm(`Scalić tę osobę z kontem ${accountEmail}?`)) return;
  try {
    await runAccountlessMutation(e.target, () => apiFetch(
      '/lista-wyjazdowa/persons/account',
      { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ personId, accountEmail }) },
      showReauth,
      hideReauth,
    ));
    document.getElementById('accountless-merge-email').value = '';
  } catch (err) {
    errorEl.textContent = `Nie udało się scalić: ${err.message}`;
    errorEl.hidden = false;
  }
});
