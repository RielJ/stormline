"""Base for API response models.

Response fields that have defaults are still always present in the JSON, so the OpenAPI
schema marks them required and the generated TypeScript types are not optional.
"""

from pydantic import BaseModel, ConfigDict


class ResponseModel(BaseModel):
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)
