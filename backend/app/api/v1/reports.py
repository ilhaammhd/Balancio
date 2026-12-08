import csv
import io
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from app.core.security import AuthenticatedUser, get_effective_user
from app.repositories.base import FinanceRepository
from app.repositories.factory import get_repository
from app.schemas.finance import CategorySpendItem, MonthlyReportPoint, ReportsResponse
from app.services.ai_accountant import _effective_profile
from app.services.financial_engine import HUNDRED, ZERO, q2

router = APIRouter(prefix="/reports", tags=["reports"])


def _shift_month(ref: date, delta: int) -> str:
    total = (ref.year * 12 + (ref.month - 1)) + delta
    y = total // 12
    m = (total % 12) + 1
    return f"{y:04d}-{m:02d}"


@router.get("", response_model=ReportsResponse)
async def get_reports(
    months: int = Query(default=6, ge=1, le=24),
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> ReportsResponse:
    raw_profile = repo.get_or_create_profile(user.user_id)
    profile = _effective_profile(raw_profile)
    is_demo = raw_profile.demo_mode_enabled

    txs = repo.list_transactions(user.user_id, is_demo=is_demo)
    contribs = repo.list_savings_contributions(user.user_id, is_demo=is_demo)

    today = date.today()
    month_keys = [_shift_month(today, -i) for i in reversed(range(months))]
    month_income: dict[str, Decimal] = {k: ZERO for k in month_keys}
    month_expense: dict[str, Decimal] = {k: ZERO for k in month_keys}
    month_contrib: dict[str, Decimal] = {k: ZERO for k in month_keys}
    cat_totals: dict[str, Decimal] = {}

    for tx in txs:
        mk = tx.occurred_on.strftime("%Y-%m")
        if mk in month_income:
            if tx.type == "income":
                month_income[mk] = q2(month_income[mk] + tx.amount)
            elif tx.type in ("expense", "deduction"):
                month_expense[mk] = q2(month_expense[mk] + tx.amount)
                cat_totals[tx.category_name] = q2(cat_totals.get(tx.category_name, ZERO) + tx.amount)

    for sc in contribs:
        mk = sc.contributed_on.strftime("%Y-%m")
        if mk in month_contrib:
            month_contrib[mk] = q2(month_contrib[mk] + sc.amount)

    series: list[MonthlyReportPoint] = []
    total_inc = ZERO
    total_exp = ZERO
    total_sav = ZERO

    for mk in month_keys:
        inc = month_income[mk]
        exp = month_expense[mk]
        net = max(ZERO, q2(inc - exp))
        sav = max(month_contrib[mk], net) if inc > ZERO else month_contrib[mk]
        rate = (
            min(HUNDRED, ((sav / inc) * HUNDRED).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
            if inc > ZERO
            else ZERO
        )
        total_inc = q2(total_inc + inc)
        total_exp = q2(total_exp + exp)
        total_sav = q2(total_sav + sav)
        series.append(
            MonthlyReportPoint(
                month=mk,
                income=inc,
                expenses=exp,
                savings=sav,
                savings_rate_pct=rate,
            )
        )

    cat_items: list[CategorySpendItem] = []
    if total_exp > ZERO:
        for name, amt in sorted(cat_totals.items(), key=lambda x: x[1], reverse=True):
            share = ((amt / total_exp) * HUNDRED).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            cat_items.append(CategorySpendItem(category_name=name, amount=amt, share_pct=share))

    avg_rate = (
        min(HUNDRED, ((total_sav / total_inc) * HUNDRED).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
        if total_inc > ZERO
        else ZERO
    )

    return ReportsResponse(
        currency_code=profile.currency_code,
        currency_symbol=profile.currency_symbol,
        monthly_series=series,
        category_breakdown=cat_items,
        total_income=total_inc,
        total_expenses=total_exp,
        total_savings=total_sav,
        average_savings_rate_pct=avg_rate,
    )


def _safe_csv_cell(val: str | None) -> str:
    """Prevent spreadsheet formula injection when opening exported CSVs in Excel/Sheets."""
    if not val:
        return ""
    if val[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{val}"
    return val


@router.get("/export.csv")
async def export_transactions_csv(
    user: AuthenticatedUser = Depends(get_effective_user),
    repo: FinanceRepository = Depends(get_repository),
) -> StreamingResponse:
    profile = repo.get_or_create_profile(user.user_id)
    txs = repo.list_transactions(user.user_id, is_demo=profile.demo_mode_enabled)

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        ["Date", "Type", "Amount", "Currency", "Category", "Merchant", "Notes", "Source", "Demo"]
    )
    for tx in txs:
        writer.writerow(
            [
                tx.occurred_on.isoformat(),
                tx.type,
                str(tx.amount),
                tx.currency_code,
                _safe_csv_cell(tx.category_name),
                _safe_csv_cell(tx.merchant),
                _safe_csv_cell(tx.notes),
                tx.source,
                "true" if tx.is_demo else "false",
            ]
        )

    output.seek(0)
    filename = f"personal-accountant-ledger-{date.today().isoformat()}.csv"
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )

