"""Worker entry for server-routed, marked sessions. Caller owns durable scheduling."""

from app.core import standard as st
from app.services.quality import scan


async def run(space, marker, mysql, pg, as_of, rules, provider=None):
    st.require(space and marker, "quality worker binding")
    from sqlalchemy import select

    for db in (mysql, pg):
        st.require((await db.scalars(select(st.marks.c.key_id))).all() == [marker], "quality worker space")
    result = await scan(mysql, pg, space, as_of, rules, provider)
    await mysql.commit()
    return result
