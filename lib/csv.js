// RFC 4180 CSV parser. The release CSVs quote fields that carry commas,
// quotes and line breaks (arithmetic_check and source_limitations do), so a
// line-splitting reader would misread them.

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  const n = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let start = i;
  // Slice a run of text at a time. The release has millions of fields,
  // including long source URLs and multiline notes.
  while (i < n) {
    const code = text.charCodeAt(i);
    if (code === 34) {
      field += text.slice(start, i);
      for (;;) {
        const end = text.indexOf('"', i + 1);
        if (end < 0) throw new Error("CSV ends inside a quoted field");
        field += text.slice(i + 1, end);
        i = end + 1;
        if (text.charCodeAt(i) !== 34) break;
        field += '"';
      }
      start = i;
    } else if (code === 44 || code === 10 || code === 13) {
      row.push(field + text.slice(start, i));
      field = "";
      if (code !== 44) {
        rows.push(row);
        row = [];
        if (code === 13 && text.charCodeAt(i + 1) === 10) i++;
      }
      start = ++i;
    } else {
      i++;
    }
  }
  field += text.slice(start);
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function parseCsvObjects(text) {
  const [header, ...body] = parseCsv(text);
  if (!header) return { columns: [], rows: [] };
  const rows = [];
  for (const cells of body) {
    if (cells.length === 1 && cells[0] === "") continue;
    if (cells.length !== header.length) {
      throw new Error(`CSV row ${rows.length + 2} has ${cells.length} fields; header has ${header.length}`);
    }
    const obj = {};
    for (let c = 0; c < header.length; c += 1) obj[header[c]] = cells[c];
    rows.push(obj);
  }
  return { columns: header, rows };
}

export function toCsv(columns, rows) {
  const cell = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map(cell).join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
