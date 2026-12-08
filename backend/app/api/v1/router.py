from fastapi import APIRouter

from app.api.v1 import approvals, ask_data, assessments, audit, auth, jobs, kb, skills, talents, training

router = APIRouter(prefix="/api/v1")
for module in (auth, jobs, talents, assessments, training, ask_data, kb, skills, approvals, audit):
    router.include_router(module.router)
