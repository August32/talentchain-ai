"""Single coordinator-owned inventory for not-yet-enabled S3 access endpoints."""

from app.schemas.access import GRANT_FIELDS, MASK_FIELDS, MASK_STRENGTH, RESOURCE_ACTIONS

# These are implementation contracts, not APIRouter registration or capabilities.
# All listed paths are relative to /api/v1. Mandatory headers apply only here.
ACCESS_ENDPOINTS = (
    ("GET", "/admin/roles", None, "AccessRolePage", "page,page_size", False, False),
    ("POST", "/admin/roles", "AccessRoleCreate", "AccessRoleOut", "", False, True),
    ("PUT", "/admin/roles/{id}", "AccessRoleUpdate", "AccessRoleOut", "", True, True),
    ("GET", "/admin/users/role-bindings", None, "AccessUserPage", "page,page_size", False, False),
    ("PUT", "/admin/users/{id}/roles", "AccessBindingsUpdate", "AccessUserBindings", "", True, True),
    ("GET", "/admin/mask-rules", None, "MaskRulesView", "role_id", False, False),
    ("PUT", "/admin/mask-rules", "MaskRulesUpdate", "MaskRulesView", "role_id", True, True),
    ("GET", "/admin/access-choices", None, "AccessChoicePage", "kind,q,page,page_size", False, False),
    ("GET", "/access-grants", None, "AccessGrantPage", "page,page_size", False, False),
    ("POST", "/access-grants", "AccessGrantCreate", "AccessGrantOut", "", False, True),
    ("GET", "/access-grants/{id}", None, "AccessGrantOut", "", False, False),
    ("POST", "/access-grants/{id}/actions", "AccessGrantDecision", "AccessGrantOut", "", True, True),
    ("POST", "/access-grants/{id}/read", "SensitiveAccessRequest", "SensitiveAccessView", "", False, False),
)


def access_inventory():
    return {
        "version": "access-v1",
        "registered": False,
        "endpoints": [
            {
                "method": method, "path": path, "request": request, "response": response,
                "query": query.split(",") if query else [],
                "if_match": versioned, "idempotency_key": idempotent,
            }
            for method, path, request, response, query, versioned, idempotent in ACCESS_ENDPOINTS
        ],
        "resource_actions": RESOURCE_ACTIONS,
        "mask_fields": MASK_FIELDS,
        "mask_strength": MASK_STRENGTH,
        "grant_fields": GRANT_FIELDS,
        "capability_marker": "access:v1",
        "choice_kinds": ["department", "project", "talent"],
    }
