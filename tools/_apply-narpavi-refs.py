"""Apply Narpavi report ref/unit updates to lims (2).sqlite3 — existing masters only."""
import shutil
import sqlite3
from datetime import datetime
from pathlib import Path

DB = Path(r"C:\Users\HEMS\Downloads\lims (2).sqlite3")
BACKUP = DB.with_name(f"lims (2).backup-{datetime.now().strftime('%Y%m%d-%H%M%S')}.sqlite3")

shutil.copy2(DB, BACKUP)
print(f"backup -> {BACKUP}")

db = sqlite3.connect(str(DB))
db.row_factory = sqlite3.Row
db.execute("PRAGMA foreign_keys=ON")


def ensure_unit(name: str) -> int:
    row = db.execute(
        "SELECT id FROM units WHERE lower(trim(name))=lower(trim(?))",
        (name,),
    ).fetchone()
    if row:
        return int(row["id"])
    cur = db.execute(
        "INSERT INTO units(name, active) VALUES(?,1)",
        (name,),
    )
    print(f"  + unit {name}")
    return int(cur.lastrowid)


def find_test(*candidates: str):
    """Find by exact code first, then exact name (case-insensitive)."""
    for code in candidates:
        row = db.execute(
            "SELECT id, code, name FROM tests WHERE upper(trim(code))=upper(trim(?))",
            (code,),
        ).fetchone()
        if row:
            return dict(row)
    for name in candidates:
        row = db.execute(
            "SELECT id, code, name FROM tests WHERE lower(trim(name))=lower(trim(?))",
            (name,),
        ).fetchone()
        if row:
            return dict(row)
    return None


def replace_refs(test_id: int, rows: list[dict]):
    db.execute("DELETE FROM test_reference_ranges WHERE test_id=?", (test_id,))
    ins = db.execute  # noqa
    for i, r in enumerate(rows, start=1):
        db.execute(
            """INSERT INTO test_reference_ranges(
                test_id, gender, age_min, age_max, age_unit,
                lower_limit, upper_limit, reference_text,
                flag_enabled, critical_low, critical_high, display_order, is_active
            ) VALUES (?,?,?,?,?,?,?,?,1,NULL,NULL,?,1)""",
            (
                test_id,
                r.get("gender", "ALL"),
                r.get("age_min"),
                r.get("age_max"),
                r.get("age_unit", "YEARS"),
                r.get("lower"),
                r.get("upper"),
                r.get("text"),
                r.get("order", i * 1000),
            ),
        )


def update_test(code_or_name: str, *, unit: str | None, normal: str, refs: list[dict], alt_codes: list[str] | None = None):
    keys = [code_or_name] + (alt_codes or [])
    t = find_test(*keys)
    if not t:
        print(f"SKIP missing: {code_or_name}")
        return
    tid = int(t["id"])
    unit_id = ensure_unit(unit) if unit else None
    if unit_id is not None:
        db.execute("UPDATE tests SET unit_id=?, normal_range=? WHERE id=?", (unit_id, normal, tid))
    else:
        db.execute("UPDATE tests SET normal_range=? WHERE id=?", (normal, tid))
    replace_refs(tid, refs)
    print(f"OK {t['code']} | {t['name']} -> unit={unit or '(keep)'} | {normal[:60]}")


