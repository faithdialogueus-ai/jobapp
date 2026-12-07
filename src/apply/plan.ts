import { pickOption } from './options.ts';
import { DECLINE, type Profile } from '../profile.ts';

export type FieldKind =
  | 'text' | 'email' | 'tel' | 'url' | 'number' | 'date' | 'textarea'
  | 'select' | 'combobox' | 'dropdown' | 'radio' | 'buttons' | 'checkbox' | 'checkboxes' | 'file';

export interface FieldOption {
  key?: string;
  label: string;
  value?: string;
  checked?: boolean;
}

/** A form control as the in-page script reports it. */
export interface FormField {
  key: string;
  kind: FieldKind;
  label: string;
  name?: string;
  id?: string;
  required: boolean;
  value?: string;
  checked?: boolean;
  hasFile?: boolean;
  options?: FieldOption[];
  maxLength?: number;
  autocomplete?: string;
  placeholder?: string;
}

export type PlanAction =
  | { do: 'fill'; value: string }
  | { do: 'choose'; option: number; value: string }
  | { do: 'upload' }
  | { do: 'draft'; short: boolean }
  | { do: 'skip'; why: string }
  | { do: 'ask'; why: string };

export interface FieldPlan {
  field: FormField;
  topic: string | null;
  source: 'profile' | 'saved' | 'ai' | 'none';
  action: PlanAction;
}

type Rule = { topic: string; re: RegExp; kinds?: FieldKind[] };

const TEXTISH: FieldKind[] = ['text', 'email', 'tel', 'url', 'number', 'date', 'textarea', 'combobox'];
const CHOICE: FieldKind[] = ['select', 'radio', 'buttons', 'combobox'];

/** Order matters: the first rule that matches wins. */
const RULES: Rule[] = [
  { topic: 'signature', re: /e-?signature|\bsignature\b|type your (full )?name|sign(ed)? (your )?name/ },
  { topic: 'consent', re: /\bi agree\b|agree to|\bconsent\b|acknowledge|\bi certify\b|certify that|\battest\b|privacy (policy|notice)|terms (of|and)|\bi understand\b|\bi confirm\b|true and complete|accurate and complete|text messages|\bsms\b/, kinds: ['checkbox', 'checkboxes', 'buttons', 'radio'] },
  { topic: 'eeoOther', re: /sexual orientation|transgender|lgbt/ },
  { topic: 'eeoHispanic', re: /hispanic|latin[oax]/ },
  { topic: 'eeoRace', re: /\brace\b|ethnicit/ },
  { topic: 'eeoVeteran', re: /veteran|armed forces|military status/ },
  { topic: 'eeoDisability', re: /disabilit/ },
  { topic: 'eeoGender', re: /\bgender\b|\bsex\b/ },
  { topic: 'pronouns', re: /pronoun/ },
  { topic: 'hearAbout', re: /how did you (hear|find|learn)|where did you (hear|find|see|learn)|how you heard|source of (application|referral)|referral source|how were you referred/ },
  { topic: 'referral', re: /referred by|referral name|who referred|employee referral|name of (the |your )?referr|referrer/ },
  { topic: 'previouslyEmployed', re: /(previously|ever|formerly) (been )?(worked|employed)|former employee|current or former|worked (for|at|with) (us|this company|[a-z]+) (before|previously)/ },
  { topic: 'workAuthorized', re: /authori[sz]ed to work|legally (authorized|eligible|permitted|able) to work|eligible to work|work authori[sz]ation|right to work|lawfully/ },
  { topic: 'needsSponsorship', re: /sponsor|\bvisa\b|h-?1b/ },
  { topic: 'over18', re: /(18|eighteen) years|at least 18|over 18|legal age/ },
  { topic: 'backgroundCheckOk', re: /background (check|screen)|drug (test|screen)/ },
  { topic: 'relocate', re: /relocat/ },
  { topic: 'hybrid', re: /on-?site|in-office|in office|\bhybrid\b|commut|days (a|per) week|into (the|our) office/ },
  { topic: 'salary', re: /salary|compensation|pay (expectation|range|requirement)|desired pay|expected (pay|comp)|rate expectation|desired (annual )?(pay|rate)/ },
  { topic: 'startDate', re: /start date|when can you start|available to start|availability to start|notice period|earliest (start|available)|how soon/ },
  { topic: 'yearsExperience', re: /years of (total |professional |relevant |work |industry |software |qa |testing )?experience|how many years/ },
  { topic: 'preferredName', re: /preferred (first )?name|nickname/ },
  { topic: 'firstName', re: /first ?name|given name|\bfname\b|given-name/ },
  { topic: 'lastName', re: /last ?name|family name|surname|\blname\b|family-name/ },
  { topic: 'email', re: /e-?mail/ },
  { topic: 'phone', re: /phone|mobile|\bcell\b|telephone|\btel\b/ },
  { topic: 'linkedin', re: /linked ?in/ },
  { topic: 'github', re: /github/ },
  { topic: 'website', re: /website|portfolio|personal (site|url|page)|\bblog\b|other (link|url|website)|^url$/ },
  { topic: 'currentCompany', re: /current (company|employer)|most recent (company|employer)|present (company|employer)|^company( name)?$|\borg\b|^organization$/ },
  { topic: 'currentTitle', re: /current (job )?title|current (role|position)|^job title$|most recent (job )?title/ },
  { topic: 'school', re: /\bschool\b|university|college|institution/ },
  { topic: 'degree', re: /\bdegree\b/ },
  { topic: 'discipline', re: /discipline|field of study|\bmajor\b/ },
  { topic: 'address', re: /street|address line|mailing address|home address|^address$/ },
  { topic: 'zip', re: /\bzip\b|postal/ },
  { topic: 'city', re: /^city$|\bcity\b(?!.*state)/ },
  { topic: 'state', re: /^state$|^state\b|\bprovince\b/ },
  { topic: 'country', re: /\bcountry\b/ },
  { topic: 'location', re: /location|where are you (currently )?(located|based)|city.*state|based in|current residence|where do you live/ },
  { topic: 'fullName', re: /^(full |legal |your |candidate )?name$|full name|legal name|your name|systemfield name/ },
  { topic: 'coverLetter', re: /cover letter/ },
  { topic: 'additional', re: /additional information|anything else|other information|\bcomments?\b|\bnotes?\b/ },
];

