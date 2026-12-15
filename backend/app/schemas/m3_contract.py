"""Coordinator-owned S3-03–S3-06 additions. The Lite snapshot stays immutable."""

M3_ENDPOINTS = (
    ("GET", "/approval-templates"),
    ("POST", "/approval-templates"),
    ("GET", "/reviews/approvals"),
    ("GET", "/reviews/approvals/{id}"),
    ("POST", "/reviews/approvals/{id}/decisions"),
    ("GET", "/inbox"),
    ("GET", "/versions"),
    ("GET", "/versions/diff"),
    ("POST", "/versions/{id}/restore-drafts"),
    ("POST", "/versions/restore-drafts/{id}/apply"),
    ("PUT", "/positions/{id}/weights"),
    ("GET", "/admin/traces/{request_id}"),
    ("GET", "/admin/alerts"),
    ("POST", "/admin/audit-reports"),
    ("GET", "/admin/audit-reports/{id}/download"),
)
