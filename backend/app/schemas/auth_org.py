"""认证、组织部门、账号权限与站内消息契约（对齐 05 §3.1）."""

from datetime import datetime

from pydantic import Field

from app.models.enums import DataScope, NotifyType, UserRole
from app.schemas.common import StrictSnakeModel


class DemoAccountItem(StrictSnakeModel):
    username: str
    display_name: str
    role_code: UserRole
    role_label: str
    password_hint: str | None = None


class DemoAccountsData(StrictSnakeModel):
    enabled: bool
    default_password_hint: str = "Talent@2026"
    accounts: list[DemoAccountItem] = Field(default_factory=list)


class LoginRequest(StrictSnakeModel):
    username: str = Field(min_length=2, max_length=64)
    password: str = Field(min_length=4, max_length=128)


class UserProfileOut(StrictSnakeModel):
    id: int
    username: str
    display_name: str
    role_code: UserRole
    dept_id: int | None = None
    data_scope: DataScope
    bound_talent_id: int | None = None
    unread_notification_count: int = 0


class LoginResponseData(StrictSnakeModel):
    access_token: str
    expires_in: int = 86400
    user: UserProfileOut


class DepartmentCreate(StrictSnakeModel):
    parent_id: int | None = None
    dept_code: str = Field(min_length=2, max_length=64)
    dept_name: str = Field(min_length=2, max_length=128)
    sort_order: int = 0


class DepartmentUpdate(StrictSnakeModel):
    parent_id: int | None = None
    dept_name: str = Field(min_length=2, max_length=128)
    sort_order: int = 0


class DepartmentOut(StrictSnakeModel):
    id: int
    parent_id: int | None = None
    dept_code: str
    dept_name: str
    sort_order: int
    created_at: datetime


class UserCreate(StrictSnakeModel):
    username: str = Field(min_length=2, max_length=64)
    password: str = Field(min_length=6, max_length=128)
    display_name: str = Field(min_length=1, max_length=64)
    role_code: UserRole = UserRole.EMPLOYEE
    dept_id: int | None = None
    data_scope: DataScope = DataScope.SELF


class UserUpdate(StrictSnakeModel):
    display_name: str | None = None
    role_code: UserRole | None = None
    dept_id: int | None = None
    data_scope: DataScope | None = None
    is_active: int | None = Field(default=None, ge=0, le=1)


class UserOut(StrictSnakeModel):
    id: int
    username: str
    display_name: str
    role_code: UserRole
    dept_id: int | None = None
    data_scope: DataScope
    is_active: int
    created_at: datetime


class NotificationOut(StrictSnakeModel):
    id: int
    receiver_user_id: int
    notify_type: NotifyType
    title: str
    content: str
    link_path: str | None = None
    is_read: int
    created_at: datetime


class NotificationListData(StrictSnakeModel):
    unread_count: int
    items: list[NotificationOut] = Field(default_factory=list)
