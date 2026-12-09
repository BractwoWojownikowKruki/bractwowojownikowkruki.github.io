// Browser-local preferences for the Lista wyjazdowa and Spis Ludności pages (KRKG-116). Remembers
// list filters and roster presentation settings - the Składki status checkboxes (skladki.js's
// skladkiStatusFilter), trip roster filters and companion nesting (wyjazd.js), and summary pill
// filters (summary-filter.js, one key per page type) - so they survive a reload.
//
// Storage is this browser's localStorage only: never the profile, never the server. The values are
// global per page type, not per trip, fee or page instance. Each key holds { v: LIST_PREFERENCES_VERSION,
// value: ... }; a missing key, invalid JSON, another version, or a value that fails the caller's check
// all read back as null, and the caller then keeps the page's own default. Storage can be blocked or
// throw (private mode), so every access is wrapped in try/catch: a failed read means "no saved value" and
// a failed write is dropped silently - the page still works, it just forgets the choice on the next visit.

const LIST_PREFERENCES_VERSION = 1;

const LIST_PREFERENCE_KEYS = {
  skladkiStatusFilter: 'kruki_pref_skladki_status_filter',
  wyjazdRosterFilter: 'kruki_pref_wyjazd_roster_filter',
  wyjazdCompanionNesting: 'kruki_pref_wyjazd_companion_nesting',
  companionNesting: 'kruki_pref_people_companion_nesting',
  spisSummaryFilter: 'kruki_pref_spis_summary_filter',
  wyjazdSummaryFilter: 'kruki_pref_wyjazd_summary_filter',
  skladkiSummaryFilter: 'kruki_pref_skladki_summary_filter',
  sprzetSectionFilter: 'kruki_pref_sprzet_section_filter',
  adminSummaryFilter: 'kruki_pref_admin_summary_filter',
};

// Returns the stored value when it passes isValid, otherwise null. isValid receives the parsed value.
function readListPreferenceValue(key, isValid) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.v !== LIST_PREFERENCES_VERSION || !isValid(parsed.value)) return null;
    return parsed.value;
  } catch {
    // localStorage can throw in some privacy modes, and the stored text can be corrupt - either way
    // the page keeps its defaults.
    return null;
  }
}

function writeListPreferenceValue(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify({ v: LIST_PREFERENCES_VERSION, value }));
  } catch {
    // localStorage can throw in some privacy modes - the choice simply isn't remembered.
  }
}

function isPlainObjectPreference(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// The named boolean fields of a stored object, or null if any is missing or not a boolean. Extra
// stored fields are dropped.
function readBooleanPreference(key, fieldNames) {
  const value = readListPreferenceValue(key, (stored) =>
    isPlainObjectPreference(stored) && fieldNames.every((name) => typeof stored[name] === 'boolean'));
  if (!value) return null;
  const result = {};
  for (const name of fieldNames) result[name] = value[name];
  return result;
}

function writeBooleanPreference(key, value) {
  writeListPreferenceValue(key, value);
}

// One browser-local choice shared by every list that can show accountless companions. Read the
// former trip-only key as a migration fallback so existing users keep their selected layout.
function readCompanionNestingPreference() {
  const shared = readBooleanPreference(LIST_PREFERENCE_KEYS.companionNesting, ['nested']);
  return shared ?? readBooleanPreference(LIST_PREFERENCE_KEYS.wyjazdCompanionNesting, ['nested']);
}

function writeCompanionNestingPreference(nested) {
  const value = { nested };
  writeBooleanPreference(LIST_PREFERENCE_KEYS.companionNesting, value);
  writeBooleanPreference(LIST_PREFERENCE_KEYS.wyjazdCompanionNesting, value);
}

// Restores the shared nesting choice, persists future changes, and lets each list redraw itself.
function wireCompanionNestingControl(checkboxEl, onChange) {
  const saved = readCompanionNestingPreference();
  if (saved) checkboxEl.checked = saved.nested;
  checkboxEl.addEventListener('change', () => {
    const nested = checkboxEl.checked;
    writeCompanionNestingPreference(nested);
    onChange(nested);
  });
  return checkboxEl.checked;
}

// Places accountless companions after their visible owner while the list is grouped by section.
function nestCompanionRows(sortedRows, { enabled, sortKey, sectionKey, visibleRows = sortedRows }) {
  if (!enabled || sortKey !== sectionKey) return { rows: sortedRows, isNested: () => false };

  const nestedIds = new Set();
  const personKey = (personId) => String(personId ?? '').toLowerCase();
  const visibleByPersonId = new Map(visibleRows.map((person) => [personKey(person.personId), person]));
  const companionsByOwnerId = new Map();
  for (const person of sortedRows) {
    if (person.accountless !== true || !person.ownerPersonId) continue;
    const ownerId = personKey(person.ownerPersonId);
    const owner = visibleByPersonId.get(ownerId);
    if (!owner || owner.accountless === true) continue;
    const companions = companionsByOwnerId.get(ownerId) ?? [];
    companions.push(person);
    companionsByOwnerId.set(ownerId, companions);
    nestedIds.add(personKey(person.personId));
  }

  return {
    rows: sortedRows
      .filter((person) => !nestedIds.has(personKey(person.personId)))
      .flatMap((person) => [person, ...(companionsByOwnerId.get(personKey(person.personId)) ?? [])]),
    isNested: (person) => nestedIds.has(personKey(person.personId)),
  };
}
