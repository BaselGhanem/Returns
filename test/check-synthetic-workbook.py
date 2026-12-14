from pathlib import Path
import json
from openpyxl import Workbook, load_workbook

rows=json.loads(Path("synthetic-export-rows.json").read_text(encoding="utf-8"))
book=Workbook()
sheet=book.active
sheet.title="المرتجعات"
sheet.sheet_view.rightToLeft=True
keys=list(rows[0])
sheet.append(keys)
for row in rows:
    sheet.append([row[k] for k in keys])
sheet.freeze_panes="A2"
for cell in sheet["I"][1:]:
    cell.number_format="0.000###"
book.save("synthetic-returns.xlsx")
checked=load_workbook("synthetic-returns.xlsx", read_only=True)
try:
    matrix=list(checked.active.values)
    assert len(matrix)==5
    assert matrix[1][1]=="001"
    assert sum(r[-1] for r in matrix[1:])==38
    assert len({r[4] for r in matrix[1:]})==4
finally:
    checked.close()
print("PASS: XLSX binary opens, preserves pharmacy code 001 and totals 38 JOD across four batches.")
