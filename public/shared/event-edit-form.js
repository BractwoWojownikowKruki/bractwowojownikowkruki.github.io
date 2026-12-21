// KRKG-0102: shared "edit event" panel (Nazwa/Data/Opis + Odwołaj/Przywróć wyjazd) for the Lista
// Wyjazdowa pages. The event detail page (wyjazd.js) and the events list (lista-wyjazdowa.js) both
// offer the same edit affordance on an event, so the panel markup and the diff-only PUT body it
// builds live here instead of two copies that could drift apart - same pattern as
// shared/companion-add.js. Self-contained escaping, no other dependency.
(function () {
  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  // Deliberately loose (KRKG: only guards against a stray word landing in the field): an http(s)
  // URL with a dotted host. The backend repeats the same check.
  function isHttpUrl(value) {
    try {
      const url = new URL(String(value ?? '').trim());
      return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.');
    } catch {
      return false;
    }
  }

  const MAP_URL_ERROR = 'Pinezka Google Maps musi być adresem URL (https://…).';
  const DISCORD_URL_ERROR = 'Wątek na Discordzie musi być adresem URL (https://…).';

  const END_DATE_ERROR = 'Data zakończenia nie może być wcześniejsza niż data rozpoczęcia.';

  /**
   * First validation problem in the form's end date and optional link fields, or null. Empty is fine
   * (those fields are optional, and clearing one removes it); an end date before the start date or a
   * non-empty link that is not a URL rejects the whole save.
   *
   * @param {{startDate?: string, endDate?: string, mapUrl?: string, discordUrl?: string}} formValues
   */
  function validateForm(formValues) {
    if (formValues.endDate && formValues.startDate && formValues.endDate < formValues.startDate) return END_DATE_ERROR;
    const mapUrl = (formValues.mapUrl ?? '').trim();
    if (mapUrl && !isHttpUrl(mapUrl)) return MAP_URL_ERROR;
    const discordUrl = (formValues.discordUrl ?? '').trim();
    if (discordUrl && !isHttpUrl(discordUrl)) return DISCORD_URL_ERROR;
    return null;
  }

  const PENCIL_ICON = '<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';

  /**
   * The small "Edytuj" toggle button. `withLabel: false` renders the icon-only variant used on the
   * events list, where every row needs its own compact trigger.
   *
   * @param {{eventId: string, expanded: boolean, withLabel: boolean}} attrs
   */
  function toggleButtonHtml({ eventId, expanded, withLabel }) {
    const iconOnlyClass = withLabel ? '' : ' lw-edit-toggle--icon';
    const label = withLabel ? '<span>Edytuj</span>' : '';
    const ariaLabel = withLabel ? '' : ' aria-label="Edytuj wyjazd" title="Edytuj wyjazd"';
    return `<button type="button" class="lw-edit-toggle lw-event-edit-toggle${iconOnlyClass}" data-event-id="${escapeHtml(eventId)}" aria-expanded="${expanded ? 'true' : 'false'}"${ariaLabel}>${PENCIL_ICON}${label}</button>`;
  }

  /**
   * KRKG-132: the "Odwołany" marker as a status pill (not plain text beside the title), so it
   * reads as a status and not as part of the event's name or description. Empty for active events.
   *
   * @param {{status: string}} event
   */
  function statusPillHtml(event) {
    return event.status === 'cancelled'
      ? '<span class="lw-status-pill lw-status-pill--cancelled">Odwołany</span>'
      : '';
  }

  /**
   * The edit panel itself: Nazwa/Data/links/Opis fields, Zapisz/Anuluj, and a single Odwołaj/Przywróć
   * wyjazd button whose label and target status follow the event's current status. `idPrefix` keeps
   * multiple instances (one per list row, plus the detail page's own) from colliding on element ids.
   *
   * @param {{id: string, name: string, startDate: string, startTime?: string|null, description?: string|null, status: string}} event
   * @param {{idPrefix: string, canDelete?: boolean}} opts `canDelete` (staff) adds "Usuń wyjazd", KRKG-132.
   */
  function panelHtml(event, { idPrefix, canDelete = false }) {
    const isCancelled = event.status === 'cancelled';
    const description = event.description ?? '';
    const mapUrl = event.mapUrl ?? '';
    const discordUrl = event.discordUrl ?? '';
    return `
    <div class="lw-event-edit-form" data-event-id="${escapeHtml(event.id)}">
      <div class="field">
        <label for="${idPrefix}-name">Nazwa</label>
        <input type="text" id="${idPrefix}-name" value="${escapeHtml(event.name)}">
      </div>
      <div class="field">
        <label for="${idPrefix}-date">Data rozpoczęcia</label>
        <input type="date" id="${idPrefix}-date" value="${escapeHtml(event.startDate)}">
      </div>
      <div class="field">
        <label for="${idPrefix}-end-date">Data zakończenia (opcjonalnie)</label>
        <input type="date" id="${idPrefix}-end-date" value="${escapeHtml(event.endDate ?? '')}">
      </div>
      <div class="field">
        <label for="${idPrefix}-time">Godzina rozpoczęcia (np. w przypadku treningu)</label>
        <input type="time" id="${idPrefix}-time" value="${escapeHtml(event.startTime ?? '')}">
      </div>
      <p class="lw-event-edit-url-warning" id="${idPrefix}-url-warning" hidden>⚠️ Zmiana nazwy lub daty zmieni link do wyjazdu — stare linki (np. już udostępnione) przestaną działać.</p>
      <div class="field">
        <label for="${idPrefix}-map-url">Pinezka Google Maps z dojazdem</label>
        <input type="url" id="${idPrefix}-map-url" inputmode="url" placeholder="https://maps.app.goo.gl/…" value="${escapeHtml(mapUrl)}">
      </div>
      <div class="field">
        <label for="${idPrefix}-discord-url">Wątek na Discordzie</label>
        <input type="url" id="${idPrefix}-discord-url" inputmode="url" placeholder="https://discord.com/channels/…" value="${escapeHtml(discordUrl)}">
      </div>
      <div class="field">
        <label for="${idPrefix}-description">Opis</label>
        <textarea id="${idPrefix}-description" rows="4" placeholder="Informacje o wyjeździe: miejsce, linki, co zabrać...">${escapeHtml(description)}</textarea>
      </div>
      <div class="lw-event-checkbox-row">
        <label class="lw-filter-check" for="${idPrefix}-no-camp-equipment"><input type="checkbox" id="${idPrefix}-no-camp-equipment"${event.noCampEquipment ? ' checked' : ''}> Bez sprzętu obozowego</label>
      </div>
      <p class="add-album-error" id="${idPrefix}-error" hidden></p>
      <div class="lw-event-edit-actions">
        <button type="button" class="add-album-submit lw-event-edit-save" data-id-prefix="${idPrefix}">Zapisz</button>
        <button type="button" class="btn-cancel lw-event-edit-cancel" data-id-prefix="${idPrefix}">Anuluj</button>
      </div>
      <div class="lw-event-edit-danger-row">
        <button type="button" class="btn-cancel lw-event-edit-toggle-status" data-id-prefix="${idPrefix}" data-next-status="${isCancelled ? 'active' : 'cancelled'}">${isCancelled ? 'Przywróć wyjazd' : 'Odwołaj wyjazd'}</button>
        ${canDelete ? `<button type="button" class="btn-cancel lw-event-edit-delete" data-id-prefix="${idPrefix}">Usuń wyjazd</button>` : ''}
      </div>
    </div>`;
  }

  /**
   * Reads the panel's current field values by id prefix.
   * @param {string} idPrefix
   */
  function readForm(idPrefix) {
    return {
      name: document.getElementById(`${idPrefix}-name`).value,
      startDate: document.getElementById(`${idPrefix}-date`).value,
      endDate: document.getElementById(`${idPrefix}-end-date`).value,
      startTime: document.getElementById(`${idPrefix}-time`).value,
      description: document.getElementById(`${idPrefix}-description`).value,
      mapUrl: document.getElementById(`${idPrefix}-map-url`).value,
      discordUrl: document.getElementById(`${idPrefix}-discord-url`).value,
      noCampEquipment: document.getElementById(`${idPrefix}-no-camp-equipment`).checked,
    };
  }

  /**
   * Wires the Nazwa/Data inputs to toggle the "this will change the URL" warning live as the
   * viewer types - both fields feed the friendly-URL slug (KRKG-0106: `${startDate}-${slugify(name)}`),
   * so either one changing invalidates already-shared links. Called once per panel render, right
   * after `panelHtml`'s markup is inserted into the DOM.
   *
   * @param {string} idPrefix
   * @param {{name: string, startDate: string}} event
   */
  function wireUrlWarning(idPrefix, event) {
    const nameInput = document.getElementById(`${idPrefix}-name`);
    const dateInput = document.getElementById(`${idPrefix}-date`);
    const warning = document.getElementById(`${idPrefix}-url-warning`);
    if (!nameInput || !dateInput || !warning) return;
    const update = () => {
      warning.hidden = nameInput.value.trim() === event.name && dateInput.value === event.startDate;
    };
    nameInput.addEventListener('input', update);
    dateInput.addEventListener('input', update);
  }

  /**
   * Diff-only PUT body: only fields that actually changed from `event` are included, same
   * "send only what changed" contract as wyjazd.js's saveSkladkaFee. An empty description is sent
   * as null (clears it) rather than an empty string, matching the backend's optionalTrimmedString.
   *
   * @param {{name: string, startDate: string, startTime?: string|null, description?: string|null}} event
   * @param {{name: string, startDate: string, startTime: string, description: string}} formValues
   */
  function buildUpdateBody(event, formValues) {
    const body = {};
    const name = formValues.name.trim();
    if (name && name !== event.name) body.name = name;
    if (formValues.startDate && formValues.startDate !== event.startDate) body.startDate = formValues.startDate;
    const endDate = formValues.endDate || null;
    if (endDate !== (event.endDate ?? null)) body.endDate = endDate;
    const startTime = formValues.startTime || null;
    if (startTime !== (event.startTime ?? null)) body.startTime = startTime;
    const description = formValues.description.trim();
    const currentDescription = event.description ?? '';
    if (description !== currentDescription) body.description = description || null;
    const mapUrl = (formValues.mapUrl ?? '').trim();
    if (mapUrl !== (event.mapUrl ?? '')) body.mapUrl = mapUrl || null;
    const discordUrl = (formValues.discordUrl ?? '').trim();
    if (discordUrl !== (event.discordUrl ?? '')) body.discordUrl = discordUrl || null;
    if (formValues.noCampEquipment !== Boolean(event.noCampEquipment)) body.noCampEquipment = formValues.noCampEquipment;
    return body;
  }

  /** Confirmation shown before a permanent delete; shared so both pages word the warning alike. */
  const DELETE_CONFIRM_MESSAGE = 'Czy na pewno usunąć ten wyjazd? Zostaną usunięte także wszystkie zgłoszenia i sprzęt przypisany do wyjazdu. Tej operacji nie można cofnąć. Jeśli wyjazd tylko się nie odbędzie, użyj „Odwołaj wyjazd”.';

  window.EventEditForm = { DELETE_CONFIRM_MESSAGE, toggleButtonHtml, statusPillHtml, panelHtml, readForm, buildUpdateBody, wireUrlWarning, validateForm, isHttpUrl };
}());
