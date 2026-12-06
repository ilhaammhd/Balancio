from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, Field

# Exact 2-decimal monetary type for deterministic financial calculations
MoneyDecimal = Annotated[Decimal, Field(max_digits=14, decimal_places=2)]


class HealthResponse(BaseModel):
    """Safe service health response without exposing any secrets."""

    status: str
    app_name: str
    version: str
    environment: str
    default_currency: str
    default_currency_symbol: str
    integrations: dict[str, bool]

