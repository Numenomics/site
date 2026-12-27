"""Generate the simulated JSON datasets for the docs gallery (requires NumPy).

Usage: python simulate.py [output_dir]
"""

import json
import sys
from pathlib import Path

import numpy as np

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else ".")


def write(name, dims, **values):
    rows = [f'  "dims": {json.dumps(dims)}']
    rows += [f"  {json.dumps(key)}: {json.dumps(value)}" for key, value in values.items()]
    (OUT / f"{name}.json").write_text("{\n" + ",\n".join(rows) + "\n}\n")


def rounded(values, digits=2):
    return [round(float(v), digits) for v in values]


def regimes():
    rng = np.random.default_rng(4)
    trans = [[0.92, 0.08], [0.12, 0.88]]
    z = [0]
    for _ in range(119):
        z.append(int(rng.random() < trans[z[-1]][1]))
    y = np.where(np.array(z) == 0, 1.0, 3.0) + rng.normal(0, 0.6, 120)
    write("regimes", {"Time": 120, "State": 2}, y=rounded(y))
    write("regimes_truth", {"Time": 120}, z=z)


def radon():
    rng = np.random.default_rng(7)
    county = np.repeat(np.arange(85), rng.integers(2, 18, 85))
    n = len(county)
    # SDs 0.33 and 0.25, correlation -0.3.
    cov = [[0.33**2, -0.3 * 0.33 * 0.25], [-0.3 * 0.33 * 0.25, 0.25**2]]
    beta = np.array([1.45, -0.68]) + rng.normal(size=(85, 2)) @ np.linalg.cholesky(cov).T
    floor = (rng.random(n) < 0.17).astype(float)
    X = np.stack([np.ones(n), floor], axis=1)
    y = rounded((X * beta[county]).sum(axis=1) + rng.normal(0, 0.73, n))
    county = county.tolist()
    write("radon", {"County": 85, "Coef": 2, "Home": n}, county=county, X=X.tolist(), log_radon=y)
    write("radon_nc", {"County": 85, "Home": n}, county=county, floor=floor.tolist(), log_radon=y)


def pupils():
    rng = np.random.default_rng(11)
    district = np.repeat(np.arange(6), 4)
    b = rng.normal(0, 0.5, 6)[district] + rng.normal(0, 0.35, 24)
    school = np.repeat(np.arange(24), 24)
    rng.integers(18, 31, 72)  # Advance the RNG state to keep the published dataset identical.
    passed = rng.binomial(1, 1 / (1 + np.exp(-(0.4 + b[school]))))
    write(
        "pupils",
        {"District": 6, "School": 24, "Pupil": 576},
        district=district.tolist(),
        school=school.tolist(),
        passed=passed.tolist(),
    )


def exposure():
    rng = np.random.default_rng(5)
    clinic = np.arange(180) % 12
    a = 1.0 + rng.normal(0, 0.4, 12)
    x = 0.2 + rng.normal(0, 1.0, 180)
    reading = x + rng.normal(0, 0.5, 180)
    age = rng.normal(0, 1, 180)
    y = a[clinic] + 0.8 * x + 0.3 * age + rng.normal(0, 0.6, 180)
    missing = rng.random(180) < 0.2
    write(
        "exposure",
        {"Clinic": 12, "Person": 180},
        clinic=clinic.tolist(),
        age=rounded(age),
        reading=rounded(np.where(missing, 0, reading)),
        missing=missing.tolist(),
        y=rounded(y),
    )


def assay():
    rng = np.random.default_rng(8)
    first = 5 + rng.normal(0, 1, 90)
    follow_up = 1.5 + 0.7 * first + rng.normal(0, 0.5, 90)
    # Two samples per visit; one in five is lost.
    rows = [
        (person, visit, level[person] + rng.normal(0, 0.8))
        for person in range(90)
        for visit, level in enumerate([first, follow_up])
        for _ in range(2)
        if rng.random() > 0.2
    ]
    write(
        "assay",
        {"Person": 90, "Visit": 2, "Sample": len(rows)},
        person=[p for p, _, _ in rows],
        X=[[1.0, 0.0] if v == 0 else [0.0, 1.0] for _, v, _ in rows],
        value=rounded(value for _, _, value in rows),
    )


def crops():
    rng = np.random.default_rng(2)
    plot = np.repeat(np.arange(12), 6)
    dose = np.tile(np.arange(6), 12)
    crop = 4 + rng.normal(0, 0.7, 12)[plot] + 0.35 * dose + rng.normal(0, 0.5, 72)
    write(
        "crops",
        {"Plot": 12, "Harvest": 72},
        plot=plot.tolist(),
        dose=dose.astype(float).tolist(),
        crop=rounded(crop),
    )
    write("crops_new", {"Plot": 13, "Harvest": 3}, plot=[0, 0, 12], dose=[2.0, 6.0, 2.0])


for simulate in (regimes, radon, pupils, exposure, assay, crops):
    simulate()
