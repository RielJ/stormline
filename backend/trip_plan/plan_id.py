"""`plan_id`: the Trip request signed with Django signing (ADR-0008).

Any instance with the same SECRET_KEY can decode it and rebuild the Trip plan.
"""

from django.core import signing

from trip_plan.schemas import PlanRequest

_SALT = "trip_plan.plan_id.v1"


class InvalidPlanId(Exception):
    pass


def encode_plan_id(req: PlanRequest) -> str:
    payload = req.model_dump(mode="json")
    token: str = signing.dumps(payload, salt=_SALT, compress=True)
    return token


def decode_plan_id(plan_id: str) -> PlanRequest:
    try:
        payload = signing.loads(plan_id, salt=_SALT)
    except signing.BadSignature as exc:
        raise InvalidPlanId("plan_id is invalid or was tampered with") from exc
    return PlanRequest.model_validate(payload)
