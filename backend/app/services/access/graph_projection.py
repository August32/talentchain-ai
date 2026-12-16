"""Reuse the existing talent list projection for graph identity labels."""

from app.services.talent_service import talent_out


async def talent_label(access, row):
    """Basic identity follows archive read; sensitive fields are never returned.

    full_name is already a basic field of TalentListItemOut, outside MASK_FIELDS.
    Missing it from the generic sensitive-field projector is not a hide rule.
    Administrator ordinary views remain blocked, as in archive_view.
    """
    await access.refresh()
    ref = access.ref(row)
    await access.authorize("talent_archive", "read", ref)
    if access.admin:
        return None
    data = talent_out(row, private=True)
    data.update(await access.mask_values("talent_archive", "page", ref, data))
    name = data.get("full_name")
    return name if isinstance(name, str) and name.strip() else None
