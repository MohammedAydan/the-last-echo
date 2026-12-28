/**
 * Which licences may enter the repository.
 *
 * The repository is public, so a licence has to allow redistribution, not just
 * personal use. This list is the gate the audio vet runs on every incoming
 * file, and it is the one place to change when a new source is accepted.
 */

/**
 * Licences that allow redistribution in a public repository.
 *
 * The Public Domain Mark 1.0 is a statement that a work is already free of
 * known copyright, which is what the field recordings from radio aporee and the
 * Internet Archive carry. It is not a licence granted by the uploader the way
 * CC0 is, but it permits redistribution, which is the test here.
 */
export const ALLOWED_LICENCES: readonly string[] = [
  "CC0",
  "CC0 1.0",
  "CC0-1.0",
  "CC-BY-3.0",
  "CC-BY 3.0",
  "CC BY 3.0",
  "CC-BY-3.0 US",
  "CC-BY-4.0",
  "CC-BY 4.0",
  "CC BY 4.0",
  "PDM-1.0",
  "PDM 1.0",
  "Public Domain Mark 1.0",
  "Public Domain Mark",
  "publicdomain/mark/1.0",
  "https://creativecommons.org/publicdomain/mark/1.0/",
];

/**
 * Sources that are refused however they are labelled.
 *
 * Pixabay's terms forbid redistribution of the files themselves, and this
 * repository ships every asset it uses, so a Pixabay file cannot be used here
 * even though it is free to use inside a project. The check runs before the
 * allow list, so adding a Pixabay string to the list above would not open the
 * door.
 */
export const BLOCKED_LICENCES: readonly string[] = [
  "pixabay",
  "pixabay content license",
  "pixabay license",
];

export interface LicenceVerdict {
  readonly ok: boolean;
  readonly problem?: string;
}

/** Decides one licence string. Blank is a problem: an unlabelled file is not evidence. */
export const licenceVerdict = (licence: string): LicenceVerdict => {
  const value = licence.trim();
  if (value.length === 0) return { ok: false, problem: "no licence named" };
  const lower = value.toLowerCase();
  if (BLOCKED_LICENCES.some((blocked) => lower.includes(blocked))) {
    return {
      ok: false,
      problem: `licence "${value}" does not allow redistribution of the file itself, which a public repository needs`,
    };
  }
  if (!ALLOWED_LICENCES.includes(value)) return { ok: false, problem: `licence "${value}" is not on the allow list` };
  return { ok: true };
};