# --- Thyroid ---
update_test(
    "T3",
    unit="ng/µL",
    normal="0.51 to 1.61 NG/µL",
    refs=[{"gender": "ALL", "lower": 0.51, "upper": 1.61, "text": "0.51 to 1.61 NG/µL"}],
    alt_codes=["TRIIODOTHYRONINE (T3)"],
)
update_test(
    "T4",
    unit="ng/µL",
    normal="4.6 to 9.6 NG/µL",
    refs=[{"gender": "ALL", "lower": 4.6, "upper": 9.6, "text": "4.6 to 9.6 NG/µL"}],
    alt_codes=["THYROXINE (T4)"],
)
tsh_text = (
    "Adults: 0.40 - 4.0 uIU/ml\n"
    "New Born 30days: 0.52 - 16.0 uIU/ml\n"
    "1-5 Years: 0.46 - 8.1 uIU/ml\n"
    "6-15 Years: 0.37 - 5.0 uIU/ml"
)
update_test(
    "TSH",
    unit="uIU/mL",
    normal=tsh_text.replace("\n", " "),
    refs=[
        {"gender": "ALL", "age_min": 16, "age_max": None, "age_unit": "YEARS", "lower": 0.40, "upper": 4.0, "text": "Adults: 0.40 - 4.0 uIU/ml", "order": 1000},
        {"gender": "ALL", "age_min": 0, "age_max": 30, "age_unit": "DAYS", "lower": 0.52, "upper": 16.0, "text": "New Born 30days: 0.52 - 16.0 uIU/ml", "order": 2000},
        {"gender": "ALL", "age_min": 1, "age_max": 5, "age_unit": "YEARS", "lower": 0.46, "upper": 8.1, "text": "1-5 Years: 0.46 - 8.1 uIU/ml", "order": 3000},
        {"gender": "ALL", "age_min": 6, "age_max": 15, "age_unit": "YEARS", "lower": 0.37, "upper": 5.0, "text": "6-15 Years: 0.37 - 5.0 uIU/ml", "order": 4000},
    ],
    alt_codes=["THYROID STIMULATING HORMONE (TSH)"],
)
update_test(
    "FT3",
    unit="pg/mL",
    normal="2.0 - 4.9 pg/ml",
    refs=[{"gender": "ALL", "lower": 2.0, "upper": 4.9, "text": "2.0 - 4.9 pg/ml"}],
    alt_codes=["Free T3"],
)
ft4_text = (
    "4 days: 2.10 - 5.3 ng/dl\n"
    "1-4 Weeks: 0.93 - 2.34 ng/dl\n"
    "1-12 Months: 0.78 - 1.79 ng/dl\n"
    "1-5 Years: 0.78 - 2.10 ng/dl\n"
    "6-10 Years: 1.01 - 2.11 ng/dl\n"
    "11-15 Years: 0.78 - 2.02 ng/dl\n"
    "16-20 Years: 0.78 - 2.02 ng/dl\n"
    "Adult: 0.75 - 1.54 ng/dl"
)
update_test(
    "FT4",
    unit="ng/dL",
    normal=ft4_text.replace("\n", " "),
    refs=[
        {"gender": "ALL", "age_min": 0, "age_max": 4, "age_unit": "DAYS", "lower": 2.10, "upper": 5.3, "text": "4 days: 2.10 - 5.3", "order": 1000},
        {"gender": "ALL", "age_min": 1, "age_max": 4, "age_unit": "WEEKS", "lower": 0.93, "upper": 2.34, "text": "1-4 Weeks: 0.93 - 2.34", "order": 2000},
        {"gender": "ALL", "age_min": 1, "age_max": 12, "age_unit": "MONTHS", "lower": 0.78, "upper": 1.79, "text": "1-12 Months: 0.78 - 1.79", "order": 3000},
        {"gender": "ALL", "age_min": 1, "age_max": 5, "age_unit": "YEARS", "lower": 0.78, "upper": 2.10, "text": "1-5 Years: 0.78 - 2.10", "order": 4000},
        {"gender": "ALL", "age_min": 6, "age_max": 10, "age_unit": "YEARS", "lower": 1.01, "upper": 2.11, "text": "6-10 Years: 1.01 - 2.11", "order": 5000},
        {"gender": "ALL", "age_min": 11, "age_max": 15, "age_unit": "YEARS", "lower": 0.78, "upper": 2.02, "text": "11-15 Years: 0.78 - 2.02", "order": 6000},
        {"gender": "ALL", "age_min": 16, "age_max": 20, "age_unit": "YEARS", "lower": 0.78, "upper": 2.02, "text": "16-20 Years: 0.78 - 2.02", "order": 7000},
        {"gender": "ALL", "age_min": 21, "age_max": None, "age_unit": "YEARS", "lower": 0.75, "upper": 1.54, "text": "Adult: 0.75 - 1.54", "order": 8000},
    ],
    alt_codes=["Free T4"],
)

