/** A spreadsheet file from rows. Values are quoted; formulas are neutralised. */
export function csv(rows: readonly (readonly unknown[])[]): string {
  const cell = (v: unknown) => {
    let t = v == null ? "" : String(v);
    // never let a spreadsheet run a cell as a formula; a plain number (a credit is negative) stays a number
    if (/^[=+\-@\t\r]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) t = `'${t}`;
    return `"${t.replace(/"/g, '""')}"`;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  a.click(); URL.revokeObjectURL(url);
}
