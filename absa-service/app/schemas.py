from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictStr


class AnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    texts: Annotated[
        list[Annotated[StrictStr, Field(min_length=1, max_length=16_000)]],
        Field(min_length=1, max_length=32),
    ]


class AspectResult(BaseModel):
    aspect: str
    sentiment: Literal["POSITIVE", "NEGATIVE", "NEUTRAL"]
    confidence: float = Field(ge=0, le=1)


class ReviewResult(BaseModel):
    aspects: list[AspectResult]


class AnalyzeResponse(BaseModel):
    model_version: str
    results: list[ReviewResult]
