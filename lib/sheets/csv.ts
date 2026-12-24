// CSV files, as spreadsheets write them (RFC 4180).

/** Rows of cells. Also reads text copied from a spreadsheet or a web table, with tabs. */
export function parseCsv(text: string, separator = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // Excel puts a mark at the start
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === separator) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return rows;
}

export function toCsv(rows: string[][], separator = ','): string {
  const special = new RegExp(`["\\r\\n${separator}]|^\\s|\\s$`);
  const lines = rows.map((row) => {
    let end = row.length;
    while (end > 0 && !row[end - 1]) end--; // no commas for empty cells at the end
    return row.slice(0, end).map((c) => (special.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(separator);
  });
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}
