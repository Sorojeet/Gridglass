"""Random CSV/TSV files full of what trips readers up: titles above the header, ₹ and Indian-grouped numbers,
day-first and month-first dates, quotes, blank lines, BOMs, Windows-1252 bytes, odd separators. And .xlsx
workbooks written XML by hand: dates in every kind of format, shared and inline text, errors, blank margins."""
import json
import os
import random

words = ["Asha","Ravi","Delhi","Mumbai","north","", " ", "N/A","Total","x,y",'he said "hi"',"multi\nline","₹","ÉCOLE","नाम","café","ok","true","FALSE","yes","—","a;b","p|q","tab\tin"]
def num():
    k = random.random()
    if k < .2: return str(random.randint(-1000, 100000))
    if k < .35: return f"{random.uniform(-1e4,1e6):.{random.randint(0,4)}f}"
    if k < .45: return random.choice(["₹","Rs. ","INR ","$","€"," ₹ "]) + f"{random.randint(0,9999999):,}"
    if k < .5: return "(" + str(random.randint(1,999)) + ")"
    if k < .55: n = random.randint(1000,9999999); s=str(n); 
    else: s=None
    if s:  # indian grouping
        head, tail = s[:-3], s[-3:]
        parts=[]
        while len(head)>2: parts.insert(0, head[-2:]); head=head[:-2]
        if head: parts.insert(0, head)
        return ",".join(parts+[tail]) if parts else tail
    if k < .6: return random.choice(["0123","007","12345678901","1e5","1.","-.5",".25","1,2,3","500/-","Rs.500/-","१२","+5","- 5","1 000"])
    if k < .7: return str(random.randint(0, 10**random.randint(1,12)))
    return f"{random.uniform(-1,1)*10**random.randint(-8,20):.{random.randint(0,17)}g}"
months = ["Jan","feb","MAR","April","may.","June","jul","Aug","Sept","oct","Nov","December"]
def date():
    y = random.choice([random.randint(1990,2030), random.randint(0,99)]); m = random.randint(1,13); d = random.randint(1,31)
    k = random.random()
    yy = f"{y:02d}" if y < 100 else str(y)
    if k < .2: return f"{y:04d}-{m:02d}-{d:02d}"
    if k < .3: return f"{y}-{m}-{d}"
    if k < .45: return f"{d:02d}/{m:02d}/{yy}"
    if k < .55: return f"{d}-{m}-{yy}"
    if k < .65: return f"{d} {random.choice(months)} {yy}"
    if k < .7: return f"{random.choice(months)} {d}, {yy}"
    if k < .75: return f"{d}-{random.choice(months)[:3]}-{yy}"
    if k < .8: return f"{d}.{m}.{yy}"
    if k < .9: return f"{y:04d}-{m:02d}-{d:02d}{random.choice([' ','T'])}{random.randint(0,25)}:{random.randint(0,61):02d}" + random.choice(["",":%02d" % random.randint(0,61), ":%02d.%s" % (random.randint(0,59), "".join(random.choice("0123456789") for _ in range(random.randint(0,10))))])
    return f"{m}/{d}/{y}"
def cellv(kind):
    r = random.random()
    if r < .06: return random.choice(["", " ", "  "])
    if kind == "num": return num()
    if kind == "date": return date()
    if kind == "bool": return random.choice(["true","false","True","FALSE","yes"," true "])
    if kind == "int": return str(random.randint(-50, 50))
    if kind == "money": return f"{random.randint(-5000, 900000) / 100:.2f}"
    if kind == "cat": return random.choice(["North", "South", "East", "West", "north"])
    return random.choice(words) + (str(random.randint(0,9)) if random.random()<.3 else "")
def q(s, sep):
    if random.random() < .15 or any(c in s for c in [sep, '"', "\n", "\r"]):
        return '"' + s.replace('"','""') + '"'
    return s
# Number formats: (id, code or None for a built-in one). Dates, times, durations and plain numbers.
XLSX_FORMATS = [(0, None), (0, None), (0, None), (2, None), (3, None), (14, None), (22, None), (20, None), (46, None),
                (10, None), (164, "dd/mm/yyyy"), (165, "[h]:mm"), (166, "mmm-yy"), (167, '0.0"m"'), (168, "#,##0.00"),
                (169, "yyyy-mm-dd hh:mm:ss.000"), (170, "[$-409]d-mmm-yy;@"), (171, "0;[Red]-0"), (172, "h:mm AM/PM")]


def xlsx_value(kind, fmt_styles):
    """One cell: (attributes, inner XML), or None for no cell."""
    from xml.sax.saxutils import escape
    r = random.random()
    if r < .05: return None
    if r < .08: return (f' s="{random.randrange(len(fmt_styles))}"', "")  # styled, empty
    if r < .1: return (' t="e"', "<v>#N/A</v>")
    if r < .12: return (' t="inlineStr"', f"<is><t>{escape(random.choice(words))}</t></is>")
    if kind in ("num", "int", "money") and random.random() < .85:
        x = random.choice([random.randint(-50, 5000), round(random.uniform(-1e4, 1e6), random.randint(0, 4)),
                           random.uniform(-1, 1) * 10 ** random.randint(-8, 17), random.randint(0, 99999) / 100])
        return (f' s="{random.choice([0, 0, 0, 3, 4, 9, 13, 14, 17])}"', f"<v>{repr(float(x)) if random.random() < .5 else x}</v>")
    if kind == "date" and random.random() < .85:
        x = random.choice([random.randint(1, 60000), round(random.uniform(0, 60000), random.randint(0, 9)),
                           random.uniform(0, 1), random.randint(55, 62) + random.choice([0, .5])])
        return (f' s="{random.choice([5, 6, 7, 8, 10, 11, 12, 15, 16, 18, 0])}"', f"<v>{x}</v>")
    if kind == "bool" and random.random() < .7:
        return (' t="b"', f"<v>{random.choice([0, 1])}</v>")
    if random.random() < .1:
        return (' t="str"', f"<f>A1</f><v>{escape(random.choice(words))}</v>")
    return ("SHARED", cellv(kind))


