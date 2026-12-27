"""PROTOTYPE risk score. Hand-set weights, not trained or validated. Not a flood warning."""
from fastapi import FastAPI
from pydantic import BaseModel
app = FastAPI()

class Zone(BaseModel):
    name: str
    lat: float
    lon: float
    lowness: float   # 0..1, higher is lower-lying (simulated)
    history: float   # 0..1, past flooding (simulated)

class Body(BaseModel):
    rain_mm: float
    zones: list[Zone]

@app.get("/health")
def health():
    return {"ok": True}

@app.post("/risk")
def risk(b: Body):
    rain = min(max(b.rain_mm, 0) / 150, 1)
    out = []
    for z in b.zones:
        parts = {"rainfall": 60 * rain, "low ground": 25 * z.lowness * rain, "flood history": 15 * z.history * rain}
        score = round(sum(parts.values()))
        level = "Very High" if score >= 70 else "High" if score >= 50 else "Moderate" if score >= 30 else "Low"
        out.append({**z.model_dump(), "score": score, "level": level,
                    "factors": {k: round(v) for k, v in parts.items()}})
    return out