const OPEN_ENDED_RE = /\bwhy\b|interest|excite|tell us|describe|share|explain|what (makes|draws|attracts)|how would you|walk us through|example of|\?$/;

function humanize(s?: string): string {
  return (s ?? '').replace(/^_?systemfield_?/i, 'systemfield ').replace(/[_\-[\].]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

export function identify(field: FormField): string | null {
  const label = field.label.toLowerCase().trim();
  const extra = `${humanize(field.name)} ${humanize(field.id)} ${(field.autocomplete ?? '').toLowerCase()}`;
  for (const r of RULES) {
    if (r.kinds && !r.kinds.includes(field.kind)) continue;
    if (r.re.test(label)) return r.topic;
  }
  // The label said nothing useful (e.g. an icon-only field): fall back to name/id/autocomplete.
  if (label.length < 3 || /^(select|choose|enter|type)/.test(label)) {
    for (const r of RULES) {
      if (r.kinds && !r.kinds.includes(field.kind)) continue;
      if (r.re.test(extra.trim())) return r.topic;
    }
  }
  // Lever's system fields: name="name", "org", "urls[LinkedIn]"
  if (/^(name|systemfield name)$/.test(humanize(field.name).trim())) return 'fullName';
  if (/^org$/.test(humanize(field.name).trim())) return 'currentCompany';
  return null;
}

function profileValue(topic: string, p: Profile): string {
  switch (topic) {
    case 'firstName': return p.firstName;
    case 'lastName': return p.lastName;
    case 'preferredName': return p.preferredName || p.firstName;
    case 'fullName': return [p.firstName, p.lastName].filter(Boolean).join(' ');
    case 'email': return p.email;
    case 'phone': return p.phone;
    case 'linkedin': return p.linkedin;
    case 'github': return p.github;
    case 'website': return p.website || p.github || p.linkedin;
    case 'location': return p.location || [p.city, p.state].filter(Boolean).join(', ');
    case 'city': return p.city;
    case 'state': return p.state;
    case 'zip': return p.zip;
    case 'country': return p.country;
    case 'address': return p.address;
    case 'currentCompany': return p.currentCompany;
    case 'currentTitle': return p.currentTitle;
    case 'yearsExperience': return p.yearsExperience;
    case 'workAuthorized': return p.workAuthorized;
    case 'needsSponsorship': return p.needsSponsorship;
    case 'salary': return p.salaryExpectation;
    case 'startDate': return p.startDate;
    case 'relocate': return p.willingToRelocate;
    case 'hybrid': return p.openToHybrid;
    case 'over18': return p.over18;
    case 'backgroundCheckOk': return p.backgroundCheckOk;
    case 'hearAbout': return p.hearAbout;
    case 'school': return p.school;
    case 'degree': return p.degree;
    case 'discipline': return p.discipline;
    case 'pronouns': return p.pronouns;
    case 'eeoGender': return p.eeoGender || DECLINE;
    case 'eeoRace': return p.eeoRace || DECLINE;
    case 'eeoHispanic': return p.eeoHispanic || DECLINE;
    case 'eeoVeteran': return p.eeoVeteran || DECLINE;
    case 'eeoDisability': return p.eeoDisability || DECLINE;
    case 'eeoOther': return DECLINE;
    default: return '';
  }
}

function alreadyAnswered(f: FormField): boolean {
  if (f.kind === 'file') return Boolean(f.hasFile);
  if (f.kind === 'checkbox') return Boolean(f.checked);
  if (f.options && ['radio', 'buttons', 'checkboxes'].includes(f.kind)) return f.options.some((o) => o.checked);
  return Boolean(f.value?.trim());
}

const need = (f: FormField, why: string): PlanAction => (f.required ? { do: 'ask', why } : { do: 'skip', why });

/** Decides what to do with one field. Pure: no browser, no network. */
export function planField(field: FormField, profile: Profile): FieldPlan {
  const topic = field.kind === 'file' ? null : identify(field);
  const plan = (source: FieldPlan['source'], action: PlanAction): FieldPlan => ({ field, topic, source, action });

  if (alreadyAnswered(field)) return plan('none', { do: 'skip', why: 'already filled' });

  if (field.kind === 'file') {
    const l = `${field.label} ${humanize(field.name)} ${humanize(field.id)}`.toLowerCase();
    if (/cover/.test(l)) return plan('none', need(field, 'cover letter file'));
    const unlabeled = field.label.trim().length < 3 || /^(attach|upload|choose file|browse|select file|file)\b/i.test(field.label.trim());
    if (/resume|\bcv\b|curriculum/.test(l) || unlabeled) return plan('profile', { do: 'upload' });
    return plan('none', need(field, 'file upload'));
  }

  if (topic === 'signature' || topic === 'consent') return plan('none', { do: 'ask', why: 'agreements and signatures are yours to give' });
  if (field.kind === 'checkboxes') return plan('none', need(field, 'pick the boxes that apply'));
  if (field.kind === 'checkbox') return plan('none', need(field, 'check box'));

  // Saved answers from My profile win over everything else.
  const label = field.label.toLowerCase();
  const saved = profile.savedAnswers.find((a) => a.match && label.includes(a.match.toLowerCase()));
  if (saved) return valuePlan(field, topic, saved.answer, 'saved');

  if (topic === 'referral' || topic === 'previouslyEmployed') return plan('none', need(field, 'only you know this'));
  if (topic === 'additional') return plan('none', { do: 'skip', why: 'optional extra info' });
  if (topic === 'coverLetter') {
    return field.kind === 'textarea' && field.required ? plan('ai', { do: 'draft', short: false }) : plan('none', need(field, 'cover letter'));
  }
  if (topic === 'yearsExperience' && /\b(with|in|using|of experience (with|in))\b.*[a-z]/.test(label.replace(/years of (total |professional |relevant |work |industry )?experience( do you have)?/, ''))) {
    // "Years of experience with Playwright" is about a specific tool: answer from the resume.
    return TEXTISH.includes(field.kind) && field.kind !== 'combobox' ? plan('ai', { do: 'draft', short: true }) : plan('none', need(field, 'experience with a specific tool'));
  }

  if (topic) {
    let value = profileValue(topic, profile);
    // Place pickers want "Plano, TX", not just "Plano".
    if (field.kind === 'combobox' && (topic === 'city' || topic === 'location')) value = profileValue('location', profile) || value;
    if (value) return valuePlan(field, topic, value, 'profile');
    return plan('none', need(field, 'not in your profile yet'));
  }

  // Unknown question
  const openEnded = field.kind === 'textarea' || (TEXTISH.includes(field.kind) && field.kind !== 'combobox' && (field.label.length > 45 || OPEN_ENDED_RE.test(label)));
  if (openEnded && (field.required || /\bwhy\b|interest|excite/.test(label))) return plan('ai', { do: 'draft', short: field.kind !== 'textarea' });
  return plan('none', need(field, 'unknown question'));
}

function valuePlan(field: FormField, topic: string | null, value: string, source: 'profile' | 'saved'): FieldPlan {
  const out = (action: PlanAction): FieldPlan => ({ field, topic, source: action.do === 'fill' || action.do === 'choose' ? source : 'none', action });
  if (CHOICE.includes(field.kind) && field.kind !== 'combobox') {
    const labels = (field.options ?? []).map((o) => o.label);
    const idx = pickOption(labels, value);
    if (idx < 0) return out(need(field, `no option matches "${value}"`));
    return out({ do: 'choose', option: idx, value: labels[idx] });
  }
  let v = value;
  if (field.maxLength && field.maxLength > 0 && v.length > field.maxLength) v = v.slice(0, field.maxLength);
  return out({ do: 'fill', value: v });
}