# --- Electrolytes ---
update_test("NA", unit="mmol/L", normal="135.0 - 145.0 mmol/L", refs=[{"gender": "ALL", "lower": 135.0, "upper": 145.0, "text": "135.0 mmol/L - 145.0 mmol/L"}], alt_codes=["Sodium"])
update_test("K", unit="mmol/L", normal="3.5 - 5.5 mmol/L", refs=[{"gender": "ALL", "lower": 3.5, "upper": 5.5, "text": "3.5 mmol/L - 5.5 mmol/L"}], alt_codes=["Potassium"])
update_test("CL", unit="mmol/L", normal="98.0 - 106.0 mmol/L", refs=[{"gender": "ALL", "lower": 98.0, "upper": 106.0, "text": "98.0 mmol/L - 106.0 mmol/L"}], alt_codes=["Chloride"])

# --- Biochemistry ---
update_test(
    "GLU_R",
    unit="mg/dL",
    normal="80 - 120 mg/dl",
    refs=[{"gender": "ALL", "lower": 80, "upper": 120, "text": "80 - 120 mg/dl"}],
    alt_codes=["Blood Sugar Random", "GLU"],
)
# Also update duplicate Blood Sugar Random code GLU if present as separate row
t_glu = find_test("GLU")
t_glur = find_test("GLU_R")
if t_glu and t_glur and int(t_glu["id"]) != int(t_glur["id"]):
    update_test("GLU", unit="mg/dL", normal="80 - 120 mg/dl", refs=[{"gender": "ALL", "lower": 80, "upper": 120, "text": "80 - 120 mg/dl"}])

update_test("UREA", unit="mg/dL", normal="13-45 mg/dl", refs=[{"gender": "ALL", "lower": 13, "upper": 45, "text": "13-45 mg/dl"}], alt_codes=["Urea"])
update_test(
    "CREA",
    unit="mg/dL",
    normal="men 0.7-1.4 mg/dl, women 0.6-1.1 mg/dl",
    refs=[
        {"gender": "MALE", "lower": 0.7, "upper": 1.4, "text": "men 0.7-1.4 mg/dl", "order": 1000},
        {"gender": "FEMALE", "lower": 0.6, "upper": 1.1, "text": "women 0.6-1.1 mg/dl", "order": 2000},
    ],
    alt_codes=["Creatinine"],
)
# Only serum CREA — avoid urine Creatinine by code
# find_test("Creatinine") may hit urine; force CREA only already done.

update_test(
    "CRP",
    unit="IU/ml",
    normal="0.06 to 6.0 IU/ml",
    refs=[{"gender": "ALL", "lower": 0.06, "upper": 6.0, "text": "0.06 to 6.0 IU/ml"}],
    alt_codes=["CRP Quantitative"],
)

