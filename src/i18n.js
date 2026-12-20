import { messages } from './messages.js';

const preference = 'aim-party-language';
export let language = 'en';
try {
  if (globalThis.window?.localStorage?.getItem(preference) === 'th') language = 'th';
} catch { /* Blocked storage still allows switching for this session. */ }

export function setLanguage(next) {
  if (next !== 'en' && next !== 'th') return;
  language = next;
  try { globalThis.window?.localStorage?.setItem(preference, next); } catch { /* In-memory preference. */ }
}

export function t(key, ...values) {
  const text = messages[key][language === 'th' ? 1 : 0];
  return values.length ? text.replace(/\{(\d+)\}/g, (_, i) => values[i]) : text;
}

// Existing servers send Thai error messages. Only translate known errors,
// never text entered by a player.
const errors = new Map(['inviteOnly', 'unknownMode', 'capacity', 'missingRoom', 'inProgress',
  'fullRoom', 'useResume', 'resumeFailed', 'invalidMessage'].map(key => [messages[key][1], key]));
export function serverMessage(message) {
  return errors.has(message) ? t(errors.get(message)) : message;
}

export function languagePicker() {
  return `<div class="language-picker" role="group" aria-label="${t('language')}">
    <button type="button" lang="en" data-language="en" aria-pressed="${language === 'en'}">English</button>
    <button type="button" lang="th" data-language="th" aria-pressed="${language === 'th'}">ไทย</button>
  </div>`;
}
