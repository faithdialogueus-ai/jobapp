import fs from 'node:fs';
import path from 'node:path';
import { PROFILE_DIR } from './paths.ts';

export interface SavedAnswer {
  /** Text to look for in the question (case doesn't matter). */
  match: string;
  answer: string;
}

export interface Profile {
  firstName: string;
  lastName: string;
  preferredName: string;
  email: string;
  phone: string;
  /** How you'd write it in a "Location" box, e.g. "Plano, TX". */
  location: string;
  city: string;
  state: string;
  zip: string;
  country: string;
  address: string;
  linkedin: string;
  github: string;
  website: string;
  currentCompany: string;
  currentTitle: string;
  yearsExperience: string;
  workAuthorized: string;
  needsSponsorship: string;
  salaryExpectation: string;
  startDate: string;
  willingToRelocate: string;
  openToHybrid: string;
  over18: string;
  backgroundCheckOk: string;
  hearAbout: string;
  school: string;
  degree: string;
  discipline: string;
  pronouns: string;
  eeoGender: string;
  eeoRace: string;
  eeoHispanic: string;
  eeoVeteran: string;
  eeoDisability: string;
  /** File name inside profile/ — uploaded to forms as-is, so its name is what employers see. */
  resumeFile: string;
  /** Plain-text resume used for AI scoring and draft answers. */
  resumeText: string;
  savedAnswers: SavedAnswer[];
}

export const DECLINE = 'Decline to self-identify';

export function emptyProfile(): Profile {
  return {
    firstName: '', lastName: '', preferredName: '', email: '', phone: '', location: '', city: '', state: '',
    zip: '', country: 'United States', address: '', linkedin: '', github: '', website: '', currentCompany: '',
    currentTitle: '', yearsExperience: '', workAuthorized: '', needsSponsorship: '', salaryExpectation: '',
    startDate: '', willingToRelocate: '', openToHybrid: '', over18: 'Yes', backgroundCheckOk: '', hearAbout: 'Company website',
    school: '', degree: '', discipline: '', pronouns: '', eeoGender: DECLINE, eeoRace: DECLINE, eeoHispanic: DECLINE,
    eeoVeteran: DECLINE, eeoDisability: DECLINE, resumeFile: '', resumeText: '', savedAnswers: [],
  };
}

function profilePath(dir: string) {
  return path.join(dir, 'profile.json');
}

export function loadProfile(dir = PROFILE_DIR): Profile {
  const base = emptyProfile();
  const file = profilePath(dir);
  if (!fs.existsSync(file)) return base;
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Profile>;
  return { ...base, ...saved, savedAnswers: Array.isArray(saved.savedAnswers) ? saved.savedAnswers : [] };
}

export function saveProfile(input: Partial<Profile>, dir = PROFILE_DIR): Profile {
  const current = loadProfile(dir);
  const base = emptyProfile();
  const next: Profile = { ...current };
  for (const key of Object.keys(base) as (keyof Profile)[]) {
    if (!(key in input)) continue;
    if (key === 'savedAnswers') {
      next.savedAnswers = (input.savedAnswers ?? [])
        .map((a) => ({ match: String(a.match ?? '').trim(), answer: String(a.answer ?? '').trim() }))
        .filter((a) => a.match && a.answer)
        .slice(0, 200);
    } else if (key !== 'resumeFile') {
      (next as unknown as Record<string, string>)[key] = String(input[key] ?? '').slice(0, key === 'resumeText' ? 30000 : 2000);
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(profilePath(dir), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

/** Keeps the original file name (employers see it), minus characters that are unsafe in file names. */
export function saveResumeFile(originalName: string, bytes: Buffer, dir = PROFILE_DIR): Profile {
  const ext = path.extname(originalName).toLowerCase();
  if (!['.pdf', '.docx', '.doc'].includes(ext)) throw new Error('Resume must be a PDF or Word file');
  if (bytes.length > 10 * 1024 * 1024) throw new Error('Resume file is larger than 10 MB');
  const safe = path.basename(originalName).replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim() || `resume${ext}`;
  const current = loadProfile(dir);
  fs.mkdirSync(dir, { recursive: true });
  if (current.resumeFile && current.resumeFile !== safe) {
    const old = path.join(dir, current.resumeFile);
    if (fs.existsSync(old)) fs.unlinkSync(old);
  }
  fs.writeFileSync(path.join(dir, safe), bytes);
  const next = { ...current, resumeFile: safe };
  fs.writeFileSync(profilePath(dir), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function resumePath(p: Profile, dir = PROFILE_DIR): string | null {
  if (!p.resumeFile) return null;
  const full = path.join(dir, p.resumeFile);
  return fs.existsSync(full) ? full : null;
}

/** What has to be filled in before the assistant can start. */
export function missingForApply(p: Profile, dir = PROFILE_DIR): string[] {
  const missing: string[] = [];
  if (!p.firstName) missing.push('first name');
  if (!p.lastName) missing.push('last name');
  if (!p.email) missing.push('email');
  if (!p.phone) missing.push('phone');
  if (!resumePath(p, dir)) missing.push('resume file');
  return missing;
}