def make_xlsx(path):
    from rawxlsx import write
    styles = [i for i, _ in XLSX_FORMATS]
    custom = {i: c for i, c in XLSX_FORMATS if c}
    shared, index = [], {}
    def text(v):
        from xml.sax.saxutils import escape
        if v not in index:
            index[v] = len(shared)
            body = escape(v).replace("\r", "_x000D_")
            shared.append(f'<si><t xml:space="preserve">{body}</t></si>')
        return index[v]
    sheets = []
    for k in range(random.choice([1, 1, 1, 2, 3])):
        ncol = random.randint(1, 7)
        kinds = [random.choice(["num", "date", "text", "bool", "int", "date", "money", "cat"]) for _ in range(ncol)]
        top, left = random.choice([0, 0, 0, 1, 3]), random.choice([0, 0, 0, 1, 2])
        cells, r = [], top
        if random.random() < .25:
            for _ in range(random.randint(1, 2)):
                cells.append((r, left, ' t="s"', f"<v>{text(random.choice(['Sales report', 'Generated 2026-03-05', 'Total']))}</v>"))
                r += 1 + random.choice([0, 0, 1])
        if random.random() < .9:
            for c in range(ncol):
                h = random.choice(["Name", "Amount", "Date", "City", "", "Name", "Qty ", "Total", "Price (₹)", "When"])
                if h or random.random() < .5:
                    cells.append((r, left + c, ' t="s"', f"<v>{text(h)}</v>"))
            r += 1
        nrow = random.randint(0, 40) if random.random() < .9 else random.randint(100, 800)
        if k == 0 and random.random() < .03:
            nrow, cells = 0, []
        for _ in range(nrow):
            if random.random() < .04:
                r += 1
                continue
            for c, kind in enumerate(kinds):
                v = xlsx_value(kind if random.random() > .04 else random.choice(["num", "date", "text"]), styles)
                if v is None:
                    continue
                attrs, inner = v
                if attrs == "SHARED":
                    attrs, inner = ' t="s"', f"<v>{text(inner)}</v>"
                cells.append((r, left + c, attrs, inner))
            r += 1
        sheets.append((random.choice(["Sheet1", "Data", "Q1 & Q2", "नाम"]) + str(k), cells))
    write(path, sheets, numfmts=custom, xfs=styles, shared=shared, date1904=random.random() < .1)


def make_cases(folder, n, seed):
    """Write n random CSV/TSV files as <folder>/NNNNN.bin, with NNNNN.json holding the extension."""
    random.seed(seed)
    os.makedirs(folder, exist_ok=True)
    for i in range(n):
        if random.random() < .25:
            make_xlsx(os.path.join(folder, f"{i:05d}.bin"))
            json.dump({"ext": "xlsx"}, open(os.path.join(folder, f"{i:05d}.json"), "w"))
            continue
        sep = random.choice([",",",",",",";","\t","|"])
        ncol = random.randint(1,7)
        kinds = [random.choice(["num","date","text","bool","int","num","date","money","cat"]) for _ in range(ncol)]
        # mostly-consistent columns: a column sticks to one kind, with occasional mess
        nrow = random.randint(0, 60) if random.random() < .9 else random.randint(100, 1500)  # some big enough for long sums
        lines = []
        if random.random() < .25:
            for _ in range(random.randint(1,3)):
                lines.append(random.choice(["Sales report", "Generated 2026-03-05", "", "Bank statement for A/c 1234", sep.join(["Total","1,234"])]))
        if random.random() < .9:
            hdr = [random.choice(["Name","Amount","Date","City","","Name","Qty ","﻿ID","Total","Price (₹)","a_duplicated_1"]) for _ in range(ncol)]
            lines.append(sep.join(q(h, sep) for h in hdr))
        for _ in range(nrow):
            if random.random() < .03: lines.append(""); continue
            mess = .05 if nrow <= 60 else .0003  # big files: clean columns, so number tools get long columns
            row = [cellv(k) if random.random() > mess else cellv(random.choice(["num","date","text"])) for k in kinds]
            if random.random() < .05: row = row[:random.randint(0, ncol)]
            if random.random() < .03: row = row + ["extra"]
            lines.append(sep.join(q(c, sep) for c in row))
        eol = random.choice(["\n","\n","\r\n"])
        text = eol.join(lines) + (eol if random.random() < .8 else "")
        if random.random() < .1: text = "﻿" + text
        enc = "utf-8"
        data = text.encode("utf-8")
        if random.random() < .08:
            try: data = text.encode("cp1252"); enc = "cp1252"
            except UnicodeEncodeError: pass
        ext = "tsv" if sep == "\t" and random.random() < .5 else random.choice(["csv","csv","txt"])
        open(os.path.join(folder, f"{i:05d}.bin"), "wb").write(data)
        json.dump({"ext": ext}, open(os.path.join(folder, f"{i:05d}.json"), "w"))
