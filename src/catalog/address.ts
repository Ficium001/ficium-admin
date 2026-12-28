/** Addresses of the Products pages. The country is the last part; none is Mauritius: "#products/quiz/edit/KE". */
export function splitCountry(parts: string[]): { country: string; parts: string[] } {
  const last = parts.at(-1) ?? "";
  return /^[A-Z]{2}$/.test(last) ? { country: last, parts: parts.slice(0, -1) } : { country: "MU", parts };
}
export const inCountry = (path: string, country: string) => (country === "MU" ? path : `${path}/${country}`);