# --- LFT ---
update_test("TBIL", unit="mg/dL", normal="up to 1.0 mg/dl", refs=[{"gender": "ALL", "lower": None, "upper": 1.0, "text": "up to 1.0 mg/dl"}], alt_codes=["Bilirubin Total"])
update_test("DBIL", unit="mg/dL", normal="up to 0.4 mg/dl", refs=[{"gender": "ALL", "lower": None, "upper": 0.4, "text": "up to 0.4 mg/dl"}], alt_codes=["Bilirubin Direct"])
update_test("IBIL", unit="mg/dL", normal="up to 0.7 mg/dl", refs=[{"gender": "ALL", "lower": None, "upper": 0.7, "text": "up to 0.7 mg/dl"}], alt_codes=["Bilirubin Indirect"])
update_test("TPROT", unit="g/dL", normal="6.3 to 8.4 g/dl", refs=[{"gender": "ALL", "lower": 6.3, "upper": 8.4, "text": "6.3 to 8.4 g/dl"}], alt_codes=["Total Protein"])
update_test("ALB", unit="g/dL", normal="3.5 to 5.0 g/dl", refs=[{"gender": "ALL", "lower": 3.5, "upper": 5.0, "text": "3.5 to 5.0 g/dl"}], alt_codes=["Albumin"])
update_test("GLOB", unit="g/dL", normal="2.5 to 3.5 g/dl", refs=[{"gender": "ALL", "lower": 2.5, "upper": 3.5, "text": "2.5 to 3.5 g/dl"}], alt_codes=["Globulin"])
update_test("AGRATIO", unit="Ratio", normal="1.4 to 1.7", refs=[{"gender": "ALL", "lower": 1.4, "upper": 1.7, "text": "1.4 to 1.7"}], alt_codes=["A/G Ratio"])
update_test("ALP", unit="U/L", normal="up to 145 U/L", refs=[{"gender": "ALL", "lower": None, "upper": 145, "text": "up to 145 U/L"}], alt_codes=["Alkaline Phosphatase"])

# --- Lipid ---
tc_text = "Normal: <200; Borderline high: 201-239; High Risk: >240"
update_test("TC", unit="mg/dL", normal=tc_text, refs=[{"gender": "ALL", "lower": None, "upper": 200, "text": tc_text}], alt_codes=["Total Cholesterol"])
tg_text = "Normal: <150; Borderline high: 150-199; High: 200-499; Very high: >500"
update_test("TG", unit="mg/dL", normal=tg_text, refs=[{"gender": "ALL", "lower": None, "upper": 150, "text": tg_text}], alt_codes=["Triglycerides"])
hdl_text = "Normal: <40; High: >60 (Factor for heart disease)"
update_test("HDL", unit="mg/dL", normal=hdl_text, refs=[{"gender": "ALL", "lower": 40, "upper": None, "text": hdl_text}], alt_codes=["HDL Cholesterol"])
ldl_text = "Normal: <100; Borderline: 100-129; Borderline high: 130-159; High: 160-189; Very high: >190"
update_test("LDL", unit="mg/dL", normal=ldl_text, refs=[{"gender": "ALL", "lower": None, "upper": 100, "text": ldl_text}], alt_codes=["LDL Cholesterol"])
update_test("VLDL", unit="mg/dL", normal="Normal: <50", refs=[{"gender": "ALL", "lower": None, "upper": 50, "text": "Normal: <50"}], alt_codes=["VLDL Cholesterol"])
tchdl_text = "Normal: <4.0; Borderline: 4.0-6.0; High Risk: >6.0"
update_test("TC_HDL", unit="Ratio", normal=tchdl_text, refs=[{"gender": "ALL", "lower": None, "upper": 4.0, "text": tchdl_text}], alt_codes=["Total Cholesterol / HDL Ratio"])
update_test(
    "LDLHDLRATIO",
    unit="Ratio",
    normal="Normal: 0.5-3.0",
    refs=[{"gender": "ALL", "lower": 0.5, "upper": 3.0, "text": "Normal: 0.5-3.0"}],
    alt_codes=["LDL / HDL RATIO"],
)

db.commit()

# Verify CREA was serum not urine
crea = db.execute("SELECT id,code,name,normal_range FROM tests WHERE code='CREA'").fetchone()
print("CREA verify:", dict(crea) if crea else None)
urine_crea = db.execute("SELECT id,code,name,normal_range FROM tests WHERE code IN ('URINECREATIN','CRT')").fetchall()
print("urine crea untouched:", [dict(r) for r in urine_crea])

db.close()
print("DONE")
