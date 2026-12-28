// KRKG-150: an event's name should not carry its date, the date has its own fields. Best-effort
// detection of the usual ways of typing one, plus a warning popup that the user can override. Used by
// the create and rename flows of Lista Wyjazdowa. The popup is PersonRegistrationPrompt.confirmDialog,
// so person-registration-prompt.js must be loaded on the same page.
(function () {
  const DAY = '(?:0?[1-9]|[12]\\d|3[01])';
  const MONTH = '(?:0?[1-9]|1[0-2])';
  const MONTH_WORD = '(?:stycz(?:eń|nia)|lut(?:y|ego)|mar(?:zec|ca)|kwie(?:cień|tnia)|maja?|czerw(?:iec|ca)|lip(?:iec|ca)|sierp(?:ień|nia)|wrze(?:sień|śnia)|październik(?:a)?|listopada?|grud(?:zień|nia))';
  const MONTH_SHORT = '(?:sty|lut|mar|kwi|cze|lip|sie|wrz|paź|lis|gru)';
  const END = '(?![\\p{L}\\d])';
  const PATTERNS = [
    // 3.05, 1-3.08 (two-digit month, so that "v1.5" is not a date)
    `(?<![\\d.])${DAY}\\.(?:0[1-9]|1[0-2])(?!\\d|\\.\\d{3})`,
    // 3.5, 3/5 - but not a version ("v1.5", "1.2.3"), a distance ("1.5 km") or "24/7"
    `(?<![\\p{L}\\d./])(?!24/7)${DAY}[./]${MONTH}(?![\\d]|[./]\\d|\\s*km(?![\\p{L}]))`,
    // 3.5.2025, 3/05/25, 03-05-2025
    `(?<!\\d)${DAY}([./-])${MONTH}\\1(?:\\d{4}|\\d{2})(?!\\d)`,
    // 2025-05-03
    `(?<!\\d)\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])(?!\\d)`,
    // 3 maja, 12-14 lipca, 5 paź
    `(?<![\\p{L}\\d])${DAY}\\s*(?:${MONTH_WORD}|${MONTH_SHORT})${END}`,
    // maj 2025
    `(?<![\\p{L}])${MONTH_WORD}\\s+(?:19|20)\\d{2}(?!\\d)`,
  ].map((source) => new RegExp(source, 'iu'));

  function containsDate(name) {
    const text = String(name ?? '');
    return PATTERNS.some((pattern) => pattern.test(text));
  }

  /** Resolves true when the name may be saved: no date found, or the user chose to keep it. */
  function confirmName(name) {
    if (!containsDate(name)) return Promise.resolve(true);
    return window.PersonRegistrationPrompt.confirmDialog({
      title: 'Data w nazwie wyjazdu?',
      description: 'Nazwa wygląda, jakby zawierała datę. Datę wpisuje się w osobnych polach „Data rozpoczęcia” i „Data zakończenia”.',
      confirmLabel: 'Zapisz mimo to',
      cancelLabel: 'Popraw nazwę',
    });
  }

  window.EventNameDate = { containsDate, confirmName };
}());
