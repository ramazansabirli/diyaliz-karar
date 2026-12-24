"""SENTETİK test verisi: eICU-CRD ve MIMIC-IV tablo biçiminde küçük, uydurma veri üretir.
Yalnız betiklerin uçtan uca çalıştığını sınamak içindir; hiçbir klinik sonuç çıkarılamaz.

Kullanım: python sentetik_test_verisi.py --cikti <klasör> [--n 1500] [--tohum 1]
  <klasör>/eicu/   patient.csv.gz, lab.csv.gz, treatment.csv.gz, intakeOutput.csv.gz, pastHistory.csv.gz,
                   diagnosis.csv.gz, vitalAperiodic.csv.gz
  <klasör>/mimic/  hosp/ ve icu/ alt klasörleri (öğe sözlükleri dahil)
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd


def simulate(n, rng):
    """Her yatış için gizli ağırlık (sev), saatlik zaman çizelgesi ve RRT zamanı (dakika, kabule göre)."""
    S = pd.DataFrame({
        "sid": np.arange(1, n + 1) + 100000,
        "pid": rng.integers(0, int(n * 0.92), n),
        "hosp": rng.integers(1, 11, n),
        "age": np.clip(rng.normal(64, 16, n), 15, 95).round(),
        "female": rng.random(n) < 0.45,
        "weight": np.clip(rng.normal(80, 16, n), 40, 180).round(1),
        "los_h": rng.uniform(30, 240, n).round(1),
        "chronic": rng.random(n) < 0.05,
        "ckd": rng.random(n) < 0.15,
        "aki": rng.random(n) < 0.45,
        "sev": rng.normal(0, 1, n),
    })
    S["base"] = np.where(S.ckd, rng.uniform(1.6, 2.6, n), rng.uniform(0.6, 1.1, n))
    return S


def trajectories(S, rng):
    labs, uo, sbp, rrt = [], [], [], []
    for r in S.itertuples():
        sev = r.sev if r.aki else -1.5
        peak = 1 + max(0, 1.2 + 1.3 * sev) if r.aki else 1.05
        onset = rng.uniform(-10, 30)
        rrt_t = None
        lin = -3.2 + 1.6 * sev + (1.2 if r.ckd else 0)
        if r.aki and rng.random() < 1 / (1 + np.exp(-lin)):
            rrt_t = (onset + rng.uniform(4, 60)) * 60
        if r.chronic:
            rrt_t = rng.uniform(2, 20) * 60
        for h in np.arange(-12, r.los_h, 8.0):
            frac = np.clip((h - onset) / 24, 0, 1)
            cr = r.base * (1 + (peak - 1) * frac) * rng.lognormal(0, 0.04)
            k = 4.2 + 0.7 * sev * frac + rng.normal(0, 0.35)
            ph = 7.38 - 0.07 * sev * frac + rng.normal(0, 0.03)
            hco3 = 24 - 4.5 * sev * frac + rng.normal(0, 2)
            bun = 18 * r.base + 45 * max(0, sev) * frac + rng.normal(0, 6)
            for nm, v in [("cr", cr), ("k", k), ("ph", ph), ("hco3", hco3), ("bun", bun), ("na", 139 + rng.normal(0, 3))]:
                labs.append((r.sid, h * 60, nm, round(float(v), 2)))
        for h in np.arange(0, r.los_h, 3.0):
            frac = np.clip((h - onset) / 24, 0, 1)
            rate = max(0.02, (0.9 - 0.45 * max(0, sev) * frac) * rng.lognormal(0, 0.3)) if r.aki else 1.0 * rng.lognormal(0, 0.3)
            uo.append((r.sid, h * 60, round(rate * r.weight * 3, 0)))
        for h in np.arange(0, r.los_h, 2.0):
            sbp.append((r.sid, h * 60, round(float(np.clip(120 - 9 * max(0, sev) + rng.normal(0, 14), 60, 200)), 0)))
        if rrt_t is not None and rrt_t < r.los_h * 60:
            rrt.append((r.sid, rrt_t))
    labs = pd.DataFrame(labs, columns=["sid", "t", "name", "value"])
    return labs, pd.DataFrame(uo, columns=["sid", "t", "ml"]), pd.DataFrame(sbp, columns=["sid", "t", "value"]), pd.DataFrame(rrt, columns=["sid", "t"])


def write_eicu(S, labs, uo, sbp, rrt, out: Path):
    out.mkdir(parents=True, exist_ok=True)
    pd.DataFrame({
        "patientunitstayid": S.sid, "patienthealthsystemstayid": S.sid + 500000, "uniquepid": "SENT-" + S.pid.astype(str),
        "gender": np.where(S.female, "Female", "Male"), "age": np.where(S.age > 89, "> 89", S.age.astype(int).astype(str)),
        "hospitalid": S.hosp, "unitvisitnumber": 1, "hospitaldischargeyear": 2014,
        "unitdischargeoffset": (S.los_h * 60).round().astype(int), "unitdischargestatus": "Alive", "admissionweight": S.weight,
    }).to_csv(out / "patient.csv.gz", index=False)
    lname = {"cr": "creatinine", "k": "potassium", "ph": "pH", "hco3": "bicarbonate", "bun": "BUN", "na": "sodium"}
    pd.DataFrame({"patientunitstayid": labs.sid, "labresultoffset": labs.t.round().astype(int), "labname": labs.name.map(lname),
                  "labresult": labs.value}).to_csv(out / "lab.csv.gz", index=False)
    pd.DataFrame({"patientunitstayid": rrt.sid, "treatmentoffset": rrt.t.round().astype(int),
                  "treatmentstring": "renal|dialysis|C V V H D"}).to_csv(out / "treatment.csv.gz", index=False)
    io = pd.DataFrame({"patientunitstayid": uo.sid, "intakeoutputoffset": uo.t.round().astype(int),
                       "cellpath": "flowsheet|Flowsheet Cell Labels|I&O|Output (ml)|Urine", "celllabel": "Urine",
                       "cellvaluenumeric": uo.ml, "dialysistotal": 0})
    decoy = io.sample(frac=0.1, random_state=0).assign(cellpath="flowsheet|Flowsheet Cell Labels|I&O|Output (ml)|Chest Tube", celllabel="Chest Tube #1")
    pd.concat([io, decoy]).to_csv(out / "intakeOutput.csv.gz", index=False)
    ph = [(r.sid, "notes/Progress Notes/Past History/Organ Systems/Renal  (R)/Renal Failure/renal failure - hemodialysis") for r in S[S.chronic].itertuples()]
    ph += [(r.sid, "notes/Progress Notes/Past History/Organ Systems/Renal  (R)/Renal Insufficiency/renal insufficiency - baseline creatinine 2-3") for r in S[S.ckd & ~S.chronic].itertuples()]
    pd.DataFrame(ph, columns=["patientunitstayid", "pasthistorypath"]).to_csv(out / "pastHistory.csv.gz", index=False)
    pd.DataFrame({"patientunitstayid": S.sid[S.aki], "diagnosisstring": "renal|disorder of kidney|acute renal failure"}).to_csv(out / "diagnosis.csv.gz", index=False)
    pd.DataFrame({"patientunitstayid": sbp.sid, "observationoffset": sbp.t.round().astype(int), "noninvasivesystolic": sbp.value}).to_csv(out / "vitalAperiodic.csv.gz", index=False)


def write_mimic(S, labs, uo, sbp, rrt, out: Path):
    (out / "hosp").mkdir(parents=True, exist_ok=True)
    (out / "icu").mkdir(parents=True, exist_ok=True)
    pd.DataFrame([(50912, "Creatinine", "Blood", "Chemistry"), (50971, "Potassium", "Blood", "Chemistry"), (50820, "pH", "Blood", "Blood Gas"),
                  (50882, "Bicarbonate", "Blood", "Chemistry"), (51006, "Urea Nitrogen", "Blood", "Chemistry"), (50983, "Sodium", "Blood", "Chemistry"),
                  (51491, "pH", "Urine", "Hematology")], columns=["itemid", "label", "fluid", "category"]).to_csv(out / "hosp/d_labitems.csv.gz", index=False)
    pd.DataFrame([(220179, "Non Invasive Blood Pressure systolic", "chartevents", "Routine Vital Signs"), (226512, "Admission Weight (Kg)", "chartevents", "General"),
                  (226559, "Foley", "outputevents", "Output"), (226560, "Void", "outputevents", "Output"), (226588, "Chest Tube #1", "outputevents", "Output"),
                  (225802, "Dialysis - CRRT", "procedureevents", "Dialysis"), (224270, "Dialysis Catheter", "procedureevents", "Access Lines - Invasive"),
                  (225436, "CRRT Filter Change", "procedureevents", "Dialysis")], columns=["itemid", "label", "linksto", "category"]).to_csv(out / "icu/d_items.csv.gz", index=False)
    t0 = pd.Timestamp("2150-01-01") + pd.to_timedelta(np.arange(len(S)) * 3, unit="D")
    intime = pd.Series(t0, index=S.sid)
    pd.DataFrame({"subject_id": S.pid + 10000000, "hadm_id": S.sid + 20000000, "stay_id": S.sid + 30000000, "intime": t0,
                  "outtime": t0 + pd.to_timedelta(S.los_h.values, unit="h")}).to_csv(out / "icu/icustays.csv.gz", index=False)
    P = S.drop_duplicates("pid")
    grp = np.array(["2008 - 2010", "2011 - 2013", "2014 - 2016", "2017 - 2019"])[P.hosp.values % 4]
    pd.DataFrame({"subject_id": P.pid + 10000000, "gender": np.where(P.female, "F", "M"), "anchor_age": P.age.astype(int),
                  "anchor_year": [t.year for t in intime[P.sid]], "anchor_year_group": grp}).to_csv(out / "hosp/patients.csv.gz", index=False)
    pd.DataFrame({"subject_id": S.pid + 10000000, "hadm_id": S.sid + 20000000, "deathtime": pd.NaT}).to_csv(out / "hosp/admissions.csv.gz", index=False)
    dx = [(r.pid + 10000000, r.sid + 20000000, "N186", 10) for r in S[S.chronic].itertuples()]
    dx += [(r.pid + 10000000, r.sid + 20000000, "N184", 10) for r in S[S.ckd & ~S.chronic].itertuples()]
    pd.DataFrame(dx, columns=["subject_id", "hadm_id", "icd_code", "icd_version"]).to_csv(out / "hosp/diagnoses_icd.csv.gz", index=False)
    item = {"cr": 50912, "k": 50971, "ph": 50820, "hco3": 50882, "bun": 51006, "na": 50983}
    subj = pd.Series((S.pid + 10000000).values, index=S.sid)
    ts = lambda sid, t: intime[sid].values + pd.to_timedelta(t.values, unit="m")
    pd.DataFrame({"subject_id": subj[labs.sid].values, "itemid": labs.name.map(item), "charttime": ts(labs.sid, labs.t),
                  "valuenum": labs.value}).to_csv(out / "hosp/labevents.csv.gz", index=False)
    ce = pd.concat([
        pd.DataFrame({"stay_id": sbp.sid + 30000000, "itemid": 220179, "charttime": ts(sbp.sid, sbp.t), "valuenum": sbp.value}),
        pd.DataFrame({"stay_id": S.sid + 30000000, "itemid": 226512, "charttime": intime[S.sid].values + pd.Timedelta(minutes=30), "valuenum": S.weight}),
    ])
    ce.to_csv(out / "icu/chartevents.csv.gz", index=False)
    pd.DataFrame({"stay_id": uo.sid + 30000000, "itemid": 226559, "charttime": ts(uo.sid, uo.t), "value": uo.ml}).to_csv(out / "icu/outputevents.csv.gz", index=False)
    pd.DataFrame({"stay_id": rrt.sid + 30000000, "itemid": 225802, "starttime": ts(rrt.sid, rrt.t)}).to_csv(out / "icu/procedureevents.csv.gz", index=False)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cikti", required=True, type=Path)
    ap.add_argument("--n", type=int, default=1500)
    ap.add_argument("--tohum", type=int, default=1)
    a = ap.parse_args(argv)
    rng = np.random.default_rng(a.tohum)
    S = simulate(a.n, rng)
    labs, uo, sbp, rrt = trajectories(S, rng)
    write_eicu(S, labs, uo, sbp, rrt, a.cikti / "eicu")
    write_mimic(S, labs, uo, sbp, rrt, a.cikti / "mimic")
    (a.cikti / "BENIOKU_SENTETIK.txt").write_text("Bu klasördeki tüm veriler SENTETİKTİR; yalnız yazılım sınaması içindir.\n", encoding="utf-8")
    print(f"SENTETİK: {len(S)} yatış, {len(rrt)} RRT kaydı -> {a.cikti}")


if __name__ == "__main__":
    main()
