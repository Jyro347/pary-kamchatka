from typing import Any, Literal, Optional
from pydantic import BaseModel, Field, model_validator


class AuthUser(BaseModel):
    id: str
    login: str
    role: Literal["student", "admin"]
    groupId: str
    createdAt: int
    loginChangeRequired: bool


class Group(BaseModel):
    id: str
    name: str


class Preferences(BaseModel):
    beforeLesson: bool = False
    lessonStart: bool = False
    scheduleChanges: bool = False
    cancellations: bool = False


class Change(BaseModel):
    id: str
    lessonId: str
    groupId: str
    kind: str
    before: Optional[dict[str, Any]] = None
    after: dict[str, Any]
    publishedAt: int
    subject: str


class Lesson(BaseModel):
    id: str
    groupId: str
    startsAt: int
    endsAt: int
    subject: str
    teacher: str
    room: Optional[str] = None
    lessonType: Optional[str] = None
    status: Literal["scheduled", "cancelled"] = "scheduled"
    deliveryMode: Literal["onsite", "remote"] = "onsite"
    updatedAt: int
    slot: Optional[int] = None
    attendance: Optional[Literal["present", "absent", "cancelled"]] = None
    note: Optional[str] = None
    changes: Optional[list[Change]] = None


class ScheduleSource(BaseModel):
    mode: Literal["pdf", "carryover"]
    sourceWeekStart: str
    fileName: Optional[str] = None
    weekType: Optional[Literal["upper", "lower"]] = None


class PublicationSummary(BaseModel):
    id: str
    changes: list[Change]


class Schedule(BaseModel):
    group: Group
    weekStart: str
    published: bool
    version: int
    lessons: list[Lesson]
    unread: int
    serverNow: int
    source: Optional[ScheduleSource] = None
    withdrawnWeeks: Optional[list[str]] = None
    manual: Optional[bool] = None
    publicationSummary: Optional[PublicationSummary] = None


class ScheduleOverview(BaseModel):
    groupId: str
    serverNow: int
    horizonPublished: bool
    publication: Optional[dict[str, Any]] = None
    lessons: list[Lesson]


class AdminLessonInput(BaseModel):
    id: Optional[str] = Field(default=None, max_length=120)
    startsAt: int
    endsAt: int
    subject: str = Field(min_length=1, max_length=200)
    teacher: str = Field(min_length=1, max_length=200)
    room: Optional[str] = Field(default=None, max_length=60)
    lessonType: Optional[str] = Field(default=None, max_length=60)
    status: Literal["scheduled", "cancelled"] = "scheduled"
    deliveryMode: Literal["onsite", "remote"] = "onsite"

    @model_validator(mode="after")
    def validate_times(self) -> "AdminLessonInput":
        if self.endsAt <= self.startsAt:
            raise ValueError("Время окончания пары должно быть позже времени начала.")
        if self.endsAt - self.startsAt > 8 * 60 * 60 * 1000:
            raise ValueError("Продолжительность пары не может быть больше 8 часов.")
        return self


class AdminScheduleSaveRequest(BaseModel):
    groupId: str = Field(min_length=1, max_length=64)
    weekStart: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    version: int = Field(ge=0)
    changes: list[AdminLessonInput] = Field(max_length=120)


class AdminSchedule(BaseModel):
    group: Group
    weekStart: str
    published: bool
    version: int
    lessons: list[Lesson]
    source: Optional[ScheduleSource] = None
    manual: bool


class AdminWeekGroup(BaseModel):
    id: str
    name: str
    published: bool
    version: int
    lessonCount: int
    source: Optional[ScheduleSource] = None


class AdminWeeksResponse(BaseModel):
    groups: list[AdminWeekGroup]


class ChangesResponse(BaseModel):
    changes: list[Change]
    unread: int


class ReadChangesRequest(BaseModel):
    ids: list[str] = Field(max_length=300)


class NotificationStatusResponse(BaseModel):
    preferences: Preferences
    unread: int
    recentChanges: list[Change]


class ProfileUpdateRequest(BaseModel):
    groupId: Optional[str] = Field(default=None, min_length=1, max_length=64)
    preferences: Optional[Preferences] = None


class NoteUpdateRequest(BaseModel):
    text: str = Field(max_length=2000)


class AttendanceUpdateRequest(BaseModel):
    value: Optional[Literal["present", "absent", "cancelled"]] = None


class RealtimeEvent(BaseModel):
    type: str
    entity_id: str
    group_id: Optional[str] = None
    version: Optional[int] = None
    payload: dict[str, Any] = Field(default_factory=dict)
    timestamp: int


class InternalPublishEventRequest(BaseModel):
    event_type: str
    group_ids: list[str]
    week_start: str
    payload: dict[str, Any] = Field(default_factory=dict)


class HealthResponse(BaseModel):
    status: Literal["ok", "error"]
    database: Literal["ok", "error"]
    websocket: dict[str, int]
    environment: str
