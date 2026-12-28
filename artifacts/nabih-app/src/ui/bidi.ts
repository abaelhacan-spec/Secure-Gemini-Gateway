// يعزل المقاطع الإنجليزية داخل النص العربي حتى لا تنقلب ترتيبها أو علامات ترقيمها.
const LRI = '\u2066';
const PDI = '\u2069';
const LATIN_RUN = /[A-Za-z][A-Za-z'’-]*(?: [A-Za-z][A-Za-z'’-]*)*/g;

export function isolateLatin(text: string): string {
  return text.replace(LATIN_RUN, (run) => `${LRI}${run}${PDI}`);
}
