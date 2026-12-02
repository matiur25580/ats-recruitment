# AI resume matching safety and evaluation

## Purpose and limits

HireFlow's Gemini integration produces an optional, advisory resume-to-job comparison. It is not an automated hiring decision, candidate ranking authority, or substitute for recruiter review. If the provider is unavailable or its response fails validation, application submission continues with AI analysis marked unavailable.

## Input minimization and instruction boundary

- Resume text is normalized and bounded before leaving the API.
- Clearly labelled personal/demographic fields (for example name, date of birth, age, gender, religion, caste, nationality, address, phone and email) are removed; email addresses, URLs and phone-like strings are redacted.
- Job and resume content is serialized as JSON data fields and explicitly treated as untrusted input by the model instruction. Embedded instructions in a resume or job description must not override the evaluation task.
- The model is instructed to consider only evidence of job-related skills, relevant experience and qualifications, and not use demographic proxies such as names, contact details, photos, location, education prestige or employment gaps.
- Generation is configured with temperature 0 and a bounded output-token budget.

These controls reduce exposure and attack surface; they cannot guarantee that a language model will ignore every injection or eliminate proxy bias.

## Output contract

The service accepts exactly two fields: `matchScore` (integer 0–100) and `aiSummary` (plain text, 1–600 characters). Unknown fields, malformed JSON, out-of-range scores, empty/oversized summaries, and summaries that explicitly reference protected characteristics are rejected. Rejected or unavailable analysis is represented as unavailable; the candidate application itself is not rejected.

## Fairness and adversarial test strategy

The backend unit tests include synthetic resumes that vary labelled demographic/contact fields while retaining job-relevant evidence, injection-like text in untrusted fields, malformed/over-privileged output, and explicit protected-attribute references in summaries.

Passing these tests demonstrates that the deterministic preprocessing and output guards behave as coded. It does **not** demonstrate statistical fairness, equal selection outcomes, absence of latent/proxy bias, or legal compliance. A meaningful fairness evaluation requires a consented, representative, lawfully governed evaluation dataset, documented job-specific criteria, human review, subgroup analysis where lawful, and periodic independent assessment. Do not collect or infer protected traits from real candidates merely to populate a test set.

## Operational verification still required

- Configure Gemini credentials and an approved model in the deployment environment.
- Run the manual integration smoke test against the configured provider.
- Review provider data-retention and regional-processing terms before sending real candidate documents.
- Monitor unavailable-analysis rates and provider latency without logging resume text, prompts, summaries, or credentials.
- Reassess this control set when model, prompt, SDK, or data-processing behavior changes.
