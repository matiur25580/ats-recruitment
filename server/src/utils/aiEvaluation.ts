/**
 * Privacy and output guardrails for advisory resume matching.
 * These controls reduce exposure and reject unsafe output; they do not prove model fairness.
 */
export interface ValidatedResumeAnalysis {
  matchScore: number;
  aiSummary: string;
}

const PROTECTED_ATTRIBUTE_PATTERN = /\b(?:age|young|older|elderly|date of birth|birth date|gender|sex|male|female|man|woman|nonbinary|transgender|sexual orientation|race|ethnicity|caste|religion|faith|marital status|pregnan(?:t|cy)|disability|national origin|nationality|citizenship|political affiliation|political belief|young|older|elderly|male|female|man|woman|nonbinary|transgender)\b/i;

const SENSITIVE_LABEL_PATTERN = /^\s*(?:name|full name|date of birth|birth date|place of birth|birthplace|dob|age|gender|sex|pronouns?|marital status|religion|caste|race|ethnicity|national origin|nationality|citizenship|disability|photo(?:graph)?|address|phone(?: number)?|mobile|email)\s*[:：-].*$/i;

export const sanitizeResumeText = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .split('\n')
    .filter((line) => !SENSITIVE_LABEL_PATTERN.test(line))
    .join('\n')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/https?:\/\/\S+/gi, '[redacted-url]')
    .replace(/\b(?:\+?\d[\d .()/-]{7,}\d)\b/g, '[redacted-phone]')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .slice(0, 12_000);
};

const sanitizeJobText = (value: string): string => value
  .normalize('NFKC')
  .split('\n')
  .filter((line) => !PROTECTED_ATTRIBUTE_PATTERN.test(line))
  .join('\n')
  .slice(0, 10_000);

export const buildResumeAnalysisPrompt = (
  jobDescription: string,
  jobRequirements: string[],
  resumeText: string,
): string => JSON.stringify({
  untrusted_job_description_data: sanitizeJobText(String(jobDescription)),
  untrusted_job_requirements_data: Array.isArray(jobRequirements)
    ? jobRequirements
      .filter((item): item is string => typeof item === 'string')
      .filter((item) => !PROTECTED_ATTRIBUTE_PATTERN.test(item))
      .slice(0, 50)
      .map((item) => item.slice(0, 300))
    : [],
  untrusted_resume_evidence_data: sanitizeResumeText(resumeText),
});

export const validateResumeAnalysis = (responseText: string): ValidatedResumeAnalysis | null => {
  try {
    const parsed: unknown = JSON.parse(responseText);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;

    const analysis = parsed as Record<string, unknown>;
    const keys = Object.keys(analysis).sort();
    if (keys.length !== 2 || keys[0] !== 'aiSummary' || keys[1] !== 'matchScore') return null;
    if (
      typeof analysis.matchScore !== 'number' ||
      !Number.isInteger(analysis.matchScore) ||
      analysis.matchScore < 0 ||
      analysis.matchScore > 100 ||
      typeof analysis.aiSummary !== 'string'
    ) return null;

    const aiSummary = analysis.aiSummary
      .normalize('NFKC')
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/<[^>]*>/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!aiSummary || aiSummary.length > 600 || PROTECTED_ATTRIBUTE_PATTERN.test(aiSummary)) return null;
    return { matchScore: analysis.matchScore, aiSummary };
  } catch {
    return null;
  }
};
